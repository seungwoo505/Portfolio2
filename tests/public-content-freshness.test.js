const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPublicRoute } = require('./helpers/public-route-loader');
const { createCacheStub } = require('./helpers/cache-stub');
const { startRouterServer } = require('./helpers/http-route-server');

test('공개 목록과 프로젝트 상세는 다른 프로세스에서 변경된 공개 상태를 확인한다', async () => {
    const entry = { id: 1, slug: 'portfolio-item', is_published: 1 };
    let published = true;
    const model = {
        getWithFilters: async () => published ? [entry] : [],
        getCountWithFilters: async () => published ? 1 : 0,
        getBySlug: async () => ({ ...entry, is_published: Number(published) })
    };
    const cached = new Map();
    const CacheUtils = {
        ...createCacheStub(),
        async cacheApiResponse(key, loader) {
            if (!cached.has(key)) cached.set(key, await loader());
            return cached.get(key);
        }
    };
    const router = loadPublicRoute({ Projects: model, BlogPosts: model, CacheUtils });
    const server = await startRouterServer(router);
    const lists = ['/projects', '/posts', '/posts/tag/a-tag'];
    const detail = '/projects/portfolio-item';
    const read = async path => {
        const response = await fetch(server.baseUrl + path);
        return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
    };

    try {
        for (const path of lists) assert.equal((await read(path)).body.pagination.total, 1);
        assert.equal((await read(detail)).status, 200);
        published = false;

        for (const path of lists) {
            const response = await read(path);
            assert.deepEqual(response.body.data, [], path);
            assert.equal(response.body.pagination.total, 0, path);
            assert.equal(response.cache, 'no-store', path);
        }
        const missing = await read(detail);
        assert.equal(missing.status, 404);
        assert.equal(missing.cache, 'no-store');
    } finally {
        await server.close();
    }
});
