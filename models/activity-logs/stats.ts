import { koreanDateRange } from '../../utils/korea-time';

const {
    buildFilterWhere,
    clampInteger,
    executeQuery,
    executeQuerySingle
} = require('./common');

module.exports = {
    async countWithFilters(filters = {}) {
        const { whereClause, values } = buildFilterWhere(filters);
        const result = await executeQuerySingle(`
            SELECT COUNT(*) as total
            FROM admin_activity_logs l
            LEFT JOIN admin_users u ON l.admin_id = u.id
            ${whereClause}
        `, values);

        return result?.total || 0;
    },

    async getFilterOptions() {
        const [users, actions, resources] = await Promise.all([
            executeQuery(`SELECT DISTINCT u.username FROM admin_activity_logs l
                INNER JOIN admin_users u ON l.admin_id = u.id ORDER BY u.username`),
            executeQuery('SELECT DISTINCT action FROM admin_activity_logs ORDER BY action'),
            executeQuery('SELECT DISTINCT resource_type FROM admin_activity_logs WHERE resource_type IS NOT NULL ORDER BY resource_type')
        ]);
        return {
            users: users.map(row => row.username),
            actions: actions.map(row => row.action),
            resources: resources.map(row => row.resource_type)
        };
    },

    async getStats(days = null) {
        const now = Date.now();
        const today = koreanDateRange('today', now);
        if (days !== null && days !== undefined) {
            const periodDays = clampInteger(days, { min: 1, max: 3650, fallback: 30 });
            return await executeQuerySingle(`
                SELECT
                    COUNT(*) as total_activities,
                    COUNT(DISTINCT admin_id) as active_admins,
                    COUNT(DISTINCT DATE(DATE_ADD(created_at, INTERVAL 9 HOUR))) as active_days,
                    COUNT(CASE WHEN action LIKE '%create%' THEN 1 END) as creates,
                    COUNT(CASE WHEN action LIKE '%update%' THEN 1 END) as updates,
                    COUNT(CASE WHEN action LIKE '%delete%' THEN 1 END) as deletes,
                    COUNT(CASE WHEN created_at >= FROM_UNIXTIME(?) THEN 1 END) as today,
                    COUNT(CASE WHEN created_at >= FROM_UNIXTIME(?) THEN 1 END) as this_week
                FROM admin_activity_logs
                WHERE created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?)
            `, [today[0], koreanDateRange('week', now)[0], ...koreanDateRange(periodDays, now)]);
        }

        const stats = await executeQuerySingle(`
            SELECT
                COUNT(*) as total,
                COUNT(CASE WHEN created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?) THEN 1 END) as today,
                COUNT(DISTINCT admin_id) as uniqueUsers,
                COUNT(DISTINCT resource_type) as uniqueResources
            FROM admin_activity_logs
        `, today);

        return stats || {
            total: 0,
            today: 0,
            uniqueUsers: 0,
            uniqueResources: 0
        };
    },

    async getActivityStats(days = 30) {
        const periodDays = clampInteger(days, { min: 1, max: 3650, fallback: 30 });

        return await executeQuery(`
            SELECT
                action,
                COUNT(*) as count,
                COUNT(DISTINCT admin_id) as unique_admins
            FROM admin_activity_logs
            WHERE created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?)
            GROUP BY action
            ORDER BY count DESC
        `, koreanDateRange(periodDays));
    },

    async getResourceStats(days = 30) {
        const periodDays = clampInteger(days, { min: 1, max: 3650, fallback: 30 });

        return await executeQuery(`
            SELECT
                resource_type,
                COUNT(*) as count,
                COUNT(DISTINCT resource_id) as unique_resources,
                COUNT(DISTINCT admin_id) as unique_admins
            FROM admin_activity_logs
            WHERE created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?) AND resource_type IS NOT NULL
            GROUP BY resource_type
            ORDER BY count DESC
        `, koreanDateRange(periodDays));
    },

    async getDailyStats(days = 30) {
        const periodDays = clampInteger(days, { min: 1, max: 3650, fallback: 30 });

        return await executeQuery(`
            SELECT
                DATE(DATE_ADD(created_at, INTERVAL 9 HOUR)) as date,
                COUNT(*) as activities,
                COUNT(DISTINCT admin_id) as active_admins
            FROM admin_activity_logs
            WHERE created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?)
            GROUP BY DATE(DATE_ADD(created_at, INTERVAL 9 HOUR))
            ORDER BY date DESC
        `, koreanDateRange(periodDays));
    }
};
export {};
