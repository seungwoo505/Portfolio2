import { publicEndpoints } from '../deployment';
import { imageError } from './image';

export const { site: mediaOrigin, mediaOrigins } = publicEndpoints();
export const mediaPrefix = '/api/media/';
export const mediaPrefixes = [...mediaOrigins.map(origin => origin + mediaPrefix), mediaPrefix];
export const imageSettings = ['site_logo', 'favicon', 'og_image', 'avatar_url', 'personal_avatar_url', 'intro_avatar_url', 'hero_image_light', 'hero_image_dark'];
export const filenamePattern = /^[a-f0-9]{64}(?:-p)?\.(?:jpg|png|gif|webp)$/;
export const mediaUrl = (file: string) => mediaOrigin + mediaPrefix + file;

export function mediaFilename(value: string) {
    const prefix = mediaPrefixes.find(base => value.startsWith(base));
    const file = prefix && value.slice(prefix.length);
    return file && filenamePattern.test(file) ? file : undefined;
}

// 긴 서명 URL은 다운로드 입력에만 허용한다. DB에 그대로 남는 경로에는 기존 열의 한도를 지킨다.
export function imageInputLimit(value: unknown, limit: number) {
    if (typeof value === 'string' && /^(?:https:)?\/\//i.test(value.trim())) {
        try {
            if (!mediaOrigins.includes(new URL(value, mediaOrigin).origin)) return 4096;
        } catch {
            return limit;
        }
    }
    return limit;
}

type Kind = 'project' | 'blog' | 'profile' | 'settings';
type Change = { start: number, end: number, text: string };
type Replace = (url: string) => string;

function srcsetImages(value: string, replace: Replace) {
    const changes: Change[] = [];
    const space = /[\t\n\f\r ]/;
    let i = 0;
    while (i < value.length) {
        while (i < value.length && (space.test(value[i]) || value[i] === ',')) i++;
        if (i === value.length) break;
        const start = i;
        // 주소 안에도 쉼표가 올 수 있다. 공백 앞의 끝 쉼표나 크기 지정자 다음 쉼표만 구분자다.
        while (i < value.length && !space.test(value[i])) i++;
        let end = i;
        while (value[end - 1] === ',') end--;
        const url = value.slice(start, end);
        const text = replace(url);
        if (text !== url) changes.push({ start, end, text });
        if (end !== i) continue;
        let inParens = false;
        while (i < value.length) {
            const char = value[i++];
            if (char === ',' && !inParens) break;
            if (char === '(' || char === ')') inParens = char === '(';
        }
    }
    return applyChanges(value, changes);
}

function htmlImages(source: string, replace: Replace) {
    if (!/<(?:img|source)[\s/>]/i.test(source)) return source;
    const { parseFragment } = require('parse5');
    const changes: Change[] = [];
    const pending = [parseFragment(source, { sourceCodeLocationInfo: true })];
    while (pending.length) {
        const node = pending.pop();
        if (['code', 'pre', 'script', 'style', 'template'].includes(node.tagName)) continue;
        if (node.childNodes) pending.push(...node.childNodes);
        if (node.tagName !== 'img' && !(node.tagName === 'source' && node.parentNode?.tagName === 'picture')) continue;
        for (const { name, value } of node.attrs) {
            if (name !== 'src' && name !== 'srcset' && !(node.tagName === 'img' && name === 'data-url')) continue;
            const loc = node.sourceCodeLocation?.attrs?.[name];
            if (!loc) continue;
            const next = name === 'srcset' ? srcsetImages(value, replace) : replace(value);
            if (next === value) continue;
            const attr = source.slice(loc.startOffset, loc.endOffset);
            const prefix = attr.match(/^[^=]+=\s*["']?/)?.[0];
            if (!prefix) throw imageError('본문 이미지 속성을 확인해 주세요.');
            const quoted = /["']$/.test(prefix);
            changes.push({ start: loc.startOffset + prefix.length, end: loc.endOffset - Number(quoted),
                text: next.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;') });
        }
    }
    return applyChanges(source, changes);
}

function applyChanges(value: string, changes: Change[]) {
    if (!changes.length) return value;
    const parts = [];
    let from = 0;
    for (const { start, end, text } of changes.sort((a, b) => a.start - b.start)) {
        parts.push(value.slice(from, start), text);
        from = end;
    }
    parts.push(value.slice(from));
    return parts.join('');
}

function markdownImages(source: string, replace: Replace) {
    if (!source.includes('![') && !/<(?:img|picture)[\s/>]/i.test(source)) return source;
    const { fromMarkdown } = require('mdast-util-from-markdown');
    const pending = [fromMarkdown(source)];
    const definitions = new Map();
    const links = new Set<string>();
    const rewritten = new Set<string>();
    const images = [];
    while (pending.length) {
        const node = pending.pop();
        if (node.type === 'definition') definitions.set(node.identifier, node);
        else if (node.type === 'linkReference') links.add(node.identifier);
        else if (['image', 'imageReference', 'html'].includes(node.type)) images.push(node);
        else if (node.children) pending.push(...node.children);
    }
    const changes: Change[] = [];
    for (const image of images) {
        const start = image.position.start.offset, end = image.position.end.offset;
        const raw = source.slice(start, end);
        if (image.type === 'html') {
            const text = htmlImages(raw, replace);
            if (text !== raw) changes.push({ start, end, text });
            continue;
        }
        const { url, title } = image.type === 'image' ? image : definitions.get(image.identifier) || {};
        if (!url) continue;
        const next = replace(url);
        if (next === url) continue;
        if (image.type === 'imageReference' && !links.has(image.identifier)) {
            if (rewritten.has(image.identifier)) continue;
            rewritten.add(image.identifier);
            const where = definitions.get(image.identifier).position;
            const definition = source.slice(where.start.offset, where.end.offset);
            const colon = definition.indexOf(']:') + 2;
            const offset = definition.indexOf(url, colon);
            if (offset >= colon) {
                const from = where.start.offset + offset;
                changes.push({ start: from, end: from + url.length, text: next });
            } else {
                const caption = title ? ' "' + title.replace(/["\\]/g, '\\$&') + '"' : '';
                changes.push({ start: where.start.offset + colon, end: where.end.offset, text: ' ' + next + caption });
            }
            continue;
        }
        const at = image.type === 'image' ? raw.indexOf(url, raw.indexOf('](') + 2) : -1;
        if (at >= 0) changes.push({ start: start + at, end: start + at + url.length, text: next });
        else {
            const label = image.alt?.replace(/[\\[\]]/g, '\\$&') || '';
            const caption = title ? ' "' + title.replace(/["\\]/g, '\\$&') + '"' : '';
            changes.push({ start, end, text: '![' + label + '](' + next + caption + ')' });
        }
    }
    return applyChanges(source, changes);
}

function mapImages(kind: Kind, input: Record<string, any>, replace: Replace) {
    const data = { ...input };
    const field = (object, name) => {
        if (typeof object?.[name] === 'string') object[name] = replace(object[name]);
    };
    if (kind === 'settings') {
        for (const key of imageSettings) {
            if (!data[key]) continue;
            data[key] = { ...data[key] };
            field(data[key], 'value');
        }
    } else if (kind === 'profile') {
        field(data, 'avatar_url');
        field(data, 'profile_image');
    } else {
        field(data, 'featured_image');
        if (kind === 'project') {
            field(data, 'thumbnail_image');
            if (Array.isArray(data.images)) data.images = data.images.map(item => {
                const image = { ...item };
                field(image, 'image_url');
                return image;
            });
        }
        if (typeof data.content_html === 'string') data.content_html = htmlImages(data.content_html, replace);
        for (const key of ['content', 'detailed_description']) {
            if (typeof data[key] === 'string') data[key] = markdownImages(data[key], replace);
        }
        if (data.content_json) {
            const serialized = typeof data.content_json === 'string';
            let blocks;
            try {
                blocks = serialized ? JSON.parse(data.content_json) : structuredClone(data.content_json);
            } catch {
                throw imageError('본문 편집기 데이터의 형식을 확인해 주세요.');
            }
            const pending = [blocks];
            let changed = false;
            while (pending.length) {
                const node = pending.pop();
                if (!node || typeof node !== 'object') continue;
                if (node.type === 'image' && node.props) {
                    const old = node.props.url;
                    field(node.props, 'url');
                    if (old !== node.props.url) {
                        if (node.props.name === old) node.props.name = '';
                        changed = true;
                    }
                }
                for (const child of Object.values(node)) if (child && typeof child === 'object') pending.push(child);
            }
            if (changed) data.content_json = serialized ? JSON.stringify(blocks) : blocks;
        }
    }
    return data;
}

export function referencedFiles(kind: Kind, data: Record<string, any>) {
    const files = new Set<string>();
    mapImages(kind, data, value => {
        const file = mediaFilename(value.trim());
        if (file) files.add(file);
        return value;
    });
    return files;
}

export async function rewriteImages(kind: Kind, input: Record<string, any>, store: (value: string) => Promise<string>) {
    if (kind === 'project' && Array.isArray(input.images) && input.images.some(item =>
        typeof item?.image_url === 'string' && Array.from(item.image_url).length > imageInputLimit(item.image_url, 500))) {
        throw imageError('갤러리 이미지 주소가 너무 깁니다.');
    }
    const changes = new Map<string, string>();
    const urls = new Set<string>();
    mapImages(kind, input, value => {
        const text = value.trim();
        if (!text || (text.startsWith('/') && !text.startsWith('//') && !text.startsWith(mediaPrefix))) return value;
        const file = mediaFilename(text);
        if (file) changes.set(value, mediaUrl(file));
        else {
            let url;
            try { url = new URL(text, mediaOrigin); }
            catch { throw imageError('이미지 주소를 확인해 주세요.'); }
            if (mediaOrigins.includes(url.origin)) {
                if (url.pathname.startsWith(mediaPrefix)) throw imageError('올바른 관리 이미지 주소를 사용해 주세요.');
            } else {
                const source = text.startsWith('//') ? 'https:' + text : text;
                if (source.length > 4096) throw imageError('외부 이미지 주소가 너무 깁니다.');
                urls.add(source);
            }
        }
        return value;
    });
    if (urls.size > 32) throw imageError('한 번에 외부 이미지 32개까지 가져올 수 있습니다.');
    for (const url of urls) changes.set(url, await store(url));
    if (!changes.size) return input;
    const result = mapImages(kind, input, value => {
        const text = value.trim();
        return changes.get(value) ?? changes.get(text.startsWith('//') ? 'https:' + text : text) ?? value;
    });
    // 이전 편집기는 본문 앞부분을 그대로 잘라 설명 등에 복사하기도 했다.
    if (typeof input.content === 'string' && input.content !== result.content) {
        const original = input.content.trim();
        for (const key of ['content_text', 'description', 'excerpt', 'meta_description']) {
            const value = input[key];
            if (typeof value !== 'string' || !value) continue;
            if (value === input.content || value === original) result[key] = result.content;
            else if ([160, 220, 500].includes(value.length) && original.startsWith(value)) {
                result[key] = result.content.trim().slice(0, value.length);
            }
        }
    }
    return result;
}
