const test = require('node:test');
const assert = require('node:assert/strict');
const { stubRootModule, createNoopLogger } = require('./helpers/module-loader');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');
const { loadPublicRoute } = require('./helpers/public-route-loader');

const pulls = 'https://github.com/example/project/pulls?q=is%3Apr+author%3Adev-one';
const choice = { featured_ids: [2, 8, 4], pulls_url: pulls, project_name: 'Example' };

let execute;
stubRootModule(['db.ts'], {
    execute: (...args) => execute(...args),
    getConnection: async () => ({ execute, beginTransaction() {}, commit() {}, rollback() {}, release() {} })
});
stubRootModule(['log.ts'], createNoopLogger());
const CacheUtils = require('../utils/cache/index.ts');
const Contributions = require('../models/contributions.ts');

function setup() {
    const rows = Array.from({ length: 100 }, (_, index) => ({
        id: 100 - index, title: '기여 ' + (100 - index), repository: 'example/project',
        description: '수정 내용', status: 'open', pr_url: 'https://github.com/example/project/pull/' + (100 - index)
    }));
    let setting;
    const events = [];
    execute = async (sql, params) => {
        if (sql.includes('INSERT INTO site_settings')) {
            const [setting_key, setting_value, setting_type, is_public] = params;
            setting = { setting_key, setting_value, setting_type, is_public };
            return [{ affectedRows: 1 }];
        }
        if (sql.includes('FROM site_settings')) {
            assert.deepEqual(params, ['contribution_showcase']);
            return [setting ? [setting] : []];
        }
        if (sql.startsWith('DELETE FROM open_source_contributions')) {
            const index = rows.findIndex(row => row.id === params[0]);
            if (index < 0) return [{ affectedRows: 0 }];
            rows.splice(index, 1);
            return [{ affectedRows: 1 }];
        }
        assert.match(sql, /FROM open_source_contributions/);
        if (sql.includes('WHERE id IN')) {
            assert.ok(params.length <= 20);
            assert.equal((sql.match(/\?/g) || []).length, params.length);
            return [rows.filter(row => params.includes(row.id))];
        }
        if (/ORDER BY id DESC LIMIT 3/.test(sql)) return [rows.slice(0, 3)];
        return [rows];
    };
    CacheUtils.flush();
    const publicRouter = loadPublicRoute({ Contributions, CacheUtils });
    const adminRouter = loadAdminRoute(['routes', 'admin', 'contributions.ts'], [
        { segments: ['models', 'contributions.ts'], moduleExports: Contributions },
        { segments: ['utils', 'cache.ts'], moduleExports: CacheUtils },
        { segments: ['middleware', 'auth.ts'], moduleExports: {
            authenticateToken: (_req, _res, next) => next(),
            requirePermission: permission => (_req, _res, next) => { events.push(permission); next(); },
            logActivity: action => (_req, _res, next) => { events.push(action); next(); }
        } }
    ]);
    const admin = (path = '', method = 'GET', body) => requestJson(adminRouter, '/contributions' + path, { method, body });
    return {
        admin, events, rows, setting: () => setting,
        save: body => admin('/showcase', 'PUT', body),
        home: async () => (await requestJson(publicRouter, '/contributions')).body
    };
}

test('설정 전 최근 3건만 조회하고 저장 후에는 지정 순서와 링크를 유지한다', async () => {
    const { home, admin, save, events, setting, rows } = setup();
    assert.deepEqual((await home()).data.map(row => row.id), [100, 99, 98]);
    const initial = await admin();
    assert.equal(initial.body.data.length, 100);
    assert.equal(initial.body.showcase, null);

    const saved = await save({ ...choice, pulls_url: '  ' + pulls + ' ', project_name: ' Example ' });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.data, choice);
    assert.ok(events.includes('contributions.update'));
    assert.ok(events.includes('update_contribution_showcase'));
    assert.equal(setting().setting_type, 'json');
    assert.equal(setting().is_public, false);
    assert.deepEqual((await admin()).body.showcase, choice);
    const result = await home();
    assert.deepEqual(result.data.map(row => row.id), [2, 8, 4]);
    assert.deepEqual(result.showcase, { pulls_url: pulls, project_name: 'Example' });

    rows.unshift({ ...rows[0], id: 101 });
    assert.equal((await admin('/8', 'DELETE')).status, 200);
    assert.deepEqual((await home()).data.map(row => row.id), [2, 4]);
    assert.deepEqual((await admin()).body.showcase.featured_ids, [2, 4]);

    assert.equal((await save({ ...choice, featured_ids: [] })).status, 200);
    assert.deepEqual((await home()).data, []);
    assert.equal((await home()).showcase.pulls_url, pulls);
    assert.equal((await save({ featured_ids: [], pulls_url: '', project_name: '' })).status, 200);
    assert.deepEqual((await home()).data, []);
    assert.ok(!(await home()).showcase?.pulls_url);
    assert.equal((await admin()).body.data.length, 100);
});

test('대표 PR 개수와 순서를 유지하고 선택된 항목이 잘리는 설정은 거부한다', async () => {
    const { home, admin, save } = setup();
    const four = { ...choice, limit: 4, featured_ids: [2, 8, 4, 1] };
    assert.equal((await save(four)).status, 200);
    for (const limit of [0, 3, 4.5, 21]) assert.equal((await save({ ...four, limit })).status, 400);
    const result = await home();
    assert.equal(result.showcase.limit, 4);
    assert.deepEqual(result.data.map(row => row.id), four.featured_ids);
    assert.deepEqual((await admin()).body.showcase, four);
    assert.equal((await admin('/8', 'DELETE')).status, 200);
    assert.deepEqual((await admin()).body.showcase, { ...four, featured_ids: [2, 4, 1] });
});

test('중복, 범위 밖 ID, 삭제된 기여, 잘못된 전체 PR 링크를 저장하지 않는다', async () => {
    const { save, home, setting } = setup();
    assert.equal((await save(choice)).status, 200);
    for (const invalid of [
        {}, { ...choice, unknown: true }, { ...choice, project_name: '가'.repeat(41) },
        ...[null, [1, 2, 3, 4], [1, 1], [0], [-1], ['1'], [2.5]].map(featured_ids => ({ ...choice, featured_ids })),
        ...[null, 'http://github.com/example/project/pulls?q=is:pr+author:dev', 'https://example.org/repo/pulls',
            'https://github.com/example/project/commits?author=dev', 'https://github.com/example/project/pull/1',
            'https://github.com/example/project/pulls', pulls + '+is%3Aopen', pulls + '&q=is:pr',
            pulls.replace('github.com', 'user@github.com'), pulls.replace('github.com', 'github.com.example.org'),
            pulls.replace('github.com', 'github.com:8543')].map(pulls_url => ({ ...choice, pulls_url }))
    ]) assert.equal((await save(invalid)).status, 400, JSON.stringify(invalid));
    assert.equal((await save({ ...choice, featured_ids: [1, 999] })).status, 409);
    assert.deepEqual(JSON.parse(setting().setting_value), choice);
    assert.deepEqual((await home()).data.map(row => row.id), choice.featured_ids);
});

test('홈 표시 설정은 권한과 검증 규칙이 적용되는 기여 관리 화면에서만 저장한다', () => {
    const { normalizeSettingsPayload } = require('../routes/admin/settings/validation.ts');
    for (const key of ['contribution_showcase', ' CONTRIBUTION_SHOWCASE ']) {
        assert.ok(normalizeSettingsPayload({ [key]: { value: choice, type: 'json' } }).error);
    }
});
