import type { Connection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { webAddress } from '../utils/social-link';

export async function up(connection: Connection) {
    await connection.query('ALTER TABLE projects ADD COLUMN IF NOT EXISTS meta_title VARCHAR(300) NULL');
    await connection.beginTransaction();
    try {
        const [seed] = await connection.execute<ResultSetHeader>(`INSERT IGNORE INTO site_settings
            (setting_key, setting_value, setting_type, is_public) VALUES ('feature.controls_seed_v1', 'true', 'boolean', FALSE)`);
        if (seed.affectedRows) {
            const [profiles] = await connection.query<RowDataPacket[]>('SELECT * FROM personal_info ORDER BY id DESC LIMIT 1 FOR UPDATE');
            const profile = profiles[0];
            // 이미 설정한 공개 범위와 빈 값을 우선한다. 과거 personal_* 값은 이관하지 않는다.
            for (const [key, value] of [['contact_email', profile?.email], ['feature.contact_phone', profile?.phone]]) {
                if (value?.trim()) await connection.execute(`INSERT IGNORE INTO site_settings
                    (setting_key, setting_value, setting_type, is_public) VALUES (?, ?, 'string', FALSE)`, [key, value]);
            }
            const [links] = await connection.query<RowDataPacket[]>('SELECT platform, url FROM social_links FOR UPDATE');
            const [old] = await connection.query<RowDataPacket[]>(`SELECT setting_key, setting_value FROM site_settings
                WHERE is_public = TRUE AND setting_key IN ('social_github','social_linkedin','social_twitter','social_instagram')`);
            const published = new Map(old.map(row => [row.setting_key, row.setting_value]));
            for (const platform of ['GitHub', 'LinkedIn', 'Twitter', 'Instagram']) {
                const name = platform.toLowerCase();
                const url = webAddress(profile?.[name + '_url']) || webAddress(published.get('social_' + name));
                if (!url || links.some(link => link.platform.toLowerCase() === name || link.url === url)) continue;
                if (platform === 'GitHub' && /^https?:\/\/(www\.)?github\.com\/?$/i.test(url)) continue;
                await connection.execute('INSERT INTO social_links (platform, url, display_order, is_active) VALUES (?, ?, ?, TRUE)',
                    [platform, url, links.length + 1]);
                links.push({ platform, url } as RowDataPacket);
            }
            await connection.query(`UPDATE site_settings SET is_public = FALSE
                WHERE (setting_key REGEXP '^(personal_|intro_|social_)' AND setting_key <> 'personal_bio')
                OR setting_key IN ('github_url','linkedin_url','twitter_url','instagram_url')`);
            await connection.query(`UPDATE site_settings SET is_public = TRUE, setting_type = 'boolean',
                setting_value = IF(LOWER(TRIM(setting_value)) IN ('0', 'false'), 'false', 'true')
                WHERE setting_key IN ('enable_blog','enable_projects','enable_search','show_animations',
                    'robots_index','robots_follow','enable_contact_form')`);
        }
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    }
}
