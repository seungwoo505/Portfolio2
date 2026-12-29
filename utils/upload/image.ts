import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompress, constants } from 'node:zlib';
import sharp from 'sharp';
import { makeVideo } from './video';

const { uploadMaxFileSize } = require('./storage');

export const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export const imageError = (message: string, statusCode = 400) =>
    Object.assign(new Error(message), { code: 'INVALID_MEDIA', statusCode });

export async function inspectImage(original: Buffer, mime: string, allowed?: string[], maxBytes = uploadMaxFileSize) {
    if (original.length > maxBytes) throw imageError('이미지 용량 제한을 초과했습니다.', 413);
    const fail = () => imageError('이미지의 실제 형식, 크기와 손상 여부를 확인해 주세요.');
    if (!original.length) throw fail();
    const image = sharp(original, { failOn: 'error', limitInputPixels: 45_000_000 });
    const info = await image.metadata().catch(() => { throw fail(); });
    const { format, width, height } = info;
    const frames = info.pages ?? 1;
    const frameHeight = info.pageHeight || height;
    if (!['jpeg', 'png', 'webp', 'gif'].includes(format) || !width || !height ||
        frames > 1500 || width * frameHeight * frames > 400_000_000 ||
        mime.replace(/^image\/jpg$/, 'image/jpeg') !== 'image/' + format) throw fail();
    if (allowed != null && (!Array.isArray(allowed) || !allowed.includes(format))) {
        throw imageError('관리자 설정에서 허용하지 않은 이미지 형식입니다.');
    }
    const sha = sha256(original);
    const portrait = (info.autoOrient?.height || frameHeight) > (info.autoOrient?.width || width);
    const extension = format === 'jpeg' ? 'jpg' : format;
    const filename = sha + (portrait ? '-p.' : '.') + extension;
    const animated = format === 'gif' && frames > 1;
    const delays = animated ? Array.from({ length: frames }, (_, i) => {
        const ms = info.delay?.[i] ?? 100;
        return ms < 20 ? 100 : ms;
    }) : undefined;
    return { sha, filename, original, animated, delays };
}

export type OriginalImage = Awaited<ReturnType<typeof inspectImage>>;

export function prepareStream(data: OriginalImage) {
    return makeVideo(data.original, data.delays).catch(() => {
        throw imageError('GIF의 빠른 재생용 영상을 만들지 못했습니다. 기존 이미지는 유지됩니다.', 422);
    });
}

export async function prepareImage(data: OriginalImage, quality = 6) {
    const { original, filename } = data;
    const preview = await sharp(original, { failOn: 'error', limitInputPixels: 45_000_000 })
        .autoOrient().resize({ width: 640, height: 960, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 }).toBuffer().catch(() => { throw imageError('이미지 파일이 손상되었습니다.'); });
    let compressed: Buffer | undefined;
    if (filename.endsWith('.gif')) {
        compressed = await promisify(brotliCompress)(original, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } });
        const decoded = await promisify(brotliDecompress)(compressed, { maxOutputLength: original.length });
        if (!decoded.equals(original)) throw imageError('이미지 압축 검증에 실패했습니다.');
    }
    const video = data.animated ? await makeVideo(original).catch(() => {
        throw imageError('GIF 재생용 동영상을 만들지 못했습니다. 기존 이미지는 유지됩니다.', 422);
    }) : undefined;
    const stream = data.animated ? await prepareStream(data) : undefined;
    return { ...data, preview, compressed, video, stream };
}

export type PreparedImage = Awaited<ReturnType<typeof prepareImage>>;
