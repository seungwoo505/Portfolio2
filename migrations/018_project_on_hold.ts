import { escape, type Connection, type RowDataPacket } from 'mysql2/promise';

export async function up(connection: Connection) {
    const [rows] = await connection.query<RowDataPacket[]>("SHOW FULL COLUMNS FROM projects WHERE Field = 'status'");
    const column = rows[0];
    const width = /^varchar\((\d+)\)$/i.exec(column?.Type);
    if (width && Number(width[1]) >= 'on_hold'.length) return;
    if (!column || !/^enum\('[a-z_]+'(?:,'[a-z_]+')*\)$/.test(column.Type) ||
        !/^[a-zA-Z0-9_]+$/.test(column.Collation) || column.Extra) {
        throw new Error('projects.status 열의 형식과 정렬 규칙을 확인해 주세요.');
    }
    if (column.Type.includes("'on_hold'")) return;
    const type = column.Type.slice(0, -1) + ",'on_hold')";
    const nullable = column.Null === 'YES' ? 'NULL' : 'NOT NULL';
    const defaultValue = column.Default == null ? '' : ' DEFAULT ' + escape(column.Default);
    const comment = column.Comment ? ' COMMENT ' + escape(column.Comment) : '';
    await connection.query(`ALTER TABLE projects MODIFY COLUMN status ${type} COLLATE ${column.Collation} ${nullable}${defaultValue}${comment}`);
}
