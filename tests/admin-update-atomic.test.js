const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createNoopLogger, rootDir, stubRootModule } = require('./helpers/module-loader');

const cases = [
    ['experiences', 'experiences', 'title'],
    ['interests', 'interests', 'title'],
    ['social-links', 'social_links', 'url'],
    ['tags', 'tags', 'description']
];

function databaseFixture(model, table, field) {
    let row = { id: 1, [field]: '기존 값' };
    let failRead = true;
    function execute(query, [value, id], transaction) {
        const sql = query.replace(/\s+/g, ' ').trim().toLowerCase();
        const current = transaction ? transaction.row : row;
        if (sql.startsWith(`update ${table} set`)) {
            assert.match(sql, new RegExp(`\\b${field} = \\?`));
            if (current?.id !== id) return [{ affectedRows: 0 }];
            current[field] = value;
            return [{ affectedRows: 1 }];
        }
        if (sql.startsWith(`select * from ${table} where id =`)) {
            if (failRead) throw new Error('응답용 조회 실패');
            return [current?.id === value ? [{ ...current }] : []];
        }
        throw new Error(`예상하지 못한 SQL: ${sql}`);
    }

    const modelsDir = path.join(rootDir, 'models') + path.sep;
    for (const filename of Object.keys(require.cache)) {
        if (filename.startsWith(modelsDir)) delete require.cache[filename];
    }
    stubRootModule(['log.ts'], createNoopLogger());
    stubRootModule(['db.ts'], {
        async execute(sql, params) { return execute(sql, params); },
        async getConnection() {
            const transaction = { row: null };
            return {
                async beginTransaction() { transaction.row = row && { ...row }; },
                async execute(sql, params) { return execute(sql, params, transaction); },
                async commit() { row = transaction.row; },
                async rollback() { transaction.row = null; },
                release() {}
            };
        }
    });
    return {
        model: require(path.join(rootDir, 'models', `${model}.ts`)),
        get row() { return row; },
        allowRead() { failRead = false; }
    };
}

for (const [name, table, field] of cases) {
    test(`${name} 수정 응답용 조회가 실패하면 저장을 롤백한다`, async () => {
        const fixture = databaseFixture(name, table, field);
        const changes = { [field]: '새 값' };
        await assert.rejects(fixture.model.update(1, changes), /응답용 조회 실패/);
        assert.equal(fixture.row[field], '기존 값');

        fixture.allowRead();
        const updated = await fixture.model.update(1, changes);
        assert.equal(updated[field], '새 값');
        assert.equal(fixture.row[field], '새 값');
        assert.equal(await fixture.model.update(999, changes), null);
    });
}
