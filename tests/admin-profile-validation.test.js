const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');

test('admin social link create trims required strings before model call', async () => {
    const createdPayloads = [];
    const router = loadAdminRoute(['routes', 'admin', 'profile.ts'], [
        {
            segments: ['models', 'personal-info.ts'],
            moduleExports: {}
        },
        {
            segments: ['models', 'social-links.ts'],
            moduleExports: {
                create: async (payload) => {
                    createdPayloads.push(payload);
                    return { id: 11 };
                }
            }
        }
    ]);

    const { status } = await requestJson(router, '/social-links', {
        method: 'POST',
        body: {
            platform: '  GitHub  ',
            url: '  https://github.com/example  '
        }
    });

    assert.equal(status, 201);
    assert.deepEqual(createdPayloads, [{
        platform: 'GitHub',
        url: 'https://github.com/example'
    }]);
});

test('admin social link update maps missing links to 404 before update', async () => {
    let updateCalled = false;
    const router = loadAdminRoute(['routes', 'admin', 'profile.ts'], [
        {
            segments: ['models', 'personal-info.ts'],
            moduleExports: {}
        },
        {
            segments: ['models', 'social-links.ts'],
            moduleExports: {
                getById: async () => null,
                update: async () => {
                    updateCalled = true;
                    return { id: 11 };
                }
            }
        }
    ]);

    const { status, body } = await requestJson(router, '/social-links/11', {
        method: 'PUT',
        body: {
            platform: 'GitHub'
        }
    });

    assert.equal(status, 404);
    assert.equal(body.message, '소셜 링크를 찾을 수 없습니다.');
    assert.equal(updateCalled, false);
});

test('설정에서 관리하는 전화·이메일과 소셜 링크를 프로필에서 중복 저장하지 않는다', async () => {
    const router = loadAdminRoute(['routes', 'admin', 'profile.ts'], [{
        segments: ['models', 'personal-info.ts'], moduleExports: { update: async values => values }
    }]);
    for (const field of ['email', 'phone', 'github_url', 'instagram_url', 'linkedin_url', 'twitter_url']) {
        const result = await requestJson(router, '/personal-info', { method: 'PUT', body: { [field]: '이전 필드' } });
        assert.equal(result.status, 400, field);
    }
});

test('소셜 링크는 계정 정보가 없는 웹 주소만 등록한다', () => {
    const { validateCreateSocialLinkPayload, validateUpdateSocialLinkPayload } = require('../routes/admin/profile/social-links/payload');
    for (const url of ['javascript:alert(1)', 'https://user:pass@example.org', 'bad', '/about', 'http://host name']) {
        assert.ok(validateCreateSocialLinkPayload({ platform: '사이트', url }), url);
        assert.ok(validateUpdateSocialLinkPayload({ url }), url);
    }
});
