const test = require('node:test');
const assert = require('node:assert/strict');
const { requestJson, startRouterServer } = require('./helpers/http-route-server');
const { createModelFixture } = require('./helpers/content-model-fixture');
const { loadPublicRoute } = require('./helpers/public-route-loader');

const entry = {
    id: 1, title: '글 제목', slug: 'post', is_published: 1, is_featured: 0,
    content_html: '<script>제거</script><p>첫 &amp; &#44544; ' + '본문 '.repeat(1100) + '끝</p>',
    content_json: { text: '편집 데이터' }, content_text: null, content: 'Markdown',
    images: ['gallery'], long_description: '복제', description: '', updated_at: '2026-12-23 18:00:00',
    tags: [], skills: [], tag_details: [],
};

test('표지 확인은 공개 행의 세 열만 한 번 읽고 표지 변경과 비공개 전환을 즉시 반영한다', async t => {
    let row = { slug: 'post', featured_image: '/before.gif', is_published: 1 };
    const { model, operations } = createModelFixture(['models', 'projects.ts'], {
        execute: async () => row ? [row] : []
    });
    const server = await startRouterServer(loadPublicRoute({ Projects: model }));
    t.after(() => server.close());
    const read = async status => {
        operations.length = 0;
        const response = await fetch(server.baseUrl + '/projects/post?projection=cover');
        assert.equal(response.status, status);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(operations, [{
            sql: 'pool-single:select slug, is_published, featured_image from projects where slug = ? and is_published = 1',
            params: ['post']
        }]);
        return (await response.json()).data;
    };
    assert.deepEqual(await read(200), row);
    row = { ...row, featured_image: '/after.gif' };
    assert.deepEqual(await read(200), row);
    row = { ...row, featured_image: null };
    assert.deepEqual(await read(200), row);
    row = null;
    assert.equal(await read(404), undefined);
});

for (const type of ['posts', 'projects']) {
    const blog = type === 'posts';
    const key = blog ? 'BlogPosts' : 'Projects';
    test(type + ' 기존 상세와 웹용 응답의 원본, 검색 필드, 날짜를 구분한다', async () => {
        const service = {
            getWithFilters: async () => [entry], getCountWithFilters: async () => 1, getBySlug: async () => entry
        };
        const router = loadPublicRoute({ [key]: service });
        const get = async path => {
            const { status, body } = await requestJson(router, '/' + type + path);
            assert.equal(status, 200);
            return body;
        };
        const full = (await get('/post')).data;
        const detail = (await get('/post?projection=detail')).data;
        assert.deepEqual(full.content_json, entry.content_json);
        assert.equal(detail.content_html, entry.content_html);
        assert.equal(detail.updated_at, '2026-12-23T18:00:00Z');
        assert.equal(detail.content_json, undefined);
        const cards = await get('?view=list&projection=cards&limit=50');
        assert.equal(cards.facets.complete, true);
        assert.equal(cards.data[0].is_published, 1);
        assert.ok(cards.data[0].content_text.length <= (blog ? 180 : 160));
        assert.equal(cards.data[0].content_json, undefined);
        if (blog) assert.equal(cards.data[0].deferredBody, true);
        const [search] = (await get('?projection=body')).data;
        assert.equal(search.title, undefined);
        if (blog) assert.match(search.content_text, /^첫 & 글 .*끝$/);
        else assert.equal(search.content, entry.content);
        const [home] = (await get('?projection=home')).data;
        assert.equal(home.slug, entry.slug);
        assert.equal(home.content_json, undefined);
        assert.equal(home.content, undefined);
        assert.equal(home.content_html, undefined);
    });

    test(type + ' 51개 이상이면 한 페이지만 읽고 전체 필터를 제공하며 마지막 페이지를 넘기지 않는다', async () => {
        const offsets = [];
        const router = loadPublicRoute({ [key]: {
            getWithFilters: async params => {
                offsets.push(params.offset);
                return params.offset >= 51 ? [] : [entry];
            },
            getCountWithFilters: async () => '51',
            getCardFacets: async () => ({ technologies: ['C#, .NET'] }),
        } });
        const { status, body } = await requestJson(router, '/' + type + '?view=list&projection=cards&limit=6&page=110');
        assert.equal(status, 200);
        assert.deepEqual(offsets, [654, 48]);
        assert.equal(body.pagination.page, 9);
        assert.equal(body.pagination.total, 51);
        assert.deepEqual(body.facets.technologies, ['C#, .NET']);
    });
}

test('카드의 181번째 글자가 공백이면 뒤에 남은 본문도 검색하도록 표시한다', () => {
    const { postProjection } = require('../routes/public/common/projections');
    const row = { content_text: '글'.repeat(180) + ' ' };
    assert.equal(postProjection(row, 'cards').deferredBody, true);
    assert.equal(postProjection({ content_text: '글'.repeat(180) }, 'cards').deferredBody, false);
    assert.equal(postProjection({ content_text: '글'.repeat(179) + '🌕' }, 'cards').content_text, '글'.repeat(179));
});

test('태그 경로와 쿼리의 화면용 응답 형식과 필터가 일치한다', async () => {
    const router = loadPublicRoute({ BlogPosts: {
        getWithFilters: async filters => filters.tags.includes('test') ? [entry] : [],
        getCountWithFilters: async () => 1,
        getCardFacets: async () => ({ tags: [{ slug: 'test', post_count: 1 }] }),
    } });
    const get = async path => (await requestJson(router, path)).body;
    for (const projection of ['cards', 'body', 'home']) {
        const query = '?view=list&projection=' + projection;
        const direct = await get('/posts/tag/test' + query);
        const filtered = await get('/posts' + query + '&tags=test');
        assert.deepEqual(direct.data, filtered.data);
        assert.deepEqual(direct.facets, filtered.facets);
    }
});

test('검색 설명만 있는 기존 프로젝트도 홈과 목록에서 요약을 제공하며 본문이 생기면 본문을 우선한다', async () => {
    const project = { id: 1, title: '호환', slug: 'meta', meta_description: '검색용 설명', is_published: true };
    const router = loadPublicRoute({
        Projects: { getWithFilters: async () => [project, { ...project, id: 2, content_text: '추가한 본문' }], getCountWithFilters: async () => 2 },
        SiteSettings: { getValue: async () => null }
    });
    for (const mode of ['cards', 'home']) {
        const { body } = await requestJson(router, '/projects?projection=' + mode);
        assert.deepEqual(body.data.map(item => item.excerpt || item.content_text), ['검색용 설명', '추가한 본문']);
    }
});

test('관리자가 지정한 자동 요약 길이는 홈·목록에 적용하고 직접 쓴 요약은 그대로 둔다', async () => {
    const model = {
        getWithFilters: async () => [{ ...entry, content_text: '가'.repeat(600) }, { ...entry, id: 2, excerpt: '요'.repeat(400) }],
        getCountWithFilters: async () => 2
    };
    const router = loadPublicRoute({ BlogPosts: model, Projects: model, SiteSettings: {
        getValue: async key => key === 'display_options' ? { homeLength: 48, blogLength: 340, projectLength: 75 } : null
    } });
    for (const [path, mode, size] of [['posts','home',48],['posts','cards',340],['projects','cards',75],['projects','home',75]]) {
        const { body } = await requestJson(router, '/' + path + '?projection=' + mode);
        assert.equal((body.data[0].excerpt || body.data[0].content_text).length, size);
        assert.equal(body.data[1].excerpt.length, 400);
    }
});
