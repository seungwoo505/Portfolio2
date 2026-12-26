type Query = (sql: string, params: unknown[]) => Promise<Record<string, any>[]>;
type Page = { status: string; sort: string; order: string; limit: number; offset: number; projection?: string };

// MariaDB의 기본 문자열 순서와 브라우저의 한국어 제목 정렬은 다르다.
// 제목순일 때만 식별자와 제목을 정렬한 뒤 해당 페이지의 본문과 관계를 읽는다.
export async function readPage(
    query: Query, columns: string, from: string, params: unknown[], order: string,
    filters: Page, alias: 'bp' | 'p'
) {
    const { limit, offset } = filters;
    if ((filters.projection === 'cards' || filters.projection === 'body') && filters.sort === 'title') {
        const titles = await query(`SELECT ${alias}.id, ${alias}.title ${from} ${order}`, params);
        const collator = new Intl.Collator('ko');
        const direction = filters.order === 'desc' ? -1 : 1;
        const page = titles.sort((a, b) => direction * collator.compare(a.title, b.title)).slice(offset, offset + limit);
        if (!page.length) return [];
        const ids = page.map(row => row.id);
        const rows = await query(`SELECT ${columns} ${from} AND ${alias}.id IN (${ids.map(() => '?').join(',')})`, [...params, ...ids]);
        return rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    }
    // 앞쪽에서는 조인 비용이 더 크다. 날짜 인덱스로 건너뛸 수 있는 공개 목록에만 적용한다.
    const blog = alias === 'bp';
    const newest = filters.sort === (blog ? 'published_at' : 'created_at') && filters.order === 'desc';
    if (filters.projection === 'cards' && filters.status === 'published' && !params.length
        && newest && offset >= (blog ? 3000 : 1000)) {
        const table = blog ? 'blog_posts' : 'projects';
        return query(`SELECT ${columns}
            FROM (SELECT ${alias}.id ${from} ${order} LIMIT ? OFFSET ?) AS page_ids
            JOIN ${table} ${alias} ON ${alias}.id = page_ids.id
            ${order}`, [limit, offset]);
    }
    return query(`SELECT ${columns} ${from} ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
}
