import { CACHE_REVISION, PREFIX } from './shared';

const logger = require('../../log');

type RedisCommandClient = {
    isOpen?: boolean;
    ping: () => Promise<string>;
    get: (key: string) => Promise<string | null>;
    setEx: (key: string, ttl: number, value: string) => Promise<unknown>;
    del: (key: string | string[]) => Promise<unknown>;
    scanIterator: (options: { MATCH: string }) => AsyncIterable<string[]>;
    incr: (key: string) => Promise<number>;
};

type RedisCommandContext = {
    client: RedisCommandClient;
    isConnected: boolean;
    ensureConnected: () => Promise<boolean>;
    runWithClient: <T>(
        operation: (client: RedisCommandClient) => Promise<T>,
        fallback: T,
        errorMessage: string,
        meta?: Record<string, unknown>
    ) => Promise<T>;
};

const getErrorMessage = (error: unknown): string => (
    error instanceof Error ? error.message : String(error)
);

const runWithClient = async function <T>(
    this: RedisCommandContext,
    operation: (client: RedisCommandClient) => Promise<T>,
    fallback: T,
    errorMessage: string,
    meta: Record<string, unknown> = {}
): Promise<T> {
    if (!await this.ensureConnected()) {
        return fallback;
    }

    try {
        return await operation(this.client);
    } catch (error) {
        logger.error(errorMessage, { ...meta, error: getErrorMessage(error) });
        this.isConnected = Boolean(this.client?.isOpen);
        return fallback;
    }
};

const get = async function (this: RedisCommandContext, key: string): Promise<unknown | null> {
    return await this.runWithClient(async () => {
        const value = await this.client.get(key);
        return value ? JSON.parse(value) : null;
    }, null, 'Redis GET 오류', { key });
};

const ping = async function (this: RedisCommandContext): Promise<boolean> {
    return await this.runWithClient(async (client) => (
        await client.ping() === 'PONG'
    ), false, 'Redis PING 오류');
};

const set = async function (this: RedisCommandContext, key: string, value: unknown, ttl = 3600): Promise<boolean> {
    return await this.runWithClient(async () => {
        const serialized = JSON.stringify(value);
        await this.client.setEx(key, ttl, serialized);
        return true;
    }, false, 'Redis SET 오류', { key });
};

const del = async function (this: RedisCommandContext, key: string): Promise<boolean> {
    return await this.runWithClient(async () => {
        await this.client.del(key);
        return true;
    }, false, 'Redis DEL 오류', { key });
};

const delPattern = async function (this: RedisCommandContext, pattern: string): Promise<boolean> {
    return await this.runWithClient(async () => {
        for await (const keys of this.client.scanIterator({ MATCH: PREFIX + 'cache:entry:' + pattern })) {
            if (keys.length) await this.client.del(keys);
        }
        return true;
    }, false, 'Redis DEL PATTERN 오류', { pattern });
};

const flush = async function (this: RedisCommandContext): Promise<boolean> {
    return await this.runWithClient(async () => {
        await this.client.incr(CACHE_REVISION);
        return true;
    }, false, '포트폴리오 응답 캐시 초기화 오류');
};

module.exports = {
    del,
    delPattern,
    flush,
    get,
    ping,
    runWithClient,
    set
};

export {};
