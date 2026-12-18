const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const { createClient } = require('redis');

const worker = 'tests/helpers/cluster-worker.cjs';
const args = ['--import', 'tsx', worker];

async function port() {
    const server = createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    await new Promise(resolve => server.close(resolve));
    return address.port;
}

async function until(fn, diagnostics = () => '') {
    for (let i = 0; i < 300; i++) {
        if (await fn()) return;
        await delay(60);
    }
    assert.fail('준비 시간 초과 ' + diagnostics());
}

function start(t, bin, params, env = {}) {
    const proc = spawn(bin, params, {
        env: { ...process.env, NODE_ENV: 'test', REDIS_SOCKET: '', ...env },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    proc.stdout.on('data', chunk => { output += chunk; });
    proc.stderr.on('data', chunk => { output += chunk; });
    const stop = async () => {
        if (proc.exitCode !== null || proc.signalCode || !proc.pid) return;
        const done = once(proc, 'exit');
        proc.kill('SIGTERM');
        const timeout = setTimeout(() => proc.kill('SIGKILL'), 5000);
        try { await done; } finally { clearTimeout(timeout); }
    };
    t.after(stop);
    return { stop, log: () => output, proc };
}

async function fixture(t, cluster = false) {
    const redisPort = await port();
    const startDb = () => start(t, process.env.VALKEY_SERVER || 'redis-server', [
        '--bind', '127.0.0.1', '--port', String(redisPort), '--save', '', '--appendonly', 'no'
    ]);
    const db = startDb();
    const client = createClient({ socket: { host: '127.0.0.1', port: redisPort, reconnectStrategy: false } });
    client.on('error', () => {});
    await until(async () => {
        try { await client.connect(); return true; } catch { return false; }
    }, db.log);
    t.after(() => { if (client.isOpen) client.destroy(); });
    const serve = async () => {
        const httpPort = await port();
        const server = start(t, process.execPath, cluster ? ['scripts/cluster.cjs', ...args] : args, {
            PORTFOLIO_VALKEY_PORT: String(redisPort), PORT: String(httpPort), REDIS_RETRY_DELAY_MS: '1000',
            CONTACT_RECENT_IP_MAX: '1'
        });
        await until(() => {
            assert.equal(server.proc.exitCode, null, server.log());
            return (server.log().match(/LISTEN /g) || []).length === (cluster ? 2 : 1);
        }, server.log);
        const request = (path, body) => fetch('http://127.0.0.1:' + httpPort + path, {
            ...(body && { method: 'POST', body: JSON.stringify(body) }),
            headers: { Connection: 'close', 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(3000)
        });
        const json = async path => {
            const res = await request(path);
            assert.equal(res.status, 200, path + ' ' + server.log());
            return res.json();
        };
        return { ...server, port: httpPort, request, json };
    };
    return { db, client, serve, redisPort, startDb };
}

test('서로 다른 워커의 실제 조회수·문의 라우트가 중복 처리와 수신자별 메일 발송을 막는다', async t => {
    const { serve } = await fixture(t);
    const [a, b] = await Promise.all([serve(), serve()]);
    const views = await Promise.all([a, b].map(async server => {
        const res = await server.request('/routes/projects/sample/view', {});
        assert.equal(res.status, 200);
        return (await res.json()).data.counted;
    }));
    assert.deepEqual(views.sort(), [false, true]);
    const form = { name: '홍길동', email: 'test@example.com', subject: '테스트', message: '같은 문의' };
    assert.equal((await a.request('/routes/contact', form)).status, 201);
    assert.equal((await b.request('/routes/contact', form)).status, 409);
    assert.equal((await b.request('/routes/contact', { ...form, message: '다른 문의' })).status, 201);
    await until(async () => (await a.json('/mails')) === 2);
    assert.equal(await b.json('/mails'), 0);
});

test('서로 다른 API 프로세스가 로그인 한도·선점·응답 캐시를 공유하고 초기화 범위를 분리한다', async t => {
    const { serve, client, db, startDb } = await fixture(t);
    const [a, b] = await Promise.all([serve(), serve()]);
    assert.notEqual((await a.json('/')).pid, (await b.json('/')).pid);
    await client.set('unrelated', 'preserve');
    await a.json('/data?source=first');
    assert.deepEqual(await b.json('/data?source=second'), { source: 'first' });
    await b.json('/invalidate');
    assert.deepEqual(await a.json('/data?source=new'), { source: 'new' });
    const [one, two] = await Promise.all([a.json('/claim'), b.json('/claim')]);
    assert.equal([one, two].filter(Boolean).length, 1);
    const token = one || two;
    assert.equal(typeof token, 'string');
    assert.equal(await b.json('/release?token=other'), false);
    assert.equal(await a.json('/claim'), false);
    assert.equal(await b.json('/release?token=' + token), true);
    assert.ok(await a.json('/claim'));
    assert.equal(await a.json('/release?token=' + token), false);
    assert.equal((await a.request('/login?ok=1')).status, 200);
    for (const server of [b, a, b, a, b]) assert.equal((await server.request('/login')).status, 401);
    assert.equal(await b.json('/clear'), true);
    assert.equal(await client.get('unrelated'), 'preserve');
    assert.equal(await b.json('/claim'), false);
    assert.equal((await a.request('/login')).status, 429);
    const [loginKey] = await client.keys('portfolio:v1:limit:login:*');
    const ttl = await client.ttl(loginKey);
    assert.ok(ttl > 0 && ttl <= 900);
    assert.equal(loginKey.includes('127.0.0.1'), false);
    assert.equal((await b.request('/public')).status, 200);
    assert.deepEqual(await a.json('/data?source=fresh'), { source: 'fresh' });
    await db.stop();
    assert.equal((await a.request('/login')).status, 503);
    assert.equal((await b.request('/claim')).status, 503);
    assert.equal((await a.request('/public')).status, 200);
    const restarted = startDb();
    await until(async () => (await a.request('/login')).status === 401, restarted.log);
    await until(async () => (await b.request('/claim')).status === 200, restarted.log);
    assert.equal(await a.json('/claim'), false);
});

test('두 관리자가 동시에 저장하는 동안에는 이전 공개 내용이 캐시에 다시 들어가지 않는다', async t => {
    const { serve, client } = await fixture(t);
    const [a, b] = await Promise.all([serve(), serve()]);
    const save = server => fetch('http://127.0.0.1:' + server.port + '/admin/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { site_title: { value: '수정한 제목' } } }),
        signal: AbortSignal.timeout(12000)
    });
    const revision = 'portfolio:v1:cache:revision';
    await client.set('portfolio:v1:limit:login:sample', '2');
    await a.json('/data?source=before');
    const first = save(a);
    const second = save(b);
    try {
        for (const server of [a, b]) await until(async () => (await server.json('/saving')).pending);
        assert.deepEqual(await b.json('/data?source=during'), { source: 'during' });
        assert.notEqual(await client.get(revision), null);
        await a.json('/resume');
        assert.equal((await first).status, 200);
        assert.deepEqual(await a.json('/data?source=overlap'), { source: 'overlap' });
    } finally {
        await Promise.all([a.json('/resume'), b.json('/resume')]);
        await Promise.all([first, second]);
    }
    assert.equal((await second).status, 200);
    await until(async () => !(await client.exists('portfolio:v1:cache:editing')));
    assert.deepEqual(await b.json('/data?source=after'), { source: 'after' });
    assert.deepEqual(await a.json('/data?source=other'), { source: 'after' });
    assert.equal(await client.get('portfolio:v1:limit:login:sample'), '2');
});

test('캐시 변경을 알릴 수 없으면 저장을 시작하지 않는다', async t => {
    const { serve, db } = await fixture(t);
    const server = await serve();
    await db.stop();
    const response = await fetch('http://127.0.0.1:' + server.port + '/admin/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { site_title: { value: '비공개 전환' } } }),
        signal: AbortSignal.timeout(4000)
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await server.json('/saving'), { pending: false, saves: 0 });
});

test('지연된 변경 알림은 저장을 시작하지 않고 복구 후 저장 표시를 제거한다', async t => {
    const { serve, client } = await fixture(t);
    const server = await serve();
    await server.json('/data?source=before');
    await client.sendCommand(['CLIENT', 'PAUSE', '2000', 'ALL']);
    const response = await fetch('http://127.0.0.1:' + server.port + '/admin/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: { site_title: { value: '지연' } } }),
        signal: AbortSignal.timeout(1800)
    });
    assert.equal(response.status, 503);
    await client.ping();
    await until(async () => !(await client.exists('portfolio:v1:cache:editing')));
    assert.deepEqual(await server.json('/saving'), { pending: false, saves: 0 });
});

test('운영 명령으로 시작한 API가 종료 신호를 받아도 진행 중인 요청을 마친다', async t => {
    const { client, redisPort } = await fixture(t);
    const httpPort = await port();
    const server = start(t, process.execPath, [
        'scripts/cluster.cjs', '--env-file=.env.example', '--import', 'tsx', 'server.ts'
    ], {
        PORTFOLIO_VALKEY_PORT: String(redisPort), PORT: String(httpPort), BIND_HOST: '127.0.0.1',
        DB_HOST: '127.0.0.1', DB_PORT: '1'
    });
    await until(() => (server.log().match(/워커 준비 완료/g) || []).length === 2, server.log);
    const base = 'http://127.0.0.1:' + httpPort;
    for (let i = 0; i < 4; i++) {
        const response = await fetch(base + '/health', {
            headers: { Connection: 'close' }, signal: AbortSignal.timeout(3000)
        });
        assert.equal((await response.json()).status, 'healthy');
    }
    const [counter] = await client.keys('portfolio:v1:limit:general:*');
    assert.ok(counter);
    await until(async () => (await client.get(counter)) === '0');
    const req = http.request(base + '/drain-test', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4000)
    });
    const response = once(req, 'response').catch(error => [error]);
    req.write('{');
    await until(async () => (await client.get(counter)) === '1');
    const stopped = server.stop();
    await delay(150);
    req.end('}');
    const [result] = await response;
    assert.equal(result.statusCode, 404, result.message || server.log());
    result.resume();
    await stopped;
    assert.equal(server.proc.exitCode, 0);
});

test('내장 cluster가 포트 하나에 두 워커를 띄우고 종료된 슬롯만 복구한다', async t => {
    const { serve } = await fixture(t, true);
    const server = await serve();
    const workers = new Map();
    await until(async () => {
        const { pid, slot } = await server.json('/');
        workers.set(slot, pid);
        return workers.size === 2;
    }, server.log);
    assert.deepEqual([...workers.keys()].sort(), ['1', '2']);
    assert.notEqual(workers.get('1'), workers.get('2'));
    process.kill(workers.get('1'), 'SIGTERM');
    await until(() => (server.log().match(/LISTEN /g) || []).length >= 3, server.log);
    let replacement;
    await until(async () => {
        const { pid, slot } = await server.json('/');
        if (slot === '2') assert.equal(pid, workers.get('2'));
        if (slot === '1' && pid !== workers.get('1')) replacement = pid;
        return replacement;
    }, server.log);
    await server.stop();
    assert.equal(server.proc.exitCode, 0, server.log());
    for (const pid of [replacement, workers.get('2')]) {
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    }
});
