const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminIdentityFixture } = require('./helpers/admin-identity-fixture');
const { loadUsersRoute, requestJson } = require('./helpers/admin-auth-route-loader');

const account = { username: 'new', email: 'new@example.com', password: 'StrongPass123' };

for (const [label, input, expected] of [
    ['생략', undefined, 1], ['활성', true, 1], ['비활성', false, 0],
    ['문자열 비활성', 'false', 0], ['숫자 비활성', 0, 0]
]) {
    test(`관리자 생성 HTTP 요청의 ${label} 상태가 실제 INSERT와 응답에 보존된다`, async () => {
        const { AdminUsers, users } = await createAdminIdentityFixture();
        const router = loadUsersRoute(AdminUsers);
        const response = await requestJson(router, '/users', {
            method: 'POST', body: { ...account, ...(input === undefined ? {} : { is_active: input }) }
        });
        assert.equal(response.status, 201);
        assert.equal(response.body.data.is_active, expected);
        assert.equal(users.find(user => user.id === response.body.data.id).is_active, expected);
        assert.equal(Object.hasOwn(response.body.data, 'password_hash'), false);
    });
}

for (const input of [null, '', 'maybe', 2, {}, []]) {
    test(`잘못된 관리자 생성 활성 상태 ${JSON.stringify(input)}는 쓰기 전에 거절된다`, async () => {
        const { AdminUsers, users, calls } = await createAdminIdentityFixture();
        const router = loadUsersRoute(AdminUsers);
        const response = await requestJson(router, '/users', {
            method: 'POST', body: { ...account, is_active: input }
        });
        assert.equal(response.status, 400);
        assert.equal(response.body.message, '활성 상태는 boolean 값이어야 합니다.');
        assert.equal(users.length, 2);
        assert.equal(calls.length, 0, '유효하지 않은 입력으로 DB 조회나 쓰기를 시작하면 안 된다');
    });
}

for (const [label, fields, expected] of [
    ['생략', {}, 1], ['활성', { is_active: true }, 1], ['비활성', { is_active: false }, 0]
]) {
    test(`관리자 실제 생성 모델도 ${label} 상태를 저장한다`, async () => {
        const { AdminUsers } = await createAdminIdentityFixture();
        const id = await AdminUsers.create({ ...account, ...fields });
        assert.equal((await AdminUsers.getById(id)).is_active, expected);
    });
}
