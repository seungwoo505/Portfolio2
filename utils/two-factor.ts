import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
const { TOTP, Secret } = require('otpauth');
const QRCode = require('qrcode');

function encryptionKey() {
    const hex = process.env.TOTP_ENCRYPTION_KEY ?? readFileSync('/etc/portfolio2/totp.key', 'utf8').trim();
    if (!/^[a-f0-9]{64}$/i.test(hex)) throw new Error('2단계 인증용 키가 유효하지 않습니다.');
    return Buffer.from(hex, 'hex');
}

function encrypt(adminId: number, secret: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
    cipher.setAAD(Buffer.from(String(adminId)));
    const payload = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), payload]).toString('base64');
}

function decrypt(adminId: number, encrypted: string) {
    const data = Buffer.from(encrypted, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), data.subarray(0, 12));
    decipher.setAAD(Buffer.from(String(adminId)));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}

async function prepare(adminId: number, username: string) {
    const secret = new Secret({ size: 20 }).base32;
    const encrypted = encrypt(adminId, secret);
    const otp = new TOTP({ issuer: 'Noonday', label: username, secret });
    return { encrypted, secret, qrCode: await QRCode.toDataURL(otp.toString(), { width: 256 }) };
}

const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');

function recoveryCodes() {
    const values = Array.from({ length: 8 }, () => randomBytes(12).toString('hex'));
    return { codes: values.map(code => code.match(/.{6}/g).join('-')), hashes: values.map(hashCode) };
}

function checkCode(row, code: unknown, timestamp = Date.now()) {
    if (typeof code !== 'string' || code.length > 48) return null;
    const token = code.replace(/[\s-]/g, '').toLowerCase();
    if (/^[a-f0-9]{24}$/.test(token)) {
        const hash = hashCode(token);
        const hashes: string[] = JSON.parse(row.recovery_hashes ?? '[]');
        return hashes.includes(hash) ? { hashes: hashes.filter(item => item !== hash) } : null;
    }
    if (!/^\d{6}$/.test(token)) return null;
    const otp = new TOTP({ secret: decrypt(row.admin_id, row.encrypted_secret) });
    const delta = otp.validate({ token, timestamp, window: 1 });
    if (delta === null) return null;
    const counter = Math.floor(timestamp / 30000) + delta;
    if (row.last_counter != null && counter <= Number(row.last_counter)) return null;
    return { counter };
}

module.exports = { prepare, decrypt, recoveryCodes, checkCode };
