import type { PoolConnection } from 'mysql2/promise';
import type { AnalyticsFilter, Visit } from '../utils/visitor-analytics';
import { historyWindow, pagePath } from '../utils/visitor-analytics';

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
        const range = whereVisits(filter, false);
        // 국가가 NULL인 실제 행은 '0'으로 구분해 ROLLUP의 합계 행과 섞이지 않게 한다.
        const rows: (CountRow & { bucket: string | null })[] = await query(country ? `
            SELECT country AS bucket, ${countSql} FROM visitor_stats
            WHERE ${range.where} GROUP BY bucket ORDER BY views DESC, bucket
        ` : `
            SELECT * FROM (
                SELECT COALESCE(CONCAT('1', country), '0') AS bucket, ${countSql}
                FROM visitor_stats WHERE ${range.where} GROUP BY bucket WITH ROLLUP
            ) AS totals ORDER BY views DESC, bucket
        `, range.params);
        const selected = rows.find(row => country ? row.bucket?.toUpperCase() === country : row.bucket === null);
        const countries = rows.filter(row => country || row.bucket !== null).map(row => ({
            key: country ? row.bucket : row.bucket === '0' ? null : row.bucket?.slice(1),
            ...counts(row)
        }));

        async function group(column: 'page_url' | 'source' | 'device' | typeof daySql) {
            const { where, params } = whereVisits(filter);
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
            selected: counts(selected ?? { views: 0, visitors: 0 }),
            daily: await group(daySql),
            countries,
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

const ipPageSize = 20;

function retainedVisits(filter: AnalyticsFilter) {
    const { where, params } = whereVisits(filter);
    return { where: `${where} AND ip_expires_at > UTC_TIMESTAMP() AND ip_address IS NOT NULL`, params };
}

export async function getVisitorIps(filter: AnalyticsFilter, page: number) {
    const { where, params } = retainedVisits(filter);
    const legacy = filter.dataset === 'legacy';
    const rows = await executeQuery(`
        SELECT MAX(id) AS record_id, INET6_NTOA(ip_address) AS ip, country,
               ${legacy ? 'COUNT(*) AS views' : liveSql}, UNIX_TIMESTAMP(MAX(created_at)) AS last_seen
        FROM visitor_stats WHERE ${where}
        GROUP BY ip_address, country
        ORDER BY views DESC, last_seen DESC, ip_address, country
        LIMIT ? OFFSET ?
    `, [...params, ipPageSize + 1, (page - 1) * ipPageSize]);
    return {
        dataset: filter.dataset, page, hasNext: rows.length > ipPageSize,
        rows: rows.slice(0, ipPageSize).map((row: CountRow & { record_id: number; ip: string; country: string | null; last_seen: string }) => ({
            recordId: Number(row.record_id), ip: row.ip, country: row.country, ...(legacy ? { requests: Number(row.views) } : liveCounts(row)),
            lastSeen: new Date(Number(row.last_seen) * 1000).toISOString()
        }))
    };
}

async function publishedTitles(connection: PoolConnection, paths: string[]) {
    const titles = new Map<string, string>();
    for (const [prefix, table] of [['/blog/', 'blog_posts'], ['/projects/', 'projects']]) {
        const slugs = [...new Set(paths.filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length)))];
        if (!slugs.length) continue;
        const rows = await executeConnectionQuery(connection, `
            SELECT slug, title FROM ${table}
            WHERE is_published = TRUE AND slug IN (${slugs.map(() => '?').join(',')})
        `, slugs);
        for (const row of rows) titles.set(prefix + row.slug, row.title);
    }
    return titles;
}

export async function getVisitorPages(filter: AnalyticsFilter, recordId: number, order: 'pages' | 'timeline', page: number) {
    const { where, params } = retainedVisits(filter);
    const offset = (page - 1) * ipPageSize;
    const timeline = order === 'timeline';
    return executeTransaction(async (connection: PoolConnection) => {
        // 목록을 연 뒤 추가된 행은 제외하고, 기준 행과 상세 행 모두에 같은 기간과 IP 만료 조건을 적용한다.
        const rows: { page_url: string | null; ts: string; hits?: string }[] = await executeConnectionQuery(connection, `
            SELECT page_url, ${timeline ? 'UNIX_TIMESTAMP(created_at) AS ts' : 'UNIX_TIMESTAMP(MAX(created_at)) AS ts, COUNT(*) AS hits'}
            FROM visitor_stats
            WHERE ${where} AND id <= ? AND (ip_address, country) <=> (
                SELECT ip_address, country FROM visitor_stats WHERE id = ? AND ${where}
            )
            ${timeline ? 'ORDER BY created_at, id' : 'GROUP BY page_url ORDER BY hits DESC, ts DESC, page_url'}
            LIMIT ? OFFSET ?
        `, [...params, recordId, recordId, ...params, ipPageSize + 1, offset]);
        const items = rows.slice(0, ipPageSize);
        const paths = items.map(row => pagePath(row.page_url) ?? '');
        const titles = await publishedTitles(connection, paths);
        return {
            dataset: filter.dataset, order, page, hasNext: rows.length > ipPageSize,
            rows: items.map((row, index) => {
                const path = paths[index];
                const title = titles.get(path) ?? null;
                const detail = path.startsWith('/blog/') || path.startsWith('/projects/');
                return {
                    path, title, available: Boolean(path) && (!detail || title !== null),
                    at: new Date(Number(row.ts) * 1000).toISOString(),
                    ...(timeline ? { position: offset + index + 1 } : { count: Number(row.hits) })
                };
            })
        };
    });
}
