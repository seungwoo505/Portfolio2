const { DatabaseSync } = process.getBuiltinModule?.('node:sqlite') || {};
const test = DatabaseSync ? require('node:test') : require('node:test').skip;
const assert = require('node:assert/strict');
const { createModelFixture } = require('./helpers/content-model-fixture');

function fixture(t, blog) {
    const db = new DatabaseSync(':memory:');
    t.after(() => db.close());
    db.function('regexp', (pattern, value) => Number(value != null && new RegExp(pattern, 'iu').test(value)));
    db.function('regexp_replace', (value, pattern, replacement) => {
        const source = pattern.replace('(?is)', '').replaceAll('[:space:]', '\\s');
        return value?.replace(new RegExp(source, 'gis'), replacement) ?? null;
    });
    db.exec('CREATE TABLE tags (id INTEGER, name TEXT, slug TEXT, type TEXT);' +
        'CREATE TABLE tag_usage (tag_id INTEGER, content_type TEXT, content_id INTEGER);' +
        'CREATE TABLE project_skills (project_id INTEGER, skill_id INTEGER);' +
        'CREATE TABLE skills (id INTEGER, name TEXT);' +
        'CREATE TABLE project_images (project_id INTEGER, id INTEGER, image_url TEXT, display_order INTEGER);');
    const table = blog ? 'blog_posts' : 'projects';
    db.exec('CREATE TABLE ' + table + ' (' +
        'id INTEGER PRIMARY KEY, title TEXT, uuid TEXT, slug TEXT, excerpt TEXT, description TEXT,' +
        'short_description TEXT, detailed_description TEXT, technologies TEXT, featured_image TEXT,' +
        'content TEXT, content_text TEXT, content_json TEXT, content_html TEXT, is_featured INTEGER,' +
        'is_published INTEGER, created_at TEXT, updated_at TEXT, published_at TEXT, display_order INTEGER,' +
        'meta_title TEXT, meta_description TEXT, meta_keywords TEXT, view_count INTEGER, reading_time INTEGER,' +
        'thumbnail_image TEXT, demo_url TEXT, github_url TEXT, start_date TEXT, end_date TEXT, is_ongoing INTEGER, status TEXT);');
    const insert = db.prepare('INSERT INTO ' + table +
        ' (id,title,excerpt,content,content_text,content_json,content_html,is_published) VALUES (?,?,?,?,?,?,?,?)');
    insert.run(1, '100%!', '한 줄', '예전원문', '표시본문', '원본', '<p>텍스트</p>', 1);
    insert.run(2, 'db_name', '요약전용어', '기존글', null, null, null, 1);
    insert.run(3, '100%_비공개', null, '예전원문', '표시본문', null, null, 0);
    insert.run(4, '쉼표', null, '대체내용', null, null, '<p>옛문서</p>', 1);
    if (!blog) insert.run(5, '이전 형식', null, null, null, null, '<p>기록전용어</p>', 1);
    db.exec("INSERT INTO tags VALUES (5, 'A, B', 'a-b', 'project');" +
        "INSERT INTO tag_usage VALUES (5, 'blog_post', 1);");
    const { model, operations } = createModelFixture(['models', blog ? 'blog-posts.ts' : 'projects.ts'], {
        execute: async (sql, params) => db.prepare(sql).all(...params).map(row => ({ ...row }))
    });
    return { model, operations, insert };
}

for (const blog of [true, false]) {
    const name = blog ? '글' : '프로젝트';
    test(name + ' 검색의 기호는 글자로만 일치하고 건수와 ID가 맞는다', async t => {
        const { model } = fixture(t, blog);
        for (const [search, want] of [['%', [1]], ['_', [2]], ['%!', [1]], ['!_', []], ['표시본문', [1]], ['요약전용어', [2]], ['ㅍㅅ본문', [1]], ['ㅍㅅ.*', []], ['ㅍㅅ[', []]]) {
            const rows = await model.getWithFilters({ search });
            assert.deepEqual(rows.map(row => row.id), want, search);
            assert.equal(await model.getCountWithFilters({ search }), want.length, search);
        }
    });
    test(name + ' 요약은 편집 원본을 읽지 않고 필요한 대체 본문과 태그만 유지한다', async t => {
        const { model, operations } = fixture(t, blog);
        const rows = await model.getWithFilters({ view: 'list' });
        const item = rows.find(r => r.id === 1);
        assert.equal(item.content_json, undefined);
        assert.equal(item.content_html ?? null, null);
        assert.equal(item.content ?? null, null);
        const old = rows.find(r => r.id === 4);
        assert.equal(old.content_html || old.content, '<p>옛문서</p>');
        if (blog) {
            assert.deepEqual(item.tags, ['A, B']);
            assert.equal(item.tag_details[0].slug, 'a-b');
            assert.equal(item.content_text, '표시본문');
        } else {
            assert.equal(item.content_text ?? null, null);
            assert.equal(operations.some(op => op.sql.includes('from project_images')), false);
        }
    });
}
test('블로그 검색은 표시 텍스트가 있으면 숨은 원문을 검색하지 않는다', async t => {
    const { model } = fixture(t, true);
    assert.equal(await model.getCountWithFilters({ search: '예전원문' }), 0);
    assert.equal(await model.getCountWithFilters({ search: '기존글' }), 1);
});

test('이전 형식 글의 문단 경계는 화면처럼 공백 하나로 검색하고 표시 텍스트는 유지한다', async t => {
    const { model, insert } = fixture(t, true);
    insert.run(6, '줄바꿈', null, '발동된 상황\r\n\n해결 방법', null, null, null, 1);
    insert.run(7, '공백', null, '상황\n\n해결', '상황  해결', null, null, 1);
    insert.run(8, '미발행', null, '상황\n\n해결', null, null, null, 0);
    for (const [search, want] of [['상황 해결', [6]], ['ㅅㅎ 해결', [6]], ['상황  해결', [7]]]) {
        const rows = await model.getWithFilters({ search, view: 'list' });
        assert.deepEqual(rows.map(row => row.id), want, search);
        assert.equal(await model.getCountWithFilters({ search }), want.length, search);
    }
});

test('이전 HTML의 속성과 숨은 내용은 제외하고 문단과 인라인 태그는 화면의 문구로 검색한다', async t => {
    const { model, insert } = fixture(t, true);
    const html = '<p class="hidden-class">상<strong>황</strong></p><p>해결 &amp; 확인</p>' +
        '<!-- 비고 --><script>내부코드</script><style>스타일</style>';
    insert.run(6, '구형 글', null, '원문', null, null, html, 1);
    for (const [search, count] of [['상황 해결', 1], ['해결 & 확인', 1], ['hidden-class', 0],
        ['비고', 0], ['내부코드', 0], ['스타일', 0], ['원문', 0]]) {
        assert.equal((await model.getWithFilters({ search })).length, count, search);
        assert.equal(await model.getCountWithFilters({ search }), count, search);
    }
});

test('프로젝트 검색용 응답은 설명이 있는 항목의 본문도 읽되 갤러리와 편집 JSON을 제외한다', async t => {
    const { model, operations } = fixture(t, false);
    const rows = await model.getWithFilters({ view: 'search' });
    assert.match(rows.find(r => r.id === 5).content, /기록전용어/);
    assert.equal(await model.getCountWithFilters({ search: '기록전용어' }), 1);
    const item = rows.find(r => r.id === 1);
    assert.equal(item.content_text, '표시본문');
    assert.equal(item.content_json, undefined);
    assert.equal(operations.some(op => op.sql.includes('from project_images')), false);
});
