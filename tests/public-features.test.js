const test = require('node:test');
const assert = require('node:assert/strict');
const { stubRootModule } = require('./helpers/module-loader');

const flags = {};
stubRootModule(['models', 'db-utils.ts'], {});
stubRootModule(['models', 'site-settings.ts'], {
    getValue: async key => flags[key],
    getPublicSettings: async () => flags
});
const { maintenance } = require('../middleware/maintenance');
const { commentInput, allowComments } = require('../models/blog-comments');

test('점검 중에는 설정과 배포 확인 경로도 사적인 내용을 내보내지 않는다', async () => {
    const res = {
        set() { return this; },
        status(value) { this.statusCode = value; return this; },
        json(body) { return body; }
    };
    const request = path => maintenance({ method: 'GET', path }, res, () => 'next');
    assert.equal(await request('/posts'), 'next');
    flags.maintenance_mode = true;
    assert.deepEqual((await request('/settings')).data, { maintenance_mode: true });
    flags.page_content = { maintenanceTitle: '점검 중', heroName: '비공개' };
    assert.deepEqual((await request('/settings')).data, { maintenance_mode: true, page_content: { maintenanceTitle: '점검 중' } });
    delete flags.page_content;
    assert.deepEqual((await request('/projects')).data, []);
    assert.equal((await request('/posts')).success, false);
    assert.equal(res.statusCode, 503);
    flags.maintenance_mode = false;
    assert.equal(await request('/settings'), 'next');
});

test('댓글은 직접 켜고 블로그가 열려 있을 때만 공개로 받는다', async () => {
    assert.equal(await allowComments(), false);
    flags.enable_comments = true;
    assert.equal(await allowComments(), true);
    for (const value of [false, 'false', 0, '0']) {
        flags.enable_blog = value;
        assert.equal(await allowComments(), false);
    }
});

test('댓글 글자 수를 제한하고 요청자가 보낸 승인 상태는 버린다', () => {
    for (const data of [null, {}, { author: ' ', body: '내용' }, { author: 'a'.repeat(41), body: 'b' },
        { author: '이름', body: 'a'.repeat(1501) }, { author: '이름', body: {} }]) assert.equal(commentInput(data), null);
    assert.deepEqual(commentInput({ author: ' 이름 ', body: ' 내용 ', status: 'approved' }), { author: '이름', body: '내용' });
});
test('댓글 목록은 최신 20개까지만 반환하고 다음 페이지가 있으면 마지막 번호를 준다', () => {
    const { cursor, page } = require('../models/blog-comments');
    const rows = Array.from({ length: 21 }, (_, i) => ({ id: 42 - i }));
    assert.equal(cursor({ before: '23' }), 23);
    assert.equal(cursor({ before: '-1' }), 2147483648);
    assert.deepEqual(page(rows), { success: true, data: rows.slice(0, 20), next: 23 });
    assert.equal(page(rows.slice(0, 20)).next, null);
});

test('댓글 승인과 숨김에는 발행 권한이 필요하고 삭제에는 삭제 권한도 필요하다', async () => {
    const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');
    const permissions = new Set();
    const writes = [];
    const router = loadAdminRoute(['routes', 'admin', 'comments.ts'], [
        { segments: ['models', 'blog-comments.ts'], moduleExports: {
            moderate: async (id, status) => writes.push([id, status]),
            remove: async id => writes.push([id, 'delete'])
        } },
        { segments: ['middleware', 'auth.ts'], moduleExports: {
            authenticateToken: (_req, _res, next) => next(),
            requirePermission: permission => (_req, res, next) =>
                permissions.has(permission) ? next() : res.status(403).json({ success: false }),
            logActivity: () => (_req, _res, next) => next()
        } }
    ]);
    const call = async (method, status) => (await requestJson(router, '/comments/42', { method, body: { status } })).status;
    assert.equal(await call('PUT', 'approved'), 403);
    permissions.add('blog.publish');
    assert.equal(await call('PUT', 'pending'), 400);
    assert.equal(await call('PUT', 'approved'), 200);
    assert.equal(await call('PUT', 'hidden'), 200);
    assert.equal(await call('DELETE'), 403);
    permissions.add('blog.delete');
    assert.equal(await call('DELETE'), 200);
    assert.deepEqual(writes, [[42, 'approved'], [42, 'hidden'], [42, 'delete']]);
});
