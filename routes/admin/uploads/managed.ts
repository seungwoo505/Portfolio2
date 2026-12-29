import type { Request, Response } from 'express';
import { readUploadPolicy } from '../../../utils/editor-settings';
import { registerImage } from '../../../models/media';
import { rewriteImages } from '../../../utils/upload/content';
import { imageError, inspectImage } from '../../../utils/upload/image';
import { downloadImage } from '../../../utils/upload/remote';

function githubSource(source: string) {
    const url = new URL(source);
    if (url.origin !== 'https://github.com' || url.username || url.password) return source;
    const match = url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)/);
    return match ? 'https://raw.githubusercontent.com/' + match[1] + '/' + match[2] + '/' + match[3] : source;
}

export async function prepareContent(req: Request, res: Response, kind: Parameters<typeof rewriteImages>[0], data) {
    let policy: Awaited<ReturnType<typeof readUploadPolicy>> | undefined;
    let total = 0;
    const deadline = AbortSignal.timeout(45_000);
    const result = await rewriteImages(kind, data, async source => {
        if (!policy) {
            if (!req.admin || (req.admin.role !== 'super_admin' &&
                !await require('../../../models/admin-users').hasPermission(req.admin.id, 'files.create'))) {
                throw imageError('이미지를 저장할 권한이 없습니다.', 403);
            }
            policy = await readUploadPolicy(require('../../../models/site-settings'));
        }
        if (req.aborted || res.destroyed || deadline.aborted) throw imageError('외부 이미지 저장 시간이 초과되었습니다.', 408);
        const signal = AbortSignal.any([deadline, AbortSignal.timeout(15_000)]);
        const { body, mime } = await downloadImage(githubSource(source), undefined, signal, policy.maxBytes);
        total += body.length;
        if (total > 80 * 1024 * 1024) throw imageError('한 번에 가져오는 이미지가 80MiB를 초과했습니다.', 413);
        const image = await inspectImage(body, mime, policy.formats, policy.maxBytes);
        return (await registerImage(image)).url;
    });
    if (req.aborted || res.headersSent || res.writableEnded || res.destroyed) return null;
    return result;
}

export function mediaFailure(res: Response, error) {
    if (res.headersSent || res.destroyed) return true;
    if (error.code !== 'INVALID_MEDIA') return false;
    res.status(error.statusCode).json({ success: false, message: error.message });
    return true;
}
