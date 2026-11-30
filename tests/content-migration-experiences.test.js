const test = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const { stubRootModule, createNoopLogger } = require('./helpers/module-loader');

stubRootModule(['log.ts'], createNoopLogger());
const { tablePlans } = require('../migrations/content-migration/plans.ts');
const { migrateTable, prepareTableMigration } = require('../migrations/content-migration/migrate.ts');
const experiencePlan = tablePlans.find(({ source }) => source === 'experiences');

const createPools = (sourceRows, targetFields) => {
    const columnRows = (fields) => fields.map((Field) => ({ Field }));
    const sourceFields = Object.keys(sourceRows[0]);
    const queries = [];
    const writes = [];
    return {
        source: {
            async execute(sql) {
                queries.push(sql);
                if (sql.startsWith('SHOW COLUMNS')) return [columnRows(sourceFields)];
                const columns = Array.from(sql.matchAll(/`([^`]+)`/g), ([, column]) => column).slice(0, -1);
                assert.ok(columns.every((column) => sourceFields.includes(column)), '원본에 존재하는 컬럼만 조회해야 합니다.');
                return [sourceRows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])))];
            },
            async end() {}
        },
        target: {
            async execute(sql, params) {
                queries.push(sql);
                if (sql.startsWith('SHOW COLUMNS')) return [columnRows(targetFields)];
                writes.push({ sql, params });
                return [{ affectedRows: 1 }];
            },
            async end() {}
        },
        queries,
        writes
    };
};

test('콘텐츠 이전은 성과 배열, 명시적으로 비운 배열, SQL NULL을 대상에 그대로 전달한다', async () => {
    const achievements = '["한글 및 따옴표 \\\"", "둘째"]';
    const { source, target, writes } = createPools([
        { id: 1, title: '값 있음', achievements },
        { id: 2, title: '비운 성과', achievements: '[]' },
        { id: 3, title: '미등록', achievements: null }
    ], ['id', 'title', 'achievements']);

    const migration = await prepareTableMigration(source, target, experiencePlan);
    await migrateTable(source, target, migration);

    assert.deepEqual(writes.map(({ params }) => params), [[1, '값 있음', achievements], [2, '비운 성과', '[]'], [3, '미등록', null]]);
    assert.match(writes[0].sql, /`achievements` = VALUES\(`achievements`\)/);
});

test('성과 컬럼이 없는 원본은 기존 대상 성과를 덮어쓰지 않는다', async () => {
    const { source, target, writes } = createPools([{ id: 1, title: '이전 경력' }], ['id', 'title', 'achievements']);

    const migration = await prepareTableMigration(source, target, experiencePlan);
    await migrateTable(source, target, migration);

    assert.deepEqual(writes[0].params, [1, '이전 경력']);
    assert.doesNotMatch(writes[0].sql, /`achievements`/);
});

test('대상 성과 컬럼이 없으면 콘텐츠 이전은 스키마 조회만 하고 종료한다', async (t) => {
    const { source, target, queries, writes } = createPools([{ id: 1, title: '경력', achievements: '["성과"]' }], ['id', 'title']);
    const pools = { source_fixture: source, target_fixture: target };
    t.mock.method(require('dotenv'), 'config', () => ({}));
    t.mock.method(mysql, 'createPool', ({ database }) => pools[database]);
    for (const [key, value] of Object.entries({ SOURCE_DB_SCHEMA: 'source_fixture', TARGET_DB_SCHEMA: 'target_fixture' })) {
        const previous = process.env[key];
        process.env[key] = value;
        t.after(() => {
            if (previous === undefined) delete process.env[key];
            else process.env[key] = previous;
        });
    }

    const { run } = require('../migrations/content-migration/index.ts');
    await assert.rejects(run(), /experiences\.achievements/);
    assert.ok(queries.includes('SHOW COLUMNS FROM `experiences`'));
    assert.deepEqual(queries.filter((sql) => !sql.startsWith('SHOW COLUMNS')), []);
    assert.deepEqual(writes, []);
});
