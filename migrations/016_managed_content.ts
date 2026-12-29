import type { Connection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';

const examples = [
    ['Next.js', '글이 없을 때와 잠시 읽을 수 없을 때를 구분해 안내합니다.'],
    ['Node.js', '스트림 생성에 실패하면 파일 핸들이 닫히지 않던 문제를 고치고 회귀 테스트를 추가했습니다.'],
    ['MariaDB', '문의가 저장되면 사본 메일 발송에 실패해도 접수 기록은 남도록 했습니다.']
];

const covers = [
    ['반려동물-레시피-공유-플랫폼', '6a2aa753e0f7e7a0d52b5e85a3006e4d7986de35b0f881f36eb9b770de4bd89a.gif'],
    ['데이터-거래-플랫폼', '6ca43dc84521a7caf137270e5fc049af5b46c4394d5a87ce9deb1bf2b3c884bf.gif']
];

function previouslyHidden(title: string, html: string, markdown: string) {
    const heading = /^\s*<h1(?: data-level="1")?>([^<]+)<\/h1>/i.exec(html || '')?.[1]
        ?? (!html?.trim() ? /^\s*#\s+(.+)/.exec(markdown || '')?.[1] : undefined);
    if (!heading) return false;
    const normalized = (value: string) => value.trim().replace(/\s+/g, ' ');
    const legacy = (value: string) => normalized(value).replace(/로딩 성능 개선/g, '로딩 속도 개선');
    const text = heading.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    return normalized(title) !== normalized(text) && legacy(title) === legacy(text);
}

export async function up(connection: Connection) {
    await connection.query('ALTER TABLE skills ADD COLUMN IF NOT EXISTS usage_example TEXT NULL');
    await connection.query(`ALTER TABLE projects
        ADD COLUMN IF NOT EXISTS is_operating BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS period_label VARCHAR(80) NULL,
        ADD COLUMN IF NOT EXISTS legacy_cover_file VARCHAR(68) CHARACTER SET ascii NULL,
        ADD INDEX IF NOT EXISTS idx_projects_legacy_cover (legacy_cover_file, is_published)`);
    await connection.query(`ALTER TABLE blog_posts
        ADD COLUMN IF NOT EXISTS home_order INT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS heading_mode VARCHAR(10) NOT NULL DEFAULT 'auto'`);

    await connection.beginTransaction();
    try {
        // DDL은 자동 커밋된다. 이력 기록 직전 중단되어도 관리자가 지운 초기값을 되살리지 않는다.
        const [seed] = await connection.execute<ResultSetHeader>(`INSERT IGNORE INTO site_settings
            (setting_key, setting_value, setting_type, is_public) VALUES ('feature.content_seed_v1', 'true', 'boolean', FALSE)`);
        const [site] = await connection.execute<RowDataPacket[]>(`SELECT
            EXISTS(SELECT 1 FROM site_settings WHERE setting_key <> 'feature.content_seed_v1')
            OR EXISTS(SELECT 1 FROM projects) OR EXISTS(SELECT 1 FROM blog_posts)
            OR EXISTS(SELECT 1 FROM skills) AS has_content`);
        if (seed.affectedRows && site[0]?.has_content) {
            let examplesFound = 0;
            for (const [name, usage] of examples) {
                const [result] = await connection.execute<ResultSetHeader>(
                    'UPDATE skills SET usage_example = ?, updated_at = updated_at WHERE BINARY name = ? AND usage_example IS NULL',
                    [usage, name]
                );
                if (result.affectedRows) examplesFound++;
            }
            if (examplesFound === examples.length) {
                const copy = { homeSkillsDescription: '소개 페이지에 Node.js와 Next.js, MariaDB를 어디에 썼는지 적었습니다.' };
                await connection.execute(`INSERT INTO site_settings (setting_key, setting_value, setting_type, is_public)
                    VALUES ('page_content', ?, 'json', TRUE) ON DUPLICATE KEY UPDATE setting_key = setting_key`, [JSON.stringify(copy)]);
            }
            await connection.execute(`UPDATE projects SET is_operating = TRUE, period_label = '첫 버전 제작 기간', updated_at = updated_at
                WHERE status = 'completed' AND COALESCE(is_ongoing, 0) = 0 AND period_label IS NULL
                    AND BINARY TRIM(demo_url) IN ('https://noonday.io', 'https://noonday.io/')`);
            for (const [slug, file] of covers) {
                await connection.execute('UPDATE projects SET legacy_cover_file = ?, updated_at = updated_at WHERE slug = ? AND legacy_cover_file IS NULL', [file, slug]);
            }
            const [posts] = await connection.execute<RowDataPacket[]>(`SELECT id, title, LEFT(content_html, 4096) AS html, LEFT(content, 4096) AS markdown
                FROM blog_posts WHERE heading_mode = 'auto' AND (title LIKE '%로딩 성능 개선%' OR title LIKE '%로딩 속도 개선%')`);
            for (const post of posts) {
                if (previouslyHidden(post.title, post.html, post.markdown)) {
                    await connection.execute("UPDATE blog_posts SET heading_mode = 'hide', updated_at = updated_at WHERE id = ?", [post.id]);
                }
            }
            await connection.execute(`INSERT INTO site_settings (setting_key, setting_value, setting_type, is_public)
                VALUES ('mail_settings', ?, 'json', FALSE) ON DUPLICATE KEY UPDATE is_public = FALSE`,
                [JSON.stringify({ enabled: true, sender: 'noreply@noonday.io', owner: 'seungwoo@noonday.io' })]);
            await connection.execute(`INSERT INTO site_settings (setting_key, setting_value, setting_type, is_public)
                VALUES ('technology_aliases', ?, 'json', TRUE) ON DUPLICATE KEY UPDATE setting_key = setting_key`,
                [JSON.stringify([{ from: 'Next', to: 'Next.js' }])]);
        }
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    }
}
