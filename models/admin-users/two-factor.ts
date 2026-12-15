const { bcrypt, createQueryContext, executeTransaction, executeQuery, executeQuerySingle } = require('./common');
const { AuthenticationError } = require('../../utils/authentication-error');
const { getPasswordByteLimitError } = require('../../utils/admin-validation');
const { prepare, checkCode, recoveryCodes } = require('../../utils/two-factor');

const invalidCode = () => new AuthenticationError('인증 코드가 올바르지 않거나 이미 사용되었습니다.');

module.exports = {
    async twoFactorStatus(adminId: number) {
        const row = await executeQuerySingle(`
            SELECT recovery_hashes FROM admin_totp WHERE admin_id = ? AND enabled_at IS NOT NULL
        `, [adminId]);
        return { enabled: !!row, remainingCodes: row ? JSON.parse(row.recovery_hashes).length : 0 };
    },

    // 같은 사용자 행을 잠근 로그인 트랜잭션 안에서만 코드를 소비한다.
    async checkLoginFactor(db, adminId: number, otp: unknown) {
        const row = await db.querySingle(`
            SELECT * FROM admin_totp WHERE admin_id = ? AND enabled_at IS NOT NULL FOR UPDATE
        `, [adminId]);
        if (!row) return true;
        if (otp == null || otp === '') {
            throw Object.assign(new AuthenticationError('인증 앱 코드 또는 복구 코드를 입력해 주세요.'), { needsOtp: true });
        }
        const match = checkCode(row, otp);
        if (!match) return false;
        if (match.hashes) {
            await db.query('UPDATE admin_totp SET recovery_hashes = ? WHERE admin_id = ?', [JSON.stringify(match.hashes), adminId]);
        } else {
            await db.query('UPDATE admin_totp SET last_counter = ? WHERE admin_id = ?', [match.counter, adminId]);
        }
        return true;
    },

    async changeTwoFactor(admin, { action, password, otp }, beginWrite) {
        if (action === 'cancel') {
            if (!beginWrite()) throw new Error('등록 취소 요청이 종료되었습니다.');
            await executeQuery(`
                DELETE FROM admin_totp
                WHERE admin_id = ? AND pending_session = ? AND enabled_at IS NULL
            `, [admin.id, admin.sessionId]);
            return { cancelled: true };
        }
        if (typeof password !== 'string' || !password || getPasswordByteLimitError(password)) {
            throw new AuthenticationError('현재 비밀번호를 확인해 주세요.');
        }
        return executeTransaction(async connection => {
            const db = createQueryContext(connection);
            const user = await db.querySingle(
                'SELECT username, password_hash FROM admin_users WHERE id = ? AND is_active = TRUE FOR UPDATE', [admin.id]
            );
            const session = await db.querySingle(`
                SELECT session_id FROM admin_sessions
                WHERE session_id = ? AND admin_id = ? AND revoked_at IS NULL AND expires_at > NOW() FOR UPDATE
            `, [admin.sessionId, admin.id]);
            if (!user || !session || !await bcrypt.compare(password, user.password_hash)) {
                throw new AuthenticationError('현재 비밀번호를 확인해 주세요.');
            }
            const row = await db.querySingle(`
                SELECT *, (pending_until > NOW()) AS fresh FROM admin_totp WHERE admin_id = ? FOR UPDATE
            `, [admin.id]);
            if (action === 'setup') {
                if (row?.enabled_at) throw new AuthenticationError('이미 2단계 인증이 켜져 있습니다.');
                const { secret, qrCode, encrypted } = await prepare(admin.id, user.username);
                if (!beginWrite()) throw new Error('등록 요청이 종료되었습니다.');
                await db.query(`
                    INSERT INTO admin_totp (admin_id, encrypted_secret, pending_session, pending_until)
                    VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))
                    ON DUPLICATE KEY UPDATE encrypted_secret = VALUES(encrypted_secret),
                        pending_session = VALUES(pending_session), pending_until = VALUES(pending_until)
                `, [admin.id, encrypted, admin.sessionId]);
                return { secret, qrCode };
            }
            if (action === 'enable') {
                if (!row || row.enabled_at || !Number(row.fresh) || row.pending_session !== admin.sessionId) {
                    throw new AuthenticationError('등록을 처음부터 다시 시작해 주세요.');
                }
                const match = checkCode(row, otp);
                if (!match?.counter) throw invalidCode();
                const { codes, hashes } = recoveryCodes();
                if (!beginWrite()) throw new Error('등록 요청이 종료되었습니다.');
                await db.query(`
                    UPDATE admin_totp SET enabled_at = NOW(), pending_session = NULL, pending_until = NULL,
                        last_counter = ?, recovery_hashes = ? WHERE admin_id = ?
                `, [match.counter, JSON.stringify(hashes), admin.id]);
                await this.revokeUserSessions(admin.id, admin.sessionId, db);
                return { enabled: true, codes };
            }
            if (action !== 'disable' || !row?.enabled_at || !checkCode(row, otp)) throw invalidCode();
            if (!beginWrite()) throw new Error('해제 요청이 종료되었습니다.');
            await db.query('DELETE FROM admin_totp WHERE admin_id = ?', [admin.id]);
            await this.revokeUserSessions(admin.id, admin.sessionId, db);
            return { enabled: false };
        });
    }
};
export {};
