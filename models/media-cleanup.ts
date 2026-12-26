import type { PoolConnection } from 'mysql2/promise';
import { filenamePattern, imageSettings, referencedFiles } from '../utils/upload/content';
import { removeFiles } from '../utils/upload/files';
const { executeTransaction, executeQuery } = require('./db-utils');

const expired = 'unused_since <= UTC_TIMESTAMP(6) - INTERVAL 7 DAY';

// 삭제 직전에는 공개 여부와 관계없이 실제 콘텐츠도 읽는다. 일반 링크는 포함하지 않는다.
async function inContent(connection: PoolConnection, filename: string) {
    const needle = '%' + filename.slice(0, 64) + '%';
    for (const [kind, table, fields] of [
        ['project', 'projects', ['featured_image', 'thumbnail_image', 'content', 'content_html', 'content_json', 'detailed_description']],
        ['blog', 'blog_posts', ['featured_image', 'content', 'content_html', 'content_json']],
        ['profile', 'personal_info', ['avatar_url']]
    ] as const) {
        const [rows] = await connection.execute<any[]>('SELECT ' + fields.join(',') + ' FROM ' + table +
            ' WHERE ' + fields.map(field => field + ' LIKE ?').join(' OR '), fields.map(() => needle));
        if (rows.some(record => referencedFiles(kind, record).has(filename))) return true;
    }
    const [images] = await connection.execute<any[]>('SELECT image_url FROM project_images WHERE image_url LIKE ?', [needle]);
    if (referencedFiles('project', { images }).has(filename)) return true;
    const [settings] = await connection.execute<any[]>(
        "SELECT setting_key, setting_value FROM site_settings WHERE setting_key IN (" + imageSettings.map(() => '?').join(', ') + ")", imageSettings);
    return settings.some(row => referencedFiles('settings', { [row.setting_key]: { value: row.setting_value } }).has(filename));
}

export async function cleanupImages() {
    const candidates = await executeQuery('SELECT filename FROM media_files WHERE ' + expired + ' ORDER BY unused_since LIMIT 25');
    let deleted = 0;
    for (const { filename } of candidates) {
        if (!filenamePattern.test(filename)) continue;
        const removed = await executeTransaction(async (connection: PoolConnection) => {
            const [locked] = await connection.execute<any[]>(
                'SELECT filename FROM media_files WHERE filename = ? AND ' + expired + ' FOR UPDATE', [filename]);
            if (!locked.length) return false;
            const [usage] = await connection.execute<any[]>('SELECT 1 FROM media_usage WHERE filename = ? LIMIT 1 FOR UPDATE', [filename]);
            if (usage.length || await inContent(connection, filename)) {
                await connection.execute('UPDATE media_files SET unused_since = NULL WHERE filename = ?', [filename]);
                return false;
            }
            await removeFiles(filename);
            await connection.execute('DELETE FROM media_files WHERE filename = ?', [filename]);
            return true;
        });
        if (removed) deleted++;
    }
    return deleted;
}
