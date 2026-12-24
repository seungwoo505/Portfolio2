const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { requestMeta } = require('../logger/request-meta');
const { createNoopLogger, stubRootModule } = require('./helpers/module-loader');
stubRootModule('log.ts', createNoopLogger());

function visit(overrides = {}) {
    const { buildVisit } = require('../utils/visitor-analytics');
    return buildVisit({
        path: '/', visitorId: randomUUID(), eventId: randomUUID(), referrer: '',
        ...overrides
    }, '::ffff:223.130.195.95', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Mobile', 'https://noonday.io');
}

test('유효한 포트폴리오 경로와 익명 ID만 받고, 경로에 쿼리·개인정보를 기록하지 않는다', () => {
    const event = visit({ path: '/blog/%ED%95%9C%EA%B8%80-1', referrer: 'www.google.co.kr', ip: '8.8.8.8', country: 'JP' });
    assert.equal(event.path, '/blog/한글-1');
    assert.equal(event.source, 'google');
    assert.equal(event.ip, '223.130.195.95');
    assert.equal(event.country, 'KR');
    assert.equal(event.device, 'mobile');
    for (const path of ['/', '/blog', '/projects', '/about', '/settings', '/contact', '/projects/noonday']) {
        assert.equal(visit({ path }).path, path);
    }
    for (const path of ['/admin', '/admin-login', '/blog//x', '/?password=123', '/blog/test%2Fadmin',
        '/about#section', 'https://noonday.io', '/unknown', '/blog/%ZZ', '/projects/..', [], null]) {
        assert.equal(visit({ path }), null, String(path));
    }
    assert.equal(visit({ visitorId: 'loginname' }), null);
    assert.equal(visit({ eventId: 1 }), null);
});

test('검색 로봇은 제외하고 IP·도메인·전체 User-Agent를 유입 경로에 그대로 저장하지 않는다', () => {
    const { buildVisit } = require('../utils/visitor-analytics');
    const data = { path: '/', visitorId: randomUUID(), eventId: randomUUID() };
    const build = (ua, ip = '2001:4860:4860::8888') => buildVisit(data, ip, ua, 'https://noonday.io');
    assert.equal(build('Mozilla/5.0 (compatible; Googlebot/2.1)'), null);
    assert.equal(build('facebookexternalhit/1.1'), null);
    assert.equal(build('Mozilla/5.0 (iPad; CPU OS) Mobile').device, 'tablet');
    assert.equal(build('Mozilla/5.0 (X11; Linux)').country, 'US');
    assert.equal(build('Mozilla/5.0', '127.0.0.1').country, 'ZZ');
    assert.equal(build('Mozilla/5.0', 'bad-ip'), null);
    assert.equal(visit().source, 'direct');
    assert.equal(visit({ referrer: 'noonday.io' }).source, 'internal');
    assert.equal(visit({ referrer: 'm.search.naver.com' }).source, 'naver');
    assert.equal(visit({ referrer: 'github.com' }).source, 'github');
    for (const referrer of ['google.com.evil.org', 'private.example.org', '8.8.8.8', '[2001:db8::1]']) {
        assert.equal(visit({ referrer }).source, 'other');
    }
});

test('국가 조회에 실패해도 미확인 국가로 방문을 기록한다', t => {
    const geoip = require('geoip-country');
    t.mock.method(geoip, 'lookup', () => { throw new Error('국가 데이터 조회 오류'); });
    assert.equal(visit().country, 'ZZ');
});

test('자정 전후·윤년·연도 경계와 전체 기간을 한국 시간의 반열린 구간으로 변환한다', () => {
    const { analyticsFilter } = require('../utils/visitor-analytics');
    const filter = (query, date = '2026-12-31T15:00:00Z') => analyticsFilter(query, new Date(date));
    const today = filter({ period: 'today' });
    assert.equal(today.today, '2027-01-01');
    assert.equal(today.from, '2027-01-01');
    assert.equal(today.to, '2027-01-01');
    assert.equal(today.start, Date.parse('2026-12-31T15:00:00Z') / 1000);
    assert.equal(today.end, Date.parse('2027-01-01T15:00:00Z') / 1000);
    assert.equal(filter({ period: 'yesterday' }).to, '2026-12-31');
    assert.equal(filter({ period: '7d' }).from, '2026-12-26');
    assert.equal(filter({ period: '30d' }).from, '2026-12-03');
    assert.equal(filter({ period: 'all' }).from, null);
    assert.equal(filter({ period: 'today' }, '2026-12-31T14:59:59.999Z').today, '2026-12-31');
    assert.equal(filter({ period: 'custom', from: '2024-02-29', to: '2024-03-01', country: 'KR' }).country, 'KR');
    for (const query of [
        { period: 'year' }, { period: ['all'] }, { country: 'KR OR 1' }, { country: ['KR'] },
        { period: 'custom', from: '2026-02-29', to: '2026-03-01' },
        { period: 'custom', from: '2026-12-12', to: '2026-12-11' },
        { period: 'custom', from: '2027-01-01', to: '2027-01-02' },
        { period: 'custom', from: '2026-01-01' }
    ]) assert.equal(filter(query), null, JSON.stringify(query));
});

test('이전 로그는 남아 있는 구간과 배포 직전까지만 조회하며 잘못된 구분값을 거부한다', () => {
    const { analyticsFilter } = require('../utils/visitor-analytics');
    const filter = query => analyticsFilter(query, new Date('2027-01-05T12:00:00Z'));
    assert.equal(filter({}).dataset, 'live');
    const history = filter({ dataset: 'legacy' });
    assert.equal(history.from, '2026-12-15');
    assert.equal(history.to, '2026-12-23');
    assert.equal(history.start, 1797296366);
    assert.equal(history.end, 1798018821);
    const day = filter({ dataset: 'legacy', period: 'custom', from: '2026-12-23', to: '2026-12-23' });
    assert.equal(day.start, Date.parse('2026-12-22T15:00:00Z') / 1000);
    assert.equal(day.end, history.end);
    for (const query of [
        { dataset: 'both' }, { dataset: ['legacy'] }, { dataset: 'legacy', period: '7d' },
        { dataset: 'legacy', period: 'custom', from: '2026-12-14', to: '2026-12-20' },
        { dataset: 'legacy', period: 'custom', from: '2026-12-23', to: '2026-12-24' }
    ]) assert.equal(filter(query), null);
});

test('방문 기록 요청의 IP가 일반 요청 로그에 남지 않고 다른 요청의 로깅은 유지된다', () => {
    const req = { method: 'POST', originalUrl: '/public/visits', ip: '203.0.113.9' };
    assert.equal(requestMeta(req).ip, undefined);
    assert.equal(requestMeta({ ...req, originalUrl: '/PUBLIC/visits/?foo=1' }).ip, undefined);
    assert.equal(requestMeta({ ...req, originalUrl: '/admin/login' }).ip, '203.0.113.9');
});

test('방문 수집 실패와 타임아웃 로그에도 IP와 요청 본문을 남기지 않는다', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const logs = [];
    stubRootModule('log.ts', { warn: (_, data) => logs.push(data), error: (_, data) => logs.push(data), redact: x => x });
    const { errorHandler } = require('../middleware/error-handlers');
    const { requestTimeoutMiddleware } = require('../middleware/request-timeout');
    const req = { method: 'POST', originalUrl: '/public/visits', headers: {}, ip: '203.0.113.9', body: { visitorId: 'test' } };
    const res = { status() { return this; }, json() {}, once() {} };
    errorHandler(new SyntaxError('JSON 파싱 오류 203.0.113.9'), req, res);
    requestTimeoutMiddleware(req, res, () => {});
    t.mock.timers.tick(require('../middleware/request-timeout').REQUEST_TIMEOUT);
    assert.equal(logs.length, 2);
    for (const entry of logs) {
        assert.equal(entry.ip, undefined);
        assert.equal(entry.body, undefined);
        assert.doesNotMatch(JSON.stringify(entry), /203\.0\.113\.9/);
    }
});
