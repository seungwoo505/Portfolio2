import type { ResultSetHeader } from 'mysql2';
import type { ContributionShowcase } from '../utils/contribution-showcase';

const { executeConnectionQuery, executeConnectionQuerySingle, executeQuery, executeTransaction } = require('./db-utils');
const SiteSettings = require('./site-settings');
const { createQueryContext } = require('./site-settings/common');
const { DEFAULT_FEATURED, SHOWCASE_KEY, readShowcase } = require('../utils/contribution-showcase');

const fields = ['repository', 'title', 'description', 'pr_url', 'status'] as const;
type ContributionData = Record<typeof fields[number], string>;
const columns = ['id', ...fields].join(', ');

const getAll = () => executeQuery(`SELECT ${columns} FROM open_source_contributions ORDER BY id DESC`);

async function getShowcase(): Promise<ContributionShowcase | null> {
    const stored = await SiteSettings.getValue(SHOWCASE_KEY);
    if (stored === null) return null;
    const { data } = readShowcase(stored);
    return data ?? { featured_ids: [], pulls_url: '', project_name: '' };
}

const placeholders = (ids: number[]) => ids.map(() => '?').join(', ');

async function getFeatured(ids?: number[]) {
    if (!ids) return executeQuery(`SELECT ${columns} FROM open_source_contributions ORDER BY id DESC LIMIT ${DEFAULT_FEATURED}`);
    if (!ids.length) return [];
    const rows = await executeQuery(
        `SELECT ${columns} FROM open_source_contributions WHERE id IN (${placeholders(ids)})`, ids
    );
    return rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
}

async function saveShowcase(showcase: ContributionShowcase) {
    return executeTransaction(async connection => {
        const ids = showcase.featured_ids;
        if (ids.length) {
            const rows = await executeConnectionQuery(connection,
                `SELECT id FROM open_source_contributions WHERE id IN (${placeholders(ids)}) FOR UPDATE`, ids
            );
            if (rows.length !== ids.length) return false;
        }
        await SiteSettings.set(SHOWCASE_KEY, showcase, 'json', false, '홈 오픈소스 기여 설정', createQueryContext(connection));
        return true;
    });
}

const create = async (data: ContributionData) => {
    const result: ResultSetHeader = await executeQuery(
        `INSERT INTO open_source_contributions (${fields.join(', ')}) VALUES (?, ?, ?, ?, ?)`,
        fields.map(field => data[field])
    );
    return { id: result.insertId, ...data };
};

const update = async (id: number, data: Partial<ContributionData>) => {
    const changes = fields.filter(field => Object.hasOwn(data, field));
    return executeTransaction(async connection => {
        await executeConnectionQuery(connection,
            `UPDATE open_source_contributions SET ${changes.map(field => `${field} = ?`).join(', ')} WHERE id = ?`,
            [...changes.map(field => data[field]), id]
        );
        return executeConnectionQuerySingle(connection,
            `SELECT ${columns} FROM open_source_contributions WHERE id = ?`, [id]
        );
    });
};

const remove = async (id: number) => {
    const result: ResultSetHeader = await executeQuery('DELETE FROM open_source_contributions WHERE id = ?', [id]);
    return result.affectedRows > 0;
};

module.exports = { getAll, getShowcase, getFeatured, saveShowcase, create, update, remove };
