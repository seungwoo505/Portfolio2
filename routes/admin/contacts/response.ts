import { publicContentDates } from '../../../utils/content-dates';

/**
 * @swagger
 * components:
 *   schemas:
 *     AdminContact:
 *       type: object
 *       required: [id, name, email, message, is_read, status, created_at]
 *       properties:
 *         id:
 *           type: integer
 *         name:
 *           type: string
 *         email:
 *           type: string
 *         subject:
 *           type: string
 *           nullable: true
 *         message:
 *           type: string
 *         is_read:
 *           type: integer
 *           enum: [0, 1]
 *         status:
 *           type: string
 *           enum: [unread, read]
 *         read_at:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         created_at:
 *           type: string
 *           format: date-time
 */
export function contactResponse(row: Record<string, unknown>) {
    const read = Number(row.is_read) === 1;
    return { ...publicContentDates(row), is_read: read ? 1 : 0, status: read ? 'read' : 'unread' };
}
