const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelFixture, hasOperation } = require('./helpers/content-model-fixture');

test('필수 항목만으로 글을 생성할 때 DB에 undefined를 전달하지 않는다', async () => {
    const fixture = createModelFixture(['models', 'blog-posts.ts']);
    const postId = await fixture.model._create({ title: '제목', content: '본문' });
    const insert = fixture.operations.find(operation => operation.sql.startsWith('insert into blog_posts'));

    assert.equal(postId, 101);
    assert.equal(insert.params.includes(undefined), false);
    assert.deepEqual(insert.params.slice(3, 11), [null, '본문', null, null, null, null, false, false]);
    assert.deepEqual(insert.params.slice(12), [null, null, null, null, 0, 'auto']);
});

test('새 글과 초안 공개는 같은 한국 시각을 저장하고 공개 글을 다시 저장하면 발행일을 보존한다', async t => {
    const fixture = createModelFixture(['models', 'blog-posts.ts']);
    t.mock.method(Date, 'now', () => Date.UTC(2026, 10, 14, 15, 0, 1));
    await fixture.model._create({ title: '자정 직후', content: '본문', is_published: true });
    await fixture.model._update(10, { content: '수정 본문', is_published: true });
    const insert = fixture.operations.find(operation => operation.sql.startsWith('insert into blog_posts'));
    const update = fixture.operations.find(operation => operation.sql.startsWith('update blog_posts set'));

    assert.equal(insert.params[15], '2026-11-15 00:00:01');
    assert.match(update.sql, /published_at = coalesce\(published_at, \?\)/);
    assert.equal(update.params.at(-2), '2026-11-15 00:00:01');
});

test('비공개 전환 시 발행일을 비우고 일반 수정은 발행일을 건드리지 않는다', async () => {
    const fixture = createModelFixture(['models', 'blog-posts.ts']);
    await fixture.model._update(10, { is_published: false });
    await fixture.model._update(10, { content: '본문만 수정' });
    const updates = fixture.operations.filter(operation => operation.sql.startsWith('update blog_posts set'));

    assert.match(updates[0].sql, /published_at = null/);
    assert.doesNotMatch(updates[1].sql, /published_at/);
});

test('BlogPosts._create writes the post and tags inside one transaction connection', async () => {
    const fixture = createModelFixture(['models', 'blog-posts.ts']);

    const postId = await fixture.model._create({
        title: '테스트 글',
        content: 'Node.js transaction test content',
        is_published: true,
        tags: ['Node.js', 'Backend']
    });

    assert.equal(postId, 101);
    assert.equal(fixture.transactionCount, 1);
    assert.equal(hasOperation(fixture.operations, 'insert into blog_posts'), true);
    assert.equal(hasOperation(fixture.operations, "delete from tag_usage where content_type = 'blog_post'"), true);
    assert.equal(hasOperation(fixture.operations, 'insert into tags'), true);
    assert.equal(hasOperation(fixture.operations, "insert ignore into tag_usage"), true);
    assert.equal(fixture.operations.some((operation) => operation.sql.startsWith('pool:')), false);
});

test('BlogPosts._delete removes post tag usage and recalculates tag counts in one transaction', async () => {
    const fixture = createModelFixture(['models', 'blog-posts.ts']);

    await fixture.model._delete(10);

    assert.equal(fixture.transactionCount, 1);
    assert.equal(hasOperation(fixture.operations, "delete from tag_usage where content_type = 'blog_post'"), true);
    assert.equal(hasOperation(fixture.operations, 'delete from blog_posts where id = ?'), true);
    assert.equal(hasOperation(fixture.operations, 'update tags t left join'), true);
});

test('BlogPosts._update can explicitly clear nullable fields and tags', async () => {
    const fixture = createModelFixture(['models', 'blog-posts.ts']);

    await fixture.model._update(10, {
        featured_image: null,
        meta_description: null,
        tags: []
    });

    const updateQuery = fixture.operations.find((operation) => operation.sql.startsWith('update blog_posts set'));
    assert.ok(updateQuery);
    assert.equal(updateQuery.sql.includes('featured_image = ?'), true);
    assert.equal(updateQuery.sql.includes('meta_description = ?'), true);
    assert.deepEqual(updateQuery.params, [null, null, 10]);
    assert.equal(hasOperation(fixture.operations, "delete from tag_usage where content_type = 'blog_post'"), true);
});

test('BlogPosts.getWithFilters normalizes array query values', async () => {
    const fixture = createModelFixture(['models', 'blog-posts.ts']);

    await fixture.model.getWithFilters({
        order: ['asc', 'desc'],
        sort: ['title'],
        search: ['node'],
        tags: 'backend',
        featured: ['true']
    });

    const listQuery = fixture.operations.find((operation) => operation.sql.startsWith('pool:select bp.*'));
    assert.ok(listQuery);
    assert.equal(listQuery.sql.includes('order by bp.is_featured desc, bp.title asc'), true);
    assert.deepEqual(listQuery.params, [1, 'backend', ...Array(5).fill('%node%'), 10, 0]);
});
test('글 업데이트 응답용 조회 실패는 쓰기와 같은 트랜잭션에서 발생한다', async () => {
    const fixture = createModelFixture(['models', 'blog-posts.ts'], { execute: async sql => {
        if (sql.includes('SELECT * FROM blog_posts WHERE id')) throw new Error('response read failed');
        return { affectedRows: 1 };
    } });
    await assert.rejects(fixture.model.update(10, { title: '수정' }), /response read failed/);
    assert.equal(fixture.operations.some(({ sql }) => sql.startsWith('select * from blog_posts where id')), true);
    assert.equal(fixture.operations.some(({ sql }) => sql.startsWith('pool-single:select * from blog_posts')), false);
});

test('글 생성과 본문 수정에 같은 읽기 속도와 최소 시간을 적용한다', async () => {
    const fixture = createModelFixture(['models', 'blog-posts.ts'], {
        execute: async sql => {
            if (sql.includes('site_settings')) return [{ setting_type: 'json', setting_value: '{"wordsPerMinute":100,"minReadingTime":2}' }];
            if (sql.includes('INSERT INTO blog_posts')) return { insertId: 101 };
            return [];
        }
    });
    await fixture.model._create({ title: '짧은 글', content: '본문' });
    await fixture.model._update(101, { content_text: '본문 '.repeat(201) });
    const insert = fixture.operations.find(op => op.sql.startsWith('insert into blog_posts'));
    assert.equal(insert.params[11], 2);
    const update = fixture.operations.find(op => op.sql.startsWith('update blog_posts'));
    assert.match(update.sql, /reading_time = \?/);
    assert.ok(update.params.includes(3));
});
