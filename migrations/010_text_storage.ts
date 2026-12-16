import type { Connection, RowDataPacket } from 'mysql2/promise';
import { escape, escapeId } from 'mysql2';

// 문자열을 입력하거나 검색하는 열만 변환한다. 전체 테이블 변환은 TEXT 자료형까지 바꿀 수 있다.
const fields = {
    contact_messages: ['name', 'email', 'subject', 'message', 'user_agent'],
    blog_posts: ['title', 'slug', 'content', 'content_json', 'content_html', 'content_text', 'excerpt', 'featured_image', 'meta_title', 'meta_description', 'meta_keywords'],
    projects: ['title', 'slug', 'description', 'short_description', 'detailed_description', 'content', 'content_json', 'content_html', 'content_text', 'thumbnail_image', 'featured_image', 'demo_url', 'github_url', 'technologies', 'excerpt', 'meta_description', 'meta_keywords'],
    tags: ['name', 'slug', 'description', 'color'],
    personal_info: ['name', 'full_name', 'title', 'bio', 'about', 'email', 'phone', 'location', 'avatar_url', 'resume_url', 'github_url', 'linkedin_url', 'twitter_url', 'instagram_url'],
    experiences: ['title', 'company_or_institution', 'location', 'description'],
    interests: ['title', 'description', 'icon'],
    skills: ['name', 'icon', 'color'],
    skill_categories: ['name', 'description'],
    social_links: ['platform', 'url', 'icon'],
    site_settings: ['description'],
    admin_activity_logs: ['details', 'user_agent']
};

const minimumWidths: Record<string, number> = {
    'contact_messages.name': 120,
    'contact_messages.email': 255,
    'contact_messages.subject': 255,
    'tags.slug': 120,
    'blog_posts.title': 300,
    'blog_posts.meta_title': 300,
    'projects.featured_image': 3000,
    'personal_info.name': 150
};

const requireDistinct = async (connection: Connection, table: string, field: string) => {
    const column = escapeId(field);
    const [conflicts] = await connection.execute<RowDataPacket[]>(`
        SELECT 1 FROM ${escapeId(table)} WHERE ${column} IS NOT NULL
        GROUP BY CONVERT(${column} USING utf8mb4) COLLATE utf8mb4_unicode_ci
        HAVING COUNT(*) > 1 LIMIT 1
    `);
    if (conflicts.length) throw new Error(`${table}.${field} 정렬 규칙 변경 시 중복되는 값을 먼저 확인하세요.`);
};

const hasUniqueTagName = async (connection: Connection) => {
    const [rows] = await connection.execute<RowDataPacket[]>(`
        SELECT INDEX_NAME FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tags' AND NON_UNIQUE = 0
        GROUP BY INDEX_NAME
        HAVING COUNT(*) = 1 AND MAX(COLUMN_NAME) = 'name' AND MAX(SUB_PART) IS NULL
    `);
    return rows.length > 0;
};

async function up(connection: Connection) {
    const [columns] = await connection.execute<RowDataPacket[]>(`
        SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name, COLUMN_TYPE AS column_type,
               CHARACTER_SET_NAME AS character_set_name, IS_NULLABLE AS is_nullable,
               COLUMN_DEFAULT AS column_default, COLUMN_COMMENT AS column_comment, EXTRA AS extra
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND CHARACTER_SET_NAME IS NOT NULL
    `);
    const statements: string[] = [];
    for (const [table, names] of Object.entries(fields)) {
        const changes: string[] = [];
        for (const name of names) {
            const row = columns.find(c => c.table_name === table && c.column_name === name);
            if (!row) continue;
            const key = table + '.' + name;
            const width = Number(/^varchar\((\d+)\)$/i.exec(row.column_type)?.[1]);
            const minimum = minimumWidths[key];
            const convert = row.character_set_name !== 'utf8mb4';
            const widen = minimum && width < minimum;
            const optionalProfile = (key === 'personal_info.name' || key === 'personal_info.title')
                && row.is_nullable === 'NO';
            const unique = key === 'tags.name' && !await hasUniqueTagName(connection);
            if (unique || (convert && (name === 'slug' || key === 'tags.name'))) {
                await requireDistinct(connection, table, name);
            }
            if (convert || widen || optionalProfile) {
                if ((!width && !/^(?:medium|long)?text$/i.test(row.column_type)) || row.extra
                    || (row.column_default != null && row.column_default !== 'NULL')) {
                    throw new Error(`${key}의 자료형 또는 기본값을 확인하세요.`);
                }
                const type = widen ? `varchar(${minimum})` : row.column_type;
                const nullable = row.is_nullable === 'YES' || optionalProfile ? 'NULL' : 'NOT NULL';
                const comment = row.column_comment ? ' COMMENT ' + escape(row.column_comment) : '';
                changes.push(`MODIFY COLUMN ${escapeId(name)} ${type} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci ${nullable}${comment}`);
            }
            if (unique) changes.push('ADD UNIQUE INDEX uq_tags_name (name)');
        }

        if (changes.length) statements.push(`ALTER TABLE ${escapeId(table)} ${changes.join(', ')}`);
    }

    // DDL은 암시적으로 커밋되므로 모든 테이블의 사전 검사가 끝난 뒤 실행한다.
    for (const statement of statements) await connection.execute(statement);
}

module.exports = { up };
