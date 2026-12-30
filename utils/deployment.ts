type Environment = Record<string, unknown>;

export const defaultSiteOrigin = 'https://noonday.io';
const defaultApiOrigin = 'https://api.noonday.io';

function hostname(input: unknown, field: string) {
    if (typeof input !== 'string' || input.length > 253 || !/^[a-z0-9.-]+$/i.test(input) ||
        !input.includes('.') || /(?:^|\.)(localhost|local|internal|\d+)$/i.test(input) ||
        input.split('.').some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))) {
        throw new Error(field);
    }
    return input.toLowerCase();
}

function origin(input: unknown, field: string) {
    const url = typeof input === 'string' ? URL.parse(input) : null;
    if (!url || url.protocol !== 'https:' || url.port === '0' || url.origin !== input) throw new Error(field);
    hostname(url.hostname, field);
    return url.origin;
}

export function publicEndpoints(env: Environment = process.env) {
    const site = origin(env.PUBLIC_SITE_URL ?? defaultSiteOrigin, 'PUBLIC_SITE_URL');
    const api = origin(env.PUBLIC_API_URL ?? defaultApiOrigin, 'PUBLIC_API_URL');
    const previous = String(env.LEGACY_MEDIA_ORIGINS ?? defaultSiteOrigin).trim();
    const legacy = previous ? previous.split(',').map(value => origin(value.trim(), 'LEGACY_MEDIA_ORIGINS')) : [];
    if (legacy.length > 10) throw new Error('LEGACY_MEDIA_ORIGINS');
    return { site, api, mediaOrigins: [...new Set([site, ...legacy])] };
}

export function contactServer(env: Environment = process.env) {
    const host = hostname(env.CONTACT_SMTP_HOST ?? 'smtp.email.ap-tokyo-1.oci.oraclecloud.com', 'CONTACT_SMTP_HOST');
    const port = String(env.CONTACT_SMTP_PORT ?? '587');
    if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error('CONTACT_SMTP_PORT');
    const domain = env.CONTACT_MESSAGE_ID_DOMAIN ?? new URL(publicEndpoints(env).api).hostname;
    return { host, port: Number(port), messageDomain: hostname(domain, 'CONTACT_MESSAGE_ID_DOMAIN') };
}
