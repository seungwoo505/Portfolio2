const {
    bcrypt,
    crypto,
    createQueryContext,
    defaultQueryContext,
    executeQuerySingle,
    executeTransaction,
    logger
} = require('./common');
const { getPasswordByteLimitError } = require('../../utils/admin-validation');
const { AuthenticationError } = require('../../utils/authentication-error');

const isLoginLocked = (value) => value === true || value === 1 || value === '1';

module.exports = {
    /**
     * @description 관리자 사용자 모델에서 로그인을 처리한다.
     * @param {*} username 입력값
     * @param {*} password 입력값
     * @param {*} ipAddress 입력값
     * @param {*} userAgent 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async login(username, password, ipAddress, userAgent, { includePermissions = false, beginWrite = () => true, otp = undefined } = {}) {
        logger.auth('로그인 시도', null, { username, ipAddress, userAgent });

        const userRow = await executeQuerySingle(`
            SELECT *, (locked_until > NOW()) AS login_is_locked FROM admin_users
            WHERE (username = ? OR email = ?) AND is_active = TRUE
        `, [username, username]);

        if (!userRow) {
            logger.security('로그인 실패 - 사용자를 찾을 수 없음', { username, ipAddress });
            throw new AuthenticationError('사용자를 찾을 수 없습니다.');
        }

        const { login_is_locked: isLocked, ...user } = userRow;
        if (isLoginLocked(isLocked)) {
            logger.security('로그인 실패 - 계정 잠금', {
                username: user.username,
                lockedUntil: user.locked_until,
                ipAddress
            });
            throw new AuthenticationError('계정이 일시적으로 잠겨있습니다.');
        }

        const isValidPassword = typeof password === 'string'
            && !getPasswordByteLimitError(password)
            && await bcrypt.compare(password, user.password_hash);

        if (!isValidPassword) {
            logger.security('로그인 실패 - 잘못된 비밀번호', {
                username: user.username,
                failedAttempts: user.failed_login_attempts + 1,
                ipAddress
            });
            if (beginWrite()) await this.incrementFailedAttempts(user.id);
            throw new AuthenticationError('비밀번호가 올바르지 않습니다.');
        }

        const result = await executeTransaction(async (connection) => {
            const db = createQueryContext(connection);
            // 비밀번호 교체와 세션 발급이 같은 사용자 행 잠금을 사용한다.
            const currentUserRow = await db.querySingle(`
                SELECT *, (locked_until > NOW()) AS login_is_locked FROM admin_users WHERE id = ? FOR UPDATE
            `, [user.id]);

            if (!currentUserRow || !currentUserRow.is_active) {
                throw new AuthenticationError('사용자를 찾을 수 없습니다.');
            }
            const { login_is_locked: isCurrentlyLocked, ...currentUser } = currentUserRow;
            if (isLoginLocked(isCurrentlyLocked)) {
                throw new AuthenticationError('계정이 일시적으로 잠겨있습니다.');
            }
            if (currentUser.password_hash !== user.password_hash) {
                throw new AuthenticationError('비밀번호가 올바르지 않습니다.');
            }

            if (!await this.checkLoginFactor(db, currentUser.id, otp)) {
                if (beginWrite()) await this.incrementFailedAttempts(currentUser.id, db);
                return null;
            }
            const permissions = includePermissions
                ? await this.getUserPermissions(currentUser.id, { db, user: currentUser, strict: true })
                : undefined;
            await this.handleSuccessfulLogin(currentUser.id, ipAddress, db);

            const sessionId = crypto.randomUUID();
            const token = this.generateToken(currentUser, ipAddress, sessionId);
            const refreshToken = this.generateRefreshToken(currentUser, ipAddress, sessionId);

            await this.createSession({
                sessionId,
                adminId: currentUser.id,
                refreshToken,
                ipAddress,
                userAgent
            }, db);
            if (!beginWrite()) throw new Error('요청이 종료되어 로그인 세션 저장을 취소했습니다.');

            return {
                user: this.sanitizeUser(currentUser),
                token,
                refreshToken,
                ...(includePermissions ? { permissions } : {})
            };
        });

        if (!result) {
            throw Object.assign(new AuthenticationError('인증 코드가 올바르지 않거나 이미 사용되었습니다.'), { invalidOtp: true });
        }
        logger.auth('로그인 성공', result.user, { ipAddress });

        return result;
    },

    /**
     * @description 관리자 사용자의 로그인 실패 횟수를 증가시킨다.
     * @param {*} id 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async incrementFailedAttempts(id, db = defaultQueryContext) {
        // 단일 테이블 UPDATE의 CASE는 앞에서 증가한 실패 횟수로 평가된다.
        await db.query(`
            UPDATE admin_users
            SET failed_login_attempts = IF(locked_until <= NOW(), 1, failed_login_attempts + 1),
                locked_until = CASE
                    WHEN failed_login_attempts >= COALESCE((
                        SELECT CAST(setting_value AS UNSIGNED) FROM site_settings
                        WHERE setting_key = 'feature.max_login_attempts' AND setting_value REGEXP '^([3-9]|10)$'
                    ), 5) THEN DATE_ADD(NOW(), INTERVAL 30 MINUTE)
                    ELSE NULL
                END
            WHERE id = ? AND (locked_until IS NULL OR locked_until <= NOW())
        `, [id]);
    },

    /**
     * @description 관리자 사용자가 성공적으로 로그인했을 때 후처리를 수행한다.
     * @param {*} id 입력값
     * @param {*} ipAddress 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async handleSuccessfulLogin(id, ipAddress, db = defaultQueryContext) {
        await db.query(`
            UPDATE admin_users
            SET failed_login_attempts = 0,
                locked_until = NULL,
                last_login_at = NOW(),
                last_login_ip = ?
            WHERE id = ?
        `, [ipAddress, id]);
    }
};
export {};
