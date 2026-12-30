import { lookup } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { get } from 'node:https';
import ipaddr from 'ipaddr.js';
import { publicEndpoints } from '../deployment';
import { imageError } from './image';

const { uploadMaxFileSize } = require('./storage');

const { api, mediaOrigins } = publicEndpoints();
const localHosts = [api, ...mediaOrigins].map(origin => new URL(origin).hostname);

type Address = { address: string, family: number };
type Download = { body: Buffer, mime: string } | { redirect: string };
const invalid = () => imageError('공개 HTTPS 이미지 주소인지 확인해 주세요.');

export function isPublicAddress(value: string) {
    if (!isIP(value)) return false;
    const ip = ipaddr.parse(value);
    if (ip.range() !== 'unicast') return false;
    if (ip.kind() === 'ipv6') {
        const v6 = ip as ipaddr.IPv6;
        return v6.match(ipaddr.IPv6.parse('2000::'), 3) && !v6.match(ipaddr.IPv6.parse('2001::'), 23);
    }
    return true;
}

function read(url: URL, ip: Address, signal: AbortSignal, maxBytes = uploadMaxFileSize) {
    return new Promise<Download>((resolve, reject) => {
        // 새 연결은 검사한 주소 하나만 사용하고 인증서와 Host는 원래 도메인으로 확인한다.
        const pinned: LookupFunction = (_host, _options, callback) => callback(null, ip.address, ip.family);
        const request = get(url, {
            signal, agent: false, family: ip.family, lookup: pinned,
            headers: { Accept: 'image/png,image/jpeg,image/gif,image/webp', 'Accept-Encoding': 'identity' }
        }, response => {
            const { statusCode, headers } = response;
            if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
                resolve({ redirect: headers.location });
                response.destroy();
                return;
            }
            const mime = headers['content-type']?.split(';')[0].trim().toLowerCase();
            const oversized = () => imageError('외부 이미지가 용량 제한을 초과했습니다.', 413);
            if (statusCode !== 200 || !/^image\/(jpeg|jpg|png|gif|webp)$/.test(mime || '') ||
                (headers['content-encoding'] && headers['content-encoding'] !== 'identity')) {
                reject(invalid());
                response.destroy();
                return;
            }
            if (Number(headers['content-length']) > maxBytes) {
                reject(oversized());
                response.destroy();
                return;
            }
            let size = 0;
            const parts: Buffer[] = [];
            response.on('error', reject);
            response.on('data', (part: Buffer) => {
                size += part.length;
                if (size > maxBytes) {
                    reject(oversized());
                    response.destroy();
                } else parts.push(part);
            });
            response.on('end', () => {
                if (!response.complete) reject(invalid());
                else resolve({ body: Buffer.concat(parts), mime });
            });
        });
        request.on('error', reject);
    });
}

export async function downloadImage(input: string, deps = { lookup, read }, signal = AbortSignal.timeout(15_000), maxBytes = uploadMaxFileSize) {
    try {
        let url = new URL(input);
        for (let n = 0; n <= 4; n++) {
            signal.throwIfAborted();
            const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
            if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 4096 ||
                !host || /(^|\.)(localhost|local|internal)$/.test(host) ||
                localHosts.some(local => host === local || host.endsWith('.' + local))) throw invalid();
            const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await deps.lookup(host, { all: true });
            if (!addresses.length || !addresses.every(({ address }) => isPublicAddress(address))) throw invalid();
            const ip = addresses.find(item => item.family === 4) || addresses[0];
            const result = await deps.read(url, ip, signal, maxBytes);
            if ('body' in result) return result;
            url = new URL(result.redirect, url);
        }
        throw invalid();
    } catch (error) {
        if (error.code === 'INVALID_MEDIA') throw error;
        throw imageError('외부 이미지를 가져오지 못했습니다. 원본을 직접 업로드하거나 주소를 확인해 주세요.');
    }
}
