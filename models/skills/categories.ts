const { executeQuery, executeQuerySingle } = require('./common');
const { withSkillWriteLock } = require('./write-lock');

module.exports = {
    /**
     * @description 스킬 모델의 카테고리를 조회한다.
     * @returns {Promise<any>} 처리 결과
     */
    async getCategories() {
        return await executeQuery(`
            SELECT sc.*, COUNT(s.id) as skill_count
            FROM skill_categories sc
            LEFT JOIN skills s ON sc.id = s.category_id
            GROUP BY sc.id
            ORDER BY sc.display_order ASC, sc.id ASC
        `);
    },

    /**
     * @description 스킬 모델에 카테고리를 생성한다.
     * @param {*} data 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async createCategory(data) {
        const category = typeof data === 'string' ? { name: data } : data;
        const { name, description = null, display_order } = category;
        const finalDisplayOrder = display_order ?? (
            await executeQuerySingle('SELECT COALESCE(MAX(display_order), 0) + 1 AS next_order FROM skill_categories')
        ).next_order;
        const query = `
            INSERT INTO skill_categories (name, description, display_order)
            VALUES (?, ?, ?)
        `;
        const result = await executeQuery(query, [name, description, finalDisplayOrder]);
        return result.insertId;
    },

    async updateCategory(id: number, { name, display_order }: { name?: string; display_order?: number }) {
        return withSkillWriteLock(async connection => {
            const [rows] = await connection.execute('SELECT id FROM skill_categories ORDER BY display_order, id FOR UPDATE');
            const index = rows.findIndex(row => row.id === id);
            if (index < 0) return false;
            if (display_order !== undefined) {
                if (display_order > rows.length) throw Object.assign(new Error('분류 수가 변경됐습니다.'), { code: 'CATEGORY_ORDER' });
                rows.splice(display_order - 1, 0, ...rows.splice(index, 1));
                for (const [i, row] of rows.entries()) {
                    await connection.execute('UPDATE skill_categories SET display_order = ? WHERE id = ?', [i + 1, row.id]);
                }
            }
            if (name !== undefined) await connection.execute('UPDATE skill_categories SET name = ? WHERE id = ?', [name, id]);
            return true;
        }, { transactional: true });
    },

    async getCategoryByName(name) {
        return await executeQuerySingle(`
            SELECT * FROM skill_categories WHERE name = ?
        `, [name]);
    },

    async getCategoryById(id) {
        return await executeQuerySingle(`
            SELECT * FROM skill_categories WHERE id = ?
        `, [id]);
    },

    /**
     * @description 스킬 모델의 카테고리를 삭제한다.
     * @param {*} id 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async deleteCategory(id) {
        return await withSkillWriteLock(async (connection) => {
            const [categories] = await connection.execute('SELECT id FROM skill_categories WHERE id = ?', [id]);
            if (!categories[0]) return false;
            const [skills] = await connection.execute('SELECT id, name FROM skills WHERE category_id = ?', [id]);
            if (skills.length > 0) {
                throw Object.assign(new Error('이 카테고리를 사용하는 기술 스택이 있어서 삭제할 수 없습니다.'), {
                    code: 'SKILL_CATEGORY_IN_USE', categoryId: id, skills
                });
            }
            await connection.execute('DELETE FROM skill_categories WHERE id = ?', [id]);
            return true;
        });
    }
};
export {};
