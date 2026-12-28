const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelFixture, hasOperation } = require('./helpers/content-model-fixture');

test('진행 여부와 상태 중 하나만 입력해도 생성과 수정이 같은 값을 저장한다', async () => {
    for (const [data, status, ongoing] of [
        [{ is_ongoing: true }, 'in_progress', true],
        [{ status: 'in_progress' }, 'in_progress', true],
        [{ status: 'planned' }, 'planned', false],
        [{ status: 'completed' }, 'completed', false]
    ]) {
        const { model, operations } = createModelFixture(['models', 'projects.ts']);
        await model.create({ title: '프로젝트', ...data });
        const insert = operations.find(o => o.sql.startsWith('insert into projects'));
        assert.deepEqual(insert.params.slice(16, 18), [ongoing, status]);
        await model.update(1, data);
        const update = operations.find(o => o.sql.startsWith('update projects set'));
        assert.deepEqual(update.params, [ongoing, status, 1]);
    }
});

test('프로젝트 목록과 개수 검색에 기본 설명, 연결된 스킬과 프로젝트 태그를 포함한다', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);
    await fixture.model.getWithFilters({ search: '설명 검색' });
    await fixture.model.getCountWithFilters({ search: '설명 검색' });
    const queries = fixture.operations.filter(operation => operation.sql.startsWith('pool'));

    assert.equal(queries.length, 2);
    for (const query of queries) {
        assert.match(query.sql, /p\.description like \?/);
        assert.match(query.sql, /s\.name like \?/);
        assert.match(query.sql, /tu\.content_type = 'project'.*t\.name like \?/);
        assert.equal(query.params.filter(value => value === '%설명 검색%').length, 10);
        assert.equal((query.sql.match(/\?/g) || []).length, query.params.length);
    }
});

test('Projects.create writes the project and tags inside one transaction connection', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    const projectId = await fixture.model.create({
        title: 'Portfolio API',
        description: '관리자 API',
        content: 'Project content',
        tags: ['Node.js', 'MySQL']
    });

    assert.equal(projectId, 201);
    assert.equal(fixture.transactionCount, 1);
    assert.equal(hasOperation(fixture.operations, 'insert into projects'), true);
    assert.equal(hasOperation(fixture.operations, "delete from tag_usage where content_type = 'project'"), true);
    assert.equal(hasOperation(fixture.operations, 'insert into tags'), true);
    assert.equal(hasOperation(fixture.operations, "insert ignore into tag_usage"), true);
    assert.equal(fixture.operations.some((operation) => operation.sql.startsWith('pool:')), false);
});

test('Projects.create stores block content fields', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    await fixture.model.create({
        title: 'Block Project',
        description: '블록 프로젝트',
        content: '# Legacy',
        content_json: [{ type: 'paragraph', content: '블록 내용' }],
        content_html: '<p>블록 내용</p>',
        content_text: '블록 내용'
    });

    const insertQuery = fixture.operations.find((operation) => operation.sql.includes('insert into projects'));
    assert.ok(insertQuery);
    assert.equal(insertQuery.sql.includes('content_json'), true);
    assert.equal(insertQuery.sql.includes('content_html'), true);
    assert.equal(insertQuery.sql.includes('content_text'), true);
    assert.equal(insertQuery.params[5], JSON.stringify([{ type: 'paragraph', content: '블록 내용' }]));
    assert.equal(insertQuery.params[6], '<p>블록 내용</p>');
    assert.equal(insertQuery.params[7], '블록 내용');
});

test('Projects.getAll binds pagination values instead of interpolating them', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    await fixture.model.getAll(25, 50);

    const listQuery = fixture.operations.find((operation) => operation.sql.startsWith('pool:select p.*'));
    assert.ok(listQuery);
    assert.equal(listQuery.sql.includes('limit ? offset ?'), true);
    assert.deepEqual(listQuery.params, [25, 50]);
});

test('Projects.getFeatured binds pagination values', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    await fixture.model.getFeatured(12, 24);

    const listQuery = fixture.operations.find((operation) => operation.sql.startsWith('pool:select p.*'));
    assert.ok(listQuery);
    assert.equal(listQuery.sql.includes('where p.is_featured = 1 and p.is_published = 1'), true);
    assert.equal(listQuery.sql.includes('limit ? offset ?'), true);
    assert.deepEqual(listQuery.params, [12, 24]);
});

test('Projects.getWithFilters normalizes array query values', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    await fixture.model.getWithFilters({
        order: ['desc', 'asc'],
        sort: ['title'],
        search: ['portfolio'],
        tags: 'backend',
        skills: ['Node.js'],
        featured: ['false']
    });

    const listQuery = fixture.operations.find((operation) => operation.sql.startsWith('pool:select p.*'));
    assert.ok(listQuery);
    assert.equal(listQuery.sql.includes('order by p.is_featured desc, p.title desc'), true);
    assert.deepEqual(listQuery.params, [0, 'backend', 'Node.js', ...Array(10).fill('%portfolio%'), 10, 0]);
});

test('Projects.update can explicitly clear demo_url through project_url', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    await fixture.model.update(20, { project_url: '' });

    const updateQuery = fixture.operations.find((operation) => operation.sql.startsWith('update projects set'));
    assert.ok(updateQuery);
    assert.equal(updateQuery.sql.includes('demo_url = ?'), true);
    assert.deepEqual(updateQuery.params, [null, 20]);
});

test('Projects.update can store block content fields', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    await fixture.model.update(20, {
        content_json: [{ type: 'paragraph', content: '수정 내용' }],
        content_html: '<p>수정 내용</p>',
        content_text: '수정 내용'
    });

    const updateQuery = fixture.operations.find((operation) => operation.sql.startsWith('update projects set'));
    assert.ok(updateQuery);
    assert.equal(updateQuery.sql.includes('content_json = ?'), true);
    assert.equal(updateQuery.sql.includes('content_html = ?'), true);
    assert.equal(updateQuery.sql.includes('content_text = ?'), true);
    assert.deepEqual(updateQuery.params, [
        JSON.stringify([{ type: 'paragraph', content: '수정 내용' }]),
        '<p>수정 내용</p>',
        '수정 내용',
        20
    ]);
});

test('Projects.update normalizes string tags and can clear all tags', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    await fixture.model.update(20, { tags: 'backend, node' });

    assert.equal(hasOperation(fixture.operations, "delete from tag_usage where content_type = 'project'"), true);
    const tagSelects = fixture.operations.filter((operation) => operation.sql.includes('select id from tags where name = ?'));
    assert.deepEqual(tagSelects.map((operation) => operation.params), [['backend'], ['node']]);

    fixture.operations.length = 0;
    await fixture.model.update(20, { tags: null });

    assert.equal(hasOperation(fixture.operations, "delete from tag_usage where content_type = 'project'"), true);
    assert.equal(hasOperation(fixture.operations, 'insert ignore into tag_usage'), false);
});

test('Projects.delete removes child rows and recalculates tag counts in one transaction', async () => {
    const fixture = createModelFixture(['models', 'projects.ts']);

    await fixture.model.delete(20);

    assert.equal(fixture.transactionCount, 1);
    assert.equal(hasOperation(fixture.operations, 'delete from project_skills where project_id = ?'), true);
    assert.equal(hasOperation(fixture.operations, 'delete from project_images where project_id = ?'), true);
    assert.equal(hasOperation(fixture.operations, "delete from tag_usage where content_type = 'project'"), true);
    assert.equal(hasOperation(fixture.operations, 'delete from projects where id = ?'), true);
    assert.equal(hasOperation(fixture.operations, 'update tags t left join'), true);
});
test('프로젝트 업데이트 응답용 조회 실패는 쓰기와 같은 트랜잭션에서 발생한다', async () => {
    const fixture = createModelFixture(['models', 'projects.ts'], { execute: async sql => {
        if (/select \* from projects where id/i.test(sql.replace(/\s+/g, ' '))) throw new Error('response read failed');
        return { affectedRows: 1 };
    } });
    await assert.rejects(fixture.model.update(20, { title: '수정' }), /response read failed/);
    assert.equal(fixture.operations.some(({ sql }) => sql.startsWith('select * from projects where id')), true);
    assert.equal(fixture.operations.some(({ sql }) => sql.startsWith('pool-single:select * from projects')), false);
});
