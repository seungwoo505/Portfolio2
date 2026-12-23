const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const mysql = require('mysql2/promise');
const express = require('express');
const { startRouterServer } = require('../helpers/http-route-server');
const { stubRootModule, createNoopLogger } = require('../helpers/module-loader');

const origin = 'https://noonday.test';
const port = Number(process.env.VISITOR_TEST_PORT);
const schema = 'analytics_test_' + randomUUID().replaceAll('-', '');
const visitorId = randomUUID();
const ip = '223.130.195.95';

test('전용 로컬 MariaDB에서 재시도·날짜별 순방문·권한·만료를 검증한다', async t => {
    assert.ok(port > 0 && port < 65536, '격리된 로컬 MariaDB의 VISITOR_TEST_PORT를 지정하세요.');
    const options = { host: '127.0.0.1', port, user: 'root', password: process.env.VISITOR_TEST_PASSWORD || '' };
    const admin = await mysql.createConnection(options);
    await admin.query('CREATE DATABASE ' + schema + ' CHARACTER SET utf8mb4');
    const pool = mysql.createPool({ ...options, database: schema, supportBigNumbers: true, bigNumberStrings: true });
    t.after(async () => {
        await pool.end();
        await admin.query('DROP DATABASE ' + schema);
        await admin.end();
    });
    const ddl = fs.readFileSync(require.resolve('../../migrations/011_visitor_stats.sql'), 'utf8');
    const migrate = async () => {
        for (const statement of ddl.split(';').filter(s => s.trim())) await pool.execute(statement);
    };

    await t.test('이전 스키마의 데이터와 조회 시각은 재실행 후에도 유지한다', async () => {
        await pool.query('CREATE TABLE visitor_stats (id int AUTO_INCREMENT PRIMARY KEY, page_url varchar(500), country varchar(2), city varchar(100), created_at timestamp DEFAULT CURRENT_TIMESTAMP, KEY idx_date (created_at)) DEFAULT CHARSET=utf8mb3');
        await pool.execute("INSERT INTO visitor_stats (page_url, created_at) VALUES ('/old', FROM_UNIXTIME(1728000000))");
        await migrate();
        await migrate();
        const [rows] = await pool.query('SELECT page_url, UNIX_TIMESTAMP(created_at) AS ts, ip_address FROM visitor_stats');
        assert.deepEqual(rows, [{ page_url: '/old', ts: '1728000000', ip_address: null }]);
    });

    await pool.query('CREATE TABLE projects (slug varchar(255), is_published boolean)');
    await pool.query("INSERT INTO projects VALUES ('noonday', TRUE), ('hidden', FALSE)");
    stubRootModule('db.ts', pool);
    stubRootModule('log.ts', createNoopLogger());
    stubRootModule(['models', 'admin-users.ts'], {
        verifyToken: token => ({ id: token, role: 'super_admin', sid: 'test' }),
        getById: async id => ({ id, is_active: true, role: id }),
        assertActiveSession: async () => {},
        hasPermission: async (id, name) => id === 'editor' && name === 'dashboard.read'
    });
    process.env.MY_HOST = origin;
    process.env.TRUST_PROXY = '1';
    const { configureSecurityMiddleware, configureCoreMiddleware } = require('../../config/security');
    const app = express();
    configureSecurityMiddleware(app);
    configureCoreMiddleware(app);
    app.use('/public', require('../../routes/public'));
    app.use('/admin', require('../../routes/admin'));
    const server = await startRouterServer(app);
    t.after(server.close);

    const send = (data, headers = {}) => fetch(server.baseUrl + '/public/visits', {
        method: 'POST', body: JSON.stringify({ path: '/', visitorId, eventId: randomUUID(), ...data }),
        headers: { Origin: origin, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0', 'X-Forwarded-For': ip, ...headers }
    });
    const get = (path, role = 'editor') => fetch(server.baseUrl + '/admin/analytics' + path, {
        headers: role ? { Authorization: 'Bearer ' + role } : {}
    });
    const read = async (path, role) => {
        const res = await get(path, role);
        assert.equal(res.status, 200);
        assert.match(res.headers.get('Cache-Control'), /no-store/);
        return (await res.json()).data;
    };
    await t.test('동일 이벤트의 동시 재전송은 한 행만 만들고 잘못된 출처·비공개 페이지·봇은 집계하지 않는다', async () => {
        const eventId = randomUUID();
        const replies = await Promise.all(Array.from({ length: 6 }, () => send({ eventId })));
        for (const response of replies) assert.equal(response.status, 204);
        assert.equal((await send({}, { Origin: 'https://another.test' })).status, 403);
        await send({ path: '/admin' });
        await send({ path: '/projects/hidden' });
        await send({ path: '/projects/missing' });
        await send({}, { 'User-Agent': 'Googlebot/2.1' });
        await send({}, { Authorization: 'Bearer editor' });
        await send({ path: '/projects/noonday' });
        await send({ path: '/about', ip: '8.8.8.8', country: 'US' });
        await send({ visitorId: randomUUID() }, { 'X-Forwarded-For': '2001:4860:4860::8888' });
        const [rows] = await pool.query('SELECT page_url, country FROM visitor_stats WHERE event_id IS NOT NULL ORDER BY id');
        assert.deepEqual(rows.map(r => [r.page_url, r.country]), [
            ['/', 'KR'], ['/projects/noonday', 'KR'], ['/about', 'KR'], ['/', 'US']
        ]);
        const [retention] = await pool.query(`
            SELECT DISTINCT TIMESTAMPDIFF(SECOND, '1970-01-01 00:00:00', ip_expires_at)
                - UNIX_TIMESTAMP(created_at) AS seconds
            FROM visitor_stats WHERE event_id IS NOT NULL
        `);
        assert.deepEqual(retention.map(r => Number(r.seconds)), [30 * 86400]);
    });
    await t.test('인증·권한과 실제 사용자 역할을 확인하고, 일반 통계에서 원문 IP와 방문 ID를 제외한다', async () => {
        assert.equal((await get('', '')).status, 401);
        assert.equal((await get('', 'guest')).status, 403);
        assert.equal((await get('/ips')).status, 403);
        assert.equal((await get('/ips', '')).status, 401);
        assert.equal((await get('?period=custom&from=2025-02-30&to=2025-03-01')).status, 400);
        assert.equal((await get('/ips?page=-1', 'super_admin')).status, 400);
        const stats = await read('?period=today');
        assert.deepEqual(stats.todayStats, { views: 4, visitors: 2 });
        assert.deepEqual(stats.total, { views: 4, visitors: 2 });
        assert.ok(!JSON.stringify(stats).includes(ip) && !JSON.stringify(stats).includes(visitorId));
        assert.deepEqual(stats.pages[0], { key: '/', views: 2, visitors: 2 });
        assert.deepEqual(stats.countries, [{ key: 'KR', views: 3, visitors: 1 }, { key: 'US', views: 1, visitors: 1 }]);
        const ips = await read('/ips?period=today', 'super_admin');
        assert.deepEqual(ips.rows.map(row => [row.ip, row.country, row.views, row.visitors]),
            [[ip, 'KR', 3, 1], ['2001:4860:4860::8888', 'US', 1, 1]]);
    });
    await t.test('같은 사람이 두 날짜에 방문하면 매일 한 명, 전체는 한 명이고 국가 필터를 함께 적용한다', async () => {
        await pool.query("UPDATE visitor_stats SET created_at = FROM_UNIXTIME(1735657199) WHERE event_id IS NOT NULL");
        await pool.query("UPDATE visitor_stats SET created_at = FROM_UNIXTIME(1735657200) WHERE page_url = '/about'");
        const range = '?period=custom&from=2024-12-31&to=2025-01-01&country=KR';
        const stats = await read(range);
        assert.deepEqual(stats.selected, { visitors: 1, views: 3 });
        assert.deepEqual(stats.daily, [
            { key: '2024-12-31', views: 2, visitors: 1 },
            { key: '2025-01-01', views: 1, visitors: 1 }
        ]);
        assert.deepEqual(stats.devices, [{ key: 'desktop', views: 3, visitors: 1 }]);
        assert.deepEqual((await read('?period=all')).selected, { visitors: 2, views: 4 });
        assert.deepEqual((await read('?period=yesterday')).selected, { visitors: 0, views: 0 });
    });
    await t.test('30일 만료 시 조회에서 즉시 숨기고 IP만 실제로 지운다', async () => {
        await pool.query("UPDATE visitor_stats SET ip_expires_at = UTC_TIMESTAMP() WHERE country = 'KR'");
        const before = await read('/ips?period=all', 'super_admin');
        assert.deepEqual(before.rows.map(row => row.country), ['US']);
        const { purgeExpiredIps } = require('../../models/visitor-stats');
        await Promise.all([purgeExpiredIps(), purgeExpiredIps()]);
        const [rows] = await pool.execute("SELECT COUNT(*) AS n FROM visitor_stats WHERE country = 'KR' AND ip_address IS NULL AND ip_expires_at IS NULL");
        assert.equal(Number(rows[0].n), 3);
        assert.deepEqual((await read('?period=all')).total, { visitors: 2, views: 4 });
        assert.equal((await read('/ips?period=all', 'super_admin')).rows.length, 1);
    });
    await t.test('한 번에 처리 가능한 수를 넘긴 만료 IP도 동시에 정리하고 유효한 IP는 보존한다', async () => {
        await pool.query(`
            INSERT INTO visitor_stats (page_url, ip_address, ip_expires_at)
            SELECT '/expired', INET6_ATON('192.0.2.55'), UTC_TIMESTAMP() - INTERVAL seq SECOND
            FROM seq_1_to_2105
        `);
        const { purgeExpiredIps } = require('../../models/visitor-stats');
        await Promise.all([purgeExpiredIps(), purgeExpiredIps()]);
        const [rows] = await pool.query(`
            SELECT COUNT(*) AS total, COUNT(ip_address) AS ips, COUNT(ip_expires_at) AS expires
            FROM visitor_stats WHERE page_url = '/expired'
        `);
        assert.deepEqual(Object.values(rows[0]).map(Number), [2105, 0, 0]);
        assert.equal((await read('/ips?period=all', 'super_admin')).rows.length, 1);
    });
});
