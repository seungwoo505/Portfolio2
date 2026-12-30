const test = require('node:test');
const assert = require('node:assert/strict');
const { stubRootModule, createNoopLogger } = require('./helpers/module-loader');
const { requestJson } = require('./helpers/http-route-server');

const logger = createNoopLogger();
stubRootModule(['services', 'content-ai', 'common.ts'], { logger, verboseDebug: () => {} });
stubRootModule(['routes', 'admin', 'common.ts'], { logger, verboseDebug: () => {}, buildErrorLog: error => ({ error: error.message }) });
stubRootModule(['db.ts'], { execute: async () => [[]] });
stubRootModule(['middleware', 'auth.ts'], {
    authenticateToken: (_req, _res, next) => next(),
    requirePermission: () => (_req, _res, next) => next()
});
const service = {
    ...require('../services/content-ai/markdown.ts'), ...require('../services/content-ai/summary.ts'),
    ...require('../services/content-ai/fallback-summary.ts'), ...require('../services/content-ai/keywords.ts')
};
const settings = { getValue: async () => null };
stubRootModule(['models', 'site-settings.ts'], settings);
stubRootModule(['services', 'content-ai.ts'], service);
const router = require('../routes/admin/ai.ts');
const requestFetch = globalThis.fetch;

const configureProvider = (t, fail) => {
    service.provider = fail ? { apiKey: 'fixture-key', model: 'gpt-6-luna' } : undefined;
    if (fail) t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (String(url) === 'https://api.openai.com/v1/responses') throw new Error('provider unavailable');
        return requestFetch(url, options);
    });
};

for (const failedAi of [false, true]) {
    for (const term of ['Next.js', 'Node.js', '.NET']) {
        test(`AI ${failedAi ? '실패' : '미설정'} 요약은 ${term} 기술명을 문장 부호로 분리하지 않는다`, async t => {
            configureProvider(t, failedAi);
            const result = await requestJson(router, '/ai/summarize', {
                method: 'POST', body: {
                    content: `${term}를 사용하여 서버 기능과 정적 페이지 생성 기능을 구현하고 배포 과정을 자동화했습니다.`,
                    techTags: [term]
                }
            });
            assert.equal(result.status, 200);
            assert.ok(result.body.data.summary.startsWith(term), result.body.data.summary);
            assert.ok(result.body.data.summary.length <= 160);
        });
    }
}

for (const failedAi of [false, true]) {
    for (const term of ['Next.js', 'Node.js', '.NET']) {
        test(`AI ${failedAi ? '실패' : '미설정'} 시 200자 넘는 단일 문장의 ${term}도 대체 요약에서 보존한다`, async t => {
            configureProvider(t, failedAi);
            const content = `${term}를 사용하여 ${'서버개발'.repeat(85)} 기능을 구현했습니다.`;
            assert.ok(content.length > 200);
            const result = await requestJson(router, '/ai/summarize', {
                method: 'POST', body: { content, techTags: [term] }
            });
            assert.equal(result.status, 200);
            assert.ok(result.body.data.summary.startsWith(term), result.body.data.summary);
            assert.ok(result.body.data.summary.length <= 160);
        });
    }
}

test('키워드 대체 요약도 요청 길이를 지키고 다른 단어 내부 기술명을 선택하지 않는다', () => {
    assert.equal(service.createKeywordBasedSummary('Next.js 서버 개발', 12), 'Next.js를 사용한');
    assert.equal(service.createKeywordBasedSummary('React 기반 개발'), 'React를 사용한 개발 내용입니다.');
    assert.equal(service.createKeywordBasedSummary('ReactNative 기반 개발'), '개발 관련 내용입니다.');
    assert.equal(service.createKeywordBasedSummary('Next.js-extra 기반 개발'), '개발 관련 내용입니다.');
});

test('대체 요약의 문장 구분은 일반 종결 부호를 유지하고 버전 소수점을 보존한다', () => {
    assert.deepEqual(service.extractCleanSentences(
        'Node.js 20.5 버전으로 서버를 개발했습니다.다음 문장에서는 배포를 설명합니다! 마지막 문장에서는 테스트를 설명합니다?'
    ), ['Node.js 20.5 버전으로 서버를 개발했습니다', '다음 문장에서는 배포를 설명합니다', '마지막 문장에서는 테스트를 설명합니다']);
});

test('동시에 생성된 작성 도구는 각자 읽은 기술 사전과 모델만 사용한다', async t => {
    const { configuredService } = require('../routes/admin/ai/service');
    const { aiDefaults } = require('../utils/editor-settings');
    const options = ['One', 'Two'].map((term, index) => ({
        ...aiDefaults, model: 'model-' + index, summaryLength: 70 + index, keywordCount: 1,
        techTerms: [term + '.js'], fallbackKeywords: []
    }));
    let next = 0;
    t.mock.method(settings, 'getValue', async key => {
        assert.equal(key, 'ai_settings');
        return options[next++];
    });
    configureProvider(t, true);
    const [first, second, fallback] = await Promise.all([configuredService(), configuredService(), configuredService()]);
    assert.equal(first.provider.model, 'model-0');
    assert.equal(second.provider.model, 'model-1');
    assert.equal(fallback.provider.model, service.provider.model);
    assert.deepEqual(first.settings.techTerms, ['One.js']);
    assert.deepEqual(second.settings.techTerms, ['Two.js']);
    assert.equal(fallback.settings, aiDefaults);
    assert.equal(service.settings, undefined);
});

test('실제 작성 API의 로컬 처리에도 저장한 길이와 기술 용어가 반영된다', async t => {
    configureProvider(t, false);
    const { aiDefaults } = require('../utils/editor-settings');
    t.mock.method(settings, 'getValue', async () => ({
        ...aiDefaults, summaryLength: 45, keywordCount: 1, techTerms: ['NewTerm.js']
    }));
    const content = 'NewTerm.js 기술로 서버의 문서 설정을 저장했습니다. '.repeat(5);
    const keywords = await requestJson(router, '/ai/keywords', { method: 'POST', body: { content } });
    assert.deepEqual(keywords.body.data.keywords, ['NewTerm.js']);
    const summary = await requestJson(router, '/ai/summarize', { method: 'POST', body: { content } });
    assert.match(summary.body.data.summary, /^NewTerm\.js/);
    assert.ok(summary.body.data.summary.length <= 45);
});

test('관리자가 넣은 한글·기호·공백이 포함된 기술명과 우선 단어를 로컬 요약에 반영한다', () => {
    const configured = Object.create(service);
    configured.settings = {
        ...require('../utils/editor-settings').aiDefaults,
        techTerms: ['C++', '두 단어', 'Tailwind CSS', 'CSS'], priorityKeywords: ['우선순위']
    };
    for (const term of ['C++', '두 단어', 'Tailwind CSS']) {
        assert.equal(configured.createKeywordBasedSummary(term + ' 사용'), term + '를 사용한 개발 내용입니다.');
    }
    assert.deepEqual(configured.extractTechKeywords('두 단어를 넣고 Tailwind CSS와 C++를 사용'), ['두 단어', 'Tailwind CSS', 'C++']);
    assert.equal(configured.prioritizeSentences(['개발 구현', '우선순위'])[0], '우선순위');
    configured.settings.techTerms = [];
    assert.deepEqual(configured.extractTechKeywords('React'), []);
});

test('작성기에는 적용 중인 요약 길이와 외부 연동 설정 여부만 반환한다', async t => {
    const { aiDefaults } = require('../utils/editor-settings');
    t.mock.method(settings, 'getValue', async () => ({
        ...aiDefaults, summaryLength: 211, model: 'private-model', techTerms: ['비공개 사전']
    }));
    for (const enabled of [true, false]) {
        service.provider = enabled ? { apiKey: 'fixture-secret', model: 'fixture' } : undefined;
        const { status, body } = await requestJson(router, '/ai/options');
        assert.equal(status, 200);
        assert.deepEqual(body, { success: true, data: { summaryLength: 211, providerConfigured: enabled } });
    }
});

test('로컬 단독·통합 생성에 선택한 태그를 합치고 다음 문서의 사전은 오염시키지 않는다', async t => {
    configureProvider(t, false);
    const { aiDefaults } = require('../utils/editor-settings');
    const stored = { ...aiDefaults, keywordCount: 1, techTerms: ['Admin.tool'] };
    t.mock.method(settings, 'getValue', async () => stored);
    const content = 'Selected.lib와 Admin.tool을 이용해 데이터를 정리했습니다.';
    for (const path of ['/ai/keywords', '/ai/summarize']) {
        const result = await requestJson(router, path, {
            method: 'POST', body: { content, includeKeywords: true, techTags: [' Selected.lib ', { name: 'Selected.lib' }] }
        });
        assert.equal(result.status, 200);
        assert.deepEqual(result.body.data.keywords, ['Selected.lib']);
    }
    const next = await requestJson(router, '/ai/keywords', { method: 'POST', body: { content } });
    assert.deepEqual(next.body.data.keywords, ['Admin.tool']);
    assert.deepEqual(stored.techTerms, ['Admin.tool']);
});
