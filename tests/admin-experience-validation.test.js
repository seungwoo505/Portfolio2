const test = require('node:test');
const assert = require('node:assert/strict');
const { loadAdminRoute, requestJson } = require('./helpers/admin-route-loader');
const { loadPublicRoute } = require('./helpers/public-route-loader');

test('admin experience list normalizes array type filters before model calls', async () => {
    const requestedTypes = [];
    const router = loadAdminRoute(['routes', 'admin', 'experiences.ts'], [{
        segments: ['models', 'experiences.ts'],
        moduleExports: {
            getByType: async (type) => {
                requestedTypes.push(type);
                return [];
            },
            getAll: async () => []
        }
    }]);

    const { status } = await requestJson(router, '/experiences?type=work&type=education');

    assert.equal(status, 200);
    assert.deepEqual(requestedTypes, ['work']);
});

test('admin experience delete maps missing experiences to 404 before delete', async () => {
    let deleteCalled = false;
    const router = loadAdminRoute(['routes', 'admin', 'experiences.ts'], [{
        segments: ['models', 'experiences.ts'],
        moduleExports: {
            getById: async () => null,
            delete: async () => {
                deleteCalled = true;
            }
        }
    }]);

    const { status, body } = await requestJson(router, '/experiences/4', {
        method: 'DELETE'
    });

    assert.equal(status, 404);
    assert.equal(body.message, '경력을 찾을 수 없습니다.');
    assert.equal(deleteCalled, false);
});

test('관리자 경력 생성과 수정은 성과가 문자열 배열이 아니면 400을 반환한다', async () => {
    const unexpectedWrite = async () => assert.fail('유효하지 않은 성과를 저장했습니다.');
    const router = loadAdminRoute(['routes', 'admin', 'experiences.ts'], [{
        segments: ['models', 'experiences.ts'],
        moduleExports: { create: unexpectedWrite, update: unexpectedWrite, getById: async () => ({ id: 7 }) }
    }]);

    for (const [method, path] of [['POST', '/experiences'], ['PUT', '/experiences/7']]) {
        for (const achievements of ['문자열', null, ['정상 항목', 1]]) {
            const { status, body } = await requestJson(router, path, {
                method,
                body: { type: 'work', title: '경력', achievements }
            });
            assert.equal(status, 400);
            assert.equal(body.success, false);
            assert.match(body.message, /성과/);
        }
    }
});

test('공개 경력 목록, 유형 필터 및 타임라인의 기존 응답 필드를 보존한다', async () => {
    const experience = { id: 7, company_or_institution: '기존 기관', company: '기존 기관', achievements: ['관리자 성과'] };
    const router = loadPublicRoute({ Experiences: {
        getAll: async () => [experience],
        getByType: async () => [experience],
        getTimeline: async () => [{ ...experience, start_date_formatted: '2026.01' }]
    } });

    for (const path of ['/experiences', '/experiences?type=work']) {
        const { status, body } = await requestJson(router, path);
        assert.equal(status, 200);
        assert.deepEqual(body.data, [{ id: 7, company_or_institution: '기존 기관', company: '기존 기관' }]);
    }
    const { status, body } = await requestJson(router, '/experiences/timeline');
    assert.equal(status, 200);
    assert.deepEqual(body.data, [{ id: 7, company_or_institution: '기존 기관', start_date_formatted: '2026.01' }]);
});
