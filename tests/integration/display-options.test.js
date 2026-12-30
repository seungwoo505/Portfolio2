const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const mysql = require('mysql2/promise');
const { stubRootModule } = require('../helpers/module-loader');
const { normalizeSettingsPayload } = require('../../routes/admin/settings/validation');

let db, pool, settings;
const schema = 'display_test_' + randomUUID().replaceAll('-', '');

before(async () => {
    const port = Number(process.env.CONTENT_TEST_PORT);
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, '격리된 로컬 MariaDB의 CONTENT_TEST_PORT를 지정하세요.');
    const options = { host: '127.0.0.1', port, user: 'root', password: process.env.CONTENT_TEST_PASSWORD || '', dateStrings: true };
    db = await mysql.createConnection(options);
    await db.query('CREATE DATABASE ' + schema + ' CHARACTER SET utf8mb4');
    await db.query('USE ' + schema);
    for (const file of ['001_schema', '009_site_features', '014_managed_images']) {
        const ddl = await readFile(require.resolve('../../migrations/' + file + '.sql'), 'utf8');
        for (const sql of ddl.split(';').filter(statement => statement.trim())) await db.execute(sql);
    }
    await require('../../migrations/016_managed_content').up(db);
    await require('../../migrations/017_public_controls').up(db);
    await require('../../migrations/018_project_on_hold').up(db);
    pool = mysql.createPool({ ...options, database: schema });
    stubRootModule('db.ts', pool);
    settings = require('../../models/site-settings');
});

after(async () => {
    await pool?.end();
    try { await db?.query('DROP DATABASE IF EXISTS ' + schema); } finally { await db?.end(); }
});

function save(values) {
    const payload = normalizeSettingsPayload(values);
    assert.ifError(payload.error);
    return settings.setMany(payload.settings);
}

test('읽는 시간 변경은 수정일을 유지하고 기존 글, 새 글과 동시 수정에도 같은 기준을 반영한다', async () => {
    const posts = require('../../models/blog-posts');
    const date = '2025-12-01 09:10:11';
    const body = '단어 '.repeat(201);
    const rows = Array.from({ length: 26 }, (_, i) => ['글', 'post-' + i, body, i === 0 ? '짧은 글' : null, date]);
    await db.query('INSERT INTO blog_posts (title,slug,content,content_text,updated_at) VALUES ?', [rows]);
    const display = { wordsPerMinute: 100, minReadingTime: 2 };
    await save({ display_options: { value: display } });
    const [times] = await db.query('SELECT reading_time, updated_at FROM blog_posts ORDER BY id');
    assert.deepEqual(times.map(row => row.reading_time), [2, ...Array(25).fill(3)]);
    assert.ok(times.every(row => row.updated_at === date));
    const id = await posts._create({ title: '새 글', slug: 'fresh', content: body });
    assert.equal((await posts.getById(id)).reading_time, 3);
    await Promise.all([
        posts._update(id, { content_text: '글 '.repeat(310) }),
        save({ display_options: { value: { wordsPerMinute: 50 } } })
    ]);
    assert.equal((await posts.getById(id)).reading_time, 7);
    assert.equal((await posts._update(id, { content_text: null })).reading_time, 5);
    await assert.rejects(save({
        display_options: { value: display }, page_content: { value: { blogTitle: '충돌' }, base: { blogTitle: '옛값' } }
    }), { code: 'SETTING_CONFLICT' });
    assert.equal((await settings.getPublicSettings()).display_options.wordsPerMinute, 50);
    assert.equal((await posts.getById(id)).reading_time, 5);
});

test('설정한 댓글 개수와 다음 커서가 공개·관리자 조회에서 중복 없이 동작한다', async () => {
    const comments = require('../../models/blog-comments');
    await save({ display_options: { value: { commentsPerPage: 2 } }, enable_comments: { value: true } });
    const { limit, enabled } = await comments.commentSettings();
    assert.deepEqual([limit, enabled], [2, true]);
    const [result] = await db.query("INSERT INTO blog_posts (title,slug,content,is_published) VALUES ('댓글','comments','본문',1)");
    const rows = ['첫째', '둘째', '셋째', '미승인'].map((body, i) => [result.insertId, '독자', body, i === 3 ? 'pending' : 'approved']);
    await db.query('INSERT INTO blog_comments (post_id,author,body,status) VALUES ?', [rows]);
    for (const list of [before => comments.publicList('comments', before, limit), before => comments.adminList('approved', before, limit)]) {
        const first = comments.page(await list(comments.cursor({})), limit);
        assert.deepEqual(first.data.map(row => row.body), ['셋째', '둘째']);
        const last = comments.page(await list(first.next), limit);
        assert.deepEqual(last.data.map(row => row.body), ['첫째']);
        assert.equal(last.next, null);
    }
});

test('기존 진행 여부만 보내는 저장과 상태를 바꾸는 저장이 보류 상태를 구분한다', async () => {
    const projects = require('../../models/projects');
    const id = await projects.create({ title: '보류', slug: 'pending', content: '본문', status: 'on_hold' });
    const held = await projects.update(id, { is_ongoing: false });
    assert.deepEqual([held.status, held.is_ongoing], ['on_hold', 0]);
    const resumed = await projects.update(id, { status: 'in_progress' });
    assert.deepEqual([resumed.status, resumed.is_ongoing], ['in_progress', 1]);
    const paused = await projects.update(id, { status: 'on_hold' });
    assert.deepEqual([paused.status, paused.is_ongoing], ['on_hold', 0]);
});

test('200개 넘는 문구가 있는 상태에서 두 탭의 다른 필드 변경을 모두 보존한다', async () => {
    const { copyFields } = require('../../utils/page-copy');
    const plain = copyFields.filter(key => !key.endsWith('Url') && !/Range$|^filters|^tocCount$|^contactLength$/.test(key));
    const base = Object.fromEntries(plain.map(key => [key, '기존']));
    assert.ok(plain.length > 200);
    await save({ page_content: { value: base, is_public: true } });
    await Promise.all(['tocTitle', 'setting_site_title'].map(key =>
        save({ page_content: { base, value: { ...base, [key]: key }, is_public: true } })));
    assert.deepEqual((await settings.getPublicSettings()).page_content, {
        ...base, tocTitle: 'tocTitle', setting_site_title: 'setting_site_title'
    });
});
