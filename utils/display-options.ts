const ranges = {
    homeLength: [140, 30, 500], blogLength: [180, 30, 500], projectLength: [160, 30, 500],
    rssLength: [240, 30, 500], seoLength: [160, 30, 500], ogTitleLength: [18, 1, 40],
    tocMinLength: [1200, 0, 100000], tocMinHeadings: [3, 1, 50],
    wordsPerMinute: [200, 1, 2000], minReadingTime: [1, 1, 30], commentsPerPage: [20, 1, 50]
} as const;

type NumericOption = keyof typeof ranges;

export function displayNumber(options: unknown, key: NumericOption): number {
    const value = options && typeof options === 'object' ? options[key] : undefined;
    const [fallback, min, max] = ranges[key];
    return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export function validDisplayOption(key: string, value: unknown) {
    if (Object.hasOwn(ranges, key)) return displayNumber({ [key]: value }, key as NumericOption) === value;
    if (['showDate', 'showViews', 'showReadingTime', 'showToc'].includes(key)) return typeof value === 'boolean';
    if (typeof value !== 'string') return false;
    if (key === 'blogSort') return ['published_at', 'created_at', 'title', 'view_count'].includes(value);
    if (key === 'projectSort') return ['created_at', 'title', 'view_count', 'display_order'].includes(value);
    if (key === 'ogLayout') return ['left', 'center', 'right'].includes(value);
    const color = /^#[0-9a-f]{6}$/i.test(value);
    if (['ogBackground', 'ogForeground', 'ogAccent'].includes(key)) return color;
    return ['completedColor', 'ongoingColor', 'plannedColor', 'pausedColor', 'operatingColor'].includes(key) &&
        (value === '' || color);
}
