export function webAddress(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return;
    const value = raw.trim();
    if (!/^https?:\/\//i.test(value) || /[\\\s]/.test(value)) return;
    try {
        const url = new URL(value);
        if (!url.username && !url.password) return value;
    } catch {
        return;
    }
}
