const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSettingsPayload } = require('../routes/admin/settings/validation');
const { activeSettings } = require('../utils/site-features');
const {
    aiDefaults, mailDefaults, readUploadPolicy, mib, uploadCeiling, defaultUploadBytes
} = require('../utils/editor-settings');
const { readShowcase } = require('../utils/contribution-showcase');
const { validateProjectFields } = require('../routes/admin/projects/payload');
const { normalizeSkillPayload } = require('../routes/admin/skills/payload');

const normalize = (key, value, extra) => normalizeSettingsPayload({ [key]: { value, ...extra } });
const sections = ['hero', 'projects', 'skills', 'blog', 'contributions', 'contact']
    .map(id => ({ id, visible: id !== 'blog' }));

test('홈의 여섯 섹션과 노출 개수는 표시할 수 있는 조합만 허용한다', () => {
    const { settings } = normalize('home_layout', sections);
    assert.deepEqual(settings.home_layout.value, sections);
    assert.equal(settings.home_layout.is_public, true);
    assert.equal(settings.home_layout.type, 'json');
    for (const value of [[], [...sections, sections[0]], sections.slice(1), sections.map(s => ({ ...s, visible: false })),
        sections.map(s => ({ ...s, visible: 1 })), [sections[1], ...sections.slice(1)]]) {
        assert.ok(normalize('home_layout', value).error);
    }
    for (const key of ['home_project_limit', 'home_post_limit', 'blog_featured_limit', 'rss_item_limit', 'home_technology_limit', 'blog_tag_limit']) {
        for (const value of [-1, 1.5, 51, '4', null]) assert.ok(normalize(key, value).error);
        assert.ok(normalize(key, 50).settings);
        assert.equal(Boolean(normalize(key, 0).settings), ['blog_featured_limit', 'home_technology_limit', 'blog_tag_limit'].includes(key));
    }
});

test('상단 메뉴·버튼·이미지 주소와 기술 필터 별칭을 저장 전에 검사한다', () => {
    for (const href of ['//example.org', '/\\example.org', 'https://user:pass@example.org', 'javascript:alert(1)', 'https://bad host']) {
        for (const [key, value] of [['header_links', [{ href, label: '메뉴' }]], ['page_content', { homeContactUrl: href }],
            ['hero_image_light', href], ['canonical_url', href]]) assert.ok(normalize(key, value).error, key + ' ' + href);
    }
    for (const href of ['/about#story', 'https://example.org/about']) {
        assert.ok(normalize('footer_links', [{ href, label: '글' }]).settings);
        assert.ok(normalize('page_content', { aboutContactUrl: href, heroName: '새 이름' }).settings);
    }
    assert.ok(normalize('header_links', []).settings);
    assert.ok(normalize('page_content', { heroName: 33 }).error);
    assert.ok(normalize('page_content', { brandStory: '글'.repeat(2001) }).error);
    assert.ok(normalize('technology_aliases', [{ from: 'Old', to: 'New' }]).settings);
    for (const to of ['OLD', 'Next']) {
        assert.ok(normalize('technology_aliases', [{ from: 'Old', to }, { from: 'Next', to: 'New' }]).error);
    }
    assert.ok(normalize('canonical_scope', 'external').error);
    assert.ok(normalize('canonical_scope', 'site').settings);
    assert.ok(normalizeSettingsPayload({
        canonical_scope: { value: 'site' }, canonical_url: { value: 'https://example.org/blog' }
    }).error);
});

test('실수로 공개 플래그가 켜진 메일·AI·용량 설정도 공개 목록에서 제외한다', () => {
    for (const [key, value] of [['mail_settings', mailDefaults], ['ai_settings', aiDefaults], ['upload_max_mib', 1]]) {
        assert.equal(normalize(key, value).settings[key].is_public, false);
        assert.ok(normalize(key, value, { is_public: true }).error);
        assert.ok(normalize(key.toUpperCase(), value).error);
        for (const setting_key of [key, key.toUpperCase(), key + ' ']) {
            assert.deepEqual(activeSettings([{ setting_key, is_public: 1 }], true), []);
        }
    }
    assert.deepEqual(activeSettings([{ setting_key: 'feature.content_seed_v1' }], false), []);
});

test('메일 치환 변수와 AI 길이·용어 설정을 검사하고 추가 비밀값을 저장하지 않는다', () => {
    for (const patch of [{ enabled: true }, { senderName: '이름\nBcc:' }, { owner: 'x' }, { noSubject: '제목\n' }, { visitorSubject: '{{message}}' },
        { ownerSubject: '복사\r\n' }, { ownerBody: '{{unknown}}' }, { smtpPassword: 'invalid' }]) {
        assert.ok(normalize('mail_settings', { ...mailDefaults, ...patch }).error);
    }
    const mail = { ...mailDefaults, enabled: true, sender: 'hello@example.org', owner: 'team@example.org', ownerSubject: '{{id}} {{email}}' };
    assert.ok(normalize('mail_settings', mail).settings);
    for (const patch of [{ summaryLength: 29 }, { summaryLength: 501 }, { keywordCount: 21 }, { model: 'invalid/model' },
        { techTerms: ['A', 'A'] }, { priorityKeywords: [''] }, { fallbackKeywords: [null] }, { apiKey: 'x' }]) {
        assert.ok(normalize('ai_settings', { ...aiDefaults, ...patch }).error);
    }
    assert.ok(normalize('ai_settings', { ...aiDefaults, techTerms: [], fallbackKeywords: [] }).settings);
});

test('업로드 설정 미지정 시 기존 기본값을 쓰고 서버 허용 범위를 넘지 않는다', async () => {
    const read = values => readUploadPolicy({ getValue: async key => values[key] });
    assert.deepEqual(await read({}), { maxBytes: defaultUploadBytes, formats: ['jpeg', 'png', 'gif', 'webp'] });
    assert.deepEqual(await read({ upload_max_mib: 1, allowed_file_types: ['png', 'unknown'] }), { maxBytes: mib, formats: ['png'] });
    assert.equal((await read({ upload_max_mib: 50 })).maxBytes, uploadCeiling);
    assert.ok(normalize('upload_max_mib', 51).error);
});

test('대표 PR 한도는 기존 값과 호환되며 선택한 PR을 자동으로 잘라내지 않는다', () => {
    const value = { featured_ids: [1, 2, 3, 4], project_name: '', pulls_url: '' };
    assert.ok(readShowcase(value).error);
    assert.deepEqual(readShowcase({ ...value, limit: 4 }).data, { ...value, limit: 4 });
    for (const limit of [0, 1.5, 21, '4', null]) assert.ok(readShowcase({ ...value, limit }).error);
});

test('개발 상태와 운영 여부를 분리하고 기간·GIF 파일·기술 사례 경계를 지킨다', () => {
    const project = { status: 'completed', is_operating: true, is_ongoing: false, period_label: '제작', legacy_cover_file: 'f'.repeat(64) + '.gif' };
    assert.equal(validateProjectFields(project), null);
    for (const patch of [{ status: 'other' }, { is_ongoing: true }, { is_operating: {} }, { period_label: 'a'.repeat(81) },
        { legacy_cover_file: '../old.gif' }]) assert.ok(validateProjectFields({ ...project, ...patch }));
    const skill = { name: '서비스', category_id: 1, display_order: 35, usage_example: ' 활용 사례 ' };
    assert.equal(normalizeSkillPayload(skill, { requireRequired: true }).data.usage_example, '활용 사례');
    assert.equal(normalizeSkillPayload({ usage_example: '' }, {}).data.usage_example, null);
    assert.ok(normalizeSkillPayload({ usage_example: 'a'.repeat(1001) }, {}).error);
});

test('프로필 별칭 및 임의 문구 등록과 필수 문구 지우기를 서버에서 차단한다', () => {
    for (const name of ['personal_email', 'intro_name', 'social_github', 'github_url']) assert.ok(normalize(name, '값').error);
    for (const value of [{ homeProjectsTitle: ' ' }, { blogTitle: '' }, { unregistered: 'test' }]) {
        assert.ok(normalize('page_content', value).error);
    }
    assert.ok(normalize('page_content', { heroName: '' }).settings);
});

test('공개 화면 동작 스위치는 사용 안 함과 비공개를 함께 보내도 비활성화한다', () => {
    for (const key of ['enable_blog','enable_projects','enable_search','show_animations','robots_index','robots_follow','enable_contact_form']) {
        const result = normalize(key, 'false', { type: 'string', is_public: false }).settings[key];
        assert.equal(result.is_public, true);
        assert.equal(result.type, 'boolean');
        assert.equal(result.value, false);
        assert.ok(normalize(key, 'invalid').error);
    }
});

test('목록 설정은 실제 정렬 키, 표시 여부, 안전한 색상과 글자 수만 허용한다', () => {
    const accepted = { blogSort: 'title', projectSort: 'display_order', showViews: false, showDate: true,
        showReadingTime: false, homeLength: 30, blogLength: 500, rssLength: 70, projectLength: 155, completedColor: '#125678' };
    assert.deepEqual(normalize('display_options', accepted).settings.display_options.value, accepted);
    assert.equal(normalize('display_options', accepted).settings.display_options.type, 'json');
    for (const bad of [{ blogSort: 'display_order' }, { projectSort: 'published_at' }, { showDate: 'true' }, { foo: true },
        { projectLength: 501 }, { rssLength: -1 }, { homeLength: 29 }, { blogLength: 140.5 }, { completedColor: 'red' }]) {
        assert.ok(normalize('display_options', bad).error);
    }
});

test('문의 알림은 기존 일괄 설정과 독립 스위치를 지원하고 문자가 들어오면 거절한다', () => {
    const { mailSettings } = require('../utils/editor-settings');
    const old = { enabled: true, sender: 'send@example.org', owner: 'team@example.org' };
    assert.equal(mailSettings(old).visitorEnabled, true);
    assert.equal(mailSettings(old).ownerEnabled, true);
    assert.equal(mailSettings({ ...old, enabled: false, ownerEnabled: true }), null);
    assert.equal(mailSettings({ ...old, visitorEnabled: false, ownerEnabled: false }), null);
    for (const key of ['ownerEnabled', 'visitorEnabled']) {
        assert.ok(normalize('mail_settings', { ...mailDefaults, ...old, [key]: false }).settings);
        assert.ok(normalize('mail_settings', { ...mailDefaults, ...old, [key]: 'false' }).error);
    }
});

test('목차·읽기·댓글과 공유 이미지 설정의 범위를 검증한다', () => {
    const display = {
        showToc: true, tocMinLength: 0, tocMinHeadings: 1, wordsPerMinute: 100, minReadingTime: 2,
        commentsPerPage: 1, seoLength: 200, ogTitleLength: 23, ogLayout: 'right',
        ogBackground: '#ffffff', ogForeground: '#112233', ogAccent: '#198754'
    };
    assert.deepEqual(normalize('display_options', display).settings?.display_options.value, display);
    for (const [key, value] of Object.entries({
        showToc: 0, tocMinLength: -1, tocMinHeadings: 0, wordsPerMinute: 0, minReadingTime: 31,
        commentsPerPage: 51, seoLength: 29, ogTitleLength: 41, ogLayout: 'unknown',
        ogBackground: '#fff', ogForeground: '', ogAccent: '" onload="alert(1)'
    })) assert.ok(normalize('display_options', { [key]: value }).error, key);
});

test('AI 문구는 관리자에게만 노출하고 이전 저장값에 기본 지침을 채운다', () => {
    const { summaryPrompt, keywordPrompt, ...old } = aiDefaults;
    const next = normalize('ai_settings', { ...old, model: 'old-model' }).settings.ai_settings;
    assert.equal(next.value.model, 'old-model');
    assert.ok(next.value.summaryPrompt && next.value.keywordPrompt);
    for (const key of ['summaryPrompt', 'keywordPrompt']) {
        for (const value of [' ', '가'.repeat(2001), null, '금지\u0000문자', 2]) {
            assert.ok(normalize('ai_settings', { ...aiDefaults, [key]: value }).error);
        }
        const custom = { ...old, [key]: '요청 지침\n여러 줄' };
        assert.equal(normalize('ai_settings', custom).settings.ai_settings.is_public, false);
        assert.ok(normalize('ai_settings', custom, { is_public: true }).error);
    }
});

test('등록된 문구는 200개를 넘어도 저장하며 미등록 필드와 잘못된 숫자 표기는 거절한다', () => {
    const { copyFields } = require('../utils/page-copy');
    const content = Object.fromEntries([...copyFields].map(key => [key, key.endsWith('Url') ? '/about' : '수정']));
    Object.assign(content, {
        filtersSelection: '{{count}}개', filtersCount: '{{count}}개', filtersSelectedLabel: '{{count}}개',
        blogRange: '{{count}}편 중 {{start}}부터 {{end}}', projectsRange: '{{start}}–{{end}} / {{count}}',
        contactLength: '{{limit}}자까지', tocCount: '목차 {{count}}개'
    });
    assert.ok(Object.keys(content).length > 200);
    const valid = normalizeSettingsPayload({ page_content: { value: content, base: content } });
    assert.deepEqual(valid.settings?.page_content.value, content);
    for (const patch of [{ fakeEntry: '가짜' }, { __invalid: '임의값' }, { tocCount: '{{limit}}' },
        { contactLength: '너무 깁니다' }, { blogRange: '{{count}} {{start}}' }, { filtersCount: '{{count}} {{bogus}}' }]) {
        assert.ok(normalize('page_content', { ...content, ...patch }).error);
    }
});
