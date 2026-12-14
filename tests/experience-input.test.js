const test = require('node:test');
const assert = require('node:assert/strict');
const { validateExperiencePayload } = require('../routes/admin/experiences/payload.ts');

test('신규 경력은 지원하는 유형만 저장하고 자격증을 허용한다', () => {
    for (const type of ['work', 'education', 'volunteer', 'certification']) {
        assert.equal(validateExperiencePayload({ type, title: '활동' }), null);
    }
    for (const type of ['project', 'invalid']) {
        assert.ok(validateExperiencePayload({ type, title: '활동' }));
    }
    const legacy = { type: 'project', title: '기존 프로젝트' };
    assert.equal(validateExperiencePayload(legacy, { type: 'project' }), null);
    assert.ok(validateExperiencePayload(legacy, { type: 'work' }));
});

test('시작일과 종료일이 뒤바뀐 경력이나 실제로 존재하지 않는 날짜를 거부한다', () => {
    const entry = { type: 'work', title: '경험', start_date: '2024-02-29' };
    assert.equal(validateExperiencePayload({ ...entry, end_date: null }), null);
    assert.equal(validateExperiencePayload({ ...entry, end_date: '2024-02-29' }), null);
    assert.ok(validateExperiencePayload({ ...entry, end_date: '2024-02-28' }));
    assert.ok(validateExperiencePayload({ ...entry, start_date: '2023-02-29' }));
    assert.ok(validateExperiencePayload(entry, { end_date: '2023-12-31' }));
    assert.equal(validateExperiencePayload({ ...entry, end_date: null }, { end_date: '2023-12-31' }), null);
});


test('진행 중인 경험에는 종료일을 저장할 수 없고 일부만 수정해도 기존 날짜와 대조한다', () => {
    const entry = { type: 'work', title: '경험' };
    const ended = { end_date: '2025-08-01' };
    assert.ok(validateExperiencePayload({ ...entry, is_current: true, ...ended }));
    assert.ok(validateExperiencePayload({ ...entry, is_current: true }, ended));
    assert.ok(validateExperiencePayload({ ...entry, ...ended }, { is_current: 1 }));
    assert.equal(validateExperiencePayload({ ...entry, is_current: true, end_date: null }, ended), null);
    assert.equal(validateExperiencePayload({ ...entry, is_current: false, ...ended }, { is_current: 1 }), null);
    assert.ok(validateExperiencePayload({ ...entry, is_current: '모름' }));
    assert.equal(validateExperiencePayload({ ...entry, is_current: null }), null);
});
