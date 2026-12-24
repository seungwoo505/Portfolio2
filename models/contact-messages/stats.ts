import { koreanDateRange } from '../../utils/korea-time';

const { executeQuerySingle } = require('../db-utils');

const getStats = async () => {
    const now = Date.now();
    return await executeQuerySingle(`
        SELECT
            COUNT(*) as total,
            COUNT(CASE WHEN is_read = FALSE OR is_read IS NULL THEN 1 END) as unread,
            COUNT(CASE WHEN is_replied = FALSE THEN 1 END) as unreplied,
            COUNT(CASE WHEN created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?) THEN 1 END) as today,
            COUNT(CASE WHEN created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?) THEN 1 END) as this_week,
            COUNT(CASE WHEN created_at >= FROM_UNIXTIME(?) AND created_at < FROM_UNIXTIME(?) THEN 1 END) as this_month
        FROM contact_messages
    `, [...koreanDateRange('today', now), ...koreanDateRange('week', now), ...koreanDateRange('month', now)]);
};

module.exports = {
    getStats
};
export {};
