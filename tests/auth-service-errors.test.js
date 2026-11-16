const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminUsersFixture } = require('./helpers/admin-auth-fixture');
const { createRefreshServer, expiredAccessToken, refresh } = require('./helpers/refresh-http-fixture');

const failures = [
    { name: '유효한 access의 사용자 조회', mode: 'automatic', phase: 'user' },
    { name: 'refresh 헤더 없는 access의 사용자 조회', mode: 'automatic', phase: 'user', noRefresh: true },
    { name: '유효한 access의 세션 조회', mode: 'automatic', phase: 'session' },
    { name: 'refresh 헤더 없는 access의 세션 조회', mode: 'automatic', phase: 'session', noRefresh: true },
    { name: '자동 갱신의 사용자 조회', mode: 'automatic', phase: 'user', expired: true },
    { name: '자동 갱신의 세션 조회', mode: 'automatic', phase: 'session', expired: true },
    { name: '자동 갱신의 토큰 교체 SQL', mode: 'automatic', phase: 'rotation', expired: true },
    { name: '명시적 갱신의 사용자 조회', mode: 'explicit', phase: 'user' },
    { name: '명시적 갱신의 세션 조회', mode: 'explicit', phase: 'session' },
    { name: '명시적 갱신의 토큰 교체 SQL', mode: 'explicit', phase: 'rotation' },
    { name: '인증 오류와 같은 메시지를 가진 DB 예외', mode: 'explicit', phase: 'user', message: '유효하지 않은 Refresh Token입니다.' },
];

for (const scenario of failures) {
    test(`${scenario.name} 장애는 500으로 차단하고 원래 세션으로 재시도할 수 있다`, async () => {
        const fixture = await createAdminUsersFixture();
        const { AdminUsers } = fixture;
        const login = await AdminUsers.login('admin', 'correct-password', '127.0.0.1');
        const decoded = AdminUsers.verifyRefreshToken(login.refreshToken);
        const token = scenario.expired ? expiredAccessToken(AdminUsers, login) : login.token;
        const originalHash = fixture.sessions[0].refresh_token_hash;
        let injected = 0;
        fixture.hooks.beforeQuery = ({ sql }) => {
            const matches = scenario.phase === 'user' ? sql.includes('from admin_users where id =')
                : scenario.phase === 'session' ? sql.startsWith('select * from admin_sessions')
                    : sql.startsWith('update admin_sessions set refresh_token_hash');
            if (matches) {
                injected++;
                throw Object.assign(new Error(scenario.message || '합성 DB 연결 장애'), { code: 'ECONNREFUSED' });
            }
        };
        const server = await createRefreshServer(fixture);
        const request = async () => {
            if (!scenario.noRefresh) return refresh(server, scenario.mode, login, token);
            const response = await fetch(server.baseUrl + '/protected', {
                headers: { authorization: `Bearer ${token}` },
            });
            return { status: response.status, headers: response.headers, body: await response.json() };
        };
        try {
            const failure = await request();
            assert.equal(failure.status, 500);
            assert.equal(failure.body.success, false);
            assert.equal(Object.hasOwn(failure.body, 'error'), false);
            assert.doesNotMatch(JSON.stringify(failure.body), /ECONNREFUSED|합성 DB|유효하지 않은 Refresh Token입니다/);
            assert.ok(injected > 0);
            assert.equal(failure.headers.get('x-new-token'), null);
            assert.equal(failure.headers.get('x-new-refresh-token'), null);
            assert.equal(server.observed.protectedCalls, 0);
            assert.deepEqual(server.observed.handlerErrors, []);
            assert.deepEqual(server.observed.lateWrites, []);
            assert.equal(fixture.sessions[0].refresh_token_hash, originalHash);
            fixture.hooks.beforeQuery = null;
            await AdminUsers.verifyRefreshSession(login.refreshToken, decoded);
            assert.equal((await request()).status, 200);
        } finally {
            fixture.hooks.beforeQuery = null;
            await server.close();
        }
    });
}
