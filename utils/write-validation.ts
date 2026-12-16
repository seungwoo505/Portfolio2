const { toBooleanOrNull } = require('./filter-values');

type Payload = Record<string, unknown>;

// VARCHAR는 문자 수, TEXT는 UTF-8로 저장한 바이트 수를 제한한다.
export function validateTextFields(body: Payload, limits: Record<string, number | 'text' | 'longtext'>): string | null {
    for (const [field, limit] of Object.entries(limits)) {
        const value = body[field];
        if (value == null) continue;
        if (typeof value !== 'string') return `${field} 값을 문자열로 입력해 주세요.`;
        if (limit === 'text' && Buffer.byteLength(value) > 65535) {
            return `${field} 값은 UTF-8 기준 65,535바이트 이내로 입력해 주세요.`;
        }
        if (typeof limit === 'number' && value.length > limit && [...value].length > limit) {
            return `${field} 값은 ${limit}자 이내로 입력해 주세요.`;
        }
    }
    return null;
}

export function parseFlag(value: unknown): boolean | null {
    return typeof value === 'object' ? null : toBooleanOrNull(value);
}

export function normalizeFlags(body: Payload, fields: string[]): string | null {
    for (const key of fields) {
        if (!Object.hasOwn(body, key)) continue;
        const flag = parseFlag(body[key]);
        if (flag === null) return `${key} 값은 boolean이어야 합니다.`;
        body[key] = flag;
    }
    return null;
}

export function normalizeDisplayOrder(body: Payload): string | null {
    if (!Object.hasOwn(body, 'display_order')) return null;
    const raw = body.display_order;
    const order = typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : raw;
    if (typeof order !== 'number' || !Number.isInteger(order) || order < 0 || order > 2147483647) {
        return '표시 순서는 0부터 2147483647 사이의 정수로 입력해 주세요.';
    }
    body.display_order = order;
    return null;
}

export function isCalendarDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}
