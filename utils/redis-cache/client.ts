const redis = require('redis');
const logger = require('../../log');

type RedisClientCallbacks = {
    onConnect?: () => void;
    onError?: (error: Error) => void;
    onEnd?: () => void;
};

type RedisReconnectCause = {
    code?: string;
} | null | undefined;

const createRedisClient = (endpoint: string | number, {
    onConnect,
    onError,
    onEnd
}: RedisClientCallbacks = {}) => {
    const redisConfig = {
        disableOfflineQueue: true,
        commandsQueueMaxLength: 2048,
        commandOptions: { timeout: 1500 },
        socket: {
            ...(typeof endpoint === 'string' ? { path: endpoint } : { host: '127.0.0.1', port: endpoint }),
            connectTimeout: 1200,
            reconnectStrategy: (retries: number, cause: RedisReconnectCause) => {
                if (cause?.code === 'ECONNREFUSED' || cause?.code === 'ENOENT') {
                    return false;
                }
                if (retries >= 2) {
                    return false;
                }
                return Math.min(retries * 100, 3000);
            }
        }
    };

    const client = redis.createClient(redisConfig);

    client.on('ready', () => {
        logger.info('Valkey 연결 준비 완료');
        onConnect?.();
    });

    client.on('error', (err: Error) => {
        logger.warn('Valkey 연결 오류', { error: err.message });
        onError?.(err);
    });

    client.on('end', () => {
        logger.warn('Valkey 연결 종료');
        onEnd?.();
    });

    return client;
};

module.exports = {
    createRedisClient
};

export {};
