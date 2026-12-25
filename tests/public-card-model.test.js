const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelFixture } = require('./helpers/content-model-fixture');
const { buildPostFilters, buildProjectFilters } = require('../routes/public/common/filters');

for (const [file, build, sort, alias] of [
    ['blog-posts.ts', buildPostFilters, 'published_at', 'bp'],
    ['projects.ts', buildProjectFilters, 'created_at', 'p']
]) {
    test(file + ' 화면용 날짜 정렬은 51번째 항목도 대표 여부와 무관하게 날짜를 먼저 비교한다', async () => {
        const { model, operations } = createModelFixture(['models', file], { execute: async () => [] });
        const filters = build({ view: 'list', projection: 'cards', sort, order: 'desc', page: '2', limit: '50' });
        assert.equal(filters.projection, 'cards');
        await model.getWithFilters(filters);
        const { sql, params } = operations[0];
        assert.deepEqual(params, [50, 50]);
        assert.ok(sql.includes('where ' + alias + '.is_published ='));
        assert.doesNotMatch(sql, /select (bp|p)\.\*|content_json/);
        const clause = sql.split('order by ')[1];
        if (alias === 'bp') assert.ok(clause.startsWith('bp.public_sort_time desc'));
        else assert.ok(clause.startsWith('p.created_at desc'));
        assert.ok(clause.endsWith(alias + '.is_featured desc, ' + alias + '.id desc limit ? offset ?'));
    });

    test(file + ' 검색용 본문과 홈은 필요한 열만 읽고 기존 목록은 대표 우선 순서를 보존한다', async () => {
        const { model, operations } = createModelFixture(['models', file], { execute: async () => [] });
        for (const projection of ['body', 'home', undefined]) {
            await model.getWithFilters(build({ view: 'list', projection, sort, order: 'desc' }));
        }
        const [body, home, old] = operations;
        assert.match(body.sql, /content_text/);
        assert.doesNotMatch(body.sql, /\.title|\.slug|content_json/);
        assert.doesNotMatch(home.sql, /content_json|meta_keywords/);
        assert.match(old.sql, /order by (p|bp)\.is_featured desc,/);
    });

    test(file + ' 화면 필터는 쉼표가 포함된 값과 리터럴을 보존하고 잘못된 필터를 거부한다', async () => {
        const values = ['Node.js, TS', 'C++', '_100%'];
        const filters = build({ view: 'list', projection: 'cards', filter: JSON.stringify(values) });
        const { model, operations } = createModelFixture(['models', file], {
            execute: async sql => /count\(/i.test(sql) ? [{ total: 0 }] : []
        });
        await model.getWithFilters(filters);
        await model.getCountWithFilters(filters);
        for (const { sql, params } of operations) {
            for (const value of values) assert.ok(params.includes(value));
            assert.equal(sql.includes('100%'), false);
        }
        for (const filter of ['bad', '{}', '[3]', ['a', 'b']]) {
            assert.ok(build({ projection: 'cards', filter }).error);
        }
    });
}
