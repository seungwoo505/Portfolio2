import type { PoolConnection } from 'mysql2/promise';
import { imageError, sha256, prepareImage, type OriginalImage } from '../utils/upload/image';
import { mediaUrl, referencedFiles } from '../utils/upload/content';
import { storeFiles, verifyFiles } from '../utils/upload/files';

const { executeTransaction, executeQuerySingle } = require('./db-utils');

const registrations = new Map<string, Promise<{ url: string; filename: string; size: number; sha256: string }>>();

export function registerImage(input: OriginalImage, quality = 6) {
    const existing = registrations.get(input.sha);
    if (existing) return existing;
    const pending = registerOnce(input, quality).finally(() => registrations.delete(input.sha));
    registrations.set(input.sha, pending);
    return pending;
}

async function registerOnce(input: OriginalImage, quality: number) {
    const { filename, sha, original } = input;
    return executeTransaction(async (connection: PoolConnection) => {
        // 워커 간에도 같은 해시의 변환을 한 번만 수행한다. 빈 해시는 커밋 전까지 보이지 않는다.
        await connection.execute(
            "INSERT INTO media_files (filename, sha256, size_bytes, preview_sha256, unused_since) " +
            "VALUES (?, ?, ?, '', UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE filename = filename",
            [filename, sha, original.length]
        );
        const [rows] = await connection.execute<any[]>('SELECT * FROM media_files WHERE sha256 = ? FOR UPDATE', [sha]);
        const row = rows[0];
        if (row.filename !== filename) throw imageError('기존 이미지 파일 정보와 일치하지 않습니다.');
        const complete = row.preview_sha256 && row.size_bytes === original.length &&
            Boolean(row.br_sha256) === filename.endsWith('.gif') && Boolean(row.video_sha256) === input.animated &&
            await verifyFiles(row).then(() => true, () => false);
        if (!complete) {
            const image = await prepareImage(input, quality);
            const preview = sha256(image.preview);
            const br = image.compressed ? sha256(image.compressed) : null;
            const video = image.video ? sha256(image.video) : null;
            await storeFiles(image, { ...row, preview_sha256: preview, br_sha256: br, video_sha256: video });
            await connection.execute('UPDATE media_files SET size_bytes = ?, preview_sha256 = ?, br_sha256 = ?, video_sha256 = ? WHERE filename = ?',
                [original.length, preview, br, video, filename]);
        }
        await connection.execute('UPDATE media_files SET unused_since = UTC_TIMESTAMP(6) WHERE filename = ? AND unused_since IS NOT NULL', [filename]);
        return { url: mediaUrl(filename), filename, size: original.length, sha256: sha };
    });
}

type Owner = 'project' | 'blog' | 'profile' | 'settings';

// 반드시 콘텐츠와 같은 트랜잭션에서 실행한다. 비공개 글도 원본을 보유한다.
export async function syncImages(connection: PoolConnection, type: Owner, key: string | number, record?: Record<string, any>) {
    const owner = [type, String(key)];
    const current = record ? referencedFiles(type, record) : new Set<string>();
    const [rows] = await connection.execute<any[]>(
        'SELECT filename FROM media_usage WHERE owner_type = ? AND owner_key = ? FOR UPDATE', owner
    );
    const previous = new Set<string>(rows.map(row => row.filename));
    for (const filename of [...new Set([...current, ...previous])].sort()) {
        if (current.has(filename) && previous.has(filename)) continue;
        const [assets] = await connection.execute<any[]>('SELECT * FROM media_files WHERE filename = ? FOR UPDATE', [filename]);
        if (!assets.length) throw imageError('해당 이미지가 만료되었거나 존재하지 않습니다. 다시 업로드해 주세요.');
        if (current.has(filename)) {
            await verifyFiles(assets[0]);
            await connection.execute('INSERT INTO media_usage (owner_type, owner_key, filename) VALUES (?, ?, ?)', [...owner, filename]);
            await connection.execute('UPDATE media_files SET unused_since = NULL WHERE filename = ?', [filename]);
        } else {
            await connection.execute('DELETE FROM media_usage WHERE owner_type = ? AND owner_key = ? AND filename = ?', [...owner, filename]);
            const [other] = await connection.execute<any[]>('SELECT 1 FROM media_usage WHERE filename = ? LIMIT 1 FOR UPDATE', [filename]);
            if (!other.length) {
                await connection.execute('UPDATE media_files SET unused_since = UTC_TIMESTAMP(6) WHERE filename = ?', [filename]);
            }
        }
    }
}

export const getPublicImage = (filename: string) => executeQuerySingle(
    'SELECT f.filename, f.size_bytes, f.preview_sha256, f.br_sha256, f.video_sha256 FROM media_files f ' +
    'JOIN media_usage u ON u.filename = f.filename WHERE f.filename = ? AND (' +
    "(u.owner_type = 'project' AND EXISTS (SELECT 1 FROM projects WHERE id = u.owner_key AND is_published = 1)) OR " +
    "(u.owner_type = 'blog' AND EXISTS (SELECT 1 FROM blog_posts WHERE id = u.owner_key AND is_published = 1)) OR " +
    "(u.owner_type = 'profile' AND u.owner_key = (SELECT MAX(id) FROM personal_info)) OR " +
    "(u.owner_type = 'settings' AND EXISTS (SELECT 1 FROM site_settings WHERE setting_key = u.owner_key AND is_public = 1))" +
    ') LIMIT 1', [filename]
);

export async function adminPreview(filename: string) {
    const row = await executeQuerySingle('SELECT * FROM media_files WHERE filename = ?', [filename]);
    if (!row) return null;
    const preview = await verifyFiles(row, true);
    return 'data:image/webp;base64,' + preview.toString('base64');
}
