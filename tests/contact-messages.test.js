const test = require('node:test');
const assert = require('node:assert/strict');

const {
    clearRootModules,
    createNoopLogger,
    resolveFromRoot,
    stubRootModule
} = require('./helpers/module-loader');

const normalizeSql = (query) => query.replace(/\s+/g, ' ').trim().toLowerCase();

const createContactMessagesFixture = () => {
    clearRootModules([
        ['models', 'contact-messages.ts'],
        ['models', 'contact-messages', 'index.ts'],
        ['models', 'contact-messages', 'queries.ts'],
        ['models', 'contact-messages', 'mutations.ts'],
        ['models', 'contact-messages', 'stats.ts'],
        ['models', 'contact-messages', 'rate-limit.ts'],
        ['models', 'db-utils.ts']
    ]);

    const operations = [];
    stubRootModule(['models', 'db-utils.ts'], {
        executeQuery: async (query, params = []) => {
            operations.push({ sql: normalizeSql(query), params });
            return [];
        },
        executeQuerySingle: async (query, params = []) => {
            operations.push({ sql: normalizeSql(query), params });
            return { total: 7 };
        }
    });

    return {
        model: require(resolveFromRoot(['models', 'contact-messages.ts'])),
        operations
    };
};

test('ContactMessages.getUnread binds pagination limit and offset', async () => {
    const fixture = createContactMessagesFixture();

    await fixture.model.getUnread(25, 50);

    assert.equal(fixture.operations[0].sql.includes('where (is_read = false or is_read is null)'), true);
    assert.equal(fixture.operations[0].sql.includes('limit ? offset ?'), true);
    assert.deepEqual(fixture.operations[0].params, [25, 50]);
});

test('ContactMessages.countAll can count unread messages', async () => {
    const fixture = createContactMessagesFixture();

    const total = await fixture.model.countAll({ unread: true });

    assert.equal(total, 7);
    assert.equal(fixture.operations[0].sql.includes('where (is_read = false or is_read is null)'), true);
    assert.deepEqual(fixture.operations[0].params, []);
});

test('문의의 선택적 클라이언트 정보는 생략하면 SQL NULL로 저장한다', async () => {
    const fixture = createContactMessagesFixture();
    await fixture.model.create({ name: '방문자', email: 'test@example.com', subject: null, message: '문의' });
    assert.deepEqual(fixture.operations[0].params, ['방문자', 'test@example.com', null, '문의', null, null]);
});

test('marking a contact read rolls back when the response record cannot be read', async () => {
    clearRootModules([
        ['models', 'contact-messages.ts'],
        ['models', 'contact-messages', 'index.ts'],
        ['models', 'contact-messages', 'queries.ts'],
        ['models', 'contact-messages', 'mutations.ts'],
        ['models', 'db-utils.ts'],
        ['models', 'db-utils', 'index.ts'],
        ['models', 'db-utils', 'execution.ts'],
        ['models', 'db-utils', 'transaction.ts']
    ]);
    let stored = { id: 3, is_read: 0, read_at: null };
    let pending;
    let failRead = true;
    const used = [];
    const run = (scope, query, params) => {
        assert.deepEqual(params, [3]);
        const sql = normalizeSql(query);
        used.push([scope, sql.split(' ')[0]]);
        if (sql.startsWith('update contact_messages set is_read = true')) {
            const row = { ...stored, is_read: 1, read_at: '2026-12-01 18:00:00' };
            if (scope === 'transaction') pending = row;
            else stored = row;
            return [{ affectedRows: 1 }];
        }
        assert.equal(sql, 'select * from contact_messages where id = ?');
        if (failRead) throw new Error('response read failed');
        return [[scope === 'transaction' ? pending : stored]];
    };
    const connection = {
        async beginTransaction() { pending = { ...stored }; },
        async execute(query, params) { return run('transaction', query, params); },
        async commit() { stored = pending; pending = undefined; },
        async rollback() { pending = undefined; },
        release() {}
    };
    stubRootModule(['db.ts'], {
        getConnection: async () => connection,
        execute: async (query, params) => run('pool', query, params)
    });
    stubRootModule(['log.ts'], createNoopLogger());
    const model = require('../models/contact-messages.ts');

    await assert.rejects(model.markAsRead(3), /response read failed/);
    assert.deepEqual(stored, { id: 3, is_read: 0, read_at: null });
    assert.equal(pending, undefined);

    failRead = false;
    const updated = await model.markAsRead(3);
    assert.deepEqual(updated, { id: 3, is_read: 1, read_at: '2026-12-01 18:00:00' });
    assert.deepEqual(updated, stored);
    assert.deepEqual(used, [
        ['transaction', 'update'], ['transaction', 'select'],
        ['transaction', 'update'], ['transaction', 'select']
    ]);
});

test('읽은 문의 검색과 건수는 같은 필터로 특수문자를 찾는다', async () => {
    const { model, operations } = createContactMessagesFixture();
    const filters = { unread: false, search: '10%_!' };
    await model.getAll(20, 40, filters);
    await model.countAll(filters);
    for (const op of operations) {
        assert.match(op.sql, /where is_read = true and \(/);
        assert.equal(op.sql.match(/like \? escape '!'/g).length, 4);
        assert.deepEqual(op.params.slice(0, 4), Array(4).fill('%10!%!_!!%'));
    }
    assert.match(operations[0].sql, /order by created_at desc, id desc limit \? offset \?/);
    assert.deepEqual(operations[0].params.slice(4), [20, 40]);
});
