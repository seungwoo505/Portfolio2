import { isIP } from 'node:net';
import { createHash } from 'node:crypto';

const { isValidSlug } = require('./slug');

const staticPaths = new Set(['/', '/blog', '/projects', '/about', '/contact', '/settings']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bots = /bot\b|bot[-_/ ]|spider|crawler|slurp|facebookexternalhit|kakaotalk-scrap|preview|lighthouse|headlesschrome|curl\/|wget\/|python-requests/i;

export function pagePath(input: unknown) {
    if (typeof input !== 'string' || input.length > 2400) return null;
    if (staticPaths.has(input)) return input;
    const match = /^\/(blog|projects)\/([^/]+)$/.exec(input);
    if (!match) return null;
    try {
        const slug = decodeURIComponent(match[2]);
        if (slug !== slug.trim() || !isValidSlug(slug)) return null;
        return '/' + match[1] + '/' + slug;
    } catch {
        return null;
    }
}

function trafficSource(input: unknown, origin: string) {
    if (!input) return 'direct';
    if (typeof input !== 'string' || input.length > 253) return 'other';
    const host = input.toLowerCase();
    if (host === new URL(origin).hostname) return 'internal';
    const matches = (name: string) => host === name || host.endsWith('.' + name);
    if (matches('google.com') || matches('google.co.kr')) return 'google';
    if (matches('naver.com')) return 'naver';
    if (matches('github.com')) return 'github';
    if (matches('daum.net')) return 'daum';
    if (matches('bing.com')) return 'bing';
    return 'other';
}

function deviceType(ua: string) {
    if (/ipad|tablet|playbook|android(?!.*mobile)/i.test(ua)) return 'tablet';
    return /mobile|iphone|ipod|android|windows phone/i.test(ua) ? 'mobile' : 'desktop';
}

export function countryCode(ip: string): string {
    try {
        const code = require('geoip-country').lookup(ip)?.country;
        return typeof code === 'string' && /^[A-Z]{2}$/.test(code) ? code : 'ZZ';
    } catch {
        return 'ZZ';
    }
}

export function buildVisit(body: Record<string, unknown>, address: string, ua: string, origin: string) {
    if (!body || typeof body.visitorId !== 'string' || typeof body.eventId !== 'string'
        || !uuid.test(body.visitorId) || !uuid.test(body.eventId) || !ua || bots.test(ua)) return null;
    const path = pagePath(body.path);
    const ip = address?.replace(/^::ffff:(?=\d+\.)/i, '');
    if (!path || !isIP(ip)) return null;
    return {
        path, ip,
        visitorId: createHash('sha256').update(body.visitorId.toLowerCase()).digest().subarray(0, 16),
        eventId: Buffer.from(body.eventId.replaceAll('-', ''), 'hex'),
        country: countryCode(ip),
        source: trafficSource(body.referrer, origin),
        device: deviceType(ua)
    };
}

export type Visit = NonNullable<ReturnType<typeof buildVisit>>;

const DAY = 86400;
const KST = 9 * 3600;
const isoDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

// 보관된 첫 API 로그부터 방문 통계를 수집하는 웹 릴리스가 활성화되기 직전까지.
export const historyWindow = {
    start: '2026-12-15T09:59:26+09:00',
    end: '2026-12-23T18:40:21+09:00'
} as const;

function validDate(date: unknown): date is string {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '1970-01-02') return false;
    const timestamp = Date.parse(date);
    return Number.isFinite(timestamp) && isoDay(timestamp / 1000) === date;
}

export function analyticsFilter(query: Record<string, unknown>, now = new Date()) {
    const { dataset = 'live', country = '' } = query;
    if (dataset !== 'live' && dataset !== 'legacy') return null;
    const legacy = dataset === 'legacy';
    const { period = legacy ? 'all' : '7d' } = query;
    if (legacy && period !== 'all' && period !== 'custom') return null;
    if (typeof country !== 'string' || (country && !/^[A-Z]{2}$/.test(country))) return null;
    const midnight = Math.floor((now.getTime() / 1000 + KST) / DAY) * DAY;
    const today = isoDay(midnight);
    let from: string | null;
    const first = historyWindow.start.slice(0, 10);
    const last = legacy ? historyWindow.end.slice(0, 10) : today;
    let to = last;
    switch (period) {
        case 'today': from = today; break;
        case 'yesterday': from = to = isoDay(midnight - DAY); break;
        case '7d': from = isoDay(midnight - 6 * DAY); break;
        case '30d': from = isoDay(midnight - 29 * DAY); break;
        case 'all': from = legacy ? first : null; break;
        case 'custom':
            if (!validDate(query.from) || !validDate(query.to) || query.from > query.to || query.to > last
                || (legacy && query.from < first)) return null;
            from = query.from;
            to = query.to;
            break;
        default: return null;
    }
    return {
        dataset, today, from, to, country,
        todayStart: midnight - KST,
        start: legacy && from === first ? Date.parse(historyWindow.start) / 1000 : from ? Date.parse(from) / 1000 - KST : null,
        end: legacy && to === last ? Date.parse(historyWindow.end) / 1000 : Date.parse(to) / 1000 - KST + DAY
    };
}

export type AnalyticsFilter = NonNullable<ReturnType<typeof analyticsFilter>>;
