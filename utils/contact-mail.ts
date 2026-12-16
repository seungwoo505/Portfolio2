import type { Transporter } from 'nodemailer';

const fs = require('node:fs');
const nodemailer = require('nodemailer');
const logger = require('../log');

const sender = 'noreply@noonday.io';
const owner = 'seungwoo@noonday.io';

type Inquiry = { id: number; name: string; email: string; subject: string; message: string };

function loadContactTransport(file = '/etc/portfolio2/contact-mail.json'): Transporter | null {
    if (process.env.NODE_ENV !== 'production') return null;
    let fd: number | undefined;
    try {
        fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || (stat.mode & 0o077)) throw new Error('잘못된 접근 권한');
        const { user, pass } = JSON.parse(fs.readFileSync(fd, 'utf8'));
        if (typeof user !== 'string' || !user.trim() || typeof pass !== 'string' || !pass.trim()) {
            throw new Error('발송 계정 누락');
        }
        return nodemailer.createTransport({
            host: 'smtp.email.ap-tokyo-1.oci.oraclecloud.com',
            port: 587,
            secure: false,
            requireTLS: true,
            tls: { minVersion: 'TLSv1.2' },
            auth: { user, pass },
            disableFileAccess: true,
            disableUrlAccess: true,
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            socketTimeout: 20000
        });
    } catch (error) {
        if (error.code !== 'ENOENT') logger.error('문의 메일 설정을 읽을 수 없어 사본 발송을 중지합니다.');
        return null;
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

async function sendContactCopy(transport: Transporter, { id, name, email, subject, message }: Inquiry) {
    const info = await transport.sendMail({
        from: { name: 'noonday', address: sender },
        to: email,
        cc: owner,
        replyTo: email,
        subject: `[noonday] 문의가 접수되었습니다 (#${id})`,
        headers: { 'Auto-Submitted': 'auto-replied' },
        text: [
            'noonday.io에 보내신 문의 사본입니다. 담당자에게도 같은 메일이 전달됩니다.',
            '',
            `보낸 분  ${name.replace(/[\r\n]+/g, ' ')} <${email}>`,
            `제목  ${subject.replace(/[\r\n]+/g, ' ') || '(제목 없음)'}`,
            '',
            message,
            '',
            '추가 문의는 참조에 있는 담당자에게 보내 주세요.',
            '직접 작성한 문의가 아니라면 이 메일에 답장하거나 본문의 링크를 열지 마세요.'
        ].join('\n')
    });
    if (info?.rejected?.length) {
        logger.warn('문의 메일 일부 수신 거절', { contactId: id, ownerRejected: info.rejected.includes(owner) });
    }
}

module.exports = { loadContactTransport, sendContactCopy };
