import type { Connection, RowDataPacket } from 'mysql2/promise';
import { escapeId } from 'mysql2';

// DATETIME은 한국 시각, TIMESTAMP는 실제 시점을 사용한다. 둘을 초 단위로 비교한다.
const sortTime = "COALESCE(TIMESTAMPDIFF(SECOND, '1970-01-01 09:00:00', published_at), UNIX_TIMESTAMP(created_at))";
const required = {
    blog_posts: {
        idx_blog_posts_public: ['is_published', 'is_featured', 'published_at'],
        idx_blog_posts_date: ['is_published', 'public_sort_time', 'is_featured']
    },
    projects: {
        idx_projects_featured_created: ['is_published', 'is_featured', 'created_at'],
        idx_projects_date: ['is_published', 'created_at', 'is_featured']
    },
    admin_activity_logs: {
        idx_admin_activity_logs_action_created: ['action', 'created_at'],
        idx_admin_activity_logs_resource_created: ['resource_type', 'created_at']
    }
};

export async function up(connection: Connection) {
    const [columns] = await connection.execute<RowDataPacket[]>(`
        SELECT EXTRA AS extra, GENERATION_EXPRESSION AS expression
        FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'blog_posts' AND COLUMN_NAME = 'public_sort_time'
    `);
    const normalize = (value: string) => value.toLowerCase().replace(/[\s\x60]/g, '');
    if (columns.length && (!/VIRTUAL GENERATED.*INVISIBLE/i.test(columns[0].extra) ||
        normalize(columns[0].expression || '') !== normalize(sortTime))) {
        throw new Error('기존 blog_posts.public_sort_time의 정의가 예상과 다릅니다.');
    }

    const [indexes] = await connection.execute<RowDataPacket[]>(`
        SELECT TABLE_NAME AS tbl, INDEX_NAME AS idx, NON_UNIQUE AS non_unique,
               GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('blog_posts', 'projects', 'admin_activity_logs')
          AND INDEX_TYPE = 'BTREE' AND IGNORED = 'NO'
        GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE
        HAVING COUNT(SUB_PART) = 0 AND MIN(COLLATION) = 'A' AND MAX(COLLATION) = 'A'
    `);
    const statements: string[] = [];
    if (!columns.length) {
        statements.push(`ALTER TABLE ${escapeId('blog_posts')} ADD COLUMN public_sort_time BIGINT GENERATED ALWAYS AS (${sortTime}) VIRTUAL INVISIBLE`);
    }
    for (const [table, desired] of Object.entries(required)) {
        const current = indexes.filter(index => index.tbl === table);
        const changes: string[] = [];
        for (const [name, fields] of Object.entries(desired)) {
            // InnoDB 보조 인덱스의 마지막에는 기본 키 id가 포함된다.
            const columns = fields.join(',');
            if (current.some(index => index.cols === columns || index.cols === columns + ',id')) continue;
            if (current.some(index => index.idx === name)) throw new Error(`${table}.${name}의 열 순서를 확인하세요.`);
            changes.push(`ADD INDEX ${escapeId(name)} (${fields.map(field => escapeId(field)).join(', ')})`);
        }
        const slugKeys = current.filter(index => index.cols === 'slug');
        if (slugKeys.some(index => Number(index.non_unique) === 0) &&
            slugKeys.some(index => index.idx === 'idx_slug' && Number(index.non_unique) === 1)) {
            changes.push('DROP INDEX idx_slug');
        }
        if (changes.length) statements.push(`ALTER TABLE ${escapeId(table)} ${changes.join(', ')}`);
    }
    for (const sql of statements) await connection.execute(sql);
}
