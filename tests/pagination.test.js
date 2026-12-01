const test = require('node:test');
const assert = require('node:assert/strict');

const { parsePagination } = require('../utils/pagination');
const { requestJson } = require('./helpers/http-route-server');
const { loadPublicRoute } = require('./helpers/public-route-loader');

test('parsePagination clamps invalid and out-of-range values', () => {
    assert.deepEqual(parsePagination({ limit: '-1', page: '0' }), {
        limit: 1,
        page: 1,
        offset: 0
    });

    assert.deepEqual(parsePagination({ limit: '500', page: '10001' }, { maxLimit: 100, maxPage: 10000 }), {
        limit: 100,
        page: 10000,
        offset: 999900
    });
});

test('parsePagination supports array query values and fallback defaults', () => {
    assert.deepEqual(parsePagination({ limit: ['30'], page: ['3'] }), {
        limit: 30,
        page: 3,
        offset: 60
    });

    assert.deepEqual(parsePagination({ limit: 'abc', page: 'xyz' }, { defaultLimit: 25 }), {
        limit: 25,
        page: 1,
        offset: 0
    });
});

test('parsePagination rejects partially numeric values', () => {
    assert.deepEqual(parsePagination({ limit: '20abc', page: '3xyz' }, { defaultLimit: 25 }), {
        limit: 25,
        page: 1,
        offset: 0
    });

    assert.deepEqual(parsePagination({ limit: '1.5', page: '2.5' }, { defaultLimit: 25 }), {
        limit: 25,
        page: 1,
        offset: 0
    });
});

for (const [path, model] of [['/projects', 'Projects'], ['/posts', 'BlogPosts'], ['/posts/tag/react', 'BlogPosts']]) {
    test(`${path} serializes MySQL COUNT strings as numeric pagination totals`, async () => {
        const router = loadPublicRoute({
            [model]: {
                getWithFilters: async () => [{ id: 51 }],
                getCountWithFilters: async () => '51'
            }
        });

        const { status, body } = await requestJson(router, `${path}?page=2&limit=50`);

        assert.equal(status, 200);
        assert.deepEqual(body.pagination, { page: 2, limit: 50, total: 51, totalPages: 2 });
    });
}
