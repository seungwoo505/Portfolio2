const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const express = require('express');
const nodemailer = require('nodemailer');
const { loadPublicRoute } = require('./helpers/public-route-loader');
const { requestJson } = require('./helpers/http-route-server');

const inquiry = { name: '방문자', email: ' Guest+web@Example.org ', subject: '함께할 프로젝트', message: '안녕하세요.\n원문을 확인해 주세요.' };

const legacyMail = { enabled: true, sender: 'noreply@noonday.io', owner: 'seungwoo@noonday.io' };
function contactRoute(transport, { save = async () => 17, enabled = true, mail = legacyMail } = {}) {
    const router = express.Router();
    router.use((req, _res, next) => {
        req.app.locals.contactTransport = transport;
        next();
    });
    router.use(loadPublicRoute({
        ContactMessages: { createWithRateLimit: save },
        SiteSettings: { getValue: async key => key === 'mail_settings' ? mail : enabled }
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

function captureContactMail() {
    const stream = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
    const deliveries = [];
    let committed = false;
    const router = contactRoute({
        sendMail(options) {
            const mime = stream.sendMail(options);
            deliveries.push({ committed, options, mime });
            return mime;
        }
    }, { save: async () => { committed = true; return 17; } });
    return { router, deliveries };
}

test('문의 저장 후 접수 확인과 담당자 알림을 따로 보내고 답장은 상대방에게 연결한다', async () => {
    const { router, deliveries } = captureContactMail();
    const fields = { cc: 'outsider@example.org', replyTo: 'outsider@example.org' };
    const result = await post(router, fields);
    assert.equal(result.status, 201);
    assert.deepEqual(result.body.data, { id: 17 });
    assert.equal((await post(router, fields)).status, 409);
    assert.equal(deliveries.length, 2);
    const messages = new Map();
    for (const delivery of deliveries) {
        assert.equal(delivery.committed, true);
        const mime = await delivery.mime;
        assert.equal(mime.envelope.from, 'noreply@noonday.io');
        assert.equal(mime.envelope.to.length, 1);
        const [to] = mime.envelope.to;
        const headers = mime.message.toString().split(/\r?\n\r?\n/)[0];
        assert.match(headers, /^From: .*noreply@noonday\.io/m);
        assert.doesNotMatch(headers, /outsider|^(?:B?Cc):|text\/html/im);
        assert.ok(delivery.options.text.includes(inquiry.message));
        assert.doesNotMatch(delivery.options.text, /#17|127\.0\.0\.1|user.agent|::1|참조/);
        messages.set(to, { ...delivery.options, mimeHeaders: headers });
    }
    const receipt = messages.get('guest+web@example.org');
    assert.match(receipt.mimeHeaders, /^To: guest\+web@example\.org$/m);
    assert.match(receipt.mimeHeaders, /^Reply-To: seungwoo@noonday\.io$/m);
    assert.equal(receipt.subject, '[noonday] 문의가 접수되었습니다');
    assert.match(receipt.text, /방문자 님, 문의해 주셔서 감사합니다/);
    assert.match(receipt.text, /함께할 프로젝트\n안녕하세요/);
    assert.match(receipt.text, /이 메일에 답장/);
    assert.match(receipt.text, /직접 남긴 문의가 아니라면/);
    const alert = messages.get('seungwoo@noonday.io');
    assert.match(alert.mimeHeaders, /^To: seungwoo@noonday\.io$/m);
    assert.match(alert.mimeHeaders, /^Reply-To: guest\+web@example\.org$/m);
    assert.equal(alert.subject, '[문의] 함께할 프로젝트 · 포트폴리오');
    assert.equal(alert.text, '방문자 <guest+web@example.org>\n\n' + inquiry.message);
});

test('담당자 알림에는 API 호스트의 고유 식별자를 쓰고 대괄호 뒤에도 알림 출처가 남는다', async () => {
    const { router, deliveries } = captureContactMail();
    const subject = '[채용] Backend';
    const fields = { subject, email: 'guest@gmail.com', messageId: '<fake@other.example>' };
    for (const message of ['같은 제목의 첫 문의', '같은 제목의 두 번째 문의']) {
        assert.equal((await post(router, { ...fields, message })).status, 201);
    }
    const ids = new Set();
    for (const { options, mime } of deliveries) {
        const mail = await mime;
        const headers = mail.message.toString().split(/\r?\n\r?\n/)[0];
        assert.doesNotMatch(headers, /fake@other\.example/);
        if (options.to === 'guest@gmail.com') {
            assert.doesNotMatch(mail.messageId, /@api\.noonday\.io>/);
            continue;
        }
        assert.match(headers, /^Message-ID: <[\da-f-]+@api\.noonday\.io>$/m);
        assert.match(headers, /^Auto-Submitted: auto-generated$/m);
        assert.match(headers, /^Reply-To: guest@gmail\.com$/m);
        assert.equal(options.subject, '[문의] [채용] Backend · 포트폴리오');
        ids.add(mail.messageId);
    }
    assert.equal(ids.size, 2);
});

test('이름과 제목의 줄바꿈이 알림의 추가 헤더로 해석되지 않고 제목은 생략할 수 있다', async () => {
    for (const subject of ['협업 문의\r\nBcc: outsider@example.org', null]) {
        const { router, deliveries } = captureContactMail();
        assert.equal((await post(router, { name: '방문\r\n자', subject })).status, 201);
        assert.equal(deliveries.length, 2);
        for (const { options, mime } of deliveries) {
            const mail = await mime;
            assert.deepEqual(mail.envelope.to, [options.to]);
            assert.doesNotMatch(mail.message.toString().split(/\r?\n\r?\n/)[0], /^(?:B?Cc):/im);
            assert.doesNotMatch(options.subject, /[\r\n]/);
            assert.match(options.text, /^방문 자 /);
            if (!subject && options.to === 'seungwoo@noonday.io') assert.equal(options.subject, '[문의] (제목 없음) · 포트폴리오');
        }
    }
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

test('한쪽 발송 실패가 다른 쪽을 막지 않고 두 건 모두 실패해도 문의는 한 번만 저장된다', async () => {
    for (const [failed, expected] of [
        ['guest+web@example.org', ['seungwoo@noonday.io']],
        ['seungwoo@noonday.io', ['guest+web@example.org']],
        ['both', []]
    ]) {
        let saved = 0;
        let attempts = 0;
        const sent = [];
        const router = contactRoute({ sendMail({ to }) {
            attempts++;
            if (failed === 'both') return Promise.reject(new Error('SMTP unavailable'));
            if (to === failed) throw new Error('SMTP unavailable');
            sent.push(to);
            return Promise.resolve({ accepted: [to], rejected: [] });
        } }, { save: async () => ++saved });
        const result = await post(router);
        assert.equal(result.status, 201);
        assert.equal((await post(router)).status, 409);
        assert.equal(saved, 1);
        assert.equal(attempts, 2);
        assert.deepEqual(sent, expected);
        assert.doesNotMatch(JSON.stringify(result.body), /SMTP|seungwoo@/);
    }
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
    assert.equal(sent.filter(to => to === 'seungwoo@noonday.io').length, 4);
    assert.deepEqual(sent.filter(to => to !== 'seungwoo@noonday.io'), ['guest@example.org', 'guest@example.org', 'guest@example.org', 'other@example.org']);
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

test('메일 설정을 끄거나 발신 주소가 없을 때도 문의는 저장하고 사본 안내를 숨긴다', async () => {
    for (const mail of [null, { ...legacyMail, enabled: false }, { ...legacyMail, sender: '' }]) {
        let saved = 0;
        let sent = 0;
        const router = contactRoute({ sendMail: async () => { sent++; } }, { mail, save: async () => ++saved });
        const state = await requestJson(router, '/contact/status');
        assert.deepEqual(state.body.data, { enabled: true });
        assert.equal((await post(router)).status, 201);
        assert.equal(saved, 1);
        assert.equal(sent, 0);
    }
});

test('저장된 발신자·수신자·템플릿을 사용해 변수는 한 번만 치환한다', async () => {
    const { sendContactEmails } = require('../utils/contact-mail');
    const { mailDefaults } = require('../utils/editor-settings');
    const deliveries = [];
    const config = {
        ...mailDefaults, enabled: true, senderName: '나의 사이트', sender: 'send@example.org', owner: 'team@example.org',
        visitorSubject: '{{name}} 님의 문의 #{{id}}', visitorBody: '{{subject}}\n{{message}}',
        ownerSubject: '{{email}} {{subject}}', ownerBody: '{{id}} {{name}} {{message}}'
    };
    await sendContactEmails({ sendMail: async mail => deliveries.push(mail) }, {
        id: 42, name: '테스트\r\n이름', email: 'guest@example.org', subject: '{{name}}\n제목', message: '문자 그대로 {{email}}'
    }, config);
    const [receipt, alert] = deliveries;
    assert.equal(deliveries.length, 2);
    assert.deepEqual(receipt.from, { name: config.senderName, address: config.sender });
    assert.equal(receipt.replyTo, config.owner);
    assert.equal(receipt.subject, '테스트 이름 님의 문의 #42');
    assert.equal(receipt.text, '{{name}} 제목\n문자 그대로 {{email}}');
    assert.equal(alert.to, config.owner);
    assert.equal(alert.subject, 'guest@example.org {{name}} 제목');
    assert.equal(alert.text, '42 테스트 이름 문자 그대로 {{email}}');
});

test('문의 제목을 비워 두면 관리자가 지정한 대체 문구를 사용한다', async () => {
    const { sendContactEmails } = require('../utils/contact-mail');
    const { mailDefaults } = require('../utils/editor-settings');
    const deliveries = [];
    await sendContactEmails({ sendMail: async mail => deliveries.push(mail) }, {
        ...inquiry, subject: '', id: 18
    }, { ...mailDefaults, ...legacyMail, noSubject: '제목 미기재', ownerSubject: '{{subject}}' });
    assert.equal(deliveries[1].subject, '제목 미기재');
});

test('문의 사본과 담당자 알림을 각각 켜고 꺼도 항상 저장하고 사본 안내는 실제 발송 조건을 따른다', async () => {
    for (const visitorEnabled of [false, true]) for (const ownerEnabled of [false, true]) {
        let saved = 0;
        const deliveries = [];
        const mail = { ...legacyMail, visitorEnabled, ownerEnabled };
        const router = contactRoute({ sendMail: async options => { deliveries.push(options.to); } }, {
            mail, save: async () => ++saved
        });
        const state = await requestJson(router, '/contact/status');
        assert.deepEqual(state.body.data, visitorEnabled ? { enabled: true, emailCopy: true } : { enabled: true });
        assert.equal((await post(router)).status, 201);
        assert.equal(saved, 1);
        assert.deepEqual(deliveries, [visitorEnabled && 'guest+web@example.org', ownerEnabled && mail.owner].filter(Boolean));
    }
});

test('SMTP 서버와 포트, 담당자 메일 식별자 도메인만 환경에 맞춰 변경한다', async t => {
    const { loadContactTransport, sendContactEmails } = require('../utils/contact-mail');
    const { mailDefaults } = require('../utils/editor-settings');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contact-env-'));
    const env = { NODE_ENV: 'production', CONTACT_SMTP_HOST: 'smtp.example.org', CONTACT_SMTP_PORT: '465',
        CONTACT_MESSAGE_ID_DOMAIN: 'alerts.example.org' };
    const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    Object.assign(process.env, env);
    t.after(() => {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const file = path.join(dir, 'test.json');
    fs.writeFileSync(file, JSON.stringify({ user: 'demo', pass: 'fixture-only' }), { mode: 0o600 });
    const transport = loadContactTransport(file);
    assert.equal(transport.options.host, env.CONTACT_SMTP_HOST);
    assert.equal(transport.options.port, 465);
    assert.equal(transport.options.secure, true);
    transport.close();
    const messages = [];
    await sendContactEmails({ sendMail: async mail => messages.push(mail) },
        { ...inquiry, id: 44 }, { ...mailDefaults, ...legacyMail, visitorEnabled: false });
    assert.match(messages[0].messageId, /@alerts\.example\.org>$/);
});
