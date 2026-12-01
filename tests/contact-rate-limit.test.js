const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const { setTimeout: delay } = require('node:timers/promises');
const { clearRootModules, stubRootModule } = require('./helpers/module-loader');
const { loadPublicRoute } = require('./helpers/public-route-loader');
const { createCacheStub } = require('./helpers/cache-stub');
const { requestJson, startRouterServer, postJson } = require('./helpers/http-route-server');

const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};

// 별도 모델 인스턴스와 커넥션들이 하나의 DB 서버 잠금 및 저장소를 공유한다.
const createDatabase = ({ recent = 2, lockResult = 1, failInsert = false, failRelease = false, onInsert, onCommit } = {}) => {
    const counts = new Map([['127.0.0.1', recent]]);
    const locks = new Map();
    const calls = [];
    const connections = [];
    const inserts = [];
    const insertTimes = [];
    let now = 0;
    let shouldFailInsert = failInsert;
    let nextId = 1;
    const persist = params => {
        inserts.push(params);
        insertTimes.push(now);
        counts.set(params[4], (counts.get(params[4]) || 0) + 1);
    };
    const run = async (connection, query, params = []) => {
        const sql = query.replace(/\s+/g, ' ').trim().toLowerCase();
        calls.push({ sql, params, connection });
        assert.equal(params.includes(undefined), false, 'mysql2는 undefined 바인딩을 허용하지 않는다');
        if (sql.includes('get_lock(')) {
            if (lockResult !== 1) return [[{ acquired: lockResult }]];
            const name = params[0];
            let lock = locks.get(name);
            if (!lock) { lock = { owner: null, waiters: [] }; locks.set(name, lock); }
            if (lock.owner) await new Promise(resolve => lock.waiters.push(resolve));
            lock.owner = connection;
            return [[{ acquired: 1 }]];
        }
        if (sql.includes('release_lock(')) {
            if (failRelease) throw new Error('잠금 해제 실패');
            const lock = locks.get(params[0]);
            assert.equal(lock.owner, connection);
            lock.owner = null;
            lock.waiters.shift()?.();
            return [[{ released: 1 }]];
        }
        if (sql.startsWith('select count(*)')) {
            const total = counts.get(params[0]) || 0;
            await new Promise(resolve => setTimeout(resolve, 25));
            return [[{ total }]];
        }
        if (sql.startsWith('select id from contact_messages') && sql.includes('binary email')) {
            assert.ok(connection.pending, 'Check duplicates inside the contact transaction');
            assert.ok([...locks.values()].some(lock => lock.owner === connection), 'Check duplicates while holding the IP lock');
            const [ip, email, message, agent, seconds] = params;
            const index = inserts.findIndex((row, index) => row[4] === ip && row[1] === email && row[3] === message
                && (row[5] || '') === agent && insertTimes[index] > now - seconds);
            return [index < 0 ? [] : [{ id: index + 1 }]];
        }
        if (sql.startsWith('insert into contact_messages')) {
            if (shouldFailInsert) { shouldFailInsert = false; throw new Error('저장 실패'); }
            await onInsert?.();
            if (connection?.pending) connection.pending.push(params);
            else persist(params);
            return [{ insertId: nextId++ }];
        }
        throw new Error(`예상하지 못한 쿼리: ${sql}`);
    };
    const pool = { getConnection: async () => {
        const connection = {
            released: false, destroyed: false,
            execute: (query, params) => run(connection, query, params),
            async beginTransaction() { this.pending = []; },
            async commit() {
                await onCommit?.();
                for (const row of this.pending) persist(row);
                this.pending = null;
            },
            async rollback() { this.pending = null; },
            release() { this.released = true; },
            destroy() {
                this.destroyed = true;
                for (const lock of locks.values()) {
                    if (lock.owner === this) { lock.owner = null; lock.waiters.shift()?.(); }
                }
            }
        };
        connections.push(connection);
        return connection;
    } };
    const makeModel = () => {
        clearRootModules([
            ...['contact-messages.ts', 'contact-messages/index.ts', 'contact-messages/queries.ts',
                'contact-messages/mutations.ts', 'contact-messages/rate-limit.ts', 'contact-messages/stats.ts']
                .map(file => ['models', ...file.split('/')]),
            ['models', 'db-utils.ts'], ['db.ts']
        ]);
        stubRootModule(['db.ts'], pool);
        stubRootModule(['models', 'db-utils.ts'], {
            executeQuery: async (query, params) => (await run(null, query, params))[0],
            executeQuerySingle: async (query, params) => (await run(null, query, params))[0][0]
        });
        return require('../models/contact-messages.ts');
    };
    return { makeModel, counts, calls, connections, inserts, locks, advance: seconds => { now += seconds; } };
};
const body = { name: '방문자', email: 'test@example.com', message: '문의 내용입니다.' };
const makeRouter = database => loadPublicRoute({ ContactMessages: database.makeModel(), CacheUtils: createCacheStub() });

test('independent workers reject concurrent normalized duplicates against the same DB', async () => {
    const database = createDatabase({ recent: 0 });
    const first = await startRouterServer(makeRouter(database), { json: true });
    const second = await startRouterServer(makeRouter(database), { json: true });
    const submit = async (server, payload, userAgent = 'audit-browser') => fetch(server.baseUrl + '/contact', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': userAgent },
        body: JSON.stringify(payload)
    }).then(response => response.status);
    try {
        const results = await Promise.all([
            submit(first, body),
            submit(second, { ...body, email: ' TEST@EXAMPLE.COM ', message: '  ' + body.message + '  ', subject: 'ignored' })
        ]);
        assert.deepEqual(results.sort(), [201, 409]);
        assert.equal(database.inserts.length, 1);
        assert.equal(await submit(second, body, 'another-browser'), 201);
        database.advance(100000);
        const third = await startRouterServer(makeRouter(database), { json: true });
        try {
            assert.equal(await submit(third, body), 201);
        } finally {
            await third.close();
        }
    } finally {
        await first.close();
        await second.close();
    }
});

const createContactDeadlineFixture = (database, timeout) => {
    const ContactMessages = database.makeModel();
    const settled = deferred();
    const createWithRateLimit = ContactMessages.createWithRateLimit;
    ContactMessages.createWithRateLimit = async (...args) => {
        try { return await createWithRateLimit(...args); }
        finally { settled.resolve(); }
    };
    const cache = createCacheStub();
    const previousTimeout = process.env.REQUEST_TIMEOUT;
    process.env.REQUEST_TIMEOUT = String(timeout);
    clearRootModules([['middleware', 'request-timeout.ts']]);
    let router;
    const lateResponses = [];
    try {
        router = loadPublicRoute({ ContactMessages, CacheUtils: cache });
        const { requestTimeoutMiddleware } = require('../middleware/request-timeout.ts');
        const app = express.Router();
        app.use((_req, res, next) => {
            const setHeader = res.setHeader;
            res.setHeader = function (...args) {
                if (res.headersSent) lateResponses.push(args[0]);
                return setHeader.apply(this, args);
            };
            next();
        });
        app.use(requestTimeoutMiddleware, router);
        app.use((error, _req, _res, _next) => { lateResponses.push(error); });
        return { app, router, settled: settled.promise, lateResponses };
    } finally {
        if (previousTimeout === undefined) delete process.env.REQUEST_TIMEOUT;
        else process.env.REQUEST_TIMEOUT = previousTimeout;
    }
};

test('INSERT 대기 중 408을 반환한 문의는 롤백하고 중복 접수 예약을 해제한다', { timeout: 5000 }, async () => {
    const reached = deferred();
    const resume = deferred();
    const database = createDatabase({ recent: 0, onInsert: async () => {
        reached.resolve();
        await resume.promise;
    } });
    const fixture = createContactDeadlineFixture(database, 250);
    const server = await startRouterServer(fixture.app, { json: true });
    try {
        const pending = postJson(server.baseUrl, '/contact', body);
        await reached.promise;
        assert.equal((await pending).status, 408);
        resume.resolve();
        await fixture.settled;
        assert.equal(database.inserts.length, 0);
        assert.deepEqual(fixture.lateResponses, []);
        assert.equal((await requestJson(fixture.router, '/contact', { method: 'POST', body })).status, 201);
        assert.equal(database.inserts.length, 1);
    } finally {
        resume.resolve();
        await server.close();
    }
});

test('제한 시간 전에 시작한 COMMIT은 시간이 지나도 저장 결과를 응답한다', { timeout: 5000 }, async () => {
    const reached = deferred();
    const resume = deferred();
    const timeout = 250;
    const database = createDatabase({ recent: 0, onCommit: async () => {
        reached.resolve();
        await resume.promise;
    } });
    const fixture = createContactDeadlineFixture(database, timeout);
    const server = await startRouterServer(fixture.app, { json: true });
    try {
        const pending = postJson(server.baseUrl, '/contact', body);
        const first = await Promise.race([reached.promise, pending]);
        assert.equal(first, undefined, '문의 저장은 명시적으로 커밋해야 한다');
        await delay(timeout + 25);
        resume.resolve();
        assert.equal((await pending).status, 201);
        assert.equal(database.inserts.length, 1);
        assert.deepEqual(fixture.lateResponses, []);
    } finally {
        resume.resolve();
        await server.close();
    }
});

test('서로 다른 서버 인스턴스의 동시 문의도 IP 한도를 초과하지 않는다', { timeout: 5000 }, async () => {
    const database = createDatabase();
    const firstServer = await startRouterServer(makeRouter(database), { json: true });
    const secondServer = await startRouterServer(makeRouter(database), { json: true });
    try {
        const results = await Promise.all([
            postJson(firstServer.baseUrl, '/contact', { ...body, message: '서로 다른 문의 1' }),
            postJson(secondServer.baseUrl, '/contact', { ...body, message: '서로 다른 문의 2' })
        ]);
        assert.deepEqual(results.map(result => result.status).sort(), [201, 429]);
        assert.equal(database.counts.get('127.0.0.1'), 3);
        assert.equal(database.inserts.length, 1);
        assert.equal(database.connections.every(connection => connection.released), true);
        assert.equal([...database.locks.values()].every(lock => !lock.owner), true);
    } finally {
        await firstServer.close();
        await secondServer.close();
    }
});

test('User-Agent 없는 문의는 NULL로 저장되고 다른 서버에서도 중복으로 처리된다', async () => {
    const database = createDatabase({ recent: 0 });
    const first = await startRouterServer(makeRouter(database), { json: true });
    const second = await startRouterServer(makeRouter(database), { json: true });
    const submit = server => new Promise((resolve, reject) => {
        const request = http.request(server.baseUrl + '/contact', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }
        }, response => {
            response.resume();
            response.on('end', () => resolve(response.statusCode));
        });
        request.on('error', reject);
        request.end(JSON.stringify(body));
    });
    try {
        assert.equal(await submit(first), 201);
        assert.equal(database.inserts[0][5], null);
        assert.equal(await submit(second), 409);
        assert.equal(database.inserts.length, 1);
    } finally {
        await first.close();
        await second.close();
    }
});

test('저장 실패 후 잠금과 중복 접수 예약을 해제하여 다시 접수할 수 있다', async () => {
    const database = createDatabase({ recent: 0, failInsert: true });
    const router = makeRouter(database);
    assert.equal((await requestJson(router, '/contact', { method: 'POST', body })).status, 500);
    assert.equal((await requestJson(router, '/contact', { method: 'POST', body })).status, 201);
    assert.equal(database.counts.get('127.0.0.1'), 1);
    assert.equal(database.calls.filter(call => call.sql.includes('release_lock(')).length, 2);
    assert.equal(database.connections.every(connection => connection.released), true);
});

for (const lockResult of [0, '0']) {
    test(`잠금 대기 결과가 ${typeof lockResult} 0이면 저장하지 않고 429를 반환한다`, async () => {
        const database = createDatabase({ lockResult });
        const result = await requestJson(makeRouter(database), '/contact', { method: 'POST', body });
        assert.equal(result.status, 429);
        assert.equal(database.inserts.length, 0);
        assert.equal(database.connections[0].released, true);
    });
}

test('DB 잠금 오류는 500이며 저장하지 않는다', async () => {
    const database = createDatabase({ lockResult: null });
    const result = await requestJson(makeRouter(database), '/contact', { method: 'POST', body });
    assert.equal(result.status, 500);
    assert.equal(database.inserts.length, 0);
});

test('잠금 해제에 실패한 커넥션은 풀에 돌려주지 않고 폐기한다', async () => {
    const database = createDatabase({ recent: 0, failRelease: true });
    const result = await requestJson(makeRouter(database), '/contact', { method: 'POST', body });
    assert.equal(result.status, 201);
    assert.equal(database.connections[0].destroyed, true);
    assert.equal(database.connections[0].released, false);
});
