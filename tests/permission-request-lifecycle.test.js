const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { loadAuthMiddleware } = require('./helpers/admin-auth-fixture');
const { clearRootModules } = require('./helpers/module-loader');
const { startRouterServer } = require('./helpers/http-route-server');

const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};

const permissionServer = async ({ outcome = true, timeout = 5000, ended = false, admin = { id: 2, role: 'editor' } } = {}) => {
    const reached = deferred();
    const release = deferred();
    const finished = deferred();
    const closed = deferred();
    const observed = { lookups: 0, deletes: 0, lateWrites: [], errors: [] };
    const { requirePermission } = loadAuthMiddleware({
        hasPermission: async () => {
            observed.lookups += 1;
            reached.resolve();
            await release.promise;
            if (outcome instanceof Error) throw outcome;
            return outcome;
        }
    });
    const previousTimeout = process.env.REQUEST_TIMEOUT;
    process.env.REQUEST_TIMEOUT = String(timeout);
    clearRootModules([['middleware', 'request-timeout.ts']]);
    let requestTimeoutMiddleware;
    try { ({ requestTimeoutMiddleware } = require('../middleware/request-timeout.ts')); }
    finally {
        if (previousTimeout === undefined) delete process.env.REQUEST_TIMEOUT;
        else process.env.REQUEST_TIMEOUT = previousTimeout;
    }
    const app = express();
    app.use((req, res, next) => {
        req.admin = admin;
        res.once('close', () => closed.resolve());
        for (const name of ['json', 'setHeader']) {
            const original = res[name];
            res[name] = function (...args) {
                if (this.writableEnded || this.destroyed) observed.lateWrites.push(name);
                return original.apply(this, args);
            };
        }
        if (ended) res.status(408).json({ success: false });
        next();
    });
    if (!ended) app.use(requestTimeoutMiddleware);
    app.delete('/protected', async (req, res, next) => {
        try { await requirePermission('projects.delete')(req, res, next); }
        finally { finished.resolve(); }
    }, (_req, res) => {
        observed.deletes += 1;
        if (!res.writableEnded && !res.destroyed) res.json({ success: true });
    });
    app.use((error, _req, _res, _next) => { observed.errors.push(error.code || error.message); });
    return { ...await startRouterServer(app), observed, reached, release, finished, closed };
};

for (const [label, outcome, status, deletes] of [
    ['성공', true, 200, 1], ['거절', false, 403, 0], ['예외', new Error('private SQL details'), 500, 0]
]) {
    test(`열린 HTTP 요청의 권한 ${label}은 기존 응답 계약을 지킨다`, async () => {
        const server = await permissionServer({ outcome });
        server.release.resolve();
        try {
            const response = await fetch(`${server.baseUrl}/protected`, { method: 'DELETE' });
            const body = await response.json();
            assert.equal(response.status, status);
            assert.equal(body.success, status === 200);
            assert.equal(JSON.stringify(body).includes('private SQL details'), false);
            assert.equal(server.observed.deletes, deletes);
            assert.deepEqual(server.observed.errors, []);
        } finally { await server.close(); }
    });

    for (const abort of [false, true]) {
        test(`권한 ${label} 조회 도중 ${abort ? '연결 종료' : '408'} 뒤 삭제나 응답 쓰기를 시작하지 않는다`, { timeout: 5000 }, async () => {
            const server = await permissionServer({ outcome, timeout: abort ? 4000 : 30 });
            const controller = new AbortController();
            try {
                const pending = fetch(`${server.baseUrl}/protected`, {
                    method: 'DELETE', signal: controller.signal
                }).catch(error => error);
                await server.reached.promise;
                if (abort) controller.abort();
                const response = await pending;
                if (abort) assert.equal(response.name, 'AbortError');
                else {
                    assert.equal(response.status, 408);
                    await response.json();
                }
                await server.closed.promise;
                server.release.resolve();
                await server.finished.promise;
                assert.equal(server.observed.deletes, 0);
                assert.deepEqual(server.observed.lateWrites, []);
                assert.deepEqual(server.observed.errors, []);
            } finally { server.release.resolve(); await server.close(); }
        });
    }
}

for (const admin of [null, { id: 2, role: 'editor' }, { id: 1, role: 'super_admin' }]) {
    test(`이미 끝난 HTTP 응답은 ${admin?.role || '미인증'} 권한 조회와 다음 처리를 시작하지 않는다`, async () => {
        const server = await permissionServer({ ended: true, admin });
        server.release.resolve();
        try {
            const response = await fetch(`${server.baseUrl}/protected`, { method: 'DELETE' });
            assert.equal(response.status, 408);
            await response.json();
            await server.finished.promise;
            assert.equal(server.observed.lookups, 0);
            assert.equal(server.observed.deletes, 0);
            assert.deepEqual(server.observed.lateWrites, []);
            assert.deepEqual(server.observed.errors, []);
        } finally { await server.close(); }
    });
}
