const DAY = 86_400;
const KST = 9 * 3600;

// 한국 달력 기준의 [첫날 자정, 마지막 날 다음 자정)을 UNIX 초로 반환한다.
export function koreanDateRange(period: string | number, now = Date.now()): [number, number] | null {
    const local = Math.floor((now / 1000 + KST) / DAY) * DAY;
    const today = local - KST;
    const end = today + DAY;
    if (typeof period === 'number') return [end - period * DAY, end];
    switch (period) {
        case 'today': return [today, end];
        case 'yesterday': return [today - DAY, today];
        case 'week': return [today - 6 * DAY, end];
        case 'month': return [today - (new Date(local * 1000).getUTCDate() - 1) * DAY, end];
        default: return null;
    }
}

export function koreanTimestamp(value: Date | string) {
    const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value)
        ? value.replace(' ', 'T') + 'Z'
        : value;
    const timestamp = new Date(date).getTime();
    return Number.isFinite(timestamp)
        ? new Date(timestamp + KST * 1000).toISOString().slice(0, 19).replace('T', ' ')
        : '';
}
