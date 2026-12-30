const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { setImmediate: nextTurn, setTimeout: delay } = require('node:timers/promises');
const { startRouterServer } = require('./helpers/http-route-server');

const {
    clearRootModules,
    createNoopLogger,
    resolveFromRoot,
    stubRootModule
} = require('./helpers/module-loader');

const requestJson = async (router, path, { method = 'GET', body = undefined } = {}) => {
    const app = express();
    app.use(express.json({ strict: false }));
    app.use(router);

    const server = await new Promise((resolve) => {
        const activeServer = app.listen(0, '127.0.0.1', () => resolve(activeServer));
    });

    try {
        const { port } = server.address();
        const hasBody = body !== undefined;
        const response = await fetch(`http://127.0.0.1:${port}${path}`, {
            method,
            headers: hasBody ? { 'Content-Type': 'application/json' } : undefined,
            body: hasBody ? JSON.stringify(body) : undefined
        });
        return {
            status: response.status,
            body: await response.json()
        };
    } finally {
        await new Promise((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
        });
    }
};

const loadAiRoute = (provider, logger = createNoopLogger(), env = {}) => {
    const requiredPermissions = [];
    const adminAiRouteModules = [
        ['routes', 'admin', 'ai.ts'],
        ['routes', 'admin', 'ai', 'index.ts'],
        ['routes', 'admin', 'ai', 'common.ts'],
        ['routes', 'admin', 'ai', 'config.ts'],
        ['routes', 'admin', 'ai', 'content.ts'],
        ['routes', 'admin', 'ai', 'errors.ts'],
        ['routes', 'admin', 'ai', 'service.ts'],
        ['routes', 'admin', 'ai', 'timeout.ts'],
        ['routes', 'admin', 'ai', 'validation.ts'],
        ['routes', 'admin', 'ai', 'summarize.ts'],
        ['routes', 'admin', 'ai', 'keywords.ts']
    ];

    clearRootModules([
        ...adminAiRouteModules,
        ['routes', 'admin', 'common.ts'],
        ['services', 'content-ai.ts'],
        ['middleware', 'auth.ts'],
        ['middleware', 'request-timeout.ts'],
        ['log.ts']
    ]);

    stubRootModule(['routes', 'admin', 'common.ts'], {
        logger,
        verboseDebug: (...args) => logger.debug?.(...args),
        buildErrorLog: (error) => ({ error: error.message })
    });
    stubRootModule(['models', 'site-settings.ts'], { getValue: async () => null });
    stubRootModule(['services', 'content-ai.ts'], provider);
    stubRootModule(['log.ts'], createNoopLogger());
    stubRootModule(['middleware', 'auth.ts'], {
        authenticateToken: (req, _res, next) => {
            req.admin = { id: 1, role: 'super_admin' };
            next();
        },
        requirePermission: (permission) => {
            requiredPermissions.push(permission);
            return (_req, _res, next) => next();
        }
    });

    const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
    Object.assign(process.env, env);
    try {
        return {
            router: require(resolveFromRoot(['routes', 'admin', 'ai.ts'])),
            requestTimeoutMiddleware: require('../middleware/request-timeout.ts').requestTimeoutMiddleware,
            requiredPermissions
        };
    } finally {
        for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
};

test('admin AI summarize normalizes false-like includeKeywords values', async () => {
    const calls = [];
    const { router, requiredPermissions } = loadAiRoute({
        generateSummary: async (content, maxLength, techTags) => {
            calls.push({ method: 'generateSummary', content, maxLength, techTags });
            return '정규화된 요약';
        },
        generateSummaryAndKeywords: async () => {
            calls.push({ method: 'generateSummaryAndKeywords' });
            return {
                summary: '키워드 포함 요약',
                keywords: ['node'],
                keywordsString: 'node'
            };
        },
        extractKeywords: async () => []
    });

    const { status, body } = await requestJson(router, '/ai/summarize', {
        method: 'POST',
        body: {
            content: '본문 내용',
            includeKeywords: 'false',
            techTags: [' Node.js ']
        }
    });

    assert.equal(status, 200);
    assert.equal(body.data.summary, '정규화된 요약');
    assert.deepEqual(calls, [{
        method: 'generateSummary',
        content: '본문 내용',
        maxLength: 160,
        techTags: ['Node.js']
    }]);
    assert.deepEqual(requiredPermissions, ['blog.create', 'blog.create', 'blog.create']);
});

test('admin AI summarize rejects invalid includeKeywords values', async () => {
    let called = false;
    const { router } = loadAiRoute({
        generateSummary: async () => {
            called = true;
        },
        generateSummaryAndKeywords: async () => {
            called = true;
        },
        extractKeywords: async () => []
    });

    const { status, body } = await requestJson(router, '/ai/summarize', {
        method: 'POST',
        body: {
            content: '본문 내용',
            includeKeywords: 'maybe'
        }
    });

    assert.equal(status, 400);
    assert.equal(body.message, 'includeKeywords는 boolean 값이어야 합니다.');
    assert.equal(called, false);
});

test('admin AI validation errors are not logged as server errors', async () => {
    const logs = [];
    const logger = {
        error: (...args) => logs.push(['error', args]),
        warn: (...args) => logs.push(['warn', args])
    };
    const { router } = loadAiRoute({
        generateSummary: async () => '요약',
        generateSummaryAndKeywords: async () => ({ summary: '요약', keywords: [], keywordsString: '' }),
        extractKeywords: async () => []
    }, logger);

    const { status, body } = await requestJson(router, '/ai/summarize', {
        method: 'POST',
        body: {
            content: '본문 내용',
            includeKeywords: 'maybe'
        }
    });

    assert.equal(status, 400);
    assert.equal(body.message, 'includeKeywords는 boolean 값이어야 합니다.');
    assert.deepEqual(logs, []);
});

test('admin AI summarize rejects missing object bodies', async () => {
    let called = false;
    const { router } = loadAiRoute({
        generateSummary: async () => {
            called = true;
        },
        generateSummaryAndKeywords: async () => {
            called = true;
        },
        extractKeywords: async () => []
    });

    const { status, body } = await requestJson(router, '/ai/summarize', {
        method: 'POST',
        body: 'plain text'
    });

    assert.equal(status, 400);
    assert.equal(body.message, 'content는 문자열이어야 합니다.');
    assert.equal(called, false);
});

test('admin AI keywords rejects out-of-range maxKeywords before service call', async () => {
    let called = false;
    const { router } = loadAiRoute({
        generateSummary: async () => '',
        generateSummaryAndKeywords: async () => ({ summary: '', keywords: [], keywordsString: '' }),
        extractKeywords: async () => {
            called = true;
        }
    });

    const { status, body } = await requestJson(router, '/ai/keywords', {
        method: 'POST',
        body: {
            content: '키워드 본문',
            maxKeywords: '0'
        }
    });

    assert.equal(status, 400);
    assert.match(body.message, /maxKeywords/);
    assert.equal(called, false);
});

test('admin AI keywords rejects partially numeric maxKeywords before service call', async () => {
    let called = false;
    const { router } = loadAiRoute({
        generateSummary: async () => '',
        generateSummaryAndKeywords: async () => ({ summary: '', keywords: [], keywordsString: '' }),
        extractKeywords: async () => {
            called = true;
        }
    });

    const { status, body } = await requestJson(router, '/ai/keywords', {
        method: 'POST',
        body: {
            content: '키워드 본문',
            maxKeywords: '3abc'
        }
    });

    assert.equal(status, 400);
    assert.match(body.message, /maxKeywords/);
    assert.equal(called, false);
});

for (const [path, method, body] of [
    ['/ai/summarize', 'generateSummary', { content: '본문' }],
    ['/ai/summarize', 'generateSummaryAndKeywords', { content: '본문', includeKeywords: true }],
    ['/ai/keywords', 'extractKeywords', { content: '본문' }]
]) {
    test(method + ' aborts the provider when the route returns 504', async () => {
        let signal;
        const { router } = loadAiRoute({
            [method]: (...args) => {
                signal = args.at(-1);
                return new Promise(() => {});
            }
        }, undefined, { AI_ROUTE_TIMEOUT: '25' });

        const result = await requestJson(router, path, { method: 'POST', body });
        assert.equal(result.status, 504);
        assert.equal(result.body.success, false);
        assert.ok(signal instanceof AbortSignal);
        assert.equal(signal.aborted, true);
    });
}

const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};

for (const cause of ['client disconnect', 'upstream HTTP deadline']) {
    test(cause + ' cancels a pending AI request without a second reply', async () => {
        const started = deferred();
        const aborted = deferred();
        const { router, requestTimeoutMiddleware } = loadAiRoute({
            generateSummary(_content, _length, _tags, signal) {
                signal?.addEventListener('abort', () => aborted.resolve(), { once: true });
                started.resolve();
                return new Promise(() => {});
            }
        }, undefined, { AI_ROUTE_TIMEOUT: '3000', AI_REQUEST_TIMEOUT: '250' });
        const app = express.Router();
        const lateReplies = [];
        app.use((_req, res, next) => {
            const json = res.json;
            res.json = function (...args) {
                if (res.headersSent || res.destroyed) lateReplies.push(args[0]);
                return json.apply(this, args);
            };
            next();
        });
        if (cause === 'upstream HTTP deadline') app.use(requestTimeoutMiddleware);
        app.use('/admin', router);
        const server = await startRouterServer(app, { json: true });
        const client = new AbortController();
        try {
            const pending = fetch(server.baseUrl + '/admin/ai/summarize', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ content: '취소 검증' }),
                signal: client.signal
            });
            const result = pending.catch(error => error);
            await started.promise;
            if (cause === 'client disconnect') {
                client.abort();
                assert.equal((await result).name, 'AbortError');
            } else {
                assert.equal((await result).status, 408);
            }
            const wasAborted = await Promise.race([aborted.promise.then(() => true), delay(500, false)]);
            assert.equal(wasAborted, true);
            await nextTurn();
            assert.deepEqual(lateReplies, []);
        } finally {
            client.abort();
            await server.close();
        }
    });
}

test('admin AI content and tag limits are enforced before calling the provider', async () => {
    let calls = 0;
    const invoke = async () => { calls += 1; };
    const { router } = loadAiRoute({ generateSummary: invoke, extractKeywords: invoke }, undefined, {
        AI_CONTENT_MAX_LENGTH: '10', AI_TECH_TAGS_MAX: '2', AI_TECH_TAG_MAX_LENGTH: '6'
    });
    for (const [path, body, expected] of [
        ['/ai/summarize', { content: 'a'.repeat(11) }, 413],
        ['/ai/keywords', { content: '본문', techTags: ['a', 'b', 'c'] }, 400],
        ['/ai/summarize', { content: '본문', techTags: [{ name: 'a'.repeat(7) }] }, 400]
    ]) {
        const result = await requestJson(router, path, { method: 'POST', body });
        assert.equal(result.status, expected);
    }
    assert.equal(calls, 0);
});

test('admin AI combined summaries and standalone keywords preserve established response fields', async () => {
    const original = '__테스트__ 본문';
    const tags = [{ name: ' Node.js ' }];
    const keywords = ['Node.js', 'Express'];
    const summary = '요약';
    const { router } = loadAiRoute({
        generateSummaryAndKeywords: async (content, techTags, signal) => {
            assert.equal(content, '테스트 프로젝트 본문');
            assert.deepEqual(techTags, ['Node.js']);
            assert.equal(signal.aborted, false);
            return { summary, keywords, keywordsString: keywords.join(', ') };
        },
        extractKeywords: async (content, maxKeywords, techTags, signal) => {
            assert.equal(content, '테스트 프로젝트 본문');
            assert.equal(maxKeywords, 2);
            assert.deepEqual(techTags, ['Node.js']);
            assert.equal(signal.aborted, false);
            return keywords;
        }
    });

    const combined = await requestJson(router, '/ai/summarize', {
        method: 'POST', body: { content: original, techTags: tags, includeKeywords: true }
    });
    assert.equal(combined.status, 200);
    assert.deepEqual(combined.body.data, {
        summary, keywords, keywordsString: 'Node.js, Express', originalLength: original.length, summaryLength: 2
    });

    const standalone = await requestJson(router, '/ai/keywords', {
        method: 'POST', body: { content: original, techTags: tags, maxKeywords: '2' }
    });
    assert.equal(standalone.status, 200);
    assert.deepEqual(standalone.body.data, {
        keywords, keywordsString: 'Node.js, Express', originalLength: original.length, keywordCount: 2
    });
});

test('admin AI returns provider-neutral messages and excludes private request and model details from logs', async () => {
    const privateInput = 'private-audit-content';
    const privateOutput = 'private-audit-output';
    const privateError = 'private-audit-model-error';
    const logs = [];
    const record = (...args) => logs.push(args);
    const { router } = loadAiRoute({
        generateSummary: async () => privateOutput,
        extractKeywords: async () => { throw new Error(privateError); }
    }, { debug: record, error: record, warn: record });

    const body = { content: '__' + privateInput + '__' };
    const success = await requestJson(router, '/ai/summarize', { method: 'POST', body });
    assert.equal(success.status, 200);
    assert.equal(success.body.data.summary, privateOutput);
    assert.doesNotMatch(success.body.message, /Gemini|OpenAI/);
    const error = await requestJson(router, '/ai/keywords', { method: 'POST', body });
    assert.equal(error.status, 500);
    assert.doesNotMatch(error.body.message, /private-audit/);
    assert.doesNotMatch(JSON.stringify(logs), /private-audit/);
});
