const test = require('node:test');
const assert = require('node:assert/strict');
const { stubRootModule } = require('./helpers/module-loader');

const flags = {};
stubRootModule(['models', 'db-utils.ts'], {});
stubRootModule(['models', 'site-settings.ts'], {
    getValue: async key => flags[key],
    getPublicAccess: async () => ({ maintenance: Boolean(flags.maintenance_mode), blog: flags.enable_blog !== false, projects: flags.enable_projects !== false }),
    getPublicSettings: async () => flags
});
const { maintenance } = require('../middleware/maintenance');
const { commentInput, commentSettings, cursor, page } = require('../models/blog-comments');

test('점검 중에는 설정과 배포 확인 경로도 사적인 내용을 내보내지 않는다', async () => {
    const res = {
        locals: {},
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

test('꺼진 섹션은 목록을 비우고 상세, 댓글과 조회수 경로를 막으며 배포 확인과 다른 섹션은 유지한다', async t => {
    t.after(() => { delete flags.enable_blog; delete flags.enable_projects; });
    const res = {
        locals: {},
        set(name, value) { this[name] = value; return this; },
        status(status) { this.statusCode = status; return this; },
        json(body) { return body; }
    };
    const request = (path, method = 'GET') => maintenance({ method, path, query: { limit: '1' } }, res, () => 'next');
    for (const [flag, root, other] of [['enable_blog', 'posts', 'projects'], ['enable_projects', 'projects', 'posts']]) {
        flags[flag] = false;
        const path = '/' + root;
        const list = await request(path);
        assert.equal(list.success, true);
        assert.deepEqual(list.data, []);
        assert.equal(list.pagination.total, 0);
        assert.equal(list.pagination.limit, 1);
        assert.equal(res['Cache-Control'], 'no-store');
        assert.deepEqual((await request(path.toUpperCase() + '/', 'HEAD')).data, []);
        for (const [suffix, method] of [['/slug', 'GET'], ['/slug/view', 'POST'], ['/slug/comments', 'GET'],
            ['/slug/comments', 'POST'], ['/tag/name', 'GET'], ['/covers/cover.gif', 'GET']]) {
            assert.equal((await request(path + suffix, method)).success, false);
            assert.equal(res.statusCode, 404);
        }
        for (const permitted of ['/' + other, '/settings', '/contact', '/profile']) assert.equal(await request(permitted), 'next');
        delete flags[flag];
        assert.equal(await request(path + '/slug'), 'next');
    }
});

test('댓글은 직접 켜고 블로그가 열려 있을 때만 공개로 받는다', async () => {
    assert.equal((await commentSettings()).enabled, false);
    flags.enable_comments = true;
    assert.equal((await commentSettings()).enabled, true);
    for (const value of [false, 'false', 0, '0']) {
        flags.enable_blog = value;
        assert.equal((await commentSettings()).enabled, false);
    }
});

test('댓글 글자 수를 제한하고 요청자가 보낸 승인 상태는 버린다', () => {
    for (const data of [null, {}, { author: ' ', body: '내용' }, { author: 'a'.repeat(41), body: 'b' },
        { author: '이름', body: 'a'.repeat(1501) }, { author: '이름', body: {} }]) assert.equal(commentInput(data), null);
    assert.deepEqual(commentInput({ author: ' 이름 ', body: ' 내용 ', status: 'approved' }), { author: '이름', body: '내용' });
});
test('댓글 목록은 기본 20개까지만 반환하고 다음 페이지가 있으면 마지막 번호를 준다', async () => {
    const { limit } = await commentSettings();
    assert.equal(limit, 20);
    const rows = Array.from({ length: 21 }, (_, i) => ({ id: 42 - i }));
    assert.equal(cursor({ before: '23' }), 23);
    assert.equal(cursor({ before: '-1' }), 2147483648);
    assert.deepEqual(page(rows, limit), { success: true, data: rows.slice(0, 20), next: 23 });
    assert.equal(page(rows.slice(0, 20), limit).next, null);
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

test('댓글 수 설정은 다음 페이지가 있을 때만 마지막 표시 항목을 커서로 제공한다', async () => {
    const rows = [{ id: 9 }, { id: 7 }, { id: 2 }];
    for (const [commentsPerPage, expected] of [[2, 2], [51, 20], [-1, 20], [1, 1]]) {
        flags.display_options = { commentsPerPage };
        const { limit } = await commentSettings();
        assert.equal(limit, expected);
        const first = page(rows, limit);
        assert.deepEqual(first.data, rows.slice(0, expected));
        assert.equal(first.next, expected < 3 ? rows[expected - 1].id : null);
        assert.equal(page(first.data, limit).next, null);
    }
    delete flags.display_options;
});
