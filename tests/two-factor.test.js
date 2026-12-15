const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { TOTP } = require('otpauth');
const { createAdminUsersFixture } = require('./helpers/admin-auth-fixture');
const { prepare, decrypt, checkCode, recoveryCodes } = require('../utils/two-factor');

process.env.TOTP_ENCRYPTION_KEY = randomBytes(32).toString('hex');

test('등록 QR은 서버 안에서 생성하고 같은 계정과 원래 키로만 복호화한다', async () => {
    const setup = await prepare(10, 'admin');
    assert.match(setup.qrCode, /^data:image\/png;base64,/);
    assert.ok(!setup.encrypted.includes(setup.secret));
    assert.equal(decrypt(10, setup.encrypted), setup.secret);
    assert.throws(() => decrypt(11, setup.encrypted));
    const oldKey = process.env.TOTP_ENCRYPTION_KEY;
    process.env.TOTP_ENCRYPTION_KEY = randomBytes(32).toString('hex');
    assert.throws(() => decrypt(10, setup.encrypted));
    process.env.TOTP_ENCRYPTION_KEY = oldKey;
});

test('인증 앱은 30초 간격 전후 한 칸까지만 허용하고 같은 코드를 재사용할 수 없다', async () => {
    const { secret, encrypted } = await prepare(1, 'admin');
    const timestamp = 1800000000000;
    const token = new TOTP({ secret }).generate({ timestamp });
    const row = { admin_id: 1, encrypted_secret: encrypted, last_counter: null, recovery_hashes: '[]' };
    const match = checkCode(row, token, timestamp + 30000);
    assert.equal(match.counter, timestamp / 30000);
    assert.equal(checkCode(row, token, timestamp + 60000), null);
    assert.equal(checkCode({ ...row, last_counter: String(match.counter) }, token, timestamp), null);
    for (const code of [null, {}, ' ', '12345', 'abcdef']) assert.equal(checkCode(row, code), null);
});

test('복구 코드는 원문을 저장하지 않고 한 번만 사용할 수 있다', () => {
    const { codes, hashes } = recoveryCodes();
    assert.equal(new Set(codes).size, 8);
    assert.ok(codes.every(code => !JSON.stringify(hashes).includes(code)));
    const row = { recovery_hashes: JSON.stringify(hashes) };
    const remaining = checkCode(row, codes[0]).hashes;
    assert.equal(remaining.length, 7);
    assert.equal(checkCode({ recovery_hashes: JSON.stringify(remaining) }, codes[0]), null);
});
test('추가 인증 전에는 세션을 만들지 않고 틀린 코드와 재사용만 실패로 센다', async () => {
    const { codes, hashes } = recoveryCodes();
    const row = { admin_id: 1, recovery_hashes: JSON.stringify(hashes) };
    const { AdminUsers, sessions, adminUser } = await createAdminUsersFixture({
        hooks: {
            afterQuery({ sql, params }, rows) {
                if (sql.includes('from admin_totp')) {
                    assert.match(sql, /enabled_at is not null for update/);
                    rows.push(row);
                }
                if (sql.startsWith('update admin_totp set recovery_hashes')) row.recovery_hashes = params[0];
            }
        }
    });
    const login = otp => AdminUsers.login('admin', 'correct-password', '127.0.0.1', 'unit', { otp });
    await assert.rejects(login(), { needsOtp: true });
    assert.equal(adminUser.failed_login_attempts, 0);
    await assert.rejects(login('invalid'), { invalidOtp: true });
    assert.equal(adminUser.failed_login_attempts, 1);
    assert.equal(sessions.length, 0);
    assert.ok((await login(codes[0])).token);
    assert.equal(adminUser.failed_login_attempts, 0);
    assert.equal(JSON.parse(row.recovery_hashes).length, 7);
    await assert.rejects(login(codes[0]), { invalidOtp: true });
    assert.equal(sessions.length, 1);
    assert.equal(adminUser.failed_login_attempts, 1);
});
test('등록 취소는 로그인한 본인 세션의 미완료 등록만 제거한다', async () => {
    const { AdminUsers, queryCalls } = await createAdminUsersFixture();
    const admin = { id: 1, sessionId: 'local-session' };
    await AdminUsers.changeTwoFactor(admin, { action: 'cancel' }, () => true);
    const removal = queryCalls.find(({ sql }) => sql.startsWith('delete from admin_totp'));
    assert.match(removal.sql, /admin_id = \? and pending_session = \? and enabled_at is null/);
    assert.deepEqual(removal.params, [admin.id, admin.sessionId]);
});

test('요청과 응답을 기록할 때 등록 키와 인증 정보는 모두 가린다', () => {
    const { redact } = require('../logger/redaction');
    const fields = ['secret', 'encrypted_secret', 'password', 'otp', 'qrCode', 'codes', 'recovery_hashes'];
    const redacted = redact({ data: Object.fromEntries(fields.map(key => [key, 'fixture-sensitive'])) });
    assert.ok(fields.every(key => redacted.data[key] === '[REDACTED]'));
});
