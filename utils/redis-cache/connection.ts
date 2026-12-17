const logger = require('../../log');
const { parseIntegerEnv } = require('../env-number');
const { createRedisClient } = require('./client');
const { isShared } = require('./shared');

type RedisClientLike = {
    isOpen?: boolean;
    isReady?: boolean;
    connect: () => Promise<void>;
    close: () => Promise<void>;
    destroy: () => void;
};

const getErrorMessage = (error: unknown): string => (
    error instanceof Error ? error.message : String(error)
);

class RedisCacheConnection {
    client: RedisClientLike | null;
    isConnected: boolean;
    connectPromise: Promise<boolean> | null;
    lastConnectAttemptAt: number;
    retryDelayMs: number;

    constructor() {
        this.client = null;
        this.isConnected = false;
        this.connectPromise = null;
        this.lastConnectAttemptAt = 0;
        this.retryDelayMs = parseIntegerEnv(process.env.REDIS_RETRY_DELAY_MS, {
            fallback: isShared() ? 2000 : 30000,
            min: 1000,
            max: 60 * 60 * 1000
        });
    }

    createClient(endpoint: string | number): RedisClientLike {
        return createRedisClient(endpoint, {
            onConnect: () => {
                this.isConnected = true;
            },
            onError: () => {
                this.isConnected = false;
            },
            onEnd: () => {
                this.isConnected = false;
            }
        });
    }

    async connect({ force = false }: { force?: boolean } = {}): Promise<boolean> {
        if (this.connectPromise) {
            return await this.connectPromise;
        }

        if (this.client?.isOpen) {
            this.isConnected = this.client.isReady !== false;
            return this.isConnected;
        }

        const socketPath = process.env.REDIS_SOCKET?.trim();
        if (!socketPath && !isShared()) return false;
        const port = process.env.PORTFOLIO_VALKEY_PORT ?? '6379';
        if (!socketPath && (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)) return false;

        const now = Date.now();
        if (!force && this.lastConnectAttemptAt && now - this.lastConnectAttemptAt < this.retryDelayMs) {
            return false;
        }

        this.lastConnectAttemptAt = now;
        this.connectPromise = (async () => {
            try {
                if (!this.client) {
                    this.client = this.createClient(socketPath || Number(port));
                }

                await this.client.connect();
                this.isConnected = true;
                return true;
            } catch (error) {
                logger.warn('Valkey 초기화 실패', { error: getErrorMessage(error) });
                this.isConnected = false;
                if (this.client?.isOpen) {
                    this.client.destroy();
                }
                this.client = null;
                return false;
            } finally {
                this.connectPromise = null;
            }
        })();

        return await this.connectPromise;
    }

    async init(): Promise<boolean> {
        return await this.connect({ force: true });
    }

    async ensureConnected(): Promise<boolean> {
        return await this.connect();
    }

    async disconnect(): Promise<void> {
        const client = this.client;
        try {
            if (client?.isOpen) {
                await client.close();
            }
        } catch (error) {
            logger.warn('Valkey 종료 실패', { error: getErrorMessage(error) });
        } finally {
            if (client?.isOpen) {
                client.destroy();
            }
            this.client = null;
            this.isConnected = false;
        }
    }
}

module.exports = {
    RedisCacheConnection
};

export {};
