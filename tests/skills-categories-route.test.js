const test = require('node:test');
const assert = require('node:assert/strict');
const {
    loadSkillsRoute,
    requestJson
} = require('./helpers/skills-route-loader');

test('admin skill category create rejects missing bodies before model calls', async () => {
    let getCategoryByNameCalled = false;
    let createCategoryCalled = false;
    const router = loadSkillsRoute({
        getCategoryByName: async () => {
            getCategoryByNameCalled = true;
            return null;
        },
        createCategory: async () => {
            createCategoryCalled = true;
            return 1;
        }
    });

    const { status, body } = await requestJson(router, '/skills/categories', {
        method: 'POST'
    });

    assert.equal(status, 400);
    assert.equal(body.message, '카테고리명을 입력해주세요.');
    assert.equal(getCategoryByNameCalled, false);
    assert.equal(createCategoryCalled, false);
});

test('기술 카테고리 이름과 순서를 수정하고 없는 분류와 중복 이름을 구분한다', async () => {
    const router = loadSkillsRoute({
        async updateCategory(id, patch) {
            if (id === 999) return false;
            if (patch.name === '중복') throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
            return id === 1 && (patch.name === '기술' || patch.display_order === 2);
        }
    });
    const send = async (body, id = 1) => (await requestJson(router, '/skills/categories/' + id, { method: 'PUT', body })).status;
    assert.equal(await send({ name: ' 기술 ' }), 200);
    assert.equal(await send({ display_order: 2 }), 200);
    assert.equal(await send({ name: '중복' }), 409);
    assert.equal(await send({ name: '기술' }, 999), 404);
    for (const body of [{}, { name: '' }, { name: '가'.repeat(101) }, { display_order: 0 }, { display_order: 1.5 }]) {
        assert.equal(await send(body), 400);
    }
});
