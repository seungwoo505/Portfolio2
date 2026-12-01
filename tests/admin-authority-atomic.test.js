const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminIdentityFixture } = require('./helpers/admin-identity-fixture');
const { loadUsersRoute, requestJson } = require('./helpers/admin-auth-route-loader');

test('마지막 활성 최고 관리자의 비활성화와 강등을 거절한다', async () => {
    const { AdminUsers, users } = await createAdminIdentityFixture();
    users[0].role = 'super_admin';
    users[1].role = 'admin';
    const router = loadUsersRoute(AdminUsers);

    for (const body of [{ is_active: false }, { role: 'admin' }]) {
        const response = await requestJson(router, '/users/1', { method: 'PUT', body });
        assert.equal(response.status, 409);
        assert.equal(response.body.success, false);
        assert.equal(users[0].role, 'super_admin');
        assert.equal(users[0].is_active, 1);
    }
});

test('동시 강등과 다른 최고 관리자 삭제 후에도 최고 관리자 한 명을 유지한다', async () => {
    const { AdminUsers, users, calls } = await createAdminIdentityFixture();
    for (const user of users) user.role = 'super_admin';

    const outcomes = await Promise.allSettled([
        AdminUsers.update(1, { role: 'admin' }),
        AdminUsers.delete(2)
    ]);
    assert.equal(outcomes.filter(outcome => outcome.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter(outcome => outcome.reason?.code === 'LAST_ACTIVE_SUPER_ADMIN').length, 1);
    assert.equal(users.filter(user => user.role === 'super_admin' && user.is_active).length, 1);
    assert.equal(calls.filter(call => call.sql?.includes('get_lock(')).length, 2);
});
