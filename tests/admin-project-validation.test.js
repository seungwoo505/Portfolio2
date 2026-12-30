const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');

test('관리자 목록은 설정 길이까지 자동 요약하며 편집용 본문과 수동 요약을 구분한다', async () => {
    const items = [
        { id: 1, content_text: '가'.repeat(80), excerpt: null, description: null },
        { id: 2, content: '<p>' + '나'.repeat(80) + '</p>', excerpt: '', description: ' ' },
        { id: 3, content: '기존 본문', description: '한 줄 소개' },
        { id: 4, content_text: '수동', excerpt: '다'.repeat(70) },
        { id: 5, meta_description: '검색 설명만 등록' }
    ];
    const router = loadAdminRoute(['routes', 'admin', 'projects.ts'], [
        { segments: ['models', 'projects.ts'], moduleExports: { getAll: async () => items, getCountWithFilters: async () => items.length } },
        { segments: ['models', 'site-settings.ts'], moduleExports: { getValue: async () => ({ projectLength: 37 }) } }
    ]);
    const result = await requestJson(router, '/projects');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body.data, [
        { ...items[0], auto_summary: '가'.repeat(37) }, { ...items[1], auto_summary: '나'.repeat(37) }, items[2], items[3],
        { ...items[4], auto_summary: items[4].meta_description }
    ]);
});

test('진행 중인 상태와 완료 여부가 모순된 생성·수정 요청을 거절한다', async () => {
    const router = loadAdminRoute(['routes', 'admin', 'projects.ts'], [{
        segments: ['models', 'projects.ts'],
        moduleExports: { create: async () => ({ id: 1 }), getBySlug: async () => ({ id: 1 }), update: async () => ({ id: 1 }) }
    }]);
    for (const [method, path] of [['POST', '/projects'], ['PUT', '/projects/slug/example']]) {
        for (const [status, is_ongoing] of [['completed', true], ['planned', 'true'], ['in_progress', 0]]) {
            const body = { title: '프로젝트', description: '설명', status, is_ongoing };
            const result = await requestJson(router, path, { method, body });
            assert.equal(result.status, 400);
        }
    }
});

for (const field of ['content_text', 'excerpt', 'meta_description']) {
    test(`${field}만 수정할 때 기존 프로젝트 설명을 보존한다`, async () => {
        const existing = { id: 1, description: '기존 사용자 지정 설명' };
        const router = loadAdminRoute(['routes', 'admin', 'projects.ts'], [{
            segments: ['models', 'projects.ts'],
            moduleExports: {
                getBySlug: async () => existing,
                update: async (_id, payload) => ({ ...existing, ...payload })
            }
        }]);
        const result = await requestJson(router, '/projects/slug/project-a', {
            method: 'PUT', body: { [field]: '수정 내용' }
        });
        assert.equal(result.status, 200);
        assert.equal(result.body.data.description, '기존 사용자 지정 설명');
        assert.equal(result.body.data[field], '수정 내용');
    });
}

test('admin project create trims required strings before model call', async () => {
    const createdPayloads = [];
    const router = loadAdminRoute(['routes', 'admin', 'projects.ts'], [{
        segments: ['models', 'projects.ts'],
        moduleExports: {
            create: async (payload) => {
                createdPayloads.push(payload);
                return { id: 3 };
            }
        }
    }]);

    const { status } = await requestJson(router, '/projects', {
        method: 'POST',
        body: {
            title: '  포트폴리오  ',
            description: '  관리자 서버  '
        }
    });

    assert.equal(status, 201);
    assert.deepEqual(createdPayloads, [{
        title: '포트폴리오',
        description: '관리자 서버'
    }]);
});

test('admin project create accepts block content text without explicit description', async () => {
    const createdPayloads = [];
    const router = loadAdminRoute(['routes', 'admin', 'projects.ts'], [{
        segments: ['models', 'projects.ts'],
        moduleExports: {
            create: async (payload) => {
                createdPayloads.push(payload);
                return { id: 4 };
            }
        }
    }]);

    const { status } = await requestJson(router, '/projects', {
        method: 'POST',
        body: {
            title: '블록 프로젝트',
            content_text: '블록 기반 프로젝트 설명입니다.',
            content_html: '<p>블록 기반 프로젝트 설명입니다.</p>'
        }
    });

    assert.equal(status, 201);
    assert.equal(createdPayloads[0].description, null);
    assert.equal(createdPayloads[0].content_text, '블록 기반 프로젝트 설명입니다.');
    assert.equal(createdPayloads[0].content_html, '<p>블록 기반 프로젝트 설명입니다.</p>');
});

test('보류 상태를 생성·수정할 수 있고 수동 요약을 비우면 본문을 잘라 저장하지 않는다', async () => {
    const router = loadAdminRoute(['routes', 'admin', 'projects.ts'], [{
        segments: ['models', 'projects.ts'],
        moduleExports: {
            create: async payload => payload,
            getBySlug: async () => ({ id: 1, description: '기존 내용' }),
            update: async (_id, payload) => payload
        }
    }]);
    for (const [method, path, status] of [['POST', '/projects', 201], ['PUT', '/projects/slug/example', 200]]) {
        const body = { title: '보류', status: 'on_hold', is_ongoing: false, description: '', excerpt: '',
            meta_description: '검색용 설명', content_text: '가'.repeat(600) };
        const result = await requestJson(router, path, { method, body });
        assert.equal(result.status, status);
        assert.equal(result.body.data.status, 'on_hold');
        assert.equal(result.body.data.description, null);
        assert.equal(result.body.data.excerpt, null);
        const conflict = await requestJson(router, path, { method, body: { ...body, is_ongoing: true } });
        assert.equal(conflict.status, 400);
    }
});

test('admin project detail rejects malformed slug before model calls', async () => {
    let getBySlugCalled = false;
    const router = loadAdminRoute(['routes', 'admin', 'projects.ts'], [{
        segments: ['models', 'projects.ts'],
        moduleExports: {
            getBySlug: async () => {
                getBySlugCalled = true;
                return null;
            }
        }
    }]);

    const { status, body } = await requestJson(router, '/projects/slug/bad.slug');

    assert.equal(status, 400);
    assert.equal(body.message, '유효한 slug가 필요합니다.');
    assert.equal(getBySlugCalled, false);
});
