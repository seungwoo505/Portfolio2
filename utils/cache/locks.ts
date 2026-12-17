import { randomUUID } from 'node:crypto';
import { PREFIX, digest, isShared, sharedClient, unavailable } from '../redis-cache/shared';

const { logger } = require('./store');

type CacheLockContext = {
    get: (key: string) => unknown;
    set: (key: string, value: unknown, ttl?: number) => boolean;
    del: (key: string) => boolean;
};

const getErrorMessage = (error: unknown): string => (
    error instanceof Error ? error.message : String(error)
);

const claimKey = (key: string) => PREFIX + 'claim:' + digest(key);
const releaseOwner = `
    if redis.call('GET', KEYS[1]) == ARGV[1] then
        return redis.call('DEL', KEYS[1])
    end
    return 0
`;

module.exports = {
    async claim(this: CacheLockContext, key: string, ttl = 300): Promise<string | false> {
        const token = randomUUID();
        if (isShared()) {
            try {
                const client = await sharedClient();
                const stored = await client.set(claimKey(key), token, { NX: true, EX: ttl });
                return stored === 'OK' ? token : false;
            } catch (error) {
                throw Object.assign(unavailable(error), { code: 'CACHE_CLAIM_UNAVAILABLE' });
            }
        }
        if (this.get(key) !== undefined) {
            return false;
        }

        const isStored = this.set(key, token, ttl);
        if (!isStored) {
            logger.warn('캐시 선점 저장 실패', { key });
            throw Object.assign(new Error('캐시 선점을 저장하지 못했습니다.'), {
                code: 'CACHE_CLAIM_UNAVAILABLE'
            });
        }
        return token;
    },

    async release(this: CacheLockContext, key: string, token: string): Promise<boolean> {
        try {
            if (isShared()) {
                const client = await sharedClient();
                return await client.eval(releaseOwner, { keys: [claimKey(key)], arguments: [token] }) === 1;
            }
            return this.get(key) === token && this.del(key);
        } catch (error) {
            logger.error('캐시 선점 해제 실패', { key, error: getErrorMessage(error) });
            return false;
        }
    }
};

export {};
