import { contactServer } from './deployment';
import type { Transporter } from 'nodemailer';
import type { MailSettings } from './editor-settings';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const nodemailer = require('nodemailer');
const logger = require('../log');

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
        const { host, port } = contactServer();
        return nodemailer.createTransport({
            host, port,
            secure: port === 465,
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

async function sendContactEmails(transport: Transporter, { id, name, email, subject, message }: Inquiry, config: MailSettings) {
    if (!config.enabled) return;
    const displayName = name.replace(/[\r\n]+/g, ' ');
    const title = subject.replace(/[\r\n]+/g, ' ') || config.noSubject;
    const fields = { id: String(id), name: displayName, email, subject: title, message };
    const render = (template: string) => template.replace(/\{\{(name|email|subject|message|id)\}\}/g,
        (_token, field: keyof typeof fields) => fields[field]);
    const header = (template: string) => render(template).replace(/[\x00-\x1f\x7f]+/g, ' ');
    const { owner, sender, senderName } = config;
    const mails = [
        {
            recipient: 'visitor',
            to: email,
            replyTo: owner,
            subject: header(config.visitorSubject),
            headers: { 'Auto-Submitted': 'auto-replied' },
            text: render(config.visitorBody)
        },
        {
            recipient: 'owner',
            to: owner,
            replyTo: email,
            messageId: `<${randomUUID()}@${contactServer().messageDomain}>`,
            subject: header(config.ownerSubject),
            headers: { 'Auto-Submitted': 'auto-generated' },
            text: render(config.ownerBody)
        }
    ];

    await Promise.all(mails.map(async ({ recipient, ...mail }) => {
        if (recipient === 'visitor' ? !config.visitorEnabled : !config.ownerEnabled) return;
        try {
            const info = await transport.sendMail({ from: { name: senderName, address: sender }, ...mail });
            if (info?.rejected?.length) logger.warn('문의 메일 수신 거절', { contactId: id, recipient });
        } catch {
            logger.error('문의 메일 발송 실패', { contactId: id, recipient });
        }
    }));
}

module.exports = { loadContactTransport, sendContactEmails };
