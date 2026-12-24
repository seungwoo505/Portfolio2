// 태그 이름은 쉼표를 포함할 수 있으므로 문자열 집계 없이 관계 행을 읽는다.
// 목록 전체에 한 번 조회하여 GROUP_CONCAT 길이 제한과 항목별 추가 조회를 피한다.
const withContentTags = async (items, contentType, query, includeDetails = false) => {
    if (items.length === 0) return [];

    const ids = [...new Set(items.map(item => item.id))];
    const placeholders = ids.map(() => '?').join(',');
    const rows = await query(`
        SELECT DISTINCT tu.content_id, t.name${includeDetails ? ', t.id, t.slug' : ''}
        FROM tag_usage tu
        INNER JOIN tags t ON t.id = tu.tag_id
        WHERE tu.content_type = ? AND tu.content_id IN (${placeholders})
        ORDER BY t.name ASC
    `, [contentType, ...ids]);
    const tagsById = new Map();
    for (const { content_id, id, name, slug } of rows) {
        if (!tagsById.has(content_id)) tagsById.set(content_id, []);
        tagsById.get(content_id).push({ id, name, slug });
    }

    return items.map(item => {
        const details = tagsById.get(item.id) || [];
        return {
            ...item,
            tags: [...new Set(details.map(tag => tag.name))],
            ...(includeDetails && { tag_details: details })
        };
    });
};

module.exports = { withContentTags };
export {};
