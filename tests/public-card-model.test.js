const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelFixture } = require('./helpers/content-model-fixture');
const { buildPostFilters, buildProjectFilters } = require('../routes/public/common/filters');

for (const [file, build, sort, alias, table, threshold] of [
    ['blog-posts.ts', buildPostFilters, 'published_at', 'bp', 'blog_posts', 3000],
    ['projects.ts', buildProjectFilters, 'created_at', 'p', 'projects', 1000]
]) {
    const date = alias === 'bp' ? 'bp.public_sort_time' : 'p.created_at';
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
        assert.ok(clause.startsWith(date + ' desc'));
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

    test(file + ' 카드와 본문은 지정한 정렬 방향을 사용하고 생략 시 기존 화면 순서를 유지한다', async () => {
        const { model, operations } = createModelFixture(['models', file], { execute: async () => [] });
        for (const projection of ['cards', 'body']) {
            for (const [order, expected] of [['asc', 'asc'], ['DESC', 'desc'], [undefined, 'desc']]) {
                await model.getWithFilters(build({ projection, sort, order }));
                const { sql } = operations.at(-1);
                assert.ok(sql.endsWith('order by ' + date + ' ' + expected + ', ' + alias + '.is_featured desc, ' + alias + '.id desc limit ? offset ?'));
                await model.getWithFilters(build({ projection, sort: 'view_count', order }));
                assert.ok(operations.at(-1).sql.includes('order by coalesce(' + alias + '.view_count, 0) ' + expected + ', ' + alias + '.is_featured desc'));
            }
        }
    });

    test(file + ' 한국어 제목 역순도 페이지를 자르기 전에 적용하고 동점의 대표·날짜·ID 순서를 유지한다', async () => {
        const { readPage } = require('../models/card-page');
        const titles = [{ id: 5, title: '가' }, { id: 3, title: '하' }, { id: 7, title: '하' }, { id: 1, title: '다' }];
        for (const [direction, expected] of [['desc', [7, 1]], ['asc', [1, 3]], [undefined, [1, 3]]]) {
            const filters = build({ projection: 'cards', sort: 'title', order: direction });
            let calls = 0;
            const rows = await readPage(async (_, params) => {
                if (!calls++) return [...titles];
                return titles.filter(item => params.includes(item.id)).reverse();
            }, '*', 'FROM data ' + alias + ' WHERE active = 1', [], '', { ...filters, limit: 2, offset: 1 }, alias);
            assert.deepEqual(rows.map(row => row.id), expected);
        }
    });

    test(file + ' 깊은 최신순 카드는 공개 ID에 페이지를 적용한 뒤 해당 행만 같은 순서로 읽는다', async () => {
        const { model, operations } = createModelFixture(['models', file], { execute: async () => [] });
        const options = { view: 'list', projection: 'cards', limit: '6', page: '2001' };
        await model.getWithFilters(build(options));
        const [first] = operations;
        assert.deepEqual(first.params, [6, 12000]);
        assert.ok(first.sql.includes('from (select ' + alias + '.id from ' + table + ' ' + alias + ' where ' + alias + '.is_published ='));
        assert.ok(first.sql.includes('limit ? offset ?)'));
        const [outer, inner, final] = first.sql.split('order by ');
        assert.ok(outer.includes(alias + '.title'));
        assert.equal(inner.split(' limit')[0], final);
        const boundary = { ...options, limit: '1', page: String(threshold + 1) };
        await model.getWithFilters(build(boundary));
        assert.ok(operations.at(-1).sql.includes('as page_ids'));
        for (const change of [{ page: '1' }, { limit: '1', page: String(threshold) }, { featured: 'false' },
            { search: '테스트' }, { sort: 'view_count' }, { order: 'asc' }, { projection: 'body' }]) {
            await model.getWithFilters(build({ ...options, ...change }));
            assert.ok(operations.at(-1).sql.endsWith('limit ? offset ?'));
        }
    });
}
