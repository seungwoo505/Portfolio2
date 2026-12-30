const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createNoopLogger, rootDir, stubRootModule } = require('./helpers/module-loader');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');
const { loadUsersRoute } = require('./helpers/admin-auth-route-loader');

const cases = [
    { route: 'blog', model: 'blog-posts', table: 'blog_posts', endpoint: '/blog/posts', input: { title: '글', content: '본문' }, expected: { featured: false, tags: [] } },
    { route: 'projects', model: 'projects', table: 'projects', endpoint: '/projects', input: { title: '프로젝트', description: '설명' }, expected: { featured: false, tags: [], skills: [], images: [] } },
    { route: 'experiences', model: 'experiences', table: 'experiences', endpoint: '/experiences', input: { type: 'work', title: '경력', company: '회사', achievements: ['성과'] }, row: { company_or_institution: '회사', achievements: '["성과"]' }, expected: { company: '회사', achievements: ['성과'] } },
    { route: 'profile', model: 'social-links', table: 'social_links', endpoint: '/social-links', input: { platform: 'github', url: 'https://example.invalid/profile' }, expected: { platform: 'github' } },
    { route: 'interests', model: 'interests', table: 'interests', endpoint: '/interests', input: { title: '관심사', category: 'technical' }, expected: { title: '관심사' } },
    { route: 'tags', model: 'tags', table: 'tags', endpoint: '/tags', input: { name: '태그' }, expected: { name: '태그' } },
    { route: 'users', model: 'admin-users', table: 'admin_users', endpoint: '/users', input: { username: 'editor', email: 'editor@example.invalid', password: 'StrongPass123' }, row: { password_hash: 'private hash' }, expected: { username: 'editor', password: undefined, password_hash: undefined } }
];

function setupCreateRoute({ route, model, table, input, row }) {
    const committed = [];
    let failResponseRead = true;
    let nextId = 1;
    const execute = async (query, params, pending) => {
        const sql = query.replace(/\s+/g, ' ').trim().toLowerCase();
        if (sql.startsWith(`insert into ${table} `)) {
            const { password, ...columns } = input;
            const record = { ...columns, ...row, id: nextId++, is_featured: 0, updated_at: '2026-01-02 03:04:05' };
            (pending ?? committed).push(record);
            return [{ insertId: record.id }];
        }
        if (sql.includes("from site_settings where setting_key = 'display_options'")) return [[]];
        if (sql.includes('get_lock(')) return [[{ acquired: 1 }]];
        if (sql.includes('release_lock(')) return [[{ released: 1 }]];
        if (sql.startsWith('select id from admin_users where (username in')) return [[]];
        if (sql.startsWith(`select id from ${table} where slug =`)) return [[]];
        if (sql.startsWith(`select * from ${table} where id =`)) {
            if (failResponseRead) throw new Error('작성한 레코드 조회 실패');
            return [[...committed, ...(pending ?? [])].filter(record => record.id === params[0])];
        }
        if (sql.startsWith('select') && /from (skills|tags|project_images)\b/.test(sql)) return [[]];
        throw new Error(`예상하지 못한 SQL: ${sql}`);
    };

    const modelsDir = path.join(rootDir, 'models') + path.sep;
    for (const filename of Object.keys(require.cache)) {
        if (filename.startsWith(modelsDir)) delete require.cache[filename];
    }
    stubRootModule(['log.ts'], createNoopLogger());
    stubRootModule(['db.ts'], {
        execute: (sql, params) => execute(sql, params),
        async getConnection() {
            const pending = [];
            return {
                execute: (sql, params) => execute(sql, params, pending),
                async beginTransaction() {},
                async commit() { committed.push(...pending); },
                async rollback() { pending.length = 0; },
                release() {}
            };
        }
    });
    const segments = ['models', `${model}.ts`];
    const exportedModel = require(path.join(rootDir, ...segments));
    const router = route === 'users' ? loadUsersRoute(exportedModel)
        : loadAdminRoute(['routes', 'admin', `${route}.ts`], [{ segments, moduleExports: exportedModel }]);
    return { router, committed, allowRead: () => { failResponseRead = false; } };
}

for (const scenario of cases) {
    test(`관리자 ${scenario.model} 생성 응답용 조회가 실패하면 저장을 롤백하고 재시도할 수 있다`, async () => {
        const { router, committed, allowRead } = setupCreateRoute(scenario);
        const options = { method: 'POST', body: scenario.input };

        const failed = await requestJson(router, scenario.endpoint, options);
        assert.equal(failed.status, 500);
        assert.equal(failed.body.success, false);
        assert.equal(committed.length, 0);

        allowRead();
        const created = await requestJson(router, scenario.endpoint, options);
        assert.equal(created.status, 201);
        assert.equal(created.body.success, true);
        assert.equal(committed.length, 1);
        assert.equal(created.body.data.id, committed[0].id);
        assert.equal(created.body.data.updated_at, '2026-01-02 03:04:05');
        for (const [key, value] of Object.entries(scenario.expected)) assert.deepEqual(created.body.data[key], value);
    });
}
