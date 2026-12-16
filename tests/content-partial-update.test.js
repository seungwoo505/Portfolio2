const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelFixture } = require('./helpers/content-model-fixture');

for (const [table, file] of [['blog_posts', 'blog-posts.ts'], ['projects', 'projects.ts']]) {
    async function apply(update) {
        const fixture = createModelFixture(['models', file]);
        await fixture.model.update(7, update);
        const { sql, params } = fixture.operations.find(op => op.sql.startsWith('update ' + table + ' set'));
        const fields = [...sql.matchAll(/(\w+) = \?/g)].map(m => m[1]);
        return Object.fromEntries(fields.map((key, i) => [key, params[i]]));
    }

    test(table + ' 원문만 수정해도 이전 HTML·블록·검색 텍스트가 남지 않는다', async () => {
        const fields = await apply({ content: '새 본문 🚀' });
        assert.equal(fields.content, '새 본문 🚀');
        assert.equal(fields.content_html, null);
        assert.equal(fields.content_json, null);
        assert.equal(fields.content_text, '새 본문 🚀');
    });

    test(table + ' 제목만 수정하면 본문은 유지하고 직접 전달한 편집기 값은 덮어쓰지 않는다', async () => {
        const title = await apply({ title: '제목 수정' });
        assert.equal(Object.keys(title).some(key => key.startsWith('content')), false);
        const fields = await apply({ content: '# 제목', content_html: '<h1>제목</h1>', content_json: [], content_text: '제목' });
        assert.equal(fields.content_html, '<h1>제목</h1>');
        assert.equal(fields.content_json, '[]');
        assert.equal(fields.content_text, '제목');
    });
}
