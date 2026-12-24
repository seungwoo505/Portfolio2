import { koreanDateRange } from '../../utils/korea-time';
import { matchColumns } from '../../utils/sql-search';

const { executeQuery, executeQuerySingle } = require('../db-utils');
const { clampInteger } = require('../../utils/pagination');

const buildFilterWhere = (filters: Record<string, any> = {}) => {
    const {
        search = '',
        user = 'all',
        action = 'all',
        resource_type = 'all',
        date_filter = 'all'
    } = filters;
    const where = [];
    const values = [];

    if (search) {
        const { condition, params } = matchColumns([
            'u.username', 'l.action', 'l.resource_type', 'l.details'
        ], search);
        where.push(condition);
        values.push(...params);
    }

    if (user !== 'all') {
        where.push('u.username = ?');
        values.push(user);
    }

    if (action !== 'all') {
        where.push('l.action = ?');
        values.push(action);
    }

    if (resource_type !== 'all') {
        where.push('l.resource_type = ?');
        values.push(resource_type);
    }

    const range = koreanDateRange(date_filter, filters.now);
    if (range) {
        where.push('l.created_at >= FROM_UNIXTIME(?) AND l.created_at < FROM_UNIXTIME(?)');
        values.push(...range);
    }

    return {
        whereClause: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
        values
    };
};

const selectColumns = `
    l.id,
    l.admin_id as user_id,
    u.username,
    l.action,
    l.resource_type,
    l.resource_id,
    NULL as resource_name,
    l.details,
    l.ip_address,
    l.user_agent,
    l.created_at
`;

const parseLimit = (limit, fallback = 50) => (
    clampInteger(limit, { min: 1, max: 10000, fallback })
);

module.exports = {
    buildFilterWhere,
    clampInteger,
    executeQuery,
    executeQuerySingle,
    parseLimit,
    selectColumns
};
export {};
