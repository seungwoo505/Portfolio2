import type { RedisClientType } from 'redis';
import { createHash } from 'node:crypto';

export const PREFIX = 'portfolio:v1:';
export const CACHE_REVISION = PREFIX + 'cache:revision';
export const CACHE_EDITING = PREFIX + 'cache:editing';
export const isShared = () => process.env.PORTFOLIO_WORKERS === '2' || Boolean(process.env.PORTFOLIO_VALKEY_PORT);
export const digest = (key: string) => createHash('sha256').update(key).digest('hex');

export async function sharedClient(): Promise<RedisClientType> {
    const redis = require('../redis-cache');
    if (!await redis.ensureConnected()) throw new Error('Valkey에 연결할 수 없습니다.');
    return redis.client;
}

export function unavailable(cause: unknown) {
    return Object.assign(new Error('공유 저장소를 사용할 수 없습니다.', { cause }), { status: 503 });
}
