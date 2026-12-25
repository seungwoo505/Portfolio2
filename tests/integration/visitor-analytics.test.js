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
    const ddl = ['011_visitor_stats.sql', '012_visitor_log_history.sql']
        .map(name => fs.readFileSync(require.resolve('../../migrations/' + name), 'utf8')).join('\n');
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

    await pool.query('CREATE TABLE projects (slug varchar(255), is_published boolean, title varchar(255))');
    await pool.query("INSERT INTO projects VALUES ('noonday', TRUE, '정오'), ('hidden', FALSE, '비공개 프로젝트'), ('sample', TRUE, '복원한 프로젝트')");
    await pool.query('CREATE TABLE blog_posts LIKE projects');
    await pool.query("INSERT INTO blog_posts VALUES ('example', TRUE, '블로그 예시'), ('hidden', FALSE, '비공개 글')");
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
    await t.test('국가가 비어 있어도 기간 전체 순방문자와 미확인 국가를 구분한다', async () => {
        await pool.query("UPDATE visitor_stats SET country = NULL WHERE page_url = '/about'");
        try {
            const stats = await read('?period=all');
            assert.deepEqual(stats.selected, { views: 4, visitors: 2 });
            assert.deepEqual(stats.countries.find(item => item.key === null), { key: null, views: 1, visitors: 1 });
            const kr = await read('?period=all&country=KR');
            assert.deepEqual(kr.countries, stats.countries);
            assert.deepEqual(kr.selected, { views: 2, visitors: 1 });
            assert.deepEqual((await read('?period=all&country=FR')).selected, { views: 0, visitors: 0 });
        } finally {
            await pool.query("UPDATE visitor_stats SET country = 'KR' WHERE page_url = '/about'");
        }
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
    await t.test('IP 상세는 최고 관리자만 조회하며 IP 대신 목록의 기록 번호를 사용한다', async () => {
        const endpoint = '/ips/pages?period=all&recordId=';
        assert.equal((await get(endpoint + '1', '')).status, 401);
        assert.equal((await get(endpoint + '1')).status, 403);
        for (const value of ['', '0', '-1', '1.2', '2147483648', '1&recordId=2', '1&order=random', '1&page=0', '1&dataset=both']) {
            assert.equal((await get(endpoint + value, 'super_admin')).status, 400, value);
        }
        const { rows } = await read('/ips?period=all', 'super_admin');
        const [kr, us] = rows;
        assert.ok(Number.isInteger(kr.recordId) && kr.recordId !== us.recordId);
        const detail = await read(endpoint + kr.recordId, 'super_admin');
        assert.equal(detail.dataset, 'live');
        assert.equal(detail.order, 'pages');
        assert.equal(detail.rows.length, 3);
        assert.deepEqual(detail.rows.find(r => r.path === '/projects/noonday'), {
            path: '/projects/noonday', title: '정오', available: true, count: 1, at: '2024-12-31T14:59:59.000Z'
        });
        assert.ok(!JSON.stringify(detail).includes(ip) && !JSON.stringify(detail).includes(visitorId));
        const ordered = await read(endpoint + kr.recordId + '&order=timeline', 'super_admin');
        assert.deepEqual(ordered.rows.map(r => [r.position, r.path]), [[1, '/'], [2, '/projects/noonday'], [3, '/about']]);
        assert.equal(ordered.rows.at(-1).at, '2024-12-31T15:00:00.000Z');
        const ipv6 = await read(endpoint + us.recordId, 'super_admin');
        assert.deepEqual(ipv6.rows.map(r => r.path), ['/']);
        assert.deepEqual((await read(endpoint + kr.recordId + '&country=US', 'super_admin')).rows, []);
        assert.deepEqual((await read('/ips/pages?recordId=' + kr.recordId + '&dataset=legacy', 'super_admin')).rows, []);
        const day = '/ips/pages?recordId=' + kr.recordId + '&period=custom&from=2025-01-01&to=2025-01-01';
        assert.deepEqual((await read(day, 'super_admin')).rows.map(r => r.path), ['/about']);
        await pool.query("UPDATE visitor_stats SET ip_expires_at = UTC_TIMESTAMP() WHERE page_url='/about'");
        assert.deepEqual((await read(endpoint + kr.recordId, 'super_admin')).rows, []);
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
    await t.test('로그 복원은 한 번만 반영하고 배포 이후 집계·IP와 분리한다', async () => {
        const { parseLog, parseArchive, archive, restore } = require('../../scripts/import-visitor-logs');
        const log = (time, page, address) =>
            `2026-12-22 ${time} INFO request.ok req=${randomUUID()} method=POST path=/public/${page}/view status=200 duration=5ms ip=${address}`;
        const rows = parseLog([
            log('14:59:59', 'posts/example', ip), log('15:00:00', 'projects/sample', ip),
            log('15:00:01', 'posts/example', '2001:4860:4860::8888')
        ].join('\n'));
        const connection = await pool.getConnection();
        try {
            await connection.query('SET timestamp = 1798020000');
            assert.equal(await restore(connection, rows), 3);
            assert.equal(await restore(connection, rows), 0);
            assert.equal(await restore(connection, parseArchive(archive(rows))), 0);
            await assert.rejects(restore(connection, rows.slice(1)));
            await assert.rejects(restore(connection, rows.map(row => ({ ...row, path: '/blog/other' }))));
        } finally {
            await connection.query('SET timestamp = DEFAULT');
            connection.release();
        }
        const [stored] = await pool.query(`
            SELECT COUNT(*) AS n, COUNT(event_id) AS events, COUNT(visitor_id) AS visitors,
                COUNT(ip_address) AS ips, COUNT(source) AS sources, COUNT(device) AS devices,
                COUNT(IF(TIMESTAMPDIFF(SECOND, '1970-01-01 00:00:00', ip_expires_at) - UNIX_TIMESTAMP(created_at) = 2592000, 1, NULL)) AS timed
            FROM visitor_stats WHERE legacy_request_id IS NOT NULL
        `);
        assert.deepEqual(Object.values(stored[0]).map(Number), [3, 0, 0, 3, 0, 0, 3]);
        assert.equal((await get('?dataset=both')).status, 400);
        assert.equal((await get('/ips?dataset=legacy')).status, 403);
        assert.equal((await get('/ips?dataset=legacy', '')).status, 401);
        const history = await read('?dataset=legacy');
        assert.equal(history.dataset, 'legacy');
        assert.deepEqual(history.selected, { requests: 3, uniqueIps: 2 });
        assert.deepEqual(history.daily, [
            { key: '2026-12-22', requests: 1, uniqueIps: 1 }, { key: '2026-12-23', requests: 2, uniqueIps: 2 }
        ]);
        assert.deepEqual(history.pages[0], { key: '/blog/example', requests: 2, uniqueIps: 2 });
        assert.deepEqual(history.countries[0], { key: 'KR', requests: 2, uniqueIps: 1 });
        assert.ok(!JSON.stringify(history).includes(ip) && !('total' in history) && !('devices' in history));
        const range = '?dataset=legacy&period=custom&country=KR&from=2026-12-23&to=2026-12-23';
        assert.deepEqual((await read(range)).selected, { uniqueIps: 1, requests: 1 });
        assert.deepEqual((await read('?period=all')).total, { visitors: 2, views: 4 });
        assert.equal((await read('/ips?period=all', 'super_admin')).rows.length, 1);
        await pool.query('UPDATE visitor_stats SET ip_expires_at = UTC_TIMESTAMP() + INTERVAL 1 DAY WHERE legacy_request_id IS NOT NULL');
        const ips = await read('/ips' + range, 'super_admin');
        const { recordId } = ips.rows[0];
        assert.ok(Number.isInteger(recordId));
        assert.deepEqual(ips.rows, [{ recordId, ip, country: 'KR', requests: 1, lastSeen: '2026-12-22T15:00:00.000Z' }]);
        const day = await read('/ips/pages' + range + '&recordId=' + recordId, 'super_admin');
        assert.deepEqual(day.rows, [{ path: '/projects/sample', title: '복원한 프로젝트', available: true, count: 1, at: '2026-12-22T15:00:00.000Z' }]);
        const all = await read('/ips?dataset=legacy', 'super_admin');
        const url = '/ips/pages?dataset=legacy&recordId=' + all.rows.find(row => row.country === 'KR').recordId;
        const timeline = await read(url + '&order=timeline', 'super_admin');
        assert.deepEqual(timeline.rows.map(r => [r.position, r.title]), [[1, '블로그 예시'], [2, '복원한 프로젝트']]);
        assert.deepEqual((await read(url.replace('legacy', 'live') + '&period=all', 'super_admin')).rows, []);
        assert.equal((await get(url)).status, 403);
        await pool.query('UPDATE visitor_stats SET ip_expires_at = UTC_TIMESTAMP() WHERE legacy_request_id IS NOT NULL');
        assert.equal((await read('/ips?dataset=legacy', 'super_admin')).rows.length, 0);
        assert.deepEqual((await read(url, 'super_admin')).rows, []);
        await require('../../models/visitor-stats').purgeExpiredIps();
        const retry = await pool.getConnection();
        try {
            assert.equal(await restore(retry, rows), 0);
        } finally { retry.release(); }
        const [purged] = await pool.query('SELECT COUNT(ip_address) AS ips FROM visitor_stats WHERE legacy_request_id IS NOT NULL');
        assert.equal(Number(purged[0].ips), 0);
        assert.deepEqual((await read('?dataset=legacy')).selected, history.selected);
    });
    await t.test('원문 없는 백업과 30일이 지난 원본은 통계만 복원하고 중간 오류는 전부 롤백한다', async () => {
        const { parseLog, parseArchive, archive, restore } = require('../../scripts/import-visitor-logs');
        const input = ['01', '02'].map(second =>
            `2026-12-15 01:10:${second} INFO request.ok req=${randomUUID()} method=POST path=/public/posts/one/view status=200 duration=1ms ip=${ip}`
        ).join('\n');
        const rows = parseLog(input);
        const connection = await pool.getConnection();
        try {
            await connection.query('DELETE FROM visitor_stats WHERE legacy_request_id IS NOT NULL');
            await connection.query('SET timestamp = 1798020000');
            await connection.query(`CREATE TRIGGER fail_second BEFORE INSERT ON visitor_stats FOR EACH ROW
                BEGIN IF NEW.legacy_request_id = UNHEX('${rows[1].id}') THEN SIGNAL SQLSTATE '45000'; END IF; END`);
            await assert.rejects(restore(connection, rows), { sqlState: '45000' });
            await connection.query('DROP TRIGGER fail_second');
            assert.deepEqual((await read('?dataset=legacy')).selected, { requests: 0, uniqueIps: 0 });
            for (const snapshot of [parseArchive(archive(rows)), rows]) {
                if (snapshot === rows) await connection.query('SET timestamp = ' + (Math.max(...rows.map(r => r.at)) + 2592000));
                assert.equal(await restore(connection, snapshot), 2);
                const [stored] = await connection.query('SELECT COUNT(ip_address) AS raw, COUNT(ip_expires_at) AS expires FROM visitor_stats WHERE legacy_request_id IS NOT NULL');
                assert.deepEqual(Object.values(stored[0]).map(Number), [0, 0]);
                assert.deepEqual((await read('?dataset=legacy')).selected, { requests: 2, uniqueIps: 1 });
                await connection.query('DELETE FROM visitor_stats WHERE legacy_request_id IS NOT NULL');
            }
        } finally {
            await connection.query('SET timestamp = DEFAULT');
            connection.release();
        }
    });
    await t.test('같은 IP라도 국가와 만료 시각을 구분하고 비공개 제목을 숨기며 시간순 20건씩 조회한다', async () => {
        async function add(path, country = 'KR', valid = true) {
            await pool.execute(`INSERT INTO visitor_stats
                (page_url, country, ip_address, ip_expires_at, event_id, visitor_id, created_at)
                VALUES (?, ?, INET6_ATON('192.0.2.20'), UTC_TIMESTAMP() + INTERVAL ? SECOND, UNHEX(REPLACE(UUID(), '-', '')), UNHEX(REPLACE(UUID(), '-', '')), FROM_UNIXTIME(1735657200))`,
            [path, country, valid ? 3600 : -1]);
        }
        for (let i = 0; i < 21; i++) await add('/blog/example');
        await add('/projects/hidden');
        await add('/blog/missing');
        await add('/contact', 'US');
        await add('/contact', null);
        await add('/blog/example', 'ZZ');
        await add('/blog/hidden', 'KR', false);
        await add('/about');
        const ips = await read('/ips?period=all', 'super_admin');
        const entry = ips.rows.find(row => row.ip === '192.0.2.20' && row.country === 'KR');
        assert.equal(entry.views, 24);
        const url = '/ips/pages?period=all&recordId=' + entry.recordId;
        await add('/blog/example');
        const pages = await read(url, 'super_admin');
        assert.deepEqual(pages.rows.map(r => [r.path, r.count, r.available]), [
            ['/blog/example', 21, true], ['/about', 1, true], ['/blog/missing', 1, false], ['/projects/hidden', 1, false]
        ]);
        assert.ok(!JSON.stringify(pages).includes('비공개 프로젝트'));
        assert.ok(pages.rows.filter(r => !r.available).every(r => r.title === null));
        const first = await read(url + '&order=timeline', 'super_admin');
        const next = await read(url + '&order=timeline&page=2', 'super_admin');
        assert.equal(first.hasNext, true);
        assert.equal(first.rows.length, 20);
        assert.equal(next.hasNext, false);
        assert.deepEqual(next.rows.map(r => [r.position, r.path]), [
            [21, '/blog/example'], [22, '/projects/hidden'], [23, '/blog/missing'], [24, '/about']
        ]);
        const missing = ips.rows.find(row => row.ip === '192.0.2.20' && row.country === null);
        const detail = '/ips/pages?period=all&recordId=' + missing.recordId;
        for (const order of ['pages', 'timeline']) {
            const result = await read(detail + '&order=' + order, 'super_admin');
            assert.deepEqual(result.rows.map(row => row.path), ['/contact']);
        }
        assert.deepEqual((await read(detail + '&country=ZZ', 'super_admin')).rows, []);
    });
});
