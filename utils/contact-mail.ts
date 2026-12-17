import type { Transporter } from 'nodemailer';

const { randomUUID } = require('node:crypto');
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
        if (error.code !== 'ENOENT') logger.error('문의 메일 설정을 읽을 수 없어 메일 발송을 중지합니다.');
        return null;
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

async function sendContactEmails(transport: Transporter, { id, name, email, subject, message }: Inquiry) {
    const displayName = name.replace(/[\r\n]+/g, ' ');
    const title = subject.replace(/[\r\n]+/g, ' ') || '(제목 없음)';
    const mails = [
        {
            recipient: 'visitor',
            to: email,
            replyTo: owner,
            subject: '[noonday] 문의가 접수되었습니다',
            headers: { 'Auto-Submitted': 'auto-replied' },
            text: [
                `${displayName} 님, 문의해 주셔서 감사합니다.`,
                '보내주신 내용은 아래와 같습니다.',
                '',
                title,
                message,
                '',
                '덧붙이실 내용이 있으면 이 메일에 답장해 주세요.',
                '',
                '※ 직접 남긴 문의가 아니라면 답장하거나 본문의 링크를 열지 마세요.'
            ].join('\n')
        },
        {
            recipient: 'owner',
            to: owner,
            replyTo: email,
            messageId: `<${randomUUID()}@api.noonday.io>`,
            subject: `[문의] ${title} · 포트폴리오`,
            headers: { 'Auto-Submitted': 'auto-generated' },
            text: `${displayName} <${email}>\n\n${message}`
        }
    ];

    await Promise.all(mails.map(async ({ recipient, ...mail }) => {
        try {
            const info = await transport.sendMail({ from: { name: 'noonday', address: sender }, ...mail });
            if (info?.rejected?.length) logger.warn('문의 메일 수신 거절', { contactId: id, recipient });
        } catch {
            logger.error('문의 메일 발송 실패', { contactId: id, recipient });
        }
    }));
}

module.exports = { loadContactTransport, sendContactEmails };
