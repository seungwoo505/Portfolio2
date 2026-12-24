import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { createConnection, type Connection, type RowDataPacket } from 'mysql2/promise';
import { countryCode, historyWindow, pagePath } from '../utils/visitor-analytics';

type RecordFields = { id: string; at: number; path: string; country: string; ipGroup: string };
type LogRow = RecordFields & { ip: string | null };

const start = Date.parse(historyWindow.start) / 1000;
const end = Date.parse(historyWindow.end) / 1000;
const hexId = /^[0-9a-f]{32}$/;
const logPattern = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) (?:INFO request\.ok|WARN request\.slow) req=([a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}) method=POST path=\/public\/(posts|projects)\/([^/?\s]+)\/view\/?(?:\?\S*)? status=200 duration=\d+(?:\.\d+)?ms ip=(\S+)$/;

function validate(rows: LogRow[]) {
    if (!rows.length || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('빈 입력 또는 요청 ID 중복');
    for (const row of rows) {
        if (typeof row.id !== 'string' || !hexId.test(row.id) || typeof row.ipGroup !== 'string' || !hexId.test(row.ipGroup)
            || !Number.isInteger(row.at) || row.at < start || row.at >= end
            || typeof row.path !== 'string' || !/^\/(blog|projects)\//.test(row.path) || pagePath(row.path) !== row.path
            || typeof row.country !== 'string' || !/^[A-Z]{2}$/.test(row.country)) {
            throw new Error('복원 대상이 아닌 요청');
        }
    }
    return rows;
}

export function parseLog(input: string): LogRow[] {
    const rows = input.trim().split(/\r?\n/).map(line => {
        const match = logPattern.exec(line);
        if (!match) throw new Error('상세 조회 요청 형식 오류');
        const [, time, requestId, kind, slug, address] = match;
        const at = Date.parse(time.replace(' ', 'T') + 'Z') / 1000;
        if (!Number.isFinite(at) || new Date(at * 1000).toISOString().slice(0, 19).replace('T', ' ') !== time) {
            throw new Error('유효하지 않은 로그 시각');
        }
        let ip = address.replace(/^::ffff:(?=\d+\.)/i, '');
        if (!isIP(ip) || ip.includes('%')) throw new Error('잘못된 IP 형식');
        if (isIP(ip) === 6) ip = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
        const path = pagePath('/' + (kind === 'posts' ? 'blog' : 'projects') + '/' + slug);
        if (!path) throw new Error('잘못된 상세 경로');
        return { id: requestId.toLowerCase().replaceAll('-', ''), at, path, ip, country: countryCode(ip), ipGroup: '' };
    }).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

    // IP 자체를 해시하지 않고 같은 주소의 첫 요청 ID로 이 백업 안에서만 쓸 그룹을 만든다.
    const groups = new Map<string, string>();
    for (const row of rows) {
        if (!groups.has(row.ip)) groups.set(row.ip, createHash('sha256').update('history:' + row.id).digest('hex').slice(0, 32));
        row.ipGroup = groups.get(row.ip);
    }
    return validate(rows);
}

export function archive(rows: RecordFields[]) {
    return JSON.stringify(rows.map(({ id, at, path, country, ipGroup }) => ({ id, at, path, country, ipGroup })));
}

export function parseArchive(input: string): LogRow[] {
    const rows = JSON.parse(input);
    if (!Array.isArray(rows) || archive(rows) !== input.trim()) throw new Error('백업 형식 오류');
    return validate(rows.map(row => ({ ...row, ip: null })));
}

async function readBack(db: Connection) {
    const [rows] = await db.query<RowDataPacket[]>(`
        SELECT LOWER(HEX(legacy_request_id)) AS id, LOWER(HEX(legacy_ip_id)) AS ipGroup,
               UNIX_TIMESTAMP(created_at) AS at, page_url AS path, country
        FROM visitor_stats WHERE legacy_request_id IS NOT NULL ORDER BY legacy_request_id
    `);
    return rows.map(row => ({ id: row.id, at: Number(row.at), path: row.path, country: row.country, ipGroup: row.ipGroup }));
}

export async function restore(db: Connection, rows: LogRow[]) {
    validate(rows);
    await db.beginTransaction();
    try {
        const existing = await readBack(db);
        if (!existing.length) {
            for (const row of rows) {
                const expires = row.at + 30 * 86400;
                await db.execute(`
                    INSERT INTO visitor_stats (legacy_request_id, legacy_ip_id, created_at, page_url, country, ip_address, ip_expires_at)
                    VALUES (UNHEX(?), UNHEX(?), FROM_UNIXTIME(?), ?, ?,
                        IF(? > UNIX_TIMESTAMP(), INET6_ATON(?), NULL),
                        IF(? IS NOT NULL AND ? > UNIX_TIMESTAMP(), TIMESTAMPADD(SECOND, ?, '1970-01-01 00:00:00'), NULL))
                `, [row.id, row.ipGroup, row.at, row.path, row.country, expires, row.ip, row.ip, expires, expires]);
            }
        }
        const saved = existing.length ? existing : await readBack(db);
        if (archive(saved) !== archive(rows)) throw new Error('백업과 저장된 이전 로그가 일치하지 않음');
        await db.commit();
        return existing.length ? 0 : rows.length;
    } catch (error) {
        await db.rollback();
        throw error;
    }
}

async function main() {
    const [mode, format, count, ...extra] = process.argv.slice(2);
    if (!['--check', '--archive', '--apply'].includes(mode) || !['raw', 'sanitized'].includes(format)
        || !/^[1-9]\d*$/.test(count) || extra.length) throw new Error('실행 옵션 오류');
    const input = readFileSync(0, 'utf8');
    const rows = format === 'raw' ? parseLog(input) : parseArchive(input);
    if (rows.length !== Number(count)) throw new Error('예상 요청 수 불일치');
    if (mode === '--archive') return process.stdout.write(archive(rows) + '\n');
    let inserted = 0;
    if (mode === '--apply') {
        const { DB_HOST, DB_PORT, DB_SCHEMA, DB_USER, DB_PASSWORD } = process.env;
        if (!DB_HOST || !DB_SCHEMA || !DB_USER) throw new Error('DB 설정 누락');
        const db = await createConnection({
            host: DB_HOST, port: Number(DB_PORT || 3306), database: DB_SCHEMA, user: DB_USER, password: DB_PASSWORD, charset: 'utf8mb4'
        });
        try { inserted = await restore(db, rows); } finally { await db.end(); }
    }
    console.log(JSON.stringify({
        requests: rows.length, uniqueIps: new Set(rows.map(row => row.ipGroup)).size, inserted,
        blog: rows.filter(row => row.path.startsWith('/blog/')).length,
        projects: rows.filter(row => row.path.startsWith('/projects/')).length
    }));
}

if (require.main === module) main().catch(() => {
    console.error('이전 로그 처리 실패. 입력 형식, 요청 수, DB 적용 상태를 확인하세요.');
    process.exitCode = 1;
});
