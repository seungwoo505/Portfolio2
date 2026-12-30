const test = require('node:test');
const assert = require('node:assert/strict');
const {
    postJson,
    requestJson,
    startRouterServer,
    waitFor
} = require('./helpers/http-route-server');
const { createCacheStub } = require('./helpers/cache-stub');
const { loadPublicRoute } = require('./helpers/public-route-loader');

test('public contact rejects duplicate submissions before creating another message', async () => {
    const createdPayloads = [];
    const router = loadPublicRoute({
        CacheUtils: createCacheStub(),
        ContactMessages: {
            createWithRateLimit: async (payload) => {
                createdPayloads.push(payload);
                return 42;
            }
        }
    });
    const body = {
        name: '홍길동',
        email: 'person@example.com',
        subject: '문의',
        message: '같은 문의입니다.'
    };

    const first = await requestJson(router, '/contact', { method: 'POST', body });
    const second = await requestJson(router, '/contact', { method: 'POST', body });

    assert.equal(first.status, 201);
    assert.equal(second.status, 409);
    assert.equal(second.body.message, '같은 문의가 이미 접수되었습니다.');
    assert.equal(createdPayloads.length, 1);
    assert.equal(createdPayloads[0].email, 'person@example.com');
    assert.equal(createdPayloads[0].message, '같은 문의입니다.');
});

test('public contact claims duplicate key before create completes', async () => {
    const createdPayloads = [];
    let resolveCreate;
    const createBlock = new Promise((resolve) => {
        resolveCreate = resolve;
    });
    const router = loadPublicRoute({
        CacheUtils: createCacheStub(),
        ContactMessages: {
            createWithRateLimit: async (payload) => {
                createdPayloads.push(payload);
                await createBlock;
                return 42;
            }
        }
    });
    const body = {
        name: '홍길동',
        email: 'person@example.com',
        subject: '문의',
        message: '동시 문의입니다.'
    };
    const server = await startRouterServer(router, { json: true });

    try {
        const first = postJson(server.baseUrl, '/contact', body);
        await waitFor(() => createdPayloads.length === 1);
        const second = await postJson(server.baseUrl, '/contact', body);

        assert.equal(second.status, 409);
        assert.equal(createdPayloads.length, 1);

        resolveCreate();
        const firstResult = await first;

        assert.equal(firstResult.status, 201);
        assert.equal(createdPayloads.length, 1);
    } finally {
        resolveCreate?.();
        await server.close();
    }
});

const validContact = { name: '홍길동', email: 'person@example.com', subject: '문의', message: '협업 문의입니다.' };

test('each public settings worker immediately omits a newly private key', async () => {
    let visible = true;
    const settings = { getPublicSettings: async () => visible ? { custom_public: 'old public value' } : {} };
    const startWorker = () => {
        const cache = createCacheStub();
        const stored = new Map();
        cache.cacheApiResponse = async (key, read) => {
            if (!stored.has(key)) stored.set(key, await read());
            return stored.get(key);
        };
        return startRouterServer(loadPublicRoute({ SiteSettings: settings, CacheUtils: cache }));
    };
    const first = await startWorker();
    const second = await startWorker();
    try {
        const read = async server => {
            const response = await fetch(server.baseUrl + '/settings');
            return { body: await response.json(), cache: response.headers.get('cache-control') };
        };
        assert.deepEqual((await read(first)).body.data, { custom_public: 'old public value' });
        assert.deepEqual((await read(second)).body.data, { custom_public: 'old public value' });
        visible = false;
        assert.deepEqual(await read(first), { body: { success: true, data: {} }, cache: 'no-store' });
        assert.deepEqual(await read(second), { body: { success: true, data: {} }, cache: 'no-store' });
    } finally {
        await first.close();
        await second.close();
    }
});

test('관리자 문의 설정을 변경하면 공개 설정 캐시와 무관하게 접수를 차단하거나 허용한다', async () => {
    const settings = {};
    const created = [];
    const router = loadPublicRoute({
        SiteSettings: {
            getPublicSettings: async () => ({ enable_contact_form: true }),
            getValue: async key => settings[key] ?? null
        },
        ContactMessages: {
            createWithRateLimit: async payload => { created.push(payload); return 42; }
        }
    });
    const server = await startRouterServer(router, { json: true });

    try {
        const publicSettings = await fetch(`${server.baseUrl}/settings`);
        assert.equal((await publicSettings.json()).data.enable_contact_form, true);

        settings.contact_enabled = true;
        settings.enable_contact_form = false;
        const state = await fetch(`${server.baseUrl}/contact/status`);
        assert.equal(state.status, 200);
        assert.equal(state.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await state.json(), { success: true, data: { enabled: false } });

        const disabled = await fetch(`${server.baseUrl}/contact`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(validContact)
        });
        assert.equal(disabled.status, 403);
        assert.equal(disabled.headers.get('cache-control'), 'no-store');
        const disabledBody = await disabled.json();
        assert.equal(disabledBody.success, false);
        assert.equal(disabledBody.code, 'CONTACT_FORM_DISABLED');
        assert.match(disabledBody.message, /비활성화/);
        assert.equal(created.length, 0);

        settings.enable_contact_form = null;
        settings.contact_enabled = false;
        const legacyDisabled = await postJson(server.baseUrl, '/contact', validContact);
        assert.equal(legacyDisabled.status, 403);
        assert.equal(created.length, 0);

        settings.enable_contact_form = true;
        const enabledState = await fetch(`${server.baseUrl}/contact/status`);
        assert.deepEqual(await enabledState.json(), { success: true, data: { enabled: true } });
        const enabled = await postJson(server.baseUrl, '/contact', validContact);
        assert.equal(enabled.status, 201);
        assert.equal(created.length, 1);
    } finally {
        await server.close();
    }
});

for (const field of ['name', 'email', 'subject', 'message']) {
    for (const [label, value] of Object.entries({ object: {}, array: [validContact[field]], number: 123, boolean: true, invalidToString: { toString: null } })) {
        test(`public contact: ${field}의 ${label} 입력은 저장 전에 400으로 거절한다`, async () => {
            const created = [];
            const router = loadPublicRoute({ ContactMessages: {
                createWithRateLimit: async payload => { created.push(payload); return 42; }
            } });
            const result = await requestJson(router, '/contact', {
                method: 'POST', body: { ...validContact, [field]: value }
            });
            assert.equal(result.status, 400);
            assert.equal(created.length, 0);
        });
    }
}

for (const subject of [undefined, null, '   ']) {
    test(`public contact: 선택 제목 ${JSON.stringify(subject)}은 NULL로 저장하고 문자열을 정규화한다`, async () => {
        const created = [];
        const router = loadPublicRoute({ ContactMessages: {
            createWithRateLimit: async payload => { created.push(payload); return 42; }
        } });
        const result = await requestJson(router, '/contact', { method: 'POST', body: {
            ...validContact, name: ' 홍길동 ', email: ' Person@Example.com ', message: ' 협업 문의입니다. ', subject
        } });
        assert.equal(result.status, 201);
        assert.deepEqual([created[0].name, created[0].email, created[0].subject, created[0].message],
            ['홍길동', 'person@example.com', null, '협업 문의입니다.']);
    });
}

test('문의 중복 및 횟수 제한에는 공개한 문구만 반환한다', async () => {
    for (const [code, status, field] of [['CONTACT_DUPLICATE', 409, 'contactDuplicate'],
        ['CONTACT_RATE_LIMIT_EXCEEDED', 429, 'contactRateLimit']]) {
        const router = loadPublicRoute({
            CacheUtils: createCacheStub(),
            SiteSettings: {
                getValue: async key => key === 'page_content' ? { [field]: '비공개' } : true,
                getPublicSettings: async () => ({ page_content: { [field]: '변경한 안내' } })
            },
            ContactMessages: { createWithRateLimit: async () => { throw Object.assign(new Error(), { code }); } }
        });
        const result = await requestJson(router, '/contact', { method: 'POST', body: validContact });
        assert.equal(result.status, status);
        assert.equal(result.body.message, '변경한 안내');
    }
});
