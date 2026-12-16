const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');

const route = (name, methods = {}, model = name) => loadAdminRoute(['routes', 'admin', name + '.ts'], [{
    segments: ['models', model + '.ts'],
    moduleExports: {
        getBySlug: async () => ({ id: 9, start_date: '2026-01-02', end_date: '2026-02-12' }),
        getBySlugAdmin: async () => ({ id: 9, title: '글' }),
        getById: async () => ({ id: 9 }),
        create: async payload => ({ id: 9, ...payload }),
        update: async (_id, payload) => ({ id: 9, ...payload }),
        ...methods
    }
}]);

for (const [method, path] of [['POST', '/tags'], ['PUT', '/tags/9']]) {
    test(method + ' 같은 태그 이름에 대한 DB 충돌을 409로 전달한다', async () => {
        const conflict = async () => { throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' }); };
        const router = route('tags', { create: conflict, update: conflict });
        const r = await requestJson(router, path, { method, body: { name: '기존 태그', slug: 'different' } });
        assert.equal(r.status, 409);
        assert.equal(r.body.success, false);
    });
}

const project = { title: '새 프로젝트', description: '설명' };

test('프로젝트 날짜 한쪽만 변경할 때 저장된 반대쪽 날짜와 비교한다', async () => {
    const { createModelFixture } = require('./helpers/content-model-fixture');
    const fixture = createModelFixture(['models', 'projects.ts'], {
        execute: async sql => /select/i.test(sql) ? [{ id: 9, start_date: '2026-01-02', end_date: '2026-02-12' }] : { affectedRows: 1 }
    });
    const router = route('projects', { update: fixture.model.update.bind(fixture.model) });
    for (const body of [{ start_date: '2026-02-13' }, { end_date: '2026-01-01' }]) {
        const invalid = await requestJson(router, '/projects/slug/sample', { method: 'PUT', body });
        assert.equal(invalid.status, 400);
    }
    assert.equal(fixture.operations.some(op => op.sql.startsWith('update projects set')), false);
});

test('공개 프로젝트 상세는 발행 상태가 정확히 1일 때만 표시한다', async () => {
    const { loadPublicRoute } = require('./helpers/public-route-loader');
    for (const [flag, status] of [[2, 404], ['0', 404], [false, 404], [true, 200], [1, 200], ['1', 200]]) {
        const router = loadPublicRoute({ Projects: { getBySlug: async () => ({ id: 9, is_published: flag }) } });
        assert.equal((await requestJson(router, '/projects/sample')).status, status);
    }
});

test('프로필은 이름과 이미지의 이전 필드 이름에도 같은 저장 한도를 적용한다', async () => {
    const router = loadAdminRoute(['routes', 'admin', 'profile.ts'], [
        { segments: ['models', 'personal-info.ts'], moduleExports: { update: async payload => payload } },
        { segments: ['models', 'social-links.ts'], moduleExports: {} }
    ]);
    for (const [field, size] of [['name', 150], ['full_name', 150], ['avatar_url', 500], ['profile_image', 500], ['phone', 50], ['github_url', 500]]) {
        for (const [extra, status] of [[0, 200], [1, 400]]) {
            const r = await requestJson(router, '/personal-info', { method: 'PUT', body: { [field]: '가'.repeat(size + extra) } });
            assert.equal(r.status, status, field);
        }
    }
});
const blog = { title: '새 글', content: '본문' };
for (const [name, model, path, body] of [
    ['projects', 'projects', '/projects', project],
    ['blog', 'blog-posts', '/blog/posts', blog]
]) {
    for (const method of ['POST', 'PUT']) {
        test(name + ' ' + method + ' 공개·추천 옵션을 일반 수정과 발행 API에서 같은 값으로 해석한다', async () => {
            const router = route(name, {}, model);
            const url = method === 'POST' ? path : path + '/slug/sample';
            const valid = await requestJson(router, url, { method, body: { ...body, is_published: 'false', is_featured: 1 } });
            assert.equal(valid.status, method === 'POST' ? 201 : 200);
            assert.equal(valid.body.data.is_published, false);
            assert.equal(valid.body.data.is_featured, true);
            for (const field of ['is_published', 'is_featured']) {
                for (const value of [null, 2, ['false'], 'unknown']) {
                    const invalid = await requestJson(router, url, { method, body: { ...body, [field]: value } });
                    assert.equal(invalid.status, 400, field + '=' + value);
                }
            }
        });
        test(name + ' ' + method + ' 태그명, 제목과 TEXT의 실제 저장 한도를 확인한다', async () => {
            const router = route(name, {}, model);
            const url = method === 'POST' ? path : path + '/slug/sample';
            const limit = name === 'blog' ? 300 : 200;
            const accepted = await requestJson(router, url, { method, body: { ...body, title: '😊'.repeat(limit), tags: ['가'.repeat(100)] } });
            assert.equal(accepted.status, method === 'POST' ? 201 : 200);
            for (const fields of [{ title: '가'.repeat(limit + 1) }, { tags: ['가'.repeat(101)] }, { tags: 'a,' + 'b'.repeat(101) },
                { excerpt: '가'.repeat(21846) }, { meta_keywords: '가'.repeat(21846) }]) {
                const invalid = await requestJson(router, url, { method, body: { ...body, ...fields } });
                assert.equal(invalid.status, 400, Object.keys(fields)[0]);
            }
        });
    }
}

test('프로젝트 날짜는 빈 값과 null을 동일하게 처리하고 유효한 날짜·순서만 허용한다', async () => {
    const router = route('projects');
    for (const [method, path] of [['POST', '/projects'], ['PUT', '/projects/slug/sample']]) {
        for (const values of [{ start_date: '2026-02-30' }, { end_date: '00-02-01' }, { start_date: '2026-04-03', end_date: '2026-04-02' },
            { status: 'ongoing' }, { is_ongoing: 2 }, { display_order: -1 }, { display_order: 2147483648 }]) {
            const r = await requestJson(router, path, { method, body: { ...project, ...values } });
            assert.equal(r.status, 400, JSON.stringify(values));
        }
        const valid = await requestJson(router, path, { method, body: { ...project, start_date: '2024-02-29', end_date: '', is_ongoing: 'false' } });
        assert.equal(valid.status, method === 'POST' ? 201 : 200);
        assert.equal(valid.body.data.end_date, null);
        assert.equal(valid.body.data.is_ongoing, false);
    }
});
