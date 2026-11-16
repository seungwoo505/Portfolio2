const express = require('express');
const jwt = require('jsonwebtoken');
const { loadAuthMiddleware } = require('./admin-auth-fixture');
const { clearRootModules, createNoopLogger, stubRootModule } = require('./module-loader');
const { startRouterServer } = require('./http-route-server');

const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};
const isRotation = call => call.sql.startsWith('update admin_sessions')
    && call.sql.includes('set refresh_token_hash = ?');

const createRefreshServer = async (fixture, { timeout = 1000 } = {}) => {
    const logger = createNoopLogger();
    const { authenticateToken } = loadAuthMiddleware(fixture.AdminUsers, logger);
    clearRootModules([
        ['routes', 'admin', 'auth', 'common.ts'],
        ['routes', 'admin', 'auth', 'session', 'refresh.ts'],
        ['middleware', 'request-timeout.ts']
    ]);
    stubRootModule(['routes', 'admin', 'common.ts'], {
        logger, buildErrorLog: error => ({ error: error.message })
    });
    const previousTimeout = process.env.REQUEST_TIMEOUT;
    process.env.REQUEST_TIMEOUT = String(timeout);
    let requestTimeoutMiddleware;
    try { ({ requestTimeoutMiddleware } = require('../../middleware/request-timeout.ts')); }
    finally {
        if (previousTimeout === undefined) delete process.env.REQUEST_TIMEOUT;
        else process.env.REQUEST_TIMEOUT = previousTimeout;
    }
    const app = express();
    const observed = { protectedCalls: 0, handlerErrors: [], lateWrites: [], closed: deferred() };
    app.use(express.json());
    app.use((_req, res, next) => {
        res.once('close', () => observed.closed.resolve());
        for (const method of ['json', 'setHeader']) {
            const original = res[method];
            res[method] = function (...args) {
                if (this.writableEnded || this.destroyed) observed.lateWrites.push(method);
                return original.apply(this, args);
            };
        }
        next();
    });
    app.use(requestTimeoutMiddleware);
    app.use('/admin', require('../../routes/admin/auth/session/refresh.ts'));
    app.get('/protected', authenticateToken, (_req, res) => {
        observed.protectedCalls += 1;
        res.json({ success: true });
    });
    app.use((error, _req, _res, _next) => { observed.handlerErrors.push(error.code || error.message); });
    return { ...await startRouterServer(app), observed };
};

const expiredAccessToken = (AdminUsers, login) => {
    const { id, username, role, sid, ip } = AdminUsers.verifyToken(login.token);
    return jwt.sign({ id, username, role, sid, ip }, process.env.JWT_SECRET, { expiresIn: -1 });
};

const refresh = async (server, mode, login, token, signal) => {
    const response = await fetch(`${server.baseUrl}${mode === 'explicit' ? '/admin/refresh' : '/protected'}`, {
        method: mode === 'explicit' ? 'POST' : 'GET',
        headers: mode === 'explicit'
            ? { 'Content-Type': 'application/json' }
            : { authorization: `Bearer ${token}`, 'x-refresh-token': login.refreshToken },
        body: mode === 'explicit' ? JSON.stringify({ refreshToken: login.refreshToken }) : undefined,
        signal
    });
    return { status: response.status, body: await response.json(), headers: response.headers };
};

module.exports = { createRefreshServer, deferred, expiredAccessToken, isRotation, refresh };
