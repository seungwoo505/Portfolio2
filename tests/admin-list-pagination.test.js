const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');

const {
    clearRootModules,
    createNoopLogger,
    resolveFromRoot,
    stubRootModule
} = require('./helpers/module-loader');

const stubAdminMiddleware = () => {
    stubRootModule(['middleware', 'auth.ts'], {
        authenticateToken: (req, _res, next) => {
            req.admin = { id: 1, role: 'super_admin' };
            next();
        },
        requirePermission: () => (_req, _res, next) => next(),
        logActivity: () => (_req, _res, next) => next()
    });
};

const adminBlogRouteModules = [
    ['routes', 'admin', 'blog.ts'],
    ['routes', 'admin', 'blog', 'index.ts'],
    ['routes', 'admin', 'blog', 'common.ts'],
    ['routes', 'admin', 'blog', 'collection.ts'],
    ['routes', 'admin', 'blog', 'detail.ts'],
    ['routes', 'admin', 'blog', 'status.ts']
];

const adminProjectRouteModules = [
    ['routes', 'admin', 'projects.ts'],
    ['routes', 'admin', 'projects', 'index.ts'],
    ['routes', 'admin', 'projects', 'common.ts'],
    ['routes', 'admin', 'projects', 'collection.ts'],
    ['routes', 'admin', 'projects', 'detail.ts']
];

test('admin blog list returns a numeric pagination total from a MySQL COUNT string', async () => {
    clearRootModules([
        ...adminBlogRouteModules,
        ['routes', 'admin', 'common.ts'],
        ['models', 'blog-posts.ts'],
        ['utils', 'cache.ts'],
        ['utils', 'pagination.js'],
        ['middleware', 'auth.ts'],
        ['log.ts']
    ]);

    const countFilters = [];
    stubRootModule(['routes', 'admin', 'common.ts'], {
        logger: createNoopLogger(),
        buildErrorLog: (error) => ({ error: error.message })
    });
    stubRootModule(['models', 'blog-posts.ts'], {
        getAll: async () => [{ id: 1 }],
        getCountWithFilters: async (filters) => {
            countFilters.push(filters);
            return '42';
        }
    });
    stubRootModule(['utils', 'cache.ts'], { invalidateResources: () => 0 });
    stubAdminMiddleware();

    const router = require(resolveFromRoot(['routes', 'admin', 'blog.ts']));
    const { status, body } = await requestJson(router, '/blog/posts?limit=2&page=3');

    assert.equal(status, 200);
    assert.deepEqual(countFilters, [{ status: 'all', published_only: false }]);
    assert.deepEqual(body.pagination, {
        page: 3,
        limit: 2,
        total: 42,
        totalPages: 21
    });
});

test('admin featured project list returns a numeric pagination total from a MySQL COUNT string', async () => {
    clearRootModules([
        ...adminProjectRouteModules,
        ['routes', 'admin', 'common.ts'],
        ['models', 'projects.ts'],
        ['utils', 'cache.ts'],
        ['utils', 'filter-values.js'],
        ['utils', 'pagination.js'],
        ['middleware', 'auth.ts'],
        ['log.ts']
    ]);

    const featuredCalls = [];
    const countFilters = [];
    stubRootModule(['routes', 'admin', 'common.ts'], {
        logger: createNoopLogger(),
        verboseDebug: () => {},
        buildErrorLog: (error) => ({ error: error.message })
    });
    stubRootModule(['models', 'projects.ts'], {
        getFeatured: async (limit, offset) => {
            featuredCalls.push({ limit, offset });
            return [{ id: 1 }];
        },
        getAll: async () => [],
        getCountWithFilters: async (filters) => {
            countFilters.push(filters);
            return '7';
        }
    });
    stubRootModule(['utils', 'cache.ts'], { invalidateResources: () => 0 });
    stubAdminMiddleware();

    const router = require(resolveFromRoot(['routes', 'admin', 'projects.ts']));
    const { status, body } = await requestJson(router, '/projects?featured=true&limit=2&page=2');

    assert.equal(status, 200);
    assert.deepEqual(featuredCalls, [{ limit: 2, offset: 2 }]);
    assert.deepEqual(countFilters, [{
        featured: true,
        status: 'published',
        published_only: true
    }]);
    assert.deepEqual(body.pagination, {
        page: 2,
        limit: 2,
        total: 7,
        totalPages: 4
    });
});

test('admin contacts keep numeric pagination metadata for an empty collection', async () => {
    const router = loadAdminRoute(['routes', 'admin', 'contacts.ts'], [{
        segments: ['models', 'contact-messages.ts'],
        moduleExports: { getAll: async () => [], countAll: async () => 0 }
    }]);

    const { status, body } = await requestJson(router, '/contacts?limit=2&page=3');

    assert.equal(status, 200);
    assert.deepEqual(body.pagination, { page: 3, limit: 2, total: 0, totalPages: 0 });
});

test('admin logs returns a numeric COUNT total and preserves the pages alias', async () => {
    const router = loadAdminRoute(['routes', 'admin', 'logs.ts'], [{
        segments: ['models', 'activity-logs.ts'],
        moduleExports: { findWithFilters: async () => [{ id: 1 }], countWithFilters: async () => '7' }
    }]);

    const { status, body } = await requestJson(router, '/logs?limit=2&page=2');

    assert.equal(status, 200);
    assert.deepEqual(body.pagination, { page: 2, limit: 2, total: 7, totalPages: 4, pages: 4 });
});

test('admin project list rejects invalid featured filters before model calls', async () => {
    clearRootModules([
        ...adminProjectRouteModules,
        ['routes', 'admin', 'common.ts'],
        ['models', 'projects.ts'],
        ['utils', 'cache.ts'],
        ['utils', 'filter-values.js'],
        ['utils', 'pagination.js'],
        ['middleware', 'auth.ts'],
        ['log.ts']
    ]);

    let getAllCalled = false;
    let getFeaturedCalled = false;
    stubRootModule(['routes', 'admin', 'common.ts'], {
        logger: createNoopLogger(),
        verboseDebug: () => {},
        buildErrorLog: (error) => ({ error: error.message })
    });
    stubRootModule(['models', 'projects.ts'], {
        getFeatured: async () => {
            getFeaturedCalled = true;
            return [];
        },
        getAll: async () => {
            getAllCalled = true;
            return [];
        },
        getCountWithFilters: async () => 0
    });
    stubRootModule(['utils', 'cache.ts'], { invalidateResources: () => 0 });
    stubAdminMiddleware();

    const router = require(resolveFromRoot(['routes', 'admin', 'projects.ts']));
    const { status, body } = await requestJson(router, '/projects?featured=maybe');

    assert.equal(status, 400);
    assert.equal(body.message, 'featured 값은 boolean이어야 합니다.');
    assert.equal(getAllCalled, false);
    assert.equal(getFeaturedCalled, false);
});

test('문의 목록과 읽음 처리의 상태, 숫자와 UTC 기준 시각을 함께 반환한다', async () => {
    const records = [0, 1].map(is_read => ({ id: is_read + 1, is_read, created_at: '2026-12-23 15:05:00' }));
    const router = loadAdminRoute(['routes', 'admin', 'contacts.ts'], [{
        segments: ['models', 'contact-messages.ts'],
        moduleExports: {
            getAll: async () => records, countAll: async () => records.length,
            markAsRead: async () => ({ ...records[0], is_read: 1, read_at: '2026-12-23 15:25:00' })
        }
    }]);
    const { body } = await requestJson(router, '/contacts');
    assert.deepEqual(body.data.map(row => row.status), ['unread', 'read']);
    assert.deepEqual(body.data.map(row => row.is_read), [0, 1]);
    assert.equal(body.data[0].created_at, '2026-12-23T15:05:00Z');
    const read = await requestJson(router, '/contacts/1/read', { method: 'PUT' });
    assert.equal(read.body.data.status, 'read');
    assert.equal(read.body.data.read_at, '2026-12-23T15:25:00Z');
    assert.equal(read.body.data.created_at, body.data[0].created_at);
});

test('로그의 타임스탬프에는 UTC를 표시하고 전체 필터 선택지는 별도로 조회한다', async () => {
    const options = { users: ['테스터'], actions: ['admin_login'], resources: ['auth'] };
    const router = loadAdminRoute(['routes', 'admin', 'logs.ts'], [{
        segments: ['models', 'activity-logs.ts'],
        moduleExports: {
            findWithFilters: async () => [{ id: 1, created_at: '2026-12-23 15:05:00' }],
            countWithFilters: async () => 1, getStats: async () => ({ total: 5 }),
            getFilterOptions: async () => options
        }
    }]);
    const { body } = await requestJson(router, '/logs');
    assert.equal(body.data[0].created_at, '2026-12-23T15:05:00Z');
    const stats = await requestJson(router, '/logs/stats?include_options=true');
    assert.deepEqual(stats.body.data, { total: 5, ...options });
});
