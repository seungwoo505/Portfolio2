const { run } = require('./runner');

const checkServerBoots = () => {
    const bootScript = `
        const assert = require('node:assert/strict');
        const http = require('node:http');
        const path = require('node:path');
        const createServer = http.createServer;

        process.exitCode = 1;
        process.env.PORT = '0';
        process.env.NODE_ENV = 'development';
        process.env.LOCALHOST = 'http://localhost:3000';
        process.env.MY_HOST = 'http://localhost:3333';
        process.env.REDIS_SOCKET = path.resolve('.check-redis-' + process.pid + '.sock');

        http.createServer = (...args) => {
            const server = createServer(...args);
            server.once('listening', () => {
                const address = server.address();
                assert.ok(address && address.port > 0, '서버가 임시 TCP 포트에서 시작해야 합니다');
                if (process.env.BIND_HOST) {
                    assert.equal(address.address, '127.0.0.1');
                } else {
                    assert.ok(['0.0.0.0', '::'].includes(address.address), address.address);
                }
                server.close(() => process.exit(0));
            });
            return server;
        };

        require('./server');
    `;

    for (const bindHost of ['127.0.0.1', '']) {
        run(['-e', bootScript], 'server boot smoke', {
            env: { BIND_HOST: bindHost, DB_HOST: '127.0.0.1', DB_PORT: '1' },
            stdio: 'pipe',
            timeout: 5000
        });
    }
};

module.exports = {
    checkServerBoots
};
export {};
