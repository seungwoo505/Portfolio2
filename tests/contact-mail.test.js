const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const express = require('express');
const nodemailer = require('nodemailer');
const { loadPublicRoute } = require('./helpers/public-route-loader');
const { requestJson, waitFor } = require('./helpers/http-route-server');

const inquiry = { name: '방문자', email: ' Guest+web@Example.org ', subject: '함께할 프로젝트', message: '안녕하세요.\n원문을 확인해 주세요.' };

function contactRoute(transport, { save = async () => 17, enabled = true } = {}) {
    const router = express.Router();
    router.use((req, _res, next) => {
        req.app.locals.contactTransport = transport;
        next();
    });
    router.use(loadPublicRoute({
        ContactMessages: { createWithRateLimit: save },
        SiteSettings: { getValue: async () => enabled }
    }));
    return router;
}

const post = (router, fields = {}) => requestJson(router, '/contact', {
    method: 'POST', body: { ...inquiry, ...fields }
});

test('문의 사본을 발송할 때만 폼에서 발송 안내를 표시할 수 있다', async () => {
    const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
    for (const [mailer, enabled, expected] of [
        [transport, true, { enabled: true, emailCopy: true }],
        [null, true, { enabled: true }],
        [transport, false, { enabled: false }]
    ]) {
        const state = await requestJson(contactRoute(mailer, { enabled }), '/contact/status');
        assert.deepEqual(state.body.data, expected);
    }
});

test('저장된 문의 한 건은 문의자를 받는 사람과 답장 주소로 지정하고 담당자 한 명을 참조한다', async () => {
    const stream = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
    const copies = [];
    let committed = false;
    const router = contactRoute({
        async sendMail(options) {
            const saved = committed;
            copies.push({ saved, options, mime: await stream.sendMail(options) });
        }
    }, { save: async () => { committed = true; return 17; } });
    const fields = { subject: '협업 문의\r\nBcc: outsider@example.org', cc: 'outsider@example.org', replyTo: 'outsider@example.org' };
    const result = await post(router, fields);
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.data, { id: 17 });
    assert.equal((await post(router, fields)).status, 409);
    await waitFor(() => copies.length > 0);
    assert.equal(copies.length, 1);
    const { saved, mime, options } = copies[0];
    assert.equal(saved, true);
    assert.equal(options.subject, '[noonday] 문의가 접수되었습니다');
    assert.doesNotMatch(options.text, /#17/);
    assert.equal(mime.envelope.from, 'noreply@noonday.io');
    assert.deepEqual(mime.envelope.to, ['guest+web@example.org', 'seungwoo@noonday.io']);
    const headers = mime.message.toString().split(/\r?\n\r?\n/)[0];
    assert.match(headers, /^From: .*noreply@noonday\.io/m);
    assert.match(headers, /^To: guest\+web@example\.org$/m);
    assert.match(headers, /^Cc: seungwoo@noonday\.io$/m);
    assert.match(headers, /^Reply-To: guest\+web@example\.org$/m);
    assert.doesNotMatch(headers, /outsider|^Bcc:|text\/html/i);
    assert.match(options.text, /방문자/);
    assert.match(options.text, /협업 문의/);
    assert.ok(options.text.includes(inquiry.message));
    assert.doesNotMatch(options.text, /127\.0\.0\.1|user.agent|::1/i);
});

test('저장 실패, 중복 및 접수 중단 시 메일을 만들지 않는다', async () => {
    const sent = [];
    const transport = { sendMail: async data => sent.push(data) };
    for (const [code, status] of [['CONTACT_DUPLICATE', 409], ['CONTACT_RATE_LIMIT_EXCEEDED', 429], ['DB_ERROR', 500]]) {
        const router = contactRoute(transport, { save: async () => { throw Object.assign(new Error(), { code }); } });
        assert.equal((await post(router)).status, status);
    }
    assert.equal((await post(contactRoute(transport, { enabled: false }))).status, 403);
    assert.deepEqual(sent, []);
});

test('복수 수신자나 헤더 문법이 포함된 이메일은 저장과 발송 전에 거절한다', async () => {
    let writes = 0;
    const router = contactRoute({ sendMail: async () => writes++ }, { save: async () => ++writes });
    for (const email of ['a,b@example.org', 'guest@example.org;other', '<guest@example.org>', 'user@-test.org', 'a..b@example.org', 'a\u0000b@example.org', 'guest@example.org\r\nCc:bad@example.org']) {
        assert.equal((await post(router, { email })).status, 400, email);
    }
    assert.equal(writes, 0);
});

test('SMTP 장애가 발생해도 저장된 문의는 성공으로 응답하고 재접수되지 않는다', async () => {
    let deliveries = 0;
    const router = contactRoute({ async sendMail() { deliveries++; throw new Error('SMTP unavailable'); } });
    const result = await post(router, { subject: null });
    assert.equal(result.status, 201);
    assert.equal((await post(router, { subject: null })).status, 409);
    assert.equal(deliveries, 1);
    assert.doesNotMatch(JSON.stringify(result.body), /SMTP|seungwoo@/);
});

test('같은 수신자에 대한 발송 한도를 넘겨도 문의는 보존하고 다른 주소에는 정상 발송한다', async () => {
    let saved = 0;
    const sent = [];
    const router = contactRoute({ sendMail: async data => { sent.push(data.to); } }, { save: async () => ++saved });
    for (let i = 0; i < 4; i++) {
        const email = i % 2 ? 'Guest@Example.org' : 'guest@example.org';
        assert.equal((await post(router, { email, message: '다른 문의 ' + i })).status, 201);
    }
    assert.equal((await post(router, { email: 'other@example.org' })).status, 201);
    assert.equal(saved, 5);
    assert.deepEqual(sent, ['guest@example.org', 'guest@example.org', 'guest@example.org', 'other@example.org']);
});

test('운영 모드에서 보호된 전용 설정만 읽고 SMTP 연결에는 TLS를 요구한다', t => {
    const { loadContactTransport } = require('../utils/contact-mail');
    const previous = process.env.NODE_ENV;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contact-mail-'));
    t.after(() => {
        if (previous === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previous;
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const file = path.join(dir, 'test.json');
    process.env.NODE_ENV = 'production';
    assert.equal(loadContactTransport(file), null);
    fs.writeFileSync(file, JSON.stringify({ user: 'fixture' }), { mode: 0o600 });
    assert.equal(loadContactTransport(file), null);
    fs.writeFileSync(file, JSON.stringify({ user: 'fixture', pass: 'fixture-only' }));
    fs.chmodSync(file, 0o644);
    assert.equal(loadContactTransport(file), null);
    fs.chmodSync(file, 0o400);
    const link = path.join(dir, 'link.json');
    fs.symlinkSync(file, link);
    assert.equal(loadContactTransport(link), null);
    process.env.NODE_ENV = 'test';
    assert.equal(loadContactTransport(file), null);
    process.env.NODE_ENV = 'production';
    const transport = loadContactTransport(file);
    assert.equal(transport.options.requireTLS, true);
    assert.equal(transport.options.tls.minVersion, 'TLSv1.2');
    assert.equal(transport.options.disableFileAccess, true);
    assert.equal(transport.options.disableUrlAccess, true);
    transport.close();
});
