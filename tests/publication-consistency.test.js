const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { stubRootModule } = require('./helpers/module-loader');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');
const { loadPublicRoute } = require('./helpers/public-route-loader');

test('변경 행 수가 0이어도 요청한 상태인 댓글은 성공이고 삭제한 댓글만 404로 판단한다', async () => {
    const db = new DatabaseSync(':memory:');
    try {
        db.exec("CREATE TABLE blog_comments(id INTEGER PRIMARY KEY, status TEXT); INSERT INTO blog_comments VALUES(7, 'approved')");
        stubRootModule(['models', 'db-utils.ts'], {
            executeQuery: async (sql, args) => {
                const prev = db.prepare('SELECT status FROM blog_comments WHERE id=?').get(args[1]);
                const changed = db.prepare(sql).run(...args).changes;
                return { affectedRows: prev?.status === args[0] ? 0 : changed };
            },
            executeQuerySingle: async (sql, args) => db.prepare(sql).get(...args)
        });
        stubRootModule(['models', 'site-settings.ts'], {});
        const comments = require('../models/blog-comments');
        assert.equal(await comments.moderate(7, 'approved'), true);
        assert.equal(await comments.moderate(7, 'hidden'), true);
        assert.equal(await comments.moderate(7, 'hidden'), true);
        assert.equal(await comments.moderate(8, 'approved'), false);
    } finally {
        db.close();
    }
});

test('공개 인기 태그는 발행된 글만 세고 관리자 전체 사용량은 보존한다', async () => {
    const db = new DatabaseSync(':memory:');
    try {
        db.exec(`
            CREATE TABLE tags(id INTEGER, name TEXT, slug TEXT, description TEXT, type TEXT, usage_count INTEGER, color TEXT, created_at TEXT, updated_at TEXT);
            CREATE TABLE tag_usage(tag_id INTEGER, content_type TEXT, content_id INTEGER);
            CREATE TABLE blog_posts(id INTEGER, is_published INTEGER);
            CREATE TABLE projects(id INTEGER, is_published INTEGER);
            INSERT INTO tags(id,name,slug,type,usage_count) VALUES
                (1,'공개','public','blog',3),(2,'비공개','draft','blog',1),(3,'작업','work','project',2);
            INSERT INTO blog_posts VALUES (1,1),(2,0);
            INSERT INTO projects VALUES (1,1),(2,0);
            INSERT INTO tag_usage VALUES (1,'blog_post',1),(1,'blog_post',2),(1,'project',2),
                (2,'blog_post',2),(3,'project',1),(3,'project',2);
        `);
        stubRootModule(['models', 'db-utils.ts'], {
            executeQuery: async (sql, args) => db.prepare(sql).all(...args).map(row =>
                sql.includes('COUNT(') ? { ...row, usage_count: String(row.usage_count) } : row
            )
        });
        const Tags = require('../models/tags/queries');
        const router = loadPublicRoute({ Tags });
        const show = async url => (await requestJson(router, url)).body.data.map(r => [r.name, r.usage_count]);
        assert.deepEqual(await show('/tags?popular=true'), [['공개', 1]]);
        assert.deepEqual(await show('/tags?popular=true&type=project'), [['작업', 1]]);
        const tags = async publicSections => (await Tags.getAll({ publicSections })).map(row => [row.name, row.usage_count]);
        assert.deepEqual((await show('/tags')).map(pair => pair[1]), [1, 1]);
        assert.deepEqual(await tags({ blog: true, projects: false }), [['공개', 1]]);
        assert.deepEqual(await tags({ blog: false, projects: true }), [['작업', 1]]);
        assert.deepEqual(await tags({ blog: false, projects: false }), []);
        assert.deepEqual(await Tags.getPopular(10, { publicOnly: true, publicSections: { blog: false, projects: true } }), []);
        assert.deepEqual((await Tags.getPopular(10)).map(r => Number(r.usage_count)), [3, 2, 1]);
        db.exec('UPDATE blog_posts SET is_published = 0');
        assert.deepEqual(await show('/tags?popular=true'), []);
    } finally {
        db.close();
    }
});

for (const [name, model, url] of [['blog', 'blog-posts', '/blog/posts'], ['projects', 'projects', '/projects']]) {
    test(name + ' 관리자 목록에서 공개 필터에 맞는 항목과 전체 건수를 반환한다', async () => {
        const rows = [{ id: 1, status: 'published' }, { id: 2, status: 'draft' }, { id: 3, status: 'published' }];
        const filter = ({ status }) => rows.filter(r => status === 'all' || r.status === status);
        const router = loadAdminRoute(['routes', 'admin', name + '.ts'], [{
            segments: ['models', model + '.ts'],
            moduleExports: {
                getAll: async () => rows,
                getWithFilters: async opts => filter(opts).slice(opts.offset, opts.offset + opts.limit),
                getCountWithFilters: async opts => filter(opts).length
            }
        }]);
        const drafts = await requestJson(router, url + '?status=draft');
        assert.deepEqual(drafts.body.data.map(item => item.id), [2]);
        assert.equal(drafts.body.pagination.total, 1);
        const page = await requestJson(router, url + '?status=published&limit=1&page=2');
        assert.deepEqual(page.body.data.map(item => item.id), [3]);
        assert.equal(page.body.pagination.total, 2);
        assert.equal((await requestJson(router, url + '?status=invalid')).status, 400);
    });
}
