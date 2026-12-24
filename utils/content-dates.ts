// 기존 published_at은 한국 현지 시각을 담는 DATETIME이다. 생성·수정 TIMESTAMP는 UTC로 읽는다.
const publicationOffsetHours = 9;
const publicationOffset = `+${String(publicationOffsetHours).padStart(2, '0')}:00`;

export function currentPublicationTime() {
    const local = new Date(Date.now() + publicationOffsetHours * 3_600_000);
    return local.toISOString().slice(0, 19).replace('T', ' ');
}

export function publicContentDates(row: Record<string, unknown>) {
    const item = { ...row };
    for (const key of ['created_at', 'updated_at', 'published_at', 'read_at']) {
        const value = item[key];
        if (typeof value !== 'string') continue;
        const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/.exec(value);
        if (match) item[key] = `${match[1]}T${match[2]}${key === 'published_at' ? publicationOffset : 'Z'}`;
    }
    return item;
}
