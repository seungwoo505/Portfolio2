const test = require('node:test');
const assert = require('node:assert/strict');

const {
    clearRootModules,
    createNoopLogger,
    resolveFromRoot,
    stubRootModule
} = require('./helpers/module-loader');

const redisCacheModulePaths = [
    ['utils', 'redis-cache.ts'],
    ['utils', 'redis-cache', 'index.ts'],
    ['utils', 'redis-cache', 'client.ts'],
    ['utils', 'redis-cache', 'commands.ts'],
    ['utils', 'redis-cache', 'connection.ts'],
    ['utils', 'redis-cache', 'stats.ts']
];

const testSocket = 'fixture-redis.sock';
test.beforeEach(() => {
    process.env.REDIS_SOCKET = testSocket;
    delete process.env.PORTFOLIO_WORKERS;
    delete process.env.PORTFOLIO_VALKEY_PORT;
});

const createRedisCacheFixture = ({ connectError = null, infoError = null } = {}) => {
    clearRootModules([
        ...redisCacheModulePaths,
        ['log.ts']
    ]);

    const redisModulePath = require.resolve('redis', {
        paths: [resolveFromRoot('package.json')]
    });
    delete require.cache[redisModulePath];

    const calls = {
        createClient: 0,
        connect: 0,
        config: null,
        events: {}
    };

    const client = {
        isOpen: false,
        on: (event, handler) => {
            calls.events[event] = handler;
        },
        connect: async () => {
            calls.connect += 1;
            if (connectError) {
                throw connectError;
            }
            client.isOpen = true;
            calls.events.connect?.();
        },
        get: async () => JSON.stringify({ ok: true }),
        setEx: async () => 'OK',
        del: async () => 1,
        keys: async () => ['cache:a'],
        incr: async () => 1,
        info: async () => {
            if (infoError) {
                throw infoError;
            }
            return 'used_memory:1';
        },
        dbSize: async () => 1,
        quit: async () => {
            client.isOpen = false;
        }
    };

    require.cache[redisModulePath] = {
        id: redisModulePath,
        filename: redisModulePath,
        loaded: true,
        exports: {
            createClient: (config) => {
                calls.createClient += 1;
                calls.config = config;
                return client;
            }
        }
    };

    stubRootModule(['log.ts'], createNoopLogger());

    return {
        redisCache: require(resolveFromRoot(['utils', 'redis-cache.ts'])),
        calls
    };
};

test('RedisCache does not connect at import time and lazily connects on use', async () => {
    const fixture = createRedisCacheFixture();

    assert.equal(fixture.calls.createClient, 0);

    const value = await fixture.redisCache.get('cache:key');

    assert.deepEqual(value, { ok: true });
    assert.equal(fixture.calls.createClient, 1);
    assert.equal(fixture.calls.connect, 1);
    assert.equal(fixture.calls.config.socket.path, testSocket);
});

test('Redis 소켓을 지정하지 않으면 모니터링은 연결을 시도하지 않고 미연결 상태를 반환한다', async () => {
    delete process.env.REDIS_SOCKET;
    const fixture = createRedisCacheFixture();

    assert.deepEqual(await fixture.redisCache.getStats(), { connected: false });
    assert.equal(await fixture.redisCache.ping(), false);
    assert.equal(fixture.calls.createClient, 0);
    assert.equal(fixture.calls.connect, 0);
});

test('RedisCache uses redis v5 socket reconnectStrategy', async () => {
    const fixture = createRedisCacheFixture();

    await fixture.redisCache.set('cache:key', { ok: true });

    assert.equal(typeof fixture.calls.config.socket.reconnectStrategy, 'function');
    assert.equal(fixture.calls.config.retry_strategy, undefined);
});

test('2개 워커의 기본 Valkey 주소는 로컬 6379이며 기존 소켓 설정이 우선한다', async () => {
    process.env.PORTFOLIO_WORKERS = '2';
    const unix = createRedisCacheFixture();
    await unix.redisCache.ensureConnected();
    assert.equal(unix.calls.config.socket.path, testSocket);
    delete process.env.REDIS_SOCKET;
    const tcp = createRedisCacheFixture();
    assert.equal(await tcp.redisCache.ensureConnected(), true);
    assert.equal(tcp.calls.config.socket.host, '127.0.0.1');
    assert.equal(tcp.calls.config.socket.port, 6379);
    assert.equal(tcp.calls.config.disableOfflineQueue, true);
});

test('잘못된 Valkey 포트는 기본 포트나 외부 주소로 연결하지 않는다', async () => {
    delete process.env.REDIS_SOCKET;
    process.env.PORTFOLIO_VALKEY_PORT = '65536';
    const fixture = createRedisCacheFixture();
    assert.equal(await fixture.redisCache.ensureConnected(), false);
    assert.equal(fixture.calls.createClient, 0);
});

test('RedisCache returns fallback when lazy connection fails', async () => {
    const fixture = createRedisCacheFixture({
        connectError: new Error('redis unavailable')
    });

    const value = await fixture.redisCache.get('cache:key');

    assert.equal(value, null);
    assert.equal(fixture.calls.createClient, 1);
    assert.equal(fixture.calls.connect, 1);
});

test('RedisCache retry delay falls back for invalid environment values', () => {
    const previousValue = process.env.REDIS_RETRY_DELAY_MS;
    process.env.REDIS_RETRY_DELAY_MS = 'not-a-delay';

    try {
        const fixture = createRedisCacheFixture();

        assert.equal(fixture.redisCache.retryDelayMs, 30000);
    } finally {
        if (previousValue === undefined) {
            delete process.env.REDIS_RETRY_DELAY_MS;
        } else {
            process.env.REDIS_RETRY_DELAY_MS = previousValue;
        }
        clearRootModules(redisCacheModulePaths);
    }
});

test('RedisCache getStats hides internal Redis errors', async () => {
    const fixture = createRedisCacheFixture({
        infoError: new Error('ERR unknown command info')
    });

    const stats = await fixture.redisCache.getStats();

    assert.deepEqual(stats, { connected: false });
    assert.equal(Object.prototype.hasOwnProperty.call(stats, 'error'), false);
});
