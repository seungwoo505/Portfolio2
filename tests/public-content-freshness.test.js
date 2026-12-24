const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPublicRoute } = require('./helpers/public-route-loader');
const { createCacheStub } = require('./helpers/cache-stub');
const { startRouterServer } = require('./helpers/http-route-server');
const { createModelFixture } = require('./helpers/content-model-fixture');

function createWorkerCache() {
    const cached = new Map();
    return {
        ...createCacheStub(),
        async cacheApiResponse(key, loader) {
            if (!cached.has(key)) cached.set(key, await loader());
            return cached.get(key);
        }
    };
}

test('홈 기술, 소개와 목록 필터가 다른 프로세스에서 편집한 항목을 다음 요청에 반영한다', async () => {
    let items = [{ id: 1, name: '이전' }];
    const load = async () => items;
    const router = loadPublicRoute({
        Skills: { getAllWithCategories: load, getFeatured: load, getCategories: async () => [] },
        Experiences: { getAll: load, getTimeline: load },
        Interests: { getAll: load },
        Tags: { getAll: load, getPopular: load },
        CacheUtils: createWorkerCache()
    });
    const server = await startRouterServer(router);
    try {
        const read = async path => {
            const response = await fetch(server.baseUrl + path);
            const { data } = await response.json();
            return { name: (data.skills ?? data)[0].name, cache: response.headers.get('cache-control') };
        };
        const paths = ['/skills', '/skills/featured', '/experiences', '/experiences/timeline', '/interests', '/tags', '/tags?popular=true'];
        for (const path of paths) assert.equal((await read(path)).name, '이전', path);
        items = [{ id: 1, name: '수정 후' }];
        for (const path of paths) assert.deepEqual(await read(path), { name: '수정 후', cache: 'no-store' }, path);
    } finally {
        await server.close();
    }
});

test('공개 목록과 상세에는 시각의 시간대를 표시하고 달력 날짜와 원본 레코드를 보존한다', async () => {
    const row = Object.freeze({
        id: 1, slug: 'sample', is_published: 1, start_date: '2026-01-01',
        created_at: '2026-11-14 06:50:16', published_at: '2026-11-14 15:50:16',
        updated_at: '2026-11-15 11:12:13.456'
    });
    const model = { getWithFilters: async () => [row], getCountWithFilters: async () => 1, getBySlug: async () => row };
    const server = await startRouterServer(loadPublicRoute({ BlogPosts: model, Projects: model, CacheUtils: createCacheStub() }));
    try {
        for (const path of ['/posts', '/posts?view=list', '/posts/tag/sample', '/posts/sample', '/projects', '/projects?view=list', '/projects/sample']) {
            const { data } = await (await fetch(server.baseUrl + path)).json();
            const item = Array.isArray(data) ? data[0] : data;
            assert.equal(item.created_at, '2026-11-14T06:50:16Z', path);
            assert.equal(item.updated_at, '2026-11-15T11:12:13.456Z', path);
            assert.equal(item.published_at, '2026-11-14T15:50:16+09:00', path);
            assert.equal(Date.parse(item.published_at), Date.parse(item.created_at), path);
            assert.equal(item.start_date, '2026-01-01', path);
        }
    } finally {
        await server.close();
    }
});

for (const [name, alias, sort] of [
    ['blog-posts', 'bp', 'published_at'], ['projects', 'p', 'created_at'], ['projects', 'p', 'display_order']
]) {
    test(`${name} 목록의 ${sort}가 같은 항목은 페이지 분할 전에 고유 ID로 순서를 정한다`, async () => {
        const { model, operations } = createModelFixture(['models', name + '.ts']);
        await model.getWithFilters({ sort, limit: 5, offset: 5 });
        const query = operations.find(({ sql }) => sql.includes('order by'));
        assert.ok(query.sql.includes(alias + '.' + sort));
        assert.ok(query.sql.endsWith(', ' + alias + '.id desc limit ? offset ?'), query.sql);
    });
}

test('공개 목록과 프로젝트 상세는 다른 프로세스에서 변경된 공개 상태를 확인한다', async () => {
    const entry = { id: 1, slug: 'portfolio-item', is_published: 1 };
    let published = true;
    const model = {
        getWithFilters: async () => published ? [entry] : [],
        getCountWithFilters: async () => published ? 1 : 0,
        getBySlug: async () => ({ ...entry, is_published: Number(published) })
    };
    const CacheUtils = createWorkerCache();
    const router = loadPublicRoute({ Projects: model, BlogPosts: model, CacheUtils });
    const server = await startRouterServer(router);
    const lists = ['/projects', '/posts', '/posts/tag/a-tag'];
    const detail = '/projects/portfolio-item';
    const read = async path => {
        const response = await fetch(server.baseUrl + path);
        return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
    };

    try {
        for (const path of lists) assert.equal((await read(path)).body.pagination.total, 1);
        assert.equal((await read(detail)).status, 200);
        published = false;

        for (const path of lists) {
            const response = await read(path);
            assert.deepEqual(response.body.data, [], path);
            assert.equal(response.body.pagination.total, 0, path);
            assert.equal(response.cache, 'no-store', path);
        }
        const missing = await read(detail);
        assert.equal(missing.status, 404);
        assert.equal(missing.cache, 'no-store');
    } finally {
        await server.close();
    }
});

test('다른 프로세스에서 수정하거나 지운 직책을 다음 프로필 응답에 즉시 반영한다', async () => {
    let profile = { title: '이전 직책' };
    const server = await startRouterServer(loadPublicRoute({
        PersonalInfo: { get: async () => profile },
        CacheUtils: createWorkerCache()
    }));
    try {
        const read = () => fetch(server.baseUrl + '/profile');
        assert.equal((await (await read()).json()).data.title, '이전 직책');
        profile = { title: '풀스택 개발자' };
        const updated = await read();
        assert.equal((await updated.json()).data.title, '풀스택 개발자');
        assert.equal(updated.headers.get('cache-control'), 'no-store');
        profile = null;
        assert.equal((await (await read()).json()).data, null);
    } finally {
        await server.close();
    }
});

test('다른 프로세스에서 변경한 대표 PR 순서와 링크를 다음 공개 요청에 함께 반영한다', async () => {
    let showcase = { featured_ids: [11, 2], pulls_url: '', project_name: '' };
    const Contributions = {
        getShowcase: async () => showcase,
        getFeatured: async ids => ids.map(id => ({ id }))
    };
    const CacheUtils = createWorkerCache();
    const server = await startRouterServer(loadPublicRoute({ Contributions, CacheUtils }));
    try {
        const read = () => fetch(server.baseUrl + '/contributions');
        assert.deepEqual((await (await read()).json()).data, [{ id: 11 }, { id: 2 }]);
        showcase = { featured_ids: [], pulls_url: 'https://github.com/example/core/pulls?q=is:pr+author:dev', project_name: 'Core' };
        const result = await read();
        const body = await result.json();
        assert.equal(result.headers.get('cache-control'), 'no-store');
        assert.deepEqual(body.data, []);
        assert.equal(body.showcase.pulls_url, showcase.pulls_url);
    } finally {
        await server.close();
    }
});

test('목록 전용 응답은 편집 원본과 갤러리를 생략하고 기본 응답은 유지한다', async () => {
    const entry = {
        id: 1, title: '공개 항목', content_text: '찾을 단어'.repeat(200), content: 'HTML 원문',
        content_html: '<p>HTML 원문</p>', content_json: { blocks: [] }, images: ['사진'], long_description: '상세 설명', detailed_description: '옛 설명'
    };
    const legacy = { id: 2, content: '<p>예전 <b>본문</b></p>' };
    const oldDescription = { id: 3, detailed_description: '설명'.repeat(300) };
    const model = {
        getWithFilters: async () => [entry, legacy, oldDescription],
        getCountWithFilters: async () => 3
    };
    const router = loadPublicRoute({ Projects: model, BlogPosts: model, CacheUtils: createCacheStub() });
    const server = await startRouterServer(router);
    try {
        for (const path of ['/posts', '/projects', '/posts/tag/example']) {
            const response = await fetch(server.baseUrl + path + '?view=list');
            const { data, pagination } = await response.json();
            assert.equal(pagination.total, 3);
            assert.equal(data[0].title, entry.title);
            assert.equal(data[0].content, undefined);
            assert.equal(data[0].content_json, undefined);
            assert.equal(data[0].content_html, undefined);
            if (path.startsWith('/posts')) {
                assert.equal(data[0].content_text, entry.content_text);
                assert.equal(data[1].content, legacy.content);
            } else {
                assert.ok(data[0].content_text.length <= 160);
                assert.equal(data[0].images, undefined);
                assert.equal(data[0].long_description, undefined);
                assert.equal(data[0].detailed_description, undefined);
                assert.equal(data[1].content_text, '예전 본문');
                assert.equal(data[1].content, undefined);
                assert.equal(data[2].content_text, '설명'.repeat(80));
                assert.equal(data[2].detailed_description, undefined);
            }
            const original = await fetch(server.baseUrl + path);
            assert.deepEqual((await original.json()).data, [entry, legacy, oldDescription]);
        }
    } finally {
        await server.close();
    }
});
