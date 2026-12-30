import { displayNumber } from '../../utils/display-options';
const { parseSettingValue } = require('../site-settings/values');

function readingOptions(value: unknown) {
    return { speed: displayNumber(value, 'wordsPerMinute'), minimum: displayNumber(value, 'minReadingTime') };
}

export function readingTime(text: string | null, options: ReturnType<typeof readingOptions>) {
    let words = 0;
    for (const _match of (text || '').matchAll(/\S+/g)) words++;
    return Math.max(options.minimum, Math.ceil(words / options.speed));
}

// 글과 설정을 동시에 저장할 때 양쪽 모두 설정 행부터 잠근다.
export async function readReadingOptions(db) {
    const row = await db.querySingle(
        "SELECT setting_value, setting_type FROM site_settings WHERE setting_key = 'display_options' LOCK IN SHARE MODE"
    );
    return readingOptions(row && parseSettingValue(row));
}

export async function refreshReadingTimes(db, previous: unknown, value: unknown) {
    const before = readingOptions(previous);
    const after = readingOptions(value);
    if (before.speed === after.speed && before.minimum === after.minimum) return;
    let cursor = 0;
    for (;;) {
        const rows = await db.query(`SELECT id, reading_time, COALESCE(NULLIF(content_text, ''), content) AS body
            FROM blog_posts WHERE id > ? ORDER BY id LIMIT 25 FOR UPDATE`, [cursor]);
        for (const row of rows) {
            const minutes = readingTime(row.body, after);
            if (row.reading_time !== minutes) {
                await db.query('UPDATE blog_posts SET reading_time = ?, updated_at = updated_at WHERE id = ?', [minutes, row.id]);
            }
            cursor = row.id;
        }
        if (rows.length < 25) return;
    }
}
