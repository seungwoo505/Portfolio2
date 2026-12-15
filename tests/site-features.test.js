const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSettingsPayload } = require('../routes/admin/settings/validation');
const { stubRootModule } = require('./helpers/module-loader');

const normalize = (key, value, extra) => normalizeSettingsPayload({ [key]: { value, ...extra } });

test('동작을 바꾸는 설정은 형식과 범위를 서버에서도 제한한다', () => {
    for (const [key, value] of [
        ['max_login_attempts', 1], ['max_login_attempts', 11],
        ['session_timeout', 4], ['session_timeout', 721], ['session_timeout', '10m'],
        ['enable_2fa', true], ['enable_comments', {}], ['maintenance_mode', 'nope'],
        ['enable_rss', null], ['primary_color', 'red'], ['secondary_color', '#123456;'],
        ['font_family', 'url(x)'], ['dark_mode', 'manual'],
        ['allowed_file_types', ['svg']], ['allowed_file_types', []], ['allowed_file_types', 'jpg'],
        ['contact_phone', 'abc'], ['contact_address', 'a'.repeat(201)],
        ['feature.enable_comments', true], ['FEATURE.session_timeout', true]
    ]) assert.ok(normalize(key, value).error, key);

    for (const [key, value] of [['max_login_attempts', 4], ['session_timeout', 45], ['maintenance_mode', true],
        ['allowed_file_types', ['jpeg', 'webp']]]) {
        const { settings } = normalize(key, value);
        assert.equal(settings[key].is_public, false);
        assert.deepEqual(settings[key].value, value);
        assert.ok(normalize(key, value, { is_public: true }).error);
    }
    for (const key of ['enable_comments', 'enable_rss']) {
        const { settings } = normalize(key, true, { is_public: true });
        assert.equal(settings[key].type, 'boolean');
        assert.equal(settings[key].is_public, true);
        assert.equal(normalize(key, true, { is_public: false }).settings[key].is_public, false);
    }
    const { defaultVisibility } = require('../utils/site-features');
    assert.equal(defaultVisibility('contact_phone'), false);
    assert.equal(defaultVisibility('contact_address'), false);
    assert.equal(defaultVisibility('enable_rss'), true);
    assert.equal(defaultVisibility('enable_comments'), true);
    assert.equal(normalize('contact_address', '서울', { is_public: true }).settings.contact_address.is_public, true);
});

test('공개 여부의 배열 입력과 공백만 다른 설정 이름의 중복을 거부한다', () => {
    assert.ok(normalize('contact_phone', '02-123-1234', { is_public: [true] }).error);
    assert.ok(normalizeSettingsPayload({ enable_rss: { value: true }, ' enable_rss ': { value: false } }).error);
});

test('미지원 시절에 저장된 값은 활성화하지 않고 명시적으로 바꾼 항목만 사용한다', async () => {
    const rows = [
        ['enable_2fa', 'true', 'boolean', 1], ['enable_comments', 'true', 'boolean', 1], ['primary_color', '#123456', 'string', 1],
        ['maintenance_mode', 'true', 'boolean', 0], ['contact_phone', '예전 번호', 'string', 1],
        ['site_title', '포트폴리오', 'string', 1], ['feature.enable_rss', 'true', 'boolean', 1],
        ['feature.session_timeout', '20', 'number', 1], ['feature.primary_color', '#224466', 'string', 1],
        ['feature.contact_address', '서울', 'string', 0]
    ].map(([setting_key, setting_value, setting_type, is_public]) => ({ setting_key, setting_value, setting_type, is_public }));
    stubRootModule(['models', 'db-utils.ts'], {
        executeQuery: async sql => rows.filter(r => !/WHERE is_public/i.test(sql) || r.is_public),
        executeQuerySingle: async (_sql, [key]) => rows.find(r => r.setting_key === key) ?? null
    });
    const model = require('../models/site-settings');
    assert.deepEqual(await model.getPublicSettings(), { site_title: '포트폴리오', enable_rss: true, primary_color: '#224466' });
    const admin = await model.getAllSettings();
    assert.equal(admin.contact_address.value, '서울');
    assert.equal(admin.session_timeout.value, 20);
    assert.equal(admin.maintenance_mode.inactive, true);
    assert.equal(admin.maintenance_mode.value, true);
    assert.equal(admin.enable_2fa.inactive, true);
    assert.equal(admin.contact_phone.inactive, true);
    assert.equal(admin.contact_phone.value, '예전 번호');
    assert.equal(admin.primary_color.value, '#224466');
    assert.equal(admin.primary_color.inactive, undefined);
    assert.equal(await model.getValue('enable_2fa'), null);
    assert.equal(await model.getValue('maintenance_mode'), null);
    assert.equal(await model.getValue('enable_rss'), true);
});
