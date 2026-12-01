const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelFixture } = require('./helpers/content-model-fixture');

for (const [modelFile, alias, publishedValue] of [
    ['projects.ts', 'p', '1'],
    ['blog-posts.ts', 'bp', 'true']
]) {
    const published = `where ${alias}.is_published = ${publishedValue}`;
    const isFeatured = `${alias}.is_featured = ?`;

    for (const [featured, predicate, bindings] of [
        [false, `${published} and (${isFeatured} or ${alias}.is_featured is null)`, [0]],
        [true, `${published} and ${isFeatured}`, [1]],
        [undefined, published, []]
    ]) {
        test(`${modelFile}: public list and count apply featured=${featured}`, async () => {
            const { model, operations } = createModelFixture(['models', modelFile], {
                execute: async query => query.includes('COUNT(') ? [{ total: 0 }] : []
            });

            const filters = { featured, limit: 3, offset: 6 };
            await model.getWithFilters(filters);
            await model.getCountWithFilters(filters);

            const [list, count] = operations;
            assert.equal(list.sql.slice(list.sql.indexOf('where ')).split(/ group by | order by /)[0], predicate);
            assert.equal(count.sql.slice(count.sql.indexOf('where ')), predicate);
            assert.deepEqual(list.params, [...bindings, 3, 6]);
            assert.deepEqual(count.params, bindings);
        });
    }
}
