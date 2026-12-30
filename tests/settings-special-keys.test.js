const test = require('node:test');
const assert = require('node:assert/strict');
const { clearRootModules, stubRootModule } = require('./helpers/module-loader');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');
const { loadPublicRoute } = require('./helpers/public-route-loader');
const { requestJson: publicRequest } = require('./helpers/http-route-server');

function loadSettings(initialRows = []) {
    clearRootModules([
        ['models', 'site-settings.ts'], ['models', 'site-settings', 'index.ts'],
        ['models', 'site-settings', 'common.ts'], ['models', 'site-settings', 'reads.ts'],
        ['models', 'site-settings', 'writes.ts'], ['models', 'site-settings', 'values.ts']
    ]);
    const rows = new Map(initialRows.map(row => [row.setting_key, { ...row }]));
    const query = async (sql, params = []) => {
        const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
        if (normalized.startsWith('insert into site_settings')) {
            const [key, value, type, isPublic, description] = params;
            const previous = rows.get(key);
            rows.set(key, {
                setting_key: key, setting_value: value, setting_type: type,
                is_public: Number(isPublic),
                description: !previous || normalized.includes('description = values(description)')
                    ? description : previous.description,
                updated_at: '2026-10-15'
            });
            return { affectedRows: 1 };
        }
        if (normalized.startsWith('select * from site_settings where setting_key = ?')) {
            return rows.has(params[0]) ? [{ ...rows.get(params[0]) }] : [];
        }
        if (normalized.startsWith('select * from site_settings')) {
            return [...rows.values()]
                .filter(row => !normalized.includes('where is_public = true') || row.is_public === 1)
                .map(row => ({ ...row }));
        }
        throw new Error(`예상하지 못한 설정 SQL: ${normalized}`);
    };
    const connection = { execute: async (sql, params) => [await query(sql, params)] };
    stubRootModule(['models', 'db-utils.ts'], {
        executeQuery: query,
        executeQuerySingle: async (sql, params) => (await query(sql, params))[0] || null,
        executeConnectionQuery: async (conn, sql, params) => (await conn.execute(sql, params))[0],
        executeConnectionQuerySingle: async (conn, sql, params) => (await conn.execute(sql, params))[0][0] || null,
        executeTransaction: async callback => callback(connection)
    });
    return require('../models/site-settings.ts');
}

const storedSpecialSetting = {
    setting_key: '__proto__', setting_value: '{"marker":"원래 값"}',
    setting_type: 'json', is_public: 1, description: null, updated_at: '2026-10-15'
};

test('특수 이름 설정도 관리자 저장과 재조회에서 값을 보존한다', async () => {
    const SiteSettings = loadSettings();
    const router = loadAdminRoute(['routes', 'admin', 'settings.ts'], [{
        segments: ['models', 'site-settings.ts'], moduleExports: SiteSettings
    }]);
    const saved = await requestJson(router, '/settings', {
        method: 'PUT', body: { settings: JSON.parse('{' +
            '"__proto__":{"value":{"marker":"저장 값"},"type":"json","is_public":true},' +
            '"constructor":{"value":"일반 문자열","type":"string","is_public":true},' +
            '"toString":{"value":null,"type":"string","is_public":false}' +
        '}') }
    });
    assert.equal(saved.status, 200);
    const result = await requestJson(router, '/settings');
    assert.equal(result.status, 200);
    assert.equal(Object.hasOwn(result.body.data, '__proto__'), true);
    assert.deepEqual(result.body.data.__proto__.value, { marker: '저장 값' });
    assert.equal(result.body.data.constructor.value, '일반 문자열');
    assert.equal(result.body.data.toString.value, null);
});

test('기존 특수 이름 설정도 관리자 JSON 응답에서 누락하지 않는다', async () => {
    const SiteSettings = loadSettings([storedSpecialSetting]);
    const router = loadAdminRoute(['routes', 'admin', 'settings.ts'], [{
        segments: ['models', 'site-settings.ts'], moduleExports: SiteSettings
    }]);
    const result = await requestJson(router, '/settings');
    assert.equal(result.status, 200);
    assert.equal(Object.hasOwn(result.body.data, '__proto__'), true);
    assert.deepEqual(result.body.data.__proto__.value, { marker: '원래 값' });
});

test('공개 설정은 등록되지 않은 특수 이름과 비공개 값을 제외한다', async () => {
    const SiteSettings = loadSettings([
        storedSpecialSetting,
        { ...storedSpecialSetting, setting_key: 'private_setting', is_public: 0 }
    ]);
    const router = loadPublicRoute({ SiteSettings });
    const result = await publicRequest(router, '/settings');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.data, {});
});

test('공개 설정은 이전 프로필, 소셜 주소와 등록되지 않은 설정을 제외한다', async () => {
    const keys = ['personal_email', 'intro_email', 'personal_github_url', 'github_url', 'social_github',
        'example_key', 'personal_bio', 'site_title', 'contact_email', 'feature.contact_phone'];
    const site = loadSettings(keys.map(setting_key => ({ setting_key, setting_value: '값', setting_type: 'string', is_public: 1 })));
    assert.deepEqual(await site.getPublicSettings(), { personal_bio: '값', site_title: '값', contact_email: '값', contact_phone: '값' });
});

test('다른 탭이 고친 문구는 유지하고 같은 문구 충돌은 거절하며 기본값 복귀는 반영한다', async () => {
    const site = loadSettings();
    const router = loadAdminRoute(['routes', 'admin', 'settings.ts'], [{
        segments: ['models', 'site-settings.ts'], moduleExports: site
    }]);
    const save = (base, value) => requestJson(router, '/settings', {
        method: 'PUT', body: { settings: { page_content: { base, value } } }
    });
    const first = { homeProjectsTitle: '작업' };
    const second = { blogTitle: '새 글', sortTitle: '가나다 순서', contactInvalidEmail: '형식 확인', detailFailed: '연결 오류' };
    assert.equal((await save({}, first)).status, 200);
    assert.equal((await save({}, second)).status, 200);
    assert.deepEqual((await site.getPublicSettings()).page_content, { ...first, ...second });
    assert.equal((await save({}, { blogTitle: '덮기' })).status, 409);
    assert.equal((await save(first, {})).status, 200);
    assert.deepEqual((await site.getPublicSettings()).page_content, second);
    assert.equal((await save(null, second)).status, 400);
});

test('일반 설정의 같은 항목을 이전 버전으로 재저장할 때 충돌을 반환한다', async () => {
    const site = loadSettings();
    const router = loadAdminRoute(['routes', 'admin', 'settings.ts'], [{
        segments: ['models', 'site-settings.ts'], moduleExports: site
    }]);
    const save = (revision, value) => requestJson(router, '/settings', {
        method: 'PUT', body: { settings: { site_title: { revision, value, is_public: true } } }
    });
    const created = await save(null, '새 사이트');
    assert.equal(created.status, 200);
    assert.equal((await save(null, '이전 사이트')).status, 409);
    const fresh = (await requestJson(router, '/settings')).body.data.site_title.revision;
    assert.ok(fresh);
    assert.equal(created.body.data.revisions.site_title, fresh);
    assert.equal((await save(fresh, '수정한 사이트')).status, 200);
    assert.equal((await save(fresh, '두 번째 탭')).status, 409);
    assert.equal((await site.getPublicSettings()).site_title, '수정한 사이트');
});
