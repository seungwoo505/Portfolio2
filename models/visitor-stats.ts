import type { PoolConnection } from 'mysql2/promise';
import type { AnalyticsFilter, Visit } from '../utils/visitor-analytics';
import { historyWindow } from '../utils/visitor-analytics';

const { executeQuery, executeConnectionQuery, executeTransaction } = require('./db-utils');

export async function recordVisit(visit: Visit) {
    const { path, visitorId, eventId, source, device, country, ip } = visit;
    const table = path.startsWith('/projects/') ? 'projects' : path.startsWith('/blog/') ? 'blog_posts' : null;
    const params = [path, visitorId, eventId, source, device, country, ip];
    if (table) params.push(path.slice(path.lastIndexOf('/') + 1));
    // 같은 내비게이션의 재전송은 워커가 달라도 한 번만 저장한다.
    await executeQuery(`
        INSERT INTO visitor_stats (page_url, visitor_id, event_id, source, device, country, ip_address, ip_expires_at)
        SELECT ?, ?, ?, ?, ?, ?, INET6_ATON(?), UTC_TIMESTAMP() + INTERVAL 30 DAY
        ${table ? `FROM ${table} WHERE slug = ? AND is_published = TRUE` : ''}
        ON DUPLICATE KEY UPDATE event_id = visitor_stats.event_id
    `, params);
}

export async function purgeExpiredIps() {
    // 만료 시각 인덱스를 훑으며 같은 인덱스를 바꾸면 동시 정리 시 교착될 수 있다.
    for (;;) {
        const batch: { id: number }[] = await executeQuery(`
            SELECT id FROM visitor_stats WHERE ip_expires_at <= UTC_TIMESTAMP()
            ORDER BY ip_expires_at, id LIMIT 1000
        `);
        if (!batch.length) return;
        await executeQuery(`
            UPDATE visitor_stats SET ip_address = NULL, ip_expires_at = NULL
            WHERE id IN (${batch.map(() => '?').join(',')}) AND ip_expires_at <= UTC_TIMESTAMP()
        `, batch.map(row => row.id));
        if (batch.length < 1000) return;
    }
}

const liveRows = 'event_id IS NOT NULL AND legacy_request_id IS NULL';
const historicalRows = 'legacy_request_id IS NOT NULL AND event_id IS NULL';

function whereVisits(filter: AnalyticsFilter, includeCountry = true) {
    const conditions = [filter.dataset === 'legacy' ? historicalRows : liveRows, 'created_at < FROM_UNIXTIME(?)'];
    const params: (string | number)[] = [filter.end];
    if (filter.start !== null) {
        conditions.push('created_at >= FROM_UNIXTIME(?)');
        params.push(filter.start);
    }
    if (includeCountry && filter.country) {
        conditions.push('country = ?');
        params.push(filter.country);
    }
    return { where: conditions.join(' AND '), params };
}

type CountRow = { views: number | string; visitors: number | string };
const liveCounts = (row: CountRow) => ({ views: Number(row.views), visitors: Number(row.visitors) });
const historyCounts = (row: CountRow) => ({ requests: Number(row.views), uniqueIps: Number(row.visitors) });
const liveSql = 'COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors';
const historySql = 'COUNT(*) AS views, COUNT(DISTINCT legacy_ip_id) AS visitors';
// TIMESTAMP를 유닉스 시간으로 읽으므로 DB 세션의 시간대와 무관하게 한국 자정에 날짜가 바뀐다.
const daySql = 'FLOOR((UNIX_TIMESTAMP(created_at) + 32400) / 86400)';

export async function getAnalytics(filter: AnalyticsFilter) {
    const { dataset, today, from, to, country, todayStart } = filter;
    const legacy = dataset === 'legacy';
    const countSql = legacy ? historySql : liveSql;
    const counts = legacy ? historyCounts : liveCounts;
    return executeTransaction(async (connection: PoolConnection) => {
        const query = (sql: string, params: (string | number)[]) => executeConnectionQuery(connection, sql, params);
        const { where, params } = whereVisits(filter);
        const [selected] = await query(`SELECT ${countSql} FROM visitor_stats WHERE ${where}`, params);

        async function group(column: 'page_url' | 'source' | 'device' | 'country' | typeof daySql) {
            const { where, params } = whereVisits(filter, column !== 'country');
            const rows = await query(`
                SELECT ${column} AS bucket, ${countSql} FROM visitor_stats
                WHERE ${where} GROUP BY bucket ORDER BY ${column === daySql ? '' : 'views DESC, '}bucket
            `, params);
            return rows.map((row: CountRow & { bucket: string }) => ({
                key: column === daySql
                    ? new Date(Number(row.bucket) * 86400000).toISOString().slice(0, 10)
                    : row.bucket,
                ...counts(row)
            }));
        }

        const report = {
            dataset, from, to, country, window: historyWindow,
            selected: counts(selected),
            daily: await group(daySql),
            countries: await group('country'),
            pages: await group('page_url')
        };
        if (legacy) return report;
        const [summary] = await query(`
            SELECT ${liveSql},
                COUNT(CASE WHEN created_at >= FROM_UNIXTIME(?) THEN 1 END) AS today_views,
                COUNT(DISTINCT CASE WHEN created_at >= FROM_UNIXTIME(?) THEN visitor_id END) AS today_visitors
            FROM visitor_stats WHERE ${liveRows} ${country ? 'AND country = ?' : ''}
        `, country ? [todayStart, todayStart, country] : [todayStart, todayStart]);
        return {
            ...report, today,
            todayStats: { views: Number(summary.today_views), visitors: Number(summary.today_visitors) },
            total: liveCounts(summary),
            sources: await group('source'),
            devices: await group('device')
        };
    });
}

export async function getVisitorIps(filter: AnalyticsFilter, page: number) {
    const { where, params } = whereVisits(filter);
    const legacy = filter.dataset === 'legacy';
    const limit = 20;
    const rows = await executeQuery(`
        SELECT INET6_NTOA(ip_address) AS ip, country, ${legacy ? 'COUNT(*) AS views' : liveSql}, UNIX_TIMESTAMP(MAX(created_at)) AS last_seen
        FROM visitor_stats WHERE ${where} AND ip_expires_at > UTC_TIMESTAMP() AND ip_address IS NOT NULL
        GROUP BY ip_address, country
        ORDER BY views DESC, last_seen DESC, ip_address, country
        LIMIT ? OFFSET ?
    `, [...params, limit + 1, (page - 1) * limit]);
    return {
        dataset: filter.dataset, page, hasNext: rows.length > limit,
        rows: rows.slice(0, limit).map((row: CountRow & { ip: string; country: string; last_seen: string }) => ({
            ip: row.ip, country: row.country, ...(legacy ? { requests: Number(row.views) } : liveCounts(row)),
            lastSeen: new Date(Number(row.last_seen) * 1000).toISOString()
        }))
    };
}
