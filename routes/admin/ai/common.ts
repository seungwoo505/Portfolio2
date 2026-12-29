const { authenticateToken, requirePermission } = require('../../../middleware/auth');
const { getPlainBody } = require('../../../utils/request-body');
const { preprocessContent } = require('./content');
const { logAiError, sendAiError } = require('./errors');
const { configuredService } = require('./service');
const { canRespond, withTimeout } = require('./timeout');
const {
    normalizeIncludeKeywords,
    normalizeMaxKeywords,
    normalizeTechTags,
    validateContent
} = require('./validation');

module.exports = {
    authenticateToken,
    canRespond,
    configuredService,
    getPlainBody,
    logAiError,
    normalizeIncludeKeywords,
    normalizeMaxKeywords,
    normalizeTechTags,
    preprocessContent,
    requirePermission,
    sendAiError,
    validateContent,
    withTimeout
};
