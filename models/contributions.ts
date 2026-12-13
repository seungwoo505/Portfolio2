import type { ResultSetHeader } from 'mysql2';

const { executeConnectionQuery, executeConnectionQuerySingle, executeQuery, executeTransaction } = require('./db-utils');

const fields = ['repository', 'title', 'description', 'pr_url', 'status'] as const;
type ContributionData = Record<typeof fields[number], string>;
const columns = ['id', ...fields].join(', ');

const getAll = () => executeQuery(`SELECT ${columns} FROM open_source_contributions ORDER BY id DESC`);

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

module.exports = { getAll, create, update, remove };
