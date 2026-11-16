const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminUsersFixture } = require('./helpers/admin-auth-fixture');
const { createRefreshServer, deferred, expiredAccessToken, refresh } = require('./helpers/refresh-http-fixture');

for (const mode of ['explicit', 'automatic']) {
    for (const phase of ['beforeCommit', 'afterCommit']) {
        for (const end of ['408', 'abort']) {
            test(`${mode} ${phase} 대기 중 ${end}: 원래 해시와 DATETIME 만료를 복원하여 재시도한다`, { timeout: 10000 }, async () => {
                const fixture = await createAdminUsersFixture();
                const login = await fixture.AdminUsers.login('admin', 'correct-password', '127.0.0.1');
                const token = expiredAccessToken(fixture.AdminUsers, login);
                const originalHash = fixture.sessions[0].refresh_token_hash;
                const originalExpiry = new Date(Date.now() + 60000).toISOString().slice(0, 19).replace('T', ' ');
                fixture.sessions[0].expires_at = originalExpiry;
                const reached = deferred();
                const release = deferred();
                const settled = deferred();
                // 실제 모델을 그대로 실행하며 HTTP handler가 모델 작업을 끝낸 시점만 관찰한다.
                const rotate = fixture.AdminUsers.rotateRefreshSession;
                fixture.AdminUsers.rotateRefreshSession = async function (...args) {
                    try { return await rotate.apply(this, args); }
                    finally { settled.resolve(); }
                };
                fixture.hooks[phase] = async () => { reached.resolve(); await release.promise; };
                const server = await createRefreshServer(fixture, { timeout: end === '408' ? 30 : 5000 });
                const controller = new AbortController();
                try {
                    const pending = refresh(server, mode, login, token, controller.signal).catch(error => error);
                    await reached.promise;
                    if (end === 'abort') {
                        controller.abort();
                        assert.equal((await pending).name, 'AbortError');
                        await server.observed.closed.promise;
                    } else {
                        const response = await pending;
                        assert.equal(response.status, 408);
                        assert.equal(response.headers.get('x-new-refresh-token'), null);
                    }
                    fixture.hooks[phase] = null;
                    release.resolve();
                    await settled.promise;
                    assert.equal(fixture.sessions[0].refresh_token_hash, originalHash,
                        '전달되지 않은 교체 토큰은 COMMIT 성공 후에도 원래 해시로 복구해야 한다');
                    assert.equal(fixture.sessions[0].expires_at, originalExpiry,
                        '복구 시 만료를 연장하거나 로컬 타임존으로 변환하면 안 된다');
                    assert.deepEqual(server.observed.lateWrites, []);
                    assert.deepEqual(server.observed.handlerErrors, []);
                    assert.equal(server.observed.protectedCalls, 0);
                    const retry = await refresh(server, mode, login, token);
                    assert.equal(retry.status, 200);
                    assert.equal((await refresh(server, mode, login, token)).status, 401);
                } finally { release.resolve(); await server.close(); }
            });
        }
    }
}
