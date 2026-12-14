const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { configureSecurityMiddleware, mountStaticAssets } = require('../config/security.ts');
const { validateProductionEnv } = require('../utils/env-validation.ts');
const { startRouterServer } = require('./helpers/http-route-server');

const configureApp = (t, values) => {
    for (const key of ['NODE_ENV', 'MY_HOST', 'LOCALHOST', 'CORS_ADDITIONAL_ORIGIN']) {
        const previous = process.env[key];
        if (values[key] === undefined) delete process.env[key];
        else process.env[key] = values[key];
        t.after(() => {
            if (previous === undefined) delete process.env[key];
            else process.env[key] = previous;
        });
    }
    const app = express();
    configureSecurityMiddleware(app);
    app.get('/probe', (_req, res) => res.json({ success: true }));
    return app;
};

test('공개 업로드 이미지 응답에만 같은 사이트의 다른 출처를 허용한다', async t => {
    const app = configureApp(t, { NODE_ENV: 'production', MY_HOST: 'https://noonday.io' });
    const serveStatic = express.static;
    const imageDirectory = path.join(__dirname, '../docs/assets');
    t.mock.method(express, 'static', (_root, options) => serveStatic(imageDirectory, options));
    mountStaticAssets(app);
    const server = await startRouterServer(app);
    t.after(server.close);

    for (const [url, status, policy] of [
        ['/uploads/images/mainImage.png', 200, 'same-site'],
        ['/uploads/images/missing.png', 404, 'same-origin'],
        ['/probe', 200, 'same-origin']
    ]) {
        const response = await fetch(server.baseUrl + url, { method: 'HEAD' });
        assert.equal(response.status, status, url);
        assert.equal(response.headers.get('cross-origin-resource-policy'), policy, url);
    }
});

// URL 검증에서 허용한 주소를 원문 비교하면 브라우저가 보내는 정규 Origin과 달라 실패한다.
for (const configured of ['https://portfolio.test/', ' HTTPS://PORTFOLIO.TEST:443/app?view=home#top ']) {
    test(`운영 URL ${configured}의 정규 Origin을 CORS에서 허용한다`, async t => {
        const validation = validateProductionEnv({
            NODE_ENV: 'production', DB_HOST: 'db.internal', DB_PORT: '3306', DB_USER: 'portfolio',
            DB_PASSWORD: 'strong-database-password', DB_SCHEMA: 'portfolio',
            JWT_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), MY_HOST: configured
        });
        assert.deepEqual(validation, { ok: true, errors: [] });
        const server = await startRouterServer(configureApp(t, { NODE_ENV: 'production', MY_HOST: configured }));
        t.after(server.close);
        for (const origin of ['https://portfolio.test', 'https://portfolio.test.attacker.invalid', 'https://other.test']) {
            const response = await fetch(server.baseUrl + '/probe', { headers: { Origin: origin } });
            assert.equal(response.status, 200);
            assert.equal(response.headers.get('access-control-allow-origin'), origin === 'https://portfolio.test' ? origin : null);
            await response.json();
        }
    });
}

test('LOCALHOST URL도 기본 포트와 경로를 제거한 Origin으로 preflight를 허용한다', async t => {
    const server = await startRouterServer(configureApp(t, { LOCALHOST: 'HTTP://LOCALHOST:80/dev/' }));
    t.after(server.close);
    const response = await fetch(server.baseUrl + '/probe', {
        method: 'OPTIONS', headers: { Origin: 'http://localhost', 'Access-Control-Request-Method': 'GET' }
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost');
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
});

test('운영 호스트 두 개와 localhost의 정확한 Origin을 preflight에서 허용한다', async t => {
    const app = configureApp(t, {
        NODE_ENV: 'production',
        MY_HOST: 'https://seungwoo.i234.me',
        LOCALHOST: 'http://localhost:3000',
        CORS_ADDITIONAL_ORIGIN: ' HTTPS://NOONDAY.IO:443/app?view=home#top '
    });
    const server = await startRouterServer(app);
    t.after(server.close);

    const expectedOrigins = [
        ['https://seungwoo.i234.me', 'https://seungwoo.i234.me'],
        ['http://localhost:3000', 'http://localhost:3000'],
        ['https://noonday.io', 'https://noonday.io'],
        ['https://noonday.io.example.invalid', null],
        ['https://seungwoo.i234.me.example.invalid', null],
        ['https://other.example.invalid', null],
        ['http://noonday.io', null]
    ];
    for (const [origin, expected] of expectedOrigins) {
        const response = await fetch(server.baseUrl + '/probe', {
            method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' }
        });
        assert.equal(response.status, 204);
        assert.equal(response.headers.get('access-control-allow-origin'), expected, origin);
    }
});

test('추가 운영 CORS 설정은 HTTP URL을 허용하지 않는다', async t => {
    const app = configureApp(t, {
        NODE_ENV: 'production',
        MY_HOST: 'https://seungwoo.i234.me',
        CORS_ADDITIONAL_ORIGIN: 'http://noonday.io'
    });
    const server = await startRouterServer(app);
    t.after(server.close);

    const response = await fetch(server.baseUrl + '/probe', {
        method: 'OPTIONS', headers: { Origin: 'http://noonday.io', 'Access-Control-Request-Method': 'GET' }
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
});

for (const nodeEnv of ['development', 'production']) {
    test(`${nodeEnv}에서 설정된 개발 포트의 루프백 Origin만 개발 별칭으로 허용한다`, async t => {
        const app = configureApp(t, { NODE_ENV: nodeEnv, LOCALHOST: 'http://localhost:3000' });
        const server = await startRouterServer(app);
        t.after(server.close);
        const expected = new Set(nodeEnv === 'development'
            ? ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']
            : ['http://localhost:3000']);
        for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'http://127.0.0.1:3001', 'https://127.0.0.1:3000']) {
            const response = await fetch(server.baseUrl + '/probe', {
                method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' }
            });
            assert.equal(response.status, 204);
            assert.equal(response.headers.get('access-control-allow-origin'), expected.has(origin) ? origin : null, origin);
        }
    });
}

for (const configured of ['not-a-url', 'file:///portfolio', 'ftp://portfolio.test']) {
    test(`잘못된 CORS 설정 ${configured}로 외부 Origin이나 null을 허용하지 않는다`, async t => {
        const server = await startRouterServer(configureApp(t, { MY_HOST: configured }));
        t.after(server.close);
        for (const origin of ['null', 'https://portfolio.test']) {
            const response = await fetch(server.baseUrl + '/probe', { headers: { Origin: origin } });
            assert.equal(response.status, 200);
            assert.equal(response.headers.get('access-control-allow-origin'), null);
            await response.json();
        }
    });
}
