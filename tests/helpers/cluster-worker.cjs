const express = require('express');
const { loginLimiter, publicReadLimiter } = require('../../middleware/rate-limiters');
const cache = require('../../utils/cache');
const redis = require('../../utils/redis-cache');
const { loadPublicRoute } = require('./public-route-loader');
const app = express();
let mails = 0;
app.locals.contactTransport = { sendMail: async () => { mails++; return { rejected: [] }; } };
app.get('/mails', (_req, res) => res.json(mails));
app.use('/routes', express.json(), loadPublicRoute({
    CacheUtils: cache,
    Projects: {
        getPublishedViewTarget: async () => ({ id: 1, view_count: 10 }),
        incrementView: async () => true
    },
    ContactMessages: { createWithRateLimit: async () => 1 }
}));

app.get('/', (_req, res) => res.json({ pid: process.pid, slot: process.env.PORTFOLIO_WORKER_SLOT }));
app.get('/login', loginLimiter, (req, res) => res.sendStatus(req.query.ok ? 200 : 401));
app.get('/public', publicReadLimiter, (_req, res) => res.sendStatus(200));
app.get('/claim', async (req, res) => res.json(await cache.claim('test', Number(req.query.ttl || 30))));
app.get('/release', async (req, res) => res.json(await cache.release('test', req.query.token)));
app.get('/data', async (req, res) => res.json(await cache.cacheApiResponse(
    'social_links:public:all', () => ({ source: req.query.source }), 60
)));
app.get('/invalidate', async (_req, res) => res.json(await cache.invalidateResources('social_links')));
app.get('/clear', async (_req, res) => res.json(await redis.flush()));
app.use((error, _req, res, _next) => res.sendStatus(error.status || 500));

const server = app.listen(Number(process.env.PORT), '127.0.0.1', () => {
    console.log('LISTEN ' + server.address().port);
});
