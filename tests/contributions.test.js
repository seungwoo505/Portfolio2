const test = require('node:test');
const assert = require('node:assert/strict');
const { readPayload } = require('../routes/admin/contributions/payload.ts');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');
const { loadPublicRoute } = require('./helpers/public-route-loader');
const { stubRootModule, createNoopLogger } = require('./helpers/module-loader');

const example = {
    repository: 'example/project', title: '파일 닫기 수정', description: '중복된 정리 작업을 제거했습니다.',
    pr_url: 'https://github.com/example/project/pull/1', status: 'open'
};

test('등록할 때 필수 필드와 안전한 링크·상태·길이를 확인하며 일부 수정만 허용한다', () => {
    for (const body of [
        null, [], { ...example, title: ' ' }, { ...example, repository: 'a'.repeat(256) },
        { ...example, description: '가'.repeat(4001) }, { ...example, status: 'draft' },
        { ...example, pr_url: 'http://example.org/pull/1' },
        { ...example, pr_url: 'https://login:pass@example.org/pull/1' },
        { ...example, pr_url: 'https://' }, { ...example, pr_url: 'javascript:alert(1)' },
        { ...example, id: 5 }
    ]) assert.ok(readPayload({ body }).error);
    assert.ok(readPayload({ body: { status: 'closed' } }).error);
    assert.ok(readPayload({ body: {} }, true).error);
    assert.deepEqual(readPayload({ body: { title: ' 새 제목 ' } }, true).data, { title: '새 제목' });
});

test('관리자 변경 후 공개 목록을 갱신하고 같은 PR의 중복 등록을 거부한다', async () => {
    stubRootModule(['log.ts'], createNoopLogger());
    const CacheUtils = require('../utils/cache/index.ts');
    CacheUtils.flush();
    let rows = [{ id: 1, ...example }];
    const Contributions = {
        getAll: async () => rows,
        getShowcase: async () => null,
        getFeatured: async () => rows.slice(0, 3),
        create: async data => {
            if (rows.some(row => row.pr_url === data.pr_url)) {
                throw Object.assign(new Error('duplicate'), { code: 'ER_DUP_ENTRY' });
            }
            const row = { id: 2, ...data };
            rows = [row, ...rows];
            return row;
        },
        update: async (id, data) => {
            rows = rows.map(row => row.id === id ? { ...row, ...data } : row);
            return rows.find(row => row.id === id);
        },
        remove: async id => {
            const before = rows.length;
            rows = rows.filter(row => row.id !== id);
            return rows.length < before;
        }
    };
    const publicRouter = loadPublicRoute({ Contributions, CacheUtils });
    const adminRouter = loadAdminRoute(['routes', 'admin', 'contributions.ts'], [
        { segments: ['models', 'contributions.ts'], moduleExports: Contributions },
        { segments: ['utils', 'cache.ts'], moduleExports: CacheUtils }
    ]);
    const list = async () => (await requestJson(publicRouter, '/contributions')).body.data;
    const write = (method, id, body) => requestJson(adminRouter, '/contributions' + id, { method, body });

    assert.deepEqual(await list(), [{ id: 1, ...example }]);
    assert.equal((await write('POST', '', example)).status, 409);
    const next = { ...example, pr_url: 'https://github.com/example/project/pull/2' };
    const created = await write('POST', '', next);
    assert.equal(created.status, 201);
    assert.deepEqual(await list(), [created.body.data, { id: 1, ...example }]);
    const edited = await write('PUT', '/2', { status: 'merged' });
    assert.equal(edited.status, 200);
    assert.equal((await list())[0].status, 'merged');
    assert.equal((await write('DELETE', '/2')).status, 200);
    assert.deepEqual(await list(), [{ id: 1, ...example }]);
    assert.equal((await write('DELETE', '/2')).status, 404);
    assert.equal((await write('PUT', '/2', { status: 'closed' })).status, 404);
    assert.equal((await write('PUT', '/bad', { status: 'closed' })).status, 400);
});
