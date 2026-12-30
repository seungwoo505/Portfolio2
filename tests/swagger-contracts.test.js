const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const SwaggerParser = require('@apidevtools/swagger-parser');
const Ajv = require('ajv');
const { stubRootModule, createNoopLogger } = require('./helpers/module-loader');
const { requestJson, startRouterServer } = require('./helpers/http-route-server');

let execute = async () => { throw new Error('허용하지 않은 DB 호출'); };
stubRootModule(['log.ts'], createNoopLogger());
stubRootModule(['db.ts'], { execute: (...args) => execute(...args) });
stubRootModule(['middleware', 'auth.ts'], {
    authenticateToken: (_req, _res, next) => next(),
    requirePermission: () => (_req, _res, next) => next(),
    logActivity: () => (_req, _res, next) => next()
});
const { createSwaggerSpec, mountSwaggerDocs } = require('../config/swagger.ts');
const getSpec = () => createSwaggerSpec({ port: 3333 });
const dereference = () => SwaggerParser.dereference(getSpec(), { resolve: { external: false } });
const validator = schema => new Ajv({ strict: false, allErrors: true, validateFormats: false }).compile(schema);
const assertResponseMatches = (spec, path, method, response) => {
    const schema = spec.paths[path][method].responses[String(response.status)].content['application/json'].schema;
    const validate = validator(schema);
    assert.equal(validate(response.body), true, JSON.stringify(validate.errors));
};

test('관리자 API 문서가 저장 한도와 상태 필터, 중복 태그 응답을 안내한다', () => {
    const { paths } = getSpec();
    const fields = operation => operation.requestBody.content['application/json'].schema.properties;
    for (const [path, limit] of [['/admin/blog/posts', 300], ['/admin/projects', 200]]) {
        const list = paths[path].get;
        assert.deepEqual(list.parameters.find(p => p.name === 'status').schema.enum, ['all', 'published', 'draft']);
        assert.ok(list.responses['400']);
        for (const operation of [paths[path].post, paths[path + '/slug/{slug}'].put]) {
            const request = fields(operation);
            assert.equal(request.title.maxLength, limit);
            assert.notEqual(request.is_published.nullable, true);
        }
    }
    for (const op of [paths['/admin/tags'].post, paths['/admin/tags/{id}'].put]) {
        assert.deepEqual(fields(op).type.enum, ['general', 'blog', 'project']);
        assert.ok(op.responses['409']);
    }
    assert.equal(fields(paths['/admin/skills'].post).years_of_experience.maximum, 99.9);
    const profile = paths['/admin/personal-info'];
    assert.equal(fields(profile.put).name.maxLength, 150);
    for (const key of ['email', 'phone', 'github_url', 'linkedin_url', 'twitter_url', 'instagram_url']) {
        assert.equal(fields(profile.put)[key], undefined);
        for (const op of [profile.get, profile.put]) {
            const data = op.responses['200'].content['application/json'].schema.properties.data;
            assert.equal(data.properties[key], undefined);
        }
    }
    const saved = paths['/admin/settings'].put.responses['200'].content['application/json'].schema.properties.data;
    assert.equal(saved.properties.revisions.additionalProperties.type, 'string');
    for (const path of ['/public/projects/{slug}', '/public/posts/{slug}']) {
        const data = paths[path].get.responses['200'].content['application/json'].schema.allOf[1].properties.data;
        assert.equal(data.properties.meta_title.type, 'string');
        assert.equal(data.properties.meta_description.type, 'string');
    }
});

test('MY_HOST가 프런트엔드 주소여도 문서는 현재 API 서버로만 요청한다', async () => {
    const original = { NODE_ENV: process.env.NODE_ENV, MY_HOST: process.env.MY_HOST };
    let server;
    try {
        process.env.NODE_ENV = 'production';
        process.env.MY_HOST = 'https://frontend.example.test';
        const app = express();
        require('../config/security.ts').configureSecurityMiddleware(app);
        mountSwaggerDocs(app, { port: 3333 });
        app.get('/health', (_req, res) => res.json({ status: 'healthy' }));
        server = await startRouterServer(app);

        const response = await fetch(server.baseUrl + '/api-docs.json');
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-security-policy'), /connect-src 'self'(?:;|$)/);
        const spec = await response.json();
        assert.ok(spec.servers.length > 0);
        for (const entry of spec.servers) {
            const target = new URL(entry.url.replace(/\/$/, '') + '/health', server.baseUrl + '/api-docs/');
            assert.equal(target.origin, new URL(server.baseUrl).origin, '다른 서버로 요청을 보내면 안 된다');
            assert.equal(target.pathname, '/health');
            const health = await fetch(target);
            assert.equal(health.status, 200);
            assert.deepEqual(await health.json(), { status: 'healthy' });
        }
    } finally {
        if (server) await server.close();
        for (const [key, value] of Object.entries(original)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
});

const experienceRows = [1, 0, null].map((is_current, index) => ({
    id: index + 1, type: 'work', title: '개발자', company_or_institution: 'Example',
    location: null, description: null, start_date: '2026-01-01', end_date: null,
    is_current, display_order: 0, created_at: '2026-01-01 00:00:00', updated_at: '2026-01-01 00:00:00'
}));

test('경력 목록·타임라인의 실제 모델 응답이 0/1/null 문서와 일치한다', async () => {
    execute = async sql => {
        assert.match(sql, /FROM experiences/);
        const rows = sql.includes('end_date_formatted')
            ? experienceRows.map(row => ({ ...row, start_date_formatted: '2026.01', end_date_formatted: row.is_current ? '현재' : '진행중' }))
            : experienceRows;
        return [rows, []];
    };
    const spec = await dereference();
    for (const [file, path] of [
        ['collection.ts', '/experiences'], ['timeline.ts', '/experiences/timeline']
    ]) {
        const result = await requestJson(require('../routes/admin/experiences/' + file), path);
        assert.equal(result.status, 200);
        assert.deepEqual(result.body.data.map(row => row.is_current), [1, 0, null]);
        assertResponseMatches(spec, '/admin' + path, 'get', result);
    }
});

test('경력 생성·수정 문서는 boolean 입력과 DB 상태값 응답을 구분한다', async () => {
    const spec = await dereference();
    for (const [path, method, status] of [
        ['/admin/experiences', 'post', 201], ['/admin/experiences/{id}', 'put', 200]
    ]) {
        const validateInput = validator(spec.paths[path][method].requestBody.content['application/json'].schema);
        assert.equal(validateInput({ type: 'work', title: '개발자', is_current: true }), true);
        for (const row of experienceRows) {
            assertResponseMatches(spec, path, method, { status, body: { success: true, data: row } });
        }
    }
});

test('설정의 실제 모델 응답이 0/1/null 공개 여부 문서와 일치한다', async () => {
    execute = async sql => {
        assert.match(sql, /FROM site_settings/);
        return [[1, 0, null].map((is_public, index) => ({
            setting_key: 'site_title_' + index, setting_value: 'Portfolio', setting_type: 'string',
            is_public, description: null, updated_at: '2026-10-15 12:00:00'
        })), []];
    };
    const result = await requestJson(require('../routes/admin/settings.ts'), '/settings');
    assert.equal(result.status, 200);
    assert.deepEqual(Object.values(result.body.data).map(value => value.is_public), [1, 0, null]);
    assertResponseMatches(await dereference(), '/admin/settings', 'get', result);
});

test('대표 기여 관리와 공개 응답 문서는 선택 개수와 관리용 필드의 범위를 구분한다', async () => {
    const spec = await dereference();
    const path = '/admin/contributions/showcase';
    const validate = validator(spec.paths[path].put.requestBody.content['application/json'].schema);
    const link = { pulls_url: '', project_name: '' };
    const showcase = { featured_ids: [3, 1], ...link };
    assert.ok(validate(showcase));
    assert.ok(validate({ ...link, limit: 4, featured_ids: [1, 2, 3, 4] }));
    for (const limit of [0, 21, 2.5]) assert.ok(!validate({ ...showcase, limit }));
    for (const featured_ids of [Array.from({ length: 21 }, (_, i) => i + 1), [1, 1], [0]]) assert.ok(!validate({ ...link, featured_ids }));
    assertResponseMatches(spec, path, 'put', { status: 200, body: { success: true, data: showcase } });
    for (const saved of [showcase, null]) {
        assertResponseMatches(spec, '/admin/contributions', 'get', { status: 200, body: { success: true, data: [], showcase: saved } });
    }
    assertResponseMatches(spec, '/public/contributions', 'get', { status: 200, body: { success: true, data: [], showcase: link } });
    const response = spec.paths['/public/contributions'].get.responses['200'].content['application/json'].schema;
    assert.equal(response.properties.data.maxItems, 20);
    assert.ok(!validator(response)({ success: true, data: [], showcase }));
});

test('공개 API가 실제 기능별 분류에 연결되고 빈 분류는 없다', () => {
    const spec = getSpec();
    const publicTags = [
        ['/public/media', 'Media'],
        ['/public/posts', 'Blog'], ['/public/projects', 'Projects'], ['/public/profile', 'Profile'],
        ['/public/settings', 'Settings'], ['/public/social-links', 'Social'], ['/public/skills', 'Skills'],
        ['/public/tags', 'Tags'], ['/public/experiences', 'Experiences'], ['/public/contact', 'Contact'],
        ['/public/interests', 'Interests'], ['/public/contributions', 'Contributions'],
        ['/public/visits', 'Visits']
    ];
    const declared = new Set(spec.tags.map(tag => tag.name));
    const used = new Set();
    for (const [path, item] of Object.entries(spec.paths)) {
        for (const operation of Object.values(item)) {
            if (!operation.responses) continue;
            for (const tag of operation.tags) {
                assert.ok(declared.has(tag), '선언되지 않은 분류: ' + tag);
                used.add(tag);
            }
            if (path.startsWith('/public/')) {
                const [, expected] = publicTags.find(([prefix]) => path === prefix || path.startsWith(prefix + '/'));
                assert.deepEqual(operation.tags, [expected], path + ': 잘못된 분류');
            }
        }
    }
    assert.deepEqual([...declared].filter(tag => !used.has(tag)), [], '사용하지 않는 분류는 화면에 빈 목록을 만든다');
    const publicGroup = spec['x-tagGroups'].find(group => group.name === '공개 API');
    assert.ok(!publicGroup.tags.includes('Monitoring'), '인증이 필요한 모니터링을 공개 API로 안내하면 안 된다');
    for (const group of spec['x-tagGroups']) {
        for (const tag of group.tags) assert.ok(used.has(tag), group.name + ': 빈 분류 ' + tag);
    }
});
