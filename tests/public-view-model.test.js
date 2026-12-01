const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelFixture } = require('./helpers/content-model-fixture');

for (const [modelFile, table] of [['projects.ts', 'projects'], ['blog-posts.ts', 'blog_posts']]) {
    test(`${table}: view updates preserve the content timestamp`, async () => {
        const { model, operations } = createModelFixture(['models', modelFile], {
            execute: async () => ({ affectedRows: 1 })
        });

        assert.equal(await model.incrementView(12), true);
        assert.deepEqual(operations, [{
            sql: `pool:update ${table} set view_count = coalesce(view_count, 0) + 1, updated_at = updated_at where id = ? and is_published = true`,
            params: [12]
        }]);
    });
}
