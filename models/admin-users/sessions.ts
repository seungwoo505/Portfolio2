const {
    createQueryContext,
    defaultQueryContext,
    executeQuery,
    executeQuerySingle,
    executeTransaction,
    logger,
    parseIntegerEnv
} = require('./common');
const { AuthenticationError } = require('../../utils/authentication-error');

// 0 또는 미지정이면 기존 토큰 만료 정책을 그대로 사용한다.
const withinSessionLifetime = `NOT EXISTS (
    SELECT 1 FROM site_settings WHERE setting_key = 'feature.session_timeout'
        AND CAST(setting_value AS UNSIGNED) BETWEEN 5 AND 720
        AND TIMESTAMPDIFF(MINUTE, admin_sessions.created_at, NOW()) >= CAST(setting_value AS UNSIGNED)
)`;

module.exports = {
    /**
     * @description 관리자 로그인 세션을 저장한다.
     * @param {*} session 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async createSession(session, db = defaultQueryContext) {
        const { sessionId, adminId, refreshToken, ipAddress = null, userAgent = null } = session;

        await db.query(`
            INSERT INTO admin_sessions (
                session_id, admin_id, refresh_token_hash, ip_address, user_agent, expires_at
            )
            VALUES (?, ?, ?, ?, ?, ?)
        `, [
            sessionId,
            adminId,
            this.hashToken(refreshToken),
            ipAddress,
            userAgent,
            this.getRefreshTokenExpiresAt()
        ]);
    },

    /**
     * @description 활성 관리자 세션을 조회한다.
     * @param {*} sessionId 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async getActiveSession(sessionId) {
        if (!sessionId) {
            return null;
        }

        return await executeQuerySingle(`
            SELECT *
            FROM admin_sessions
            WHERE session_id = ?
                AND revoked_at IS NULL
                AND expires_at > NOW()
                AND ${withinSessionLifetime}
        `, [sessionId]);
    },

    /**
     * @description 토큰에 연결된 관리자 세션이 활성 상태인지 검증한다.
     * @param {*} sessionId 입력값
     * @param {*} adminId 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async assertActiveSession(sessionId, adminId) {
        const session = await this.getActiveSession(sessionId);

        if (!session || Number(session.admin_id) !== Number(adminId)) {
            throw new AuthenticationError('세션이 만료되었거나 로그아웃되었습니다.');
        }

        return session;
    },

    /**
     * @description 리프레시 토큰과 서버 저장 세션을 함께 검증한다.
     * @param {*} refreshToken 입력값
     * @param {*} decoded 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async verifyRefreshSession(refreshToken, decoded) {
        const session = await this.assertActiveSession(decoded.sid, decoded.id);
        const tokenHash = this.hashToken(refreshToken);

        if (session.refresh_token_hash !== tokenHash) {
            throw new AuthenticationError('Refresh Token 세션이 유효하지 않습니다.');
        }

        await executeQuery(`
            UPDATE admin_sessions
            SET last_used_at = NOW()
            WHERE session_id = ?
        `, [decoded.sid]);

        return session;
    },

    /**
     * @description 리프레시 토큰을 검증한 뒤 새 토큰으로 회전한다.
     * @param {*} refreshToken 입력값
     * @param {*} decoded 입력값
     * @param {*} user 입력값
     * @param {*} ipAddress 입력값
     * @param {() => boolean} isRequestActive 요청이 아직 응답을 받을 수 있는지 확인한다.
     * @returns {Promise<string>} 처리 결과
     */
    async rotateRefreshSession(refreshToken, decoded, user, ipAddress, isRequestActive = () => true) {
        const originalSession = await this.verifyRefreshSession(refreshToken, decoded);

        const newRefreshToken = this.generateRefreshToken(user, ipAddress, decoded.sid);
        const newRefreshTokenHash = this.hashToken(newRefreshToken);

        await executeTransaction(async connection => {
            const db = createQueryContext(connection);
            if (!isRequestActive()) {
                throw new Error('요청이 종료되어 토큰 갱신을 취소했습니다.');
            }

            const result = await db.query(`
                UPDATE admin_sessions
                SET refresh_token_hash = ?,
                    expires_at = ?,
                    last_used_at = NOW()
                WHERE session_id = ?
                    AND admin_id = ?
                    AND refresh_token_hash = ?
                    AND revoked_at IS NULL
                    AND expires_at > NOW()
                    AND ${withinSessionLifetime}
            `, [
                newRefreshTokenHash,
                this.getRefreshTokenExpiresAt(),
                decoded.sid,
                decoded.id,
                this.hashToken(refreshToken)
            ]);

            if (result.affectedRows !== 1) {
                throw new AuthenticationError('Refresh Token 세션이 유효하지 않습니다.');
            }
            // SQL 대기 중 408 또는 연결 종료가 확인되면 교체를 커밋하지 않는다.
            if (!isRequestActive()) {
                throw new Error('요청이 종료되어 토큰 갱신을 취소했습니다.');
            }

            return newRefreshToken;
        });

        // COMMIT 응답 대기 중 요청이 끝났다면 전달하지 못한 교체만 조건부로 되돌린다.
        // 후속 교체나 로그아웃/비밀번호 변경에 의한 폐기는 절대로 덮어쓰지 않는다.
        if (!isRequestActive()) {
            await executeQuery(`
                UPDATE admin_sessions
                SET refresh_token_hash = ?, expires_at = ?
                WHERE session_id = ?
                    AND admin_id = ?
                    AND refresh_token_hash = ?
                    AND revoked_at IS NULL
            `, [
                originalSession.refresh_token_hash,
                originalSession.expires_at,
                decoded.sid,
                decoded.id,
                newRefreshTokenHash
            ]);
            throw new Error('요청이 종료되어 토큰 갱신을 취소했습니다.');
        }

        return newRefreshToken;
    },

    /**
     * @description 관리자 세션을 폐기한다.
     * @param {*} sessionId 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async revokeSession(sessionId) {
        if (!sessionId) {
            return;
        }

        await executeQuery(`
            UPDATE admin_sessions
            SET revoked_at = COALESCE(revoked_at, NOW())
            WHERE session_id = ?
        `, [sessionId]);
    },

    /**
     * @description 관리자 사용자의 활성 세션을 폐기한다.
     * @param {*} adminId 입력값
     * @param {*} exceptSessionId 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async revokeUserSessions(adminId, exceptSessionId = null, db = defaultQueryContext) {
        const params = [adminId];
        let query = `
            UPDATE admin_sessions
            SET revoked_at = COALESCE(revoked_at, NOW())
            WHERE admin_id = ?
                AND revoked_at IS NULL
        `;

        if (exceptSessionId) {
            query += ` AND session_id != ?`;
            params.push(exceptSessionId);
        }

        await db.query(query, params);
    },

    /**
     * @description 만료되었거나 오래 전에 폐기된 관리자 세션을 정리한다.
     * @param {*} revokedRetentionDays 입력값
     * @returns {Promise<number>} 삭제된 세션 수
     */
    async cleanupExpiredSessions(revokedRetentionDays = 7) {
        const safeRetentionDays = parseIntegerEnv(revokedRetentionDays, {
            fallback: 7,
            min: 0,
            clamp: false
        });
        const revokedBefore = new Date(Date.now() - safeRetentionDays * 24 * 60 * 60 * 1000);

        const result = await executeQuery(`
            DELETE FROM admin_sessions
            WHERE expires_at < NOW()
                OR (revoked_at IS NOT NULL AND revoked_at < ?)
        `, [revokedBefore]);

        return result.affectedRows || 0;
    },

    /**
     * @description 관리자 사용자 모델에서 로그아웃을 처리한다.
     * @param {*} token 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async logout(token) {
        try {
            const decoded = this.verifyToken(token);
            const user = await this.getById(decoded.id);

            await this.revokeSession(decoded.sid);

            if (user) {
                logger.auth('로그아웃 성공', { username: user.username }, {
                    userId: user.id,
                    logoutTime: new Date().toISOString()
                });
            }
        } catch (error) {
            logger.auth('로그아웃 (토큰 무효)', null, {
                error: error.message,
                logoutTime: new Date().toISOString()
            });
        }
    }
};
export {};
