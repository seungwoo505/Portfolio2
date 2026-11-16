const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminUsersFixture } = require('./helpers/admin-auth-fixture');
const { deferred } = require('./helpers/refresh-http-fixture');

const pendingRotation = async (fixture) => {
    const { AdminUsers } = fixture;
    const login = await AdminUsers.login('admin', 'correct-password', '127.0.0.1');
    const decoded = AdminUsers.verifyRefreshToken(login.refreshToken);
    const reached = deferred();
    const release = deferred();
    let active = true;
    let generatedToken;
    const generate = AdminUsers.generateRefreshToken;
    AdminUsers.generateRefreshToken = function (...args) {
        generatedToken = generate.apply(this, args);
        return generatedToken;
    };
    fixture.hooks.afterCommit = async () => { reached.resolve(); await release.promise; };
    const pending = AdminUsers.rotateRefreshSession(login.refreshToken, decoded, login.user,
        '127.0.0.1', () => active).catch(error => error);
    await reached.promise;
    active = false;
    fixture.hooks.afterCommit = null;
    AdminUsers.generateRefreshToken = generate;
    return { login, decoded, generatedToken, pending, release };
};

for (const revoke of ['logout', 'changePassword']) {
    test(`COMMIT 응답 대기 중 ${revoke}로 폐기된 세션은 복구하지 않는다`, async () => {
        const fixture = await createAdminUsersFixture();
        const run = await pendingRotation(fixture);
        const committedHash = fixture.sessions[0].refresh_token_hash;
        try {
            if (revoke === 'logout') await fixture.AdminUsers.logout(run.login.token);
            else await fixture.AdminUsers.changePassword(1, 'correct-password', 'new-password');
            run.release.resolve();
            assert.match((await run.pending).message, /요청이 종료/);
            assert.ok(fixture.sessions[0].revoked_at);
            assert.equal(fixture.sessions[0].refresh_token_hash, committedHash,
                '폐기된 행의 해시까지 원래 값으로 되돌리면 안 된다');
            await assert.rejects(() => fixture.AdminUsers.verifyRefreshSession(run.login.refreshToken, run.decoded));
            await assert.rejects(() => fixture.AdminUsers.verifyRefreshSession(run.generatedToken, run.decoded));
        } finally { run.release.resolve(); await run.pending; }
    });
}

test('COMMIT 응답 대기 중 후속 교체가 완료되면 그 토큰을 보존한다', async () => {
    const fixture = await createAdminUsersFixture();
    const run = await pendingRotation(fixture);
    try {
        const nextToken = await fixture.AdminUsers.rotateRefreshSession(run.generatedToken, run.decoded,
            run.login.user, '127.0.0.1');
        run.release.resolve();
        assert.match((await run.pending).message, /요청이 종료/);
        await fixture.AdminUsers.verifyRefreshSession(nextToken, run.decoded);
        await assert.rejects(() => fixture.AdminUsers.verifyRefreshSession(run.login.refreshToken, run.decoded));
        await assert.rejects(() => fixture.AdminUsers.verifyRefreshSession(run.generatedToken, run.decoded));
    } finally { run.release.resolve(); await run.pending; }
});

test('COMMIT 지연 동안 원래 세션이 만료되면 복구해도 만료를 연장하지 않는다', async () => {
    let databaseNow = Date.now();
    const fixture = await createAdminUsersFixture({ databaseNow: () => databaseNow });
    const run = await pendingRotation(fixture);
    try {
        databaseNow += 13 * 60 * 60 * 1000;
        run.release.resolve();
        assert.match((await run.pending).message, /요청이 종료/);
        assert.equal(fixture.sessions[0].refresh_token_hash, fixture.AdminUsers.hashToken(run.login.refreshToken));
        await assert.rejects(() => fixture.AdminUsers.verifyRefreshSession(run.login.refreshToken, run.decoded));
    } finally { run.release.resolve(); await run.pending; }
});

test('COMMIT 후 복구 SQL이 실패하면 토큰을 성공으로 반환하거나 인증을 완화하지 않는다', async () => {
    const fixture = await createAdminUsersFixture();
    const run = await pendingRotation(fixture);
    try {
        fixture.hooks.beforeQuery = call => {
            if (call.sql.startsWith('update admin_sessions') && call.sql.includes('refresh_token_hash')) {
                throw new Error('복구 DB 연결 실패');
            }
        };
        run.release.resolve();
        assert.equal((await run.pending).message, '복구 DB 연결 실패');
        fixture.hooks.beforeQuery = null;
        await assert.rejects(() => fixture.AdminUsers.verifyRefreshSession(run.login.refreshToken, run.decoded));
    } finally { run.release.resolve(); await run.pending; }
});
