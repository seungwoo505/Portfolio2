const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { setTimeout: delay } = require('node:timers/promises');
const { createAdminUsersFixture } = require('./helpers/admin-auth-fixture');
const { loadAuthRoute } = require('./helpers/admin-auth-route-loader');
const { requestJson, startRouterServer, postJson } = require('./helpers/http-route-server');
const { clearRootModules } = require('./helpers/module-loader');

const credentials = { username: 'admin', password: 'correct-password' };

const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};

const withDeadline = (loadRouter, timeout) => {
    const previous = process.env.REQUEST_TIMEOUT;
    process.env.REQUEST_TIMEOUT = String(timeout);
    clearRootModules([['middleware', 'request-timeout.ts']]);
    try {
        const app = express.Router();
        app.use(require('../middleware/request-timeout.ts').requestTimeoutMiddleware, loadRouter());
        return app;
    } finally {
        if (previous === undefined) delete process.env.REQUEST_TIMEOUT;
        else process.env.REQUEST_TIMEOUT = previous;
    }
};

test('로그인 권한 조회가 실패하면 세션이나 로그인 횟수를 저장하지 않고 500을 보낸다', async () => {
    const fixture = await createAdminUsersFixture();
    fixture.adminUser.failed_login_attempts = 2;
    fixture.hooks.beforeQuery = ({ sql }) => {
        if (sql.includes('from admin_permissions') || (sql.startsWith('select * from admin_users where id =') && !sql.includes('for update'))) {
            throw new Error('permission database unavailable');
        }
    };
    const router = loadAuthRoute(fixture);
    const response = await requestJson(router, '/login', { method: 'POST', body: credentials });
    assert.equal(response.status, 500);
    assert.equal(fixture.sessions.length, 0);
    assert.equal(fixture.adminUser.failed_login_attempts, 2);
    assert.doesNotMatch(JSON.stringify(response.body), /permission database unavailable/);

    fixture.hooks.beforeQuery = null;
    const retry = await requestJson(router, '/login', { method: 'POST', body: credentials });
    assert.equal(retry.status, 200);
    assert.deepEqual(retry.body.data.permissions.map(permission => permission.name), ['dashboard.read']);
    assert.equal(fixture.sessions.length, 1);
    const sessionWrite = fixture.queryCalls.find(({ sql }) => sql.startsWith('insert into admin_sessions'));
    const roleRead = fixture.queryCalls.findLast(({ sql }) => sql.includes('join admin_role_permissions'));
    assert.ok(roleRead.connectionId);
    assert.equal(roleRead.connectionId, sessionWrite.connectionId);
    assert.ok(fixture.queryCalls.indexOf(roleRead) < fixture.queryCalls.indexOf(sessionWrite));
});

test('로그인 쓰기가 대기하는 동안 408이 나가면 세션을 롤백한다', { timeout: 5000 }, async () => {
    const fixture = await createAdminUsersFixture();
    const reached = deferred();
    const resume = deferred();
    const settled = deferred();
    const login = fixture.AdminUsers.login.bind(fixture.AdminUsers);
    fixture.AdminUsers.login = async (...args) => {
        try { return await login(...args); }
        finally { settled.resolve(); }
    };
    fixture.hooks.beforeQuery = async ({ sql }) => {
        if (sql.startsWith('insert into admin_sessions')) {
            reached.resolve();
            await resume.promise;
        }
    };
    const app = withDeadline(() => loadAuthRoute(fixture), 300);
    const server = await startRouterServer(app, { json: true });
    try {
        const pending = postJson(server.baseUrl, '/login', credentials);
        await reached.promise;
        assert.equal((await pending).status, 408);
        resume.resolve();
        await settled.promise;
        assert.equal(fixture.sessions.length, 0);
    } finally {
        resume.resolve();
        await server.close();
    }
});

test('로그아웃 세션 폐기가 시작된 뒤에는 408 대신 실제 결과를 보낸다', { timeout: 5000 }, async () => {
    const reached = deferred();
    const resume = deferred();
    const loadRouter = () => loadAuthRoute({ AdminUsers: { revokeSession: async () => { reached.resolve(); await resume.promise; } } });
    const timeout = 250;
    const server = await startRouterServer(withDeadline(loadRouter, timeout), { json: true });
    try {
        const pending = postJson(server.baseUrl, '/logout', {});
        await reached.promise;
        await delay(timeout + 25);
        resume.resolve();
        assert.equal((await pending).status, 200);
    } finally {
        resume.resolve();
        await server.close();
    }
});
