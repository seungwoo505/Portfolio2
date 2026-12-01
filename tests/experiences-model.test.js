const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelFixture } = require('./helpers/content-model-fixture');

test('Experiences.update can explicitly clear nullable fields', async () => {
    const fixture = createModelFixture(['models', 'experiences.ts']);

    await fixture.model.update(7, {
        location: null,
        description: '',
        end_date: null,
        is_current: false
    });

    assert.equal(fixture.transactionCount, 1);
    const updateExperience = fixture.operations.find((operation) => operation.sql.startsWith('update experiences'));
    assert.ok(updateExperience);
    assert.equal(updateExperience.sql.includes('coalesce'), false);
    assert.equal(updateExperience.sql.includes('location = ?'), true);
    assert.equal(updateExperience.sql.includes('description = ?'), true);
    assert.equal(updateExperience.sql.includes('end_date = ?'), true);
    assert.equal(updateExperience.sql.includes('is_current = ?'), true);
    assert.deepEqual(updateExperience.params, [null, null, null, false, 7]);
});

test('경력 생성은 성과 배열을 JSON으로 저장하고 생략된 성과는 NULL로 저장한다', async () => {
    const fixture = createModelFixture(['models', 'experiences.ts'], {
        execute: async () => ({ insertId: 7 })
    });

    await fixture.model.create({ type: 'work', title: '경력', achievements: ['한글, 따옴표 "', '두 번째'] });
    await fixture.model.create({ type: 'work', title: '다른 경력' });

    assert.match(fixture.operations[0].sql, /insert into experiences \([^)]*\bachievements\b[^)]*\)/);
    assert.equal(fixture.operations[0].params.at(-1), '["한글, 따옴표 \\\"","두 번째"]');
    assert.equal(fixture.operations[1].params.at(-1), null);
});

test('경력 수정은 성과 필드 생략 시 보존하고 배열을 지정하면 교체한다', async () => {
    const fixture = createModelFixture(['models', 'experiences.ts']);

    await fixture.model.update(7, { title: '제목 변경' });
    await fixture.model.update(7, { achievements: ['새 성과'] });
    await fixture.model.update(7, { achievements: [] });

    assert.equal(fixture.transactionCount, 3);
    const updates = fixture.operations.filter((operation) => operation.sql.startsWith('update experiences'));
    assert.equal(updates.length, 3);
    assert.doesNotMatch(updates[0].sql, /achievements/);
    assert.match(updates[1].sql, /achievements = \?/);
    assert.deepEqual(updates[1].params, ['["새 성과"]', 7]);
    assert.match(updates[2].sql, /achievements = \?/);
    assert.deepEqual(updates[2].params, ['[]', 7]);
});

test('경력 목록, 상세 및 타임라인은 DB 성과와 기관명을 관리자 필드로 복원한다', async () => {
    const rows = [
        { id: 7, company_or_institution: '기존 기관', achievements: '["첫째","둘째"]' },
        { id: 8, company_or_institution: null, achievements: null },
        { id: 9, company_or_institution: null, achievements: ['이미 파싱된 성과'] }
    ];
    const fixture = createModelFixture(['models', 'experiences.ts'], { execute: async () => rows });

    const results = await Promise.all([
        fixture.model.getAll(), fixture.model.getByType('work'), fixture.model.getCurrent(), fixture.model.getTimeline()
    ]);
    for (const result of results) {
        assert.equal(result[0].company, '기존 기관');
        assert.deepEqual(result.map((row) => row.achievements), [['첫째', '둘째'], [], ['이미 파싱된 성과']]);
    }
    assert.deepEqual((await fixture.model.getById(7)).achievements, ['첫째', '둘째']);
});
