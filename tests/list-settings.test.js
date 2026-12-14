const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSettingsPayload } = require('../routes/admin/settings/validation.ts');

test('페이지당 출력 개수는 1부터 50까지의 정수로 저장한다', () => {
    for (const key of ['posts_per_page', 'projects_per_page']) {
        const normalize = value => normalizeSettingsPayload({ [key]: { type: 'number', value } });
        for (const value of [1, '6', 50]) assert.equal(normalize(value).settings[key].value, Number(value));
        for (const value of [0, -1, '1.5', '51', 'text', null]) assert.ok(normalize(value).error);
        assert.ok(normalizeSettingsPayload({ [key]: { value: '999' } }).error);
    }
});
