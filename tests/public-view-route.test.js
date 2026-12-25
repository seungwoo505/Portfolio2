const test = require('node:test');
const assert = require('node:assert/strict');
const {
    readJsonResponse,
    requestJson,
    startRouterServer,
    waitFor
} = require('./helpers/http-route-server');
const { createCacheStub } = require('./helpers/cache-stub');
const { loadPublicRoute } = require('./helpers/public-route-loader');

test('public project view increments only once for repeated client requests', async () => {
    const increments = [];
    let views = 30;
    const CacheUtils = createCacheStub();
    const router = loadPublicRoute({
        CacheUtils,
        Projects: {
            getBySlug: async () => ({ id: 10, is_published: 1, view_count: 20 }),
            getPublishedViewTarget: async () => ({ id: 10, view_count: views }),
            incrementView: async (id) => {
                increments.push(id);
                views += 2;
                return true;
            }
        }
    });

    const first = await requestJson(router, '/projects/project-a/view', { method: 'POST' });
    views += 1;
    const second = await requestJson(router, '/projects/project-a/view', { method: 'POST' });

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(first.body.data, { counted: true, view_count: 32 });
    assert.deepEqual(second.body.data, { counted: false, view_count: 33 });
    assert.equal(second.body.success, true);
    assert.equal(second.body.message, '조회수가 변경되지 않았습니다.');
    assert.deepEqual(increments, [10]);
    assert.deepEqual(CacheUtils.invalidations, [['invalidateView', 'projects', 'project-a']]);
});

test('public project view claims dedupe before increment completes', async () => {
    const increments = [];
    let views = 30;
    const CacheUtils = createCacheStub();
    let resolveIncrement;
    const incrementBlock = new Promise((resolve) => {
        resolveIncrement = resolve;
    });
    const router = loadPublicRoute({
        CacheUtils,
        Projects: {
            getPublishedViewTarget: async () => ({ id: 10, view_count: views }),
            incrementView: async (id) => {
                increments.push(id);
                await incrementBlock;
                views += 1;
                return true;
            }
        }
    });
    const server = await startRouterServer(router);

    try {
        const first = fetch(`${server.baseUrl}/projects/project-a/view`, { method: 'POST' }).then(readJsonResponse);
        await waitFor(() => increments.length === 1);
        const response = await fetch(`${server.baseUrl}/projects/project-a/view`, { method: 'POST' });
        const second = await readJsonResponse(response);

        assert.equal(response.headers.get('Cache-Control'), 'no-store');
        assert.equal(second.status, 200);
        assert.deepEqual(second.body.data, { counted: false, view_count: 30 });
        assert.equal(increments.length, 1);

        resolveIncrement();
        const firstResult = await first;

        assert.equal(firstResult.status, 200);
        assert.deepEqual(firstResult.body.data, { counted: true, view_count: 31 });
        assert.deepEqual(increments, [10]);
    } finally {
        resolveIncrement?.();
        await server.close();
    }
});

test('public post view increments only once for repeated client requests', async () => {
    const increments = [];
    let views = 30;
    const CacheUtils = createCacheStub();
    const router = loadPublicRoute({
        CacheUtils,
        BlogPosts: {
            getBySlug: async () => ({ id: 20, view_count: 20 }),
            getPublishedViewTarget: async () => ({ id: 20, view_count: views }),
            incrementView: async (id) => {
                increments.push(id);
                views += 2;
                return true;
            }
        }
    });

    const first = await requestJson(router, '/posts/post-a/view', { method: 'POST' });
    views += 1;
    const second = await requestJson(router, '/posts/post-a/view', { method: 'POST' });

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.deepEqual(first.body.data, { counted: true, view_count: 32 });
    assert.deepEqual(second.body.data, { counted: false, view_count: 33 });
    assert.equal(second.body.success, true);
    assert.equal(second.body.message, '조회수가 변경되지 않았습니다.');
    assert.deepEqual(increments, [20]);
    assert.deepEqual(CacheUtils.invalidations, [
        ['invalidateView', 'blog', 'post-a']
    ]);
});

test('public post view claims dedupe before increment completes', async () => {
    const increments = [];
    let views = 30;
    const CacheUtils = createCacheStub();
    let resolveIncrement;
    const incrementBlock = new Promise((resolve) => {
        resolveIncrement = resolve;
    });
    const router = loadPublicRoute({
        CacheUtils,
        BlogPosts: {
            getPublishedViewTarget: async () => ({ id: 20, view_count: views }),
            incrementView: async (id) => {
                increments.push(id);
                await incrementBlock;
                views += 1;
                return true;
            }
        }
    });
    const server = await startRouterServer(router);

    try {
        const first = fetch(`${server.baseUrl}/posts/post-a/view`, { method: 'POST' }).then(readJsonResponse);
        await waitFor(() => increments.length === 1);
        const response = await fetch(`${server.baseUrl}/posts/post-a/view`, { method: 'POST' });
        const second = await readJsonResponse(response);

        assert.equal(response.headers.get('Cache-Control'), 'no-store');
        assert.equal(second.status, 200);
        assert.deepEqual(second.body.data, { counted: false, view_count: 30 });
        assert.equal(increments.length, 1);

        resolveIncrement();
        const firstResult = await first;

        assert.equal(firstResult.status, 200);
        assert.deepEqual(firstResult.body.data, { counted: true, view_count: 31 });
        assert.deepEqual(increments, [20]);
    } finally {
        resolveIncrement?.();
        await server.close();
    }
});

test('public post view can retry a failed write or a write that changed no rows', async () => {
    const CacheUtils = createCacheStub();
    let attempts = 0;
    let row = { id: 20, view_count: 8 };
    const router = loadPublicRoute({
        CacheUtils,
        BlogPosts: {
            getPublishedViewTarget: async () => row,
            incrementView: async () => {
                attempts += 1;
                if (attempts === 1) throw new Error('database unavailable');
                if (attempts === 2) {
                    row = null;
                    return false;
                }
                row.view_count += 1;
                return true;
            }
        }
    });

    const submit = () => requestJson(router, '/posts/post-a/view', { method: 'POST' });
    const failure = await submit();
    assert.equal(failure.status, 500);
    assert.equal(failure.body.success, false);
    assert.deepEqual((await submit()).body.data, { counted: false, view_count: null });
    assert.deepEqual(CacheUtils.invalidations, []);
    row = { id: 20, view_count: 8 };
    assert.deepEqual((await submit()).body.data, { counted: true, view_count: 9 });
    assert.deepEqual((await submit()).body.data, { counted: false, view_count: 9 });
    assert.deepEqual(CacheUtils.invalidations, [['invalidateView', 'blog', 'post-a']]);
    assert.equal(attempts, 3);
});

test('public project view stays counted if cache invalidation fails after the write', async () => {
    const CacheUtils = createCacheStub();
    CacheUtils.delPattern = () => { throw new Error('cache unavailable'); };
    let views = 0;
    const router = loadPublicRoute({
        CacheUtils,
        Projects: {
            getPublishedViewTarget: async () => ({ id: 10, view_count: views }),
            incrementView: async () => { views += 1; return true; }
        }
    });
    const submit = () => requestJson(router, '/projects/project-a/view', { method: 'POST' });

    assert.deepEqual((await submit()).body.data, { counted: true, view_count: 1 });
    assert.deepEqual((await submit()).body.data, { counted: false, view_count: 1 });
    assert.equal(views, 1);
});

test('public project view stays counted if the database snapshot fails after the write', async () => {
    let views = 0;
    let failNextRead = false;
    const router = loadPublicRoute({
        Projects: {
            getPublishedViewTarget: async () => {
                if (failNextRead) {
                    failNextRead = false;
                    throw new Error('database read unavailable');
                }
                return { id: 10, view_count: views };
            },
            incrementView: async () => {
                views += 1;
                failNextRead = true;
                return true;
            }
        }
    });
    const submit = () => requestJson(router, '/projects/project-a/view', { method: 'POST' });

    assert.deepEqual((await submit()).body.data, { counted: true, view_count: null });
    assert.deepEqual((await submit()).body.data, { counted: false, view_count: 1 });
    assert.equal(views, 1);
});

test('같은 콘텐츠의 다른 표기 요청은 DB의 대표 주소로 중복을 제거하고 한 번만 갱신한다', async () => {
    const CacheUtils = createCacheStub();
    let views = 12;
    const router = loadPublicRoute({
        CacheUtils,
        BlogPosts: {
            getPublishedViewTarget: async () => ({ id: 20, slug: 'post-a', view_count: views }),
            incrementView: async () => { views++; return true; }
        }
    });
    for (const slug of ['post-a%20', 'post-a']) {
        const { status } = await requestJson(router, '/posts/' + slug + '/view', { method: 'POST' });
        assert.equal(status, 200);
    }
    assert.equal(views, 13);
    assert.deepEqual(CacheUtils.invalidations, [['invalidateView', 'blog', 'post-a']]);
});
