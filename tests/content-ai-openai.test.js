const test = require('node:test');
const assert = require('node:assert/strict');
const { clearRootModules, stubRootModule } = require('./helpers/module-loader');

const draft = 'Next.js와 TypeScript로 웹 애플리케이션의 기능을 구현하고 배포 자동화와 운영 안정성을 개선했습니다.';
const endpoint = 'https://api.openai.com/v1/responses';
const fakeKey = 'fixture-provider-key';

const loadService = (t, { key = fakeKey, model } = {}) => {
    const previousKey = process.env.OPENAI_API_KEY;
    const previousModel = process.env.OPENAI_MODEL;
    if (key) process.env.OPENAI_API_KEY = key;
    else delete process.env.OPENAI_API_KEY;
    if (model) process.env.OPENAI_MODEL = model;
    else delete process.env.OPENAI_MODEL;
    t.after(() => {
        if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
        else process.env.OPENAI_API_KEY = previousKey;
        if (previousModel === undefined) delete process.env.OPENAI_MODEL;
        else process.env.OPENAI_MODEL = previousModel;
    });
    const logs = [];
    const logger = new Proxy({}, { get: () => (...items) => logs.push(items) });
    clearRootModules([
        ['services', 'content-ai.ts'],
        ...['index.ts', 'common.ts', 'summary.ts', 'keywords.ts'].map(name => ['services', 'content-ai', name])
    ]);
    stubRootModule(['log.ts'], logger);
    stubRootModule(['db.ts'], { execute: async () => [[]] });
    return { service: require('../services/content-ai.ts'), logs };
};

const response = (...entries) => Response.json({ status: 'completed', output: [
    { type: 'reasoning', summary: [] },
    { type: 'message', role: 'assistant', content: entries.map(text => ({ type: 'output_text', text })) }
] });

test('요약은 공식 Responses 엔드포인트와 보호한 기술명을 사용한다', async t => {
    const { service } = loadService(t);
    const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(String(url), endpoint);
        assert.equal(options.method, 'POST');
        assert.equal(options.redirect, 'error');
        assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${fakeKey}`);
        const body = JSON.parse(options.body);
        assert.equal(body.model, 'gpt-6.2-sol');
        assert.equal(body.store, false);
        assert.deepEqual(body.reasoning, { effort: 'high' });
        assert.equal(body.max_output_tokens, 2048);
        const text = JSON.stringify(body.input);
        const name = text.match(/TECH[0-9a-f]+TERM\d+END/)[0];
        return response(`${name}로 `, '개발과 배포를 자동화했습니다.');
    });
    const summary = await service.generateSummary(draft, 80);
    assert.equal(summary, 'Next.js로 개발과 배포를 자동화했습니다.');
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('요약과 키워드를 한 번 호출하고 구조화된 배열의 기술명과 중복을 정리한다', async t => {
    const { service } = loadService(t, { model: 'fixture-override-model' });
    const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        assert.equal(body.model, 'fixture-override-model');
        assert.equal(Object.hasOwn(body, 'reasoning'), false);
        assert.equal(body.max_output_tokens, 384);
        assert.equal(body.text.format.type, 'json_schema');
        assert.equal(body.text.format.strict, true);
        assert.deepEqual(body.text.format.schema.required, ['summary', 'keywords']);
        return response(JSON.stringify({ summary: '배포 자동화를 구현하고 운영 안정성을 개선했습니다.', keywords: ['1. Next.js', 'Next.js', 'C, C++', '입니다', 'TypeScript'] }));
    });
    const result = await service.generateSummaryAndKeywords(draft, []);
    assert.deepEqual(result, {
        summary: '배포 자동화를 구현하고 운영 안정성을 개선했습니다.',
        keywords: ['Next.js', 'C, C++', 'TypeScript'],
        keywordsString: 'Next.js, C, C++, TypeScript'
    });
    assert.equal(fetchMock.mock.callCount(), 1);
});

test('제외한 마크다운에만 등장하는 기술명을 전송하거나 복원하지 않는다', async t => {
    const { service } = loadService(t);
    const hiddenTerms = ['FixtureFencedTerm', 'FixtureImageTerm', 'FixtureLinkTerm'];
    const visibleTerm = 'FixtureVisibleTerm';
    const content = [
        '\x60\x60\x60',
        hiddenTerms[0],
        '\x60\x60\x60',
        `![${hiddenTerms[1]}](/image.png)`,
        `[공개 문서](https://example.invalid/${hiddenTerms[2]})`,
        `${visibleTerm} 기술을 사용해 배포 자동화와 운영 안정성을 개선했습니다.`
    ].join('\n');
    let requestBody;
    const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
        requestBody = JSON.parse(options.body);
        const visibleToken = requestBody.input.match(/(TECH[0-9a-f]+TERM\d+END) = FixtureVisibleTerm/)?.[1];
        const excludedToken = visibleToken?.replace(/TERM\d+END$/, 'TERM0END');
        return response(JSON.stringify({ summary: `${visibleToken} ${excludedToken}`, keywords: [visibleToken, excludedToken] }));
    });
    const result = await service.generateSummaryAndKeywords(content, [...hiddenTerms, visibleTerm]);
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(requestBody.model, 'gpt-6.2-sol');
    assert.deepEqual(requestBody.reasoning, { effort: 'high' });
    assert.equal(requestBody.max_output_tokens, 2048);
    assert.ok(requestBody.input.includes(visibleTerm));
    assert.ok(result.keywords.includes(visibleTerm));
    for (const term of hiddenTerms) {
        assert.equal(JSON.stringify(requestBody).includes(term), false, `${term} in provider request`);
        assert.equal(JSON.stringify(result).includes(term), false, `${term} in provider result`);
    }
});

test('HTTP 및 JSON 오류에는 재시도 없이 로컬 대체 결과를 사용하고 민감한 세부 내용은 기록하지 않는다', async t => {
    const { service, logs } = loadService(t);
    const secretResponse = 'fixture-private-provider-response';
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(secretResponse, { status: 429 }));
    assert.deepEqual(await service.extractKeywords(draft, 2), service.fallbackKeywords(draft, 2));
    assert.equal(fetchMock.mock.callCount(), 1);
    assert.equal(JSON.stringify(logs).includes(fakeKey), false);
    assert.equal(JSON.stringify(logs).includes(draft), false);
    assert.equal(JSON.stringify(logs).includes(secretResponse), false);

    fetchMock.mock.mockImplementation(async () => response('{"summary": [], "keywords": "invalid"}'));
    assert.deepEqual(await service.generateSummaryAndKeywords(draft), {
        summary: service.fallbackSummary(draft, 160),
        keywords: service.fallbackKeywords(draft, 10),
        keywordsString: service.fallbackKeywords(draft, 10).join(', ')
    });
    assert.equal(fetchMock.mock.callCount(), 2);
});

test('세 서비스 메서드가 fetch에 취소 신호를 전달하고 취소 오류를 보존한다', async t => {
    const { service } = loadService(t);
    for (const invoke of [
        signal => service.generateSummary(draft, 160, [], signal),
        signal => service.extractKeywords(draft, 10, [], signal),
        signal => service.generateSummaryAndKeywords(draft, [], signal)
    ]) {
        const controller = new AbortController();
        const fetchMock = t.mock.method(globalThis, 'fetch', async (_url, options) => {
            assert.equal(options.signal, controller.signal);
            controller.abort(new Error('fixture route deadline'));
            throw controller.signal.reason;
        });
        try {
            await assert.rejects(invoke(controller.signal), error => error === controller.signal.reason);
            await assert.rejects(invoke(controller.signal), error => error === controller.signal.reason);
            assert.equal(fetchMock.mock.callCount(), 1);
        } finally {
            fetchMock.mock.restore();
        }
    }
});

test('OpenAI 키가 없으면 네트워크 요청 없이 로컬 결과를 반환한다', async t => {
    const { service } = loadService(t, { key: '' });
    const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected fetch'); });
    assert.equal(await service.generateSummary(draft), service.fallbackSummary(draft, 160));
    assert.deepEqual(await service.extractKeywords(draft), service.fallbackKeywords(draft, 10));
    assert.equal(fetchMock.mock.callCount(), 0);
});

test('관리자 지침을 요약, 키워드, 동시 요청에 나누어 적용하며 출력 제한을 유지한다', async t => {
    loadService(t);
    const { aiDefaults } = require('../utils/editor-settings');
    const { summaryPrompt, keywordPrompt, ...legacy } = aiDefaults;
    let saved = { ...legacy, summaryLength: 48, keywordCount: 3, model: 'legacy-model' };
    stubRootModule(['models', 'site-settings.ts'], { getValue: async () => saved });
    const { configuredService } = require('../routes/admin/ai/service');
    const original = await configuredService();
    assert.equal(original.settings.model, 'legacy-model');
    assert.ok(original.settings.summaryPrompt);
    assert.ok(original.settings.keywordPrompt);
    saved = { ...saved, summaryPrompt: '문제와 해결을 먼저 써 주세요.\n두 문장으로 씁니다.', keywordPrompt: '개발 도구 위주로 고릅니다.' };
    const current = await configuredService();
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const body = JSON.parse(options.body);
        calls.push(body);
        return response(body.text ? JSON.stringify({ summary: '문제와 해결을 기록했습니다.', keywords: ['Next.js'] })
            : '테스트용 요약과 기술 이름입니다.');
    });
    await current.generateSummary(draft);
    await current.extractKeywords(draft);
    await current.generateSummaryAndKeywords(draft);
    await original.generateSummary(draft);
    assert.equal(calls.length, 4);
    for (const [index, { instructions, input }] of calls.entries()) {
        assert.equal(instructions.includes(saved.summaryPrompt), index === 0 || index === 2);
        assert.equal(instructions.includes(saved.keywordPrompt), index === 1 || index === 2);
        assert.ok(!input.includes(saved.summaryPrompt));
        if (index !== 1) assert.match(instructions, /48자/);
        if (index === 1 || index === 2) assert.match(instructions, /3개/);
    }
    assert.equal(calls[2].text.format.strict, true);
});
