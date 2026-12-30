const test = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const mysql = require('mysql2/promise');
const { up } = require('../../migrations/016_managed_content');
const { mailSettings } = require('../../utils/editor-settings');

test('기존 문구와 예외를 한 번만 옮기고 관리자의 수정·삭제 및 기존 날짜를 보존한다', async t => {
    const port = Number(process.env.CONTENT_TEST_PORT);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, '격리된 로컬 MariaDB의 CONTENT_TEST_PORT를 지정하세요.');
    const db = await mysql.createConnection({
        host: '127.0.0.1', port, user: 'root', password: process.env.CONTENT_TEST_PASSWORD || '', dateStrings: true
    });
    const schema = 'content_test_' + randomUUID().replaceAll('-', '');
    t.after(async () => {
        try { await db.query('DROP DATABASE IF EXISTS ' + schema); } finally { await db.end(); }
    });
    await db.query('CREATE DATABASE ' + schema + ' CHARACTER SET utf8mb4');
    await db.query('USE ' + schema);
    const ddl = await readFile(require.resolve('../../migrations/001_schema.sql'), 'utf8');
    for (const sql of ddl.split(';').filter(statement => statement.trim())) await db.execute(sql);
    const date = '2025-01-02 03:04:05';
    const rows = async sql => (await db.query(sql))[0];
    for (const name of ['Next.js', 'Node.js', 'MariaDB', '다른 기술']) {
        await db.execute('INSERT INTO skills (name, updated_at) VALUES (?, ?)', [name, date]);
    }
    for (const [slug, demoUrl, status] of [
        ['반려동물-레시피-공유-플랫폼', null, 'completed'],
        ['데이터-거래-플랫폼', null, 'completed'],
        ['portfolio', 'https://noonday.io/', 'completed'],
        ['other', 'https://example.org', 'completed'],
        ['future', 'https://noonday.io', 'planned']
    ]) {
        await db.execute('INSERT INTO projects (title, slug, demo_url, status, updated_at) VALUES (?, ?, ?, ?, ?)',
            [slug, slug, demoUrl, status, date]);
    }
    for (const [slug, heading] of [
        ['different', '<h1>로딩 성능 개선</h1>'], ['same', '<h1>로딩 속도 개선</h1>'],
        ['anchor', '<h1 id="keep">로딩 성능 개선</h1>'], ['markdown', null], ['unrelated', '<h1>별도 주제</h1>']
    ]) {
        await db.execute('INSERT INTO blog_posts (title, slug, content_html, content, updated_at) VALUES (?, ?, ?, ?, ?)',
            ['로딩 속도 개선', slug, heading, '# 로딩 성능 개선\n본문', date]);
    }
    const aliases = [{ from: '처음', to: '새 이름' }];
    await db.execute("INSERT INTO site_settings (setting_key, setting_value, setting_type) VALUES ('technology_aliases', ?, 'json')",
        [JSON.stringify(aliases)]);
    await up(db);
    const skills = await rows('SELECT * FROM skills ORDER BY id');
    assert.ok(skills.slice(0, 3).every(skill => skill.usage_example));
    assert.equal(skills[3].usage_example, null);
    const projects = await rows('SELECT * FROM projects ORDER BY id');
    assert.deepEqual(projects.map(item => item.is_operating), [0, 0, 1, 0, 0]);
    assert.equal(projects[2].period_label, '첫 버전 제작 기간');
    assert.ok(projects.slice(0, 2).every(item => /^[a-f0-9]{64}\.gif$/.test(item.legacy_cover_file)));
    assert.equal(projects[2].legacy_cover_file, null);
    const posts = await rows('SELECT * FROM blog_posts ORDER BY id');
    assert.deepEqual(posts.map(post => post.heading_mode), ['hide', 'auto', 'auto', 'hide', 'auto']);
    assert.ok([...skills, ...projects, ...posts].every(item => item.updated_at === date));
    const settings = Object.fromEntries((await rows('SELECT * FROM site_settings')).map(row => [row.setting_key, row]));
    assert.deepEqual(JSON.parse(settings.technology_aliases.setting_value), aliases);
    assert.equal(settings.mail_settings.is_public, 0);
    assert.ok(mailSettings(JSON.parse(settings.mail_settings.setting_value)));
    assert.match(JSON.parse(settings.page_content.setting_value).homeSkillsDescription, /Node\.js와 Next\.js, MariaDB/);
    await db.query('UPDATE skills SET usage_example = NULL');
    await db.query('UPDATE projects SET period_label = NULL, is_operating = 0, legacy_cover_file = NULL');
    await db.query("UPDATE blog_posts SET heading_mode = 'auto', home_order = 12");
    await db.query("UPDATE site_settings SET setting_value = '{}' WHERE setting_key = 'mail_settings'");
    await up(db);
    assert.ok((await rows('SELECT * FROM skills')).every(item => item.usage_example === null));
    assert.ok((await rows('SELECT * FROM projects')).every(item => !item.is_operating && !item.period_label && !item.legacy_cover_file));
    assert.ok((await rows('SELECT * FROM blog_posts')).every(item => item.heading_mode === 'auto' && item.home_order === 12));
    assert.equal((await rows("SELECT * FROM site_settings WHERE setting_key = 'mail_settings'"))[0].setting_value, '{}');
});

test('공개 연락처와 소셜 링크를 한 번만 통합하고 삭제·비공개 변경을 보존한다', async t => {
    const port = Number(process.env.CONTENT_TEST_PORT);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const options = { host: '127.0.0.1', port, user: 'root', password: process.env.CONTENT_TEST_PASSWORD || '' };
    const db = await mysql.createConnection(options);
    const schema = 'controls_test_' + randomUUID().replaceAll('-', '');
    await db.query('CREATE DATABASE ' + schema + ' CHARACTER SET utf8mb4');
    const pool = mysql.createPool({ ...options, database: schema });
    t.after(async () => {
        await pool.end();
        try { await db.query('DROP DATABASE IF EXISTS ' + schema); } finally { await db.end(); }
    });
    await db.query('USE ' + schema);
    const ddl = await readFile(require.resolve('../../migrations/001_schema.sql'), 'utf8');
    for (const sql of ddl.split(';').filter(statement => statement.trim())) await db.execute(sql);
    await db.query(`INSERT INTO personal_info (name, email, phone, github_url)
        VALUES ('테스트', 'old@example.org', '1234', 'https://github.com/current')`);
    await db.query(`INSERT INTO site_settings (setting_key, setting_value, is_public) VALUES
        ('personal_email', 'old@example.org', 1), ('contact_email', 'new@example.org', 1),
        ('personal_bio','푸터',1),('social_github','https://github.com/ignored',1),
        ('feature.contact_phone','1234',0),('robots_index','false',0)`);
    const migrate = require('../../migrations/017_public_controls').up;
    await migrate(db);
    await db.query("INSERT INTO projects (title,slug,description,meta_title) VALUES ('제목','entry','설명','검색 제목')");
    const { stubRootModule } = require('../helpers/module-loader');
    stubRootModule('db.ts', pool);
    const profile = require('../../models/personal-info');
    const settings = require('../../models/site-settings');
    const current = await profile.get({ publicOnly: true });
    assert.equal(current.email, 'new@example.org');
    assert.ok(!current.phone);
    assert.equal(current.social_links.length, 1);
    assert.equal(current.github_url, 'https://github.com/current');
    await profile.update({ title: '개발', email: 'retired@example.org', github_url: 'https://github.com/retired' });
    assert.equal((await db.query('SELECT github_url FROM personal_info'))[0][0].github_url, 'https://github.com/current');
    const publicSettings = await settings.getPublicSettings();
    assert.equal(publicSettings.personal_bio, '푸터');
    assert.equal(publicSettings.robots_index, false);
    assert.equal(JSON.stringify(publicSettings).includes('old@example.org'), false);
    await db.query('DELETE FROM social_links');
    await db.query("UPDATE site_settings SET is_public = 0 WHERE setting_key='contact_email'");
    await migrate(db);
    assert.equal((await db.query('SELECT meta_title FROM projects'))[0][0].meta_title, '검색 제목');
    const cleared = await profile.get({ publicOnly: true });
    assert.ok(!cleared.email && !cleared.github_url);
    assert.deepEqual(cleared.social_links, []);
    await db.query("INSERT INTO skill_categories (name, display_order) VALUES ('B', 1), ('A', 2), ('C', 3)");
    const skills = require('../../models/skills/categories');
    await skills.updateCategory(2, { name: '새 분류', display_order: 1 });
    const categories = await skills.getCategories();
    assert.deepEqual(categories.map(c => c.name), ['새 분류', 'B', 'C']);
    await assert.rejects(skills.updateCategory(3, { name: 'B', display_order: 1 }), { code: 'ER_DUP_ENTRY' });
    assert.deepEqual((await skills.getCategories()).map(c => c.name), ['새 분류', 'B', 'C']);
});

test('018은 이전 enum의 값, 기본값과 입력 순서를 보존하고 신규 스키마 및 재실행을 지원한다', async t => {
    const { up } = require('../../migrations/018_project_on_hold');
    const port = Number(process.env.CONTENT_TEST_PORT);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
    const db = await mysql.createConnection({ host: '127.0.0.1', port, user: 'root', password: process.env.CONTENT_TEST_PASSWORD || '' });
    const schema = 'status_test_' + randomUUID().replaceAll('-', '');
    t.after(async () => {
        try { await db.query('DROP DATABASE IF EXISTS ' + schema); } finally { await db.end(); }
    });
    await db.query('CREATE DATABASE ' + schema + ' CHARACTER SET utf8mb4');
    await db.query('USE ' + schema);
    for (const field of ['other INT', 'status VARCHAR(6)']) {
        await db.query('CREATE TEMPORARY TABLE projects (' + field + ')');
        await assert.rejects(up(db), /projects\.status/);
        await db.query('DROP TEMPORARY TABLE projects');
    }
    for (const type of ["enum('completed','in_progress','planned')", 'varchar(50)']) {
        await db.query(`CREATE TEMPORARY TABLE projects (id INT AUTO_INCREMENT PRIMARY KEY,
            status ${type} CHARACTER SET utf8mb3 COLLATE utf8mb3_general_ci NOT NULL DEFAULT 'completed' COMMENT '상태')`);
        await db.query("INSERT INTO projects (status) VALUES ('planned'), ('in_progress')");
        await up(db);
        await up(db);
        await db.query("INSERT INTO projects (status) VALUES (DEFAULT), ('on_hold')");
        const [[column]] = await db.query("SHOW FULL COLUMNS FROM projects WHERE Field = 'status'");
        assert.equal(column.Type, type.startsWith('enum') ? "enum('completed','in_progress','planned','on_hold')" : type);
        assert.equal(column.Null, 'NO');
        assert.equal(column.Comment, '상태');
        assert.equal(column.Collation, 'utf8mb3_general_ci');
        const [rows] = await db.query('SELECT status FROM projects ORDER BY id');
        assert.deepEqual(rows.map(row => row.status), ['planned', 'in_progress', 'completed', 'on_hold']);
        await db.query('DROP TEMPORARY TABLE projects');
    }
});
