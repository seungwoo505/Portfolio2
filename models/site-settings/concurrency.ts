import { createHash } from 'node:crypto';

export function revision(row?: { setting_value: string | null; setting_type: string; is_public: number | boolean } | null) {
    if (!row) return null;
    return createHash('sha256').update(JSON.stringify([row.setting_value, row.setting_type, Boolean(row.is_public)])).digest('hex');
}

export function conflict() {
    throw Object.assign(new Error('다른 곳에서 같은 설정을 변경했습니다. 입력한 내용을 복사한 뒤 새로고침하고 다시 저장해 주세요.'),
        { code: 'SETTING_CONFLICT' });
}

type Copy = Record<string, string>;

// 행 잠금 후 읽은 최신 값에 이 탭에서 바꾼 필드만 반영한다. 키 제거는 기본값으로 복귀하는 작업이다.
export function mergeCopy(current: Copy, base: Copy, next: Copy) {
    const result = { ...current };
    for (const field of new Set([...Object.keys(base), ...Object.keys(next)])) {
        if (base[field] === next[field]) continue;
        if (current[field] !== base[field] && current[field] !== next[field]) conflict();
        if (Object.hasOwn(next, field)) result[field] = next[field];
        else delete result[field];
    }
    return result;
}
