import type { CountResult } from '../../../utils/pagination';

const { buildPaginationMeta } = require('../../../utils/pagination');

type PaginatedResourceOptions<T> = {
    loadItems: () => Promise<T[]> | T[];
    loadTotal: () => Promise<CountResult> | CountResult;
};

const loadPaginatedResource = async <T>({
    loadItems,
    loadTotal
}: PaginatedResourceOptions<T>): Promise<{ items: T[]; total: CountResult }> => {
    const [items, total] = await Promise.all([loadItems(), loadTotal()]);
    return { items, total };
};

module.exports = {
    buildPaginationMeta,
    loadPaginatedResource
};
