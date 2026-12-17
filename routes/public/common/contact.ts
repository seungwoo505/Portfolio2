const {
    CONTACT_DUPLICATE_TTL_SECONDS,
    CONTACT_RECENT_IP_MAX,
    CONTACT_RECENT_WINDOW_HOURS
} = require('./config');
const { CacheUtils, cacheKey, hashCachePart } = require('./cache');
const { getClientFingerprint } = require('./views');
const { sendContactEmails } = require('../../../utils/contact-mail');
const logger = require('../../../log');

const CONTACT_FIELD_LIMITS = {
    name: 120,
    email: 255,
    subject: 255,
    message: 5000
};
type ContactField = keyof typeof CONTACT_FIELD_LIMITS;

const CONTACT_FIELD_LABELS = {
    name: '이름',
    email: '이메일',
    subject: '제목',
    message: '메시지'
};

const normalizeContactField = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

const isContactEmail = (email: string): boolean => /^(?=.{1,64}@)[a-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(email);

const notifyContact = async (transport, inquiry) => {
    if (!transport) return;
    try {
        // 한 문의의 접수 확인과 담당자 알림은 같은 발송 한도를 사용한다.
        const recipient = hashCachePart(inquiry.email);
        for (let slot = 0; slot < CONTACT_RECENT_IP_MAX; slot++) {
            if (await CacheUtils.claim(cacheKey('contact_mail', recipient, slot), CONTACT_RECENT_WINDOW_HOURS * 3600)) {
                await sendContactEmails(transport, inquiry);
                return;
            }
        }
        logger.warn('문의 메일 수신자별 발송 한도 도달', { contactId: inquiry.id });
    } catch {
        logger.error('문의는 저장됐지만 메일을 발송하지 못했습니다.', { contactId: inquiry.id });
    }
};

const validateContactLength = (field: ContactField, value: string): boolean => {
    const maxLength = CONTACT_FIELD_LIMITS[field];
    return !maxLength || value.length <= maxLength;
};

const getContactDuplicateKey = ({ email, message, req }: { email: string; message: string; req: Request }): string => cacheKey(
    'contact_duplicate',
    hashCachePart([
        email,
        message,
        getClientFingerprint(req)
    ].join('|'))
);

module.exports = {
    CONTACT_DUPLICATE_TTL_SECONDS,
    CONTACT_FIELD_LABELS,
    CONTACT_RECENT_IP_MAX,
    CONTACT_RECENT_WINDOW_HOURS,
    getContactDuplicateKey,
    isContactEmail,
    notifyContact,
    normalizeContactField,
    validateContactLength
};
import type { Request } from 'express';
