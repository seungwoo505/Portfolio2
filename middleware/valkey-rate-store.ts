import type { Store } from 'express-rate-limit';
import { PREFIX, digest, sharedClient, unavailable } from '../utils/redis-cache/shared';

const logger = require('../log');

const increment = `
    local hits = redis.call('INCR', KEYS[1])
    local ttl = redis.call('PTTL', KEYS[1])
    if ttl < 0 then
        redis.call('PEXPIRE', KEYS[1], ARGV[1])
        ttl = tonumber(ARGV[1])
    end
    return {hits, ttl}
`;

const decrement = `
    if tonumber(redis.call('GET', KEYS[1]) or '0') > 0 then
        return redis.call('DECR', KEYS[1])
    end
    return 0
`;

export function createValkeyRateStore(name: string, windowMs: number): Store {
    const prefix = PREFIX + 'limit:' + name + ':';
    const id = (key: string) => prefix + digest(key);
    return {
        prefix,
        async increment(key) {
            try {
                const client = await sharedClient();
                const [totalHits, ttl] = await client.eval(increment, {
                    keys: [id(key)], arguments: [String(windowMs)]
                }) as [number, number];
                return { totalHits, resetTime: new Date(Date.now() + ttl) };
            } catch (error) {
                throw unavailable(error);
            }
        },
        async decrement(key) {
            // 응답을 보낸 뒤 실행되므로 실패 시 기존 카운터의 만료를 기다린다.
            try {
                const client = await sharedClient();
                await client.eval(decrement, { keys: [id(key)] });
            } catch {
                logger.warn('요청 제한 카운터 차감 실패', { name });
            }
        },
        async resetKey(key) {
            const client = await sharedClient();
            await client.del(id(key));
        }
    };
}
