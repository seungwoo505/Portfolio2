const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { parseEnv } = require('node:util');
const { render } = require('../utils/render-portfolio-env.cjs');

const settings = {
    DB_HOST: '127.0.0.1',
    DB_PORT: '3306',
    DB_SCHEMA: 'sample',
    DB_USER: 'sample-user',
    DB_PASSWORD: "synthetic #value='a' with spaces",
    JWT_SECRET: 'a'.repeat(40),
    JWT_REFRESH_SECRET: 'b'.repeat(40)
};

test('DB 접속 정보는 처음에 모두 필요하고 이후에는 입력한 항목만 변경한다', () => {
    const { DB_HOST, DB_PORT, DB_USER, DB_SCHEMA, ...secrets } = settings;
    const connection = { DB_HOST, DB_PORT, DB_USER, DB_SCHEMA };
    for (const key of Object.keys(connection)) {
        const missing = { ...settings };
        delete missing[key];
        assert.throws(() => render({ previous: '', changes: missing }), { message: key });
    }
    const previous = render({ previous: '', changes: settings });
    const result = parseEnv(render({ previous, changes: { ...secrets, DB_PORT: '3307' } }));
    for (const key of Object.keys(connection)) {
        assert.equal(result[key], key === 'DB_PORT' ? '3307' : connection[key]);
    }
    for (const key of Object.keys(secrets)) {
        const missing = { ...secrets };
        delete missing[key];
        assert.throws(() => render({ previous, changes: missing }), { message: key });
    }
});

test('환경 설정을 Node가 같은 값으로 읽고 기존 선택 설정은 유지한다', () => {
    const previous = render({ previous: '', changes: {
        ...settings, LOG_LEVEL: 'info', REDIS_SOCKET: '/run/test.sock', OPENAI_API_KEY: 'synthetic'
    } });
    const result = parseEnv(render({ previous, changes: { ...settings, LOG_LEVEL: 'warn', OPENAI_API_KEY: null } }));
    assert.deepEqual({ ...result }, {
        MY_HOST: 'https://noonday.io', TRUST_PROXY: '1', ...settings,
        LOG_LEVEL: 'warn', REDIS_SOCKET: '/run/test.sock'
    });
});

test('API 시작에 필요한 설정과 고정된 실행 옵션을 검증한다', () => {
    for (const change of [
        { DB_PASSWORD: 'change_me' }, { DB_PORT: '70000' }, { DB_USER: null },
        { JWT_SECRET: settings.JWT_REFRESH_SECRET }, { JWT_REFRESH_SECRET: 'tiny' },
        { MY_HOST: 'https://unknown.invalid' }, { CORS_ADDITIONAL_ORIGIN: 'http://other.invalid' },
        { REDIS_SOCKET: 'relative' }, { TRUST_PROXY: '-1' }, { LOG_LEVEL: 'invalid' },
        { OPENAI_API_KEY: ' ' }, { ENABLE_VERBOSE_LOGS: 'no' },
        { NODE_ENV: 'development' }, { BIND_HOST: 'localhost' }, { PORT: '4000' },
        { DB_PASSWORD: 'invalid\nmulti-line' }
    ]) {
        assert.throws(() => render({ previous: '', changes: { ...settings, ...change } }));
    }
});

test('잘못된 설정을 거절할 때 항목 이름만 알려 준다', () => {
    assert.throws(() => render({ previous: '', changes: { ...settings, JWT_SECRET: settings.JWT_REFRESH_SECRET } }),
        { message: 'JWT_SECRET' });
    const result = spawnSync(process.execPath, ['--import', 'tsx', require.resolve('../utils/render-portfolio-env.cjs')], {
        input: JSON.stringify({ previous: '', changes: { ...settings, DB_PORT: '0' } }),
        encoding: 'utf8'
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'DB_PORT');
});

test('공개 사이트와 API, 과거 미디어 원본, 메일 도메인을 검증하고 CORS 허용 목록과 대조한다', () => {
    const custom = {
        ...settings, PUBLIC_SITE_URL: 'https://site.example.org', PUBLIC_API_URL: 'https://api.example.org',
        MY_HOST: 'https://site.example.org', LEGACY_MEDIA_ORIGINS: 'https://old.example.org,https://older.example.org',
        CONTACT_SMTP_HOST: 'smtp.example.org', CONTACT_SMTP_PORT: '465', CONTACT_MESSAGE_ID_DOMAIN: 'mail.example.org'
    };
    const result = parseEnv(render({ previous: '', changes: custom }));
    for (const key of Object.keys(custom)) assert.equal(result[key], custom[key]);
    for (const [key, value] of [
        ['PUBLIC_SITE_URL', 'https://wrong.example.org'], ['PUBLIC_API_URL', 'https://u:p@api.example.org'],
        ['LEGACY_MEDIA_ORIGINS', 'https://*.example.org'], ['PUBLIC_SITE_URL', 'http://site.example.org'],
        ['LEGACY_MEDIA_ORIGINS', 'https://127.0.0.1'], ['PUBLIC_API_URL', 'https://api.example.org/x'],
        ['PUBLIC_API_URL', 'https://api.example.org:0'],
        ['CONTACT_SMTP_HOST', 'smtp.example.org:443'], ['CONTACT_SMTP_PORT', '0'], ['CONTACT_SMTP_PORT', '65536'],
        ['CONTACT_MESSAGE_ID_DOMAIN', 'mail@spoof.invalid'], ['CONTACT_MESSAGE_ID_DOMAIN', 'mail.example.org\r\nBcc:']
    ]) assert.throws(() => render({ previous: '', changes: { ...custom, [key]: value } }), '거부할 항목 ' + key);
});
