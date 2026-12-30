const test = require('node:test');
const assert = require('node:assert/strict');
const { validateExperiencePayload } = require('../routes/admin/experiences/payload');
const { validateCreateInterestPayload, validateUpdateInterestPayload } = require('../routes/admin/interests/payload');
const { validateCreateTagPayload, validateUpdateTagPayload } = require('../routes/admin/tags/payload');
const { validateCreateSocialLinkPayload, validateUpdateSocialLinkPayload } = require('../routes/admin/profile/social-links/payload');
const { validateCreateUserPayload, validateUpdateUserPayload } = require('../routes/admin/users/payload');
const { normalizeSkillPayload } = require('../routes/admin/skills/payload');

for (const [label, validate, base, fields] of [
    ['경력', [validateExperiencePayload], { type: 'work', title: '회사' },
        { title: 200, company: 200, company_or_institution: 200, location: 100 }],
    ['관심사', [validateCreateInterestPayload, validateUpdateInterestPayload], { title: '독서', category: 'personal' },
        { title: 200, icon: 100 }],
    ['태그', [validateCreateTagPayload, validateUpdateTagPayload], { name: 'DB' }, { name: 100, color: 7, slug: 120 }],
    ['소셜 링크', [validateCreateSocialLinkPayload, validateUpdateSocialLinkPayload], { platform: '주소', url: 'https://example.org' },
        { platform: 50, url: 255, icon: 100 }],
    ['관리자', [validateCreateUserPayload, validateUpdateUserPayload], { role: 'editor', username: 'tester', email: 'u@example.org', password: 'testExample123' },
        { username: 80, full_name: 150 }]
]) {
    test(label + ' 저장 한도까지 허용하고 한 글자 초과하면 거절한다', () => {
        for (const check of validate) {
            for (const [key, max] of Object.entries(fields)) {
                const value = key === 'url' ? 'https://example.org/'.padEnd(max, 'a') : 'a'.repeat(max);
                assert.equal(check({ ...base, [key]: value }), null, key);
                assert.ok(check({ ...base, [key]: value + 'a' }), key);
            }
        }
    });
}

test('정의되지 않은 분류와 표시 순서는 거절하고 소셜 링크의 문자열 false는 비활성으로 해석한다', () => {
    assert.ok(validateCreateInterestPayload({ title: '독서', category: '생활' }));
    assert.ok(validateUpdateInterestPayload({ category: 'other' }));
    assert.ok(validateUpdateTagPayload({ type: 'other' }));
    assert.ok(validateUpdateInterestPayload({ display_order: 'NaN' }));
    assert.ok(validateUpdateSocialLinkPayload({ display_order: 2147483648 }));
    assert.ok(validateUpdateSocialLinkPayload({ is_active: ['false'] }));
    const link = { is_active: 'false' };
    assert.equal(validateUpdateSocialLinkPayload(link), null);
    assert.equal(link.is_active, false);
});

test('관리자 계정 활성 상태에 배열을 보내면 생성과 수정 모두 거절한다', () => {
    const { getCreateUserPayload, getUpdateUserPayload } = require('../routes/admin/users/payload');
    const req = { body: { username: 'tester', email: 'tester@example.org', password: 'StrongPass123', is_active: [false] } };
    assert.match(validateCreateUserPayload(getCreateUserPayload(req)), /활성/);
    assert.match(validateUpdateUserPayload(getUpdateUserPayload(req)), /활성/);
});

test('기술 경력 연수와 표시 순서가 저장될 수 있고 반올림되지 않는지 검사한다', () => {
    const valid = { name: '코드', category_id: 1, years_of_experience: 99.9, display_order: 2147483647 };
    assert.ok(normalizeSkillPayload(valid).data);
    for (const invalid of [
        { years_of_experience: 100 }, { years_of_experience: 0.01 }, { display_order: 2147483648 },
        { name: '가'.repeat(101) }, { color: '#1234567' }, { icon: 'a'.repeat(101) }
    ]) {
        assert.ok(normalizeSkillPayload({ ...valid, ...invalid }).error, Object.keys(invalid)[0]);
    }
});
