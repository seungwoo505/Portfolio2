const test = require('node:test');
const assert = require('node:assert/strict');

const {
    clearRootModules,
    resolveFromRoot,
    stubRootModule
} = require('./helpers/module-loader');

const normalizeSql = (query) => query.replace(/\s+/g, ' ').trim().toLowerCase();

const loadActivityLogsFixture = () => {
    const activityLogModelModules = [
        ['models', 'activity-logs.ts'],
        ['models', 'activity-logs', 'index.ts'],
        ['models', 'activity-logs', 'common.ts'],
        ['models', 'activity-logs', 'writes.ts'],
        ['models', 'activity-logs', 'queries.ts'],
        ['models', 'activity-logs', 'stats.ts'],
        ['models', 'activity-logs', 'maintenance.ts']
    ];

    clearRootModules([
        ...activityLogModelModules,
        ['models', 'admin-activity-logs.ts'],
        ['models', 'db-utils.ts']
    ]);

    const queries = [];

    stubRootModule(['models', 'db-utils.ts'], {
        executeQuery: async (query, params = []) => {
            queries.push({ sql: normalizeSql(query), params });
            return { insertId: 11, affectedRows: 3 };
        },
        executeQuerySingle: async (query, params = []) => {
            queries.push({ sql: normalizeSql(query), params });
            if (normalizeSql(query).includes('total_activities')) {
                return { total_activities: 5 };
            }
            return { total: 0 };
        }
    });

    return {
        ActivityLogs: require(resolveFromRoot(['models', 'activity-logs.ts'])),
        AdminActivityLogs: require(resolveFromRoot(['models', 'admin-activity-logs.ts'])),
        queries
    };
};

test('AdminActivityLogs reuses the unified activity log model', async () => {
    const fixture = loadActivityLogsFixture();

    assert.equal(fixture.AdminActivityLogs, fixture.ActivityLogs);

    const id = await fixture.AdminActivityLogs.log(1, 'create_project', 'projects', 20, 'created', '127.0.0.1', 'macOS | Chrome');

    const insertQuery = fixture.queries.find((query) => query.sql.startsWith('insert into admin_activity_logs'));
    assert.equal(id, 11);
    assert.ok(insertQuery);
    assert.deepEqual(insertQuery.params, [1, 'create_project', 'projects', 20, 'created', '127.0.0.1', 'macOS | Chrome']);
});

test('ActivityLogs.getStats keeps dashboard and log-list stats shapes', async () => {
    const fixture = loadActivityLogsFixture();

    const dashboardStats = await fixture.ActivityLogs.getStats(7);
    const listStats = await fixture.ActivityLogs.getStats();

    assert.deepEqual(dashboardStats, { total_activities: 5 });
    assert.match(fixture.queries[0].sql, /created_at >= from_unixtime\(\?\) and created_at < from_unixtime\(\?\)/);
    const [today, week, start, end] = fixture.queries[0].params;
    assert.equal(end - start, 7 * 86400);
    assert.equal(end - today, 86400);
    assert.equal(week, start);
    assert.deepEqual(listStats, { total: 0 });
    assert.deepEqual(fixture.queries[1].params, [today, end]);
});

test('ActivityLogs.findWithFilters uses parsed offset when provided', async () => {
    const fixture = loadActivityLogsFixture();

    await fixture.ActivityLogs.findWithFilters({
        limit: 20,
        offset: 40
    });

    const listQuery = fixture.queries.find((query) => query.sql.startsWith('select l.id'));
    assert.ok(listQuery);
    assert.equal(listQuery.sql.includes('limit ? offset ?'), true);
    assert.deepEqual(listQuery.params, [20, 40]);
});

test('ActivityLogs.findWithFilters clamps direct pagination calls', async () => {
    const fixture = loadActivityLogsFixture();

    await fixture.ActivityLogs.findWithFilters({
        limit: 50000,
        page: '-2'
    });

    const listQuery = fixture.queries.find((query) => query.sql.startsWith('select l.id'));
    assert.ok(listQuery);
    assert.deepEqual(listQuery.params, [10000, 0]);
});

test('활동 조회와 개수는 한국 자정 경계, 검색 문자와 보조 정렬을 공유한다', async () => {
    const now = Date.parse('2026-02-28T15:05:00Z');
    const epoch = day => Date.parse(day + 'T00:00:00+09:00') / 1000;
    for (const [date_filter, from, to] of [
        ['today', '2026-03-01', '2026-03-02'],
        ['yesterday', '2026-02-28', '2026-03-01'],
        ['week', '2026-02-23', '2026-03-02'],
        ['month', '2026-03-01', '2026-03-02']
    ]) {
        const { ActivityLogs, queries } = loadActivityLogsFixture();
        const filters = { now, date_filter, search: 'A%_!', limit: 20, offset: 40 };
        await ActivityLogs.findWithFilters(filters);
        await ActivityLogs.countWithFilters(filters);
        const params = [...Array(4).fill('%A!%!_!!%'), epoch(from), epoch(to)];
        assert.match(queries[0].sql, /order by l.created_at desc, l.id desc/);
        for (const query of queries) {
            assert.match(query.sql, /l.created_at >= from_unixtime\(\?\) and l.created_at < from_unixtime\(\?\)/);
            assert.equal(query.sql.match(/like \? escape '!'/g).length, 4);
        }
        assert.deepEqual(queries[0].params, [...params, 20, 40]);
        assert.deepEqual(queries[1].params, params);
    }
});

test('활동 로그 CSV는 서버의 현지 시간대와 무관하게 한국 시간으로 기록한다', () => {
    const { mapLogToCsvRow } = require('../routes/admin/logs/export');
    for (const created_at of ['2026-12-23 15:05:00', '2026-12-23T15:05:00Z', '2026-12-24T00:05:00+09:00']) {
        assert.equal(mapLogToCsvRow({ created_at }).at(-1), '2026-12-24 00:05:00');
    }
});
