const crypto = require('crypto');

const CacheUtils = require('../../../utils/cache');
const { PUBLIC_CACHE_TTL_SECONDS } = require('./config');

type CachePart = string | number | boolean | null | undefined;
type CacheLoader<T> = () => T | Promise<T>;

const cacheKey = (prefix: string, ...parts: CachePart[]): string => CacheUtils.generateKey(prefix, 'public', ...parts);

const cached = async <T>(key: string, loader: CacheLoader<T>, ttl = PUBLIC_CACHE_TTL_SECONDS): Promise<T> => (
    CacheUtils.cacheApiResponse(key, loader, ttl)
);

const hashCachePart = (value: unknown): string => (
    crypto.createHash('sha256').update(String(value || 'unknown')).digest('hex').slice(0, 16)
);

module.exports = {
    CacheUtils,
    cacheKey,
    cached,
    hashCachePart
};
