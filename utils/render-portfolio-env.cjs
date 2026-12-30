const { readFileSync } = require('node:fs');
const { parseEnv } = require('node:util');
const { defaultSiteOrigin, publicEndpoints } = require('./deployment');
const { validateProductionEnv } = require('./env-validation');

const credentials = ['DB_PASSWORD', 'JWT_SECRET', 'JWT_REFRESH_SECRET'];
const numbers = [
  'REDIS_RETRY_DELAY_MS', 'REQUEST_TIMEOUT', 'UPLOAD_MAX_FILE_SIZE', 'SLOW_REQUEST_MS',
  'PUBLIC_CACHE_TTL_SECONDS', 'PUBLIC_HTTP_MAX_AGE_SECONDS', 'PUBLIC_HTTP_STALE_SECONDS',
  'PUBLIC_VIEW_DEDUPE_TTL_SECONDS', 'PUBLIC_RATE_LIMIT_MAX', 'AI_RATE_LIMIT_MAX',
  'MONITORING_RATE_LIMIT_MAX', 'CONTACT_RATE_LIMIT_MAX', 'CONTACT_RECENT_WINDOW_HOURS',
  'CONTACT_RECENT_IP_MAX', 'CONTACT_DUPLICATE_TTL_SECONDS', 'AI_REQUEST_TIMEOUT',
  'AI_ROUTE_TIMEOUT', 'AI_CONTENT_MAX_LENGTH', 'AI_TECH_TAGS_MAX', 'AI_TECH_TAG_MAX_LENGTH',
  'AI_MAX_KEYWORDS', 'ADMIN_SESSION_RETAIN_DAYS',
];
const allowed = new Set([
  ...credentials, ...numbers, 'DB_HOST', 'DB_PORT', 'DB_USER', 'DB_SCHEMA',
  'PUBLIC_SITE_URL', 'PUBLIC_API_URL', 'LEGACY_MEDIA_ORIGINS',
  'CONTACT_SMTP_HOST', 'CONTACT_SMTP_PORT', 'CONTACT_MESSAGE_ID_DOMAIN',
  'MY_HOST', 'CORS_ADDITIONAL_ORIGIN', 'TRUST_PROXY', 'REDIS_SOCKET',
  'OPENAI_API_KEY', 'OPENAI_MODEL', 'LOG_LEVEL', 'ENABLE_VERBOSE_LOGS', 'LOG_MAX_SIZE', 'LOG_MAX_FILES',
]);

class InvalidSetting extends Error {}

function check(ok, field = 'API_OPTIONS') {
  if (!ok) throw new InvalidSetting(allowed.has(field) ? field : 'API_OPTIONS');
}

function render({ previous, changes }) {
  const env = { MY_HOST: defaultSiteOrigin, TRUST_PROXY: '1', ...parseEnv(previous) };
  for (const key of credentials) check(typeof changes[key] === 'string' && changes[key].trim(), key);
  for (const [key, value] of Object.entries(changes)) {
    check(allowed.has(key));
    if (value === null) delete env[key];
    else env[key] = value;
  }
  for (const [key, value] of Object.entries(env)) {
    check(allowed.has(key) && typeof value === 'string' && !/[\0\r\n]/.test(value), key);
    if (numbers.includes(key)) check(/^\d+$/.test(value) && Number.isSafeInteger(Number(value)), key);
  }
  const result = validateProductionEnv({ ...env, NODE_ENV: 'production' });
  check(result.ok, result.errors[0]?.match(/^[A-Z][A-Z0-9_]*/)?.[0]);
  check(Number(env.DB_PORT) <= 65535 && /^\d+$/.test(env.DB_PORT), 'DB_PORT');
  for (const field of ['MY_HOST', 'CORS_ADDITIONAL_ORIGIN']) {
    if (!env[field]) continue;
    const url = URL.parse(env[field]);
    check(url?.protocol === 'https:' && url.origin === env[field], field);
  }
  check([env.MY_HOST, env.CORS_ADDITIONAL_ORIGIN].includes(publicEndpoints(env).site), 'MY_HOST');
  check(/^\d+$/.test(env.TRUST_PROXY) && Number.isSafeInteger(Number(env.TRUST_PROXY)), 'TRUST_PROXY');
  if (env.REDIS_SOCKET) check(env.REDIS_SOCKET.startsWith('/'), 'REDIS_SOCKET');
  if (env.OPENAI_API_KEY !== undefined) check(env.OPENAI_API_KEY.trim(), 'OPENAI_API_KEY');
  if (env.ENABLE_VERBOSE_LOGS !== undefined) check(['true', 'false'].includes(env.ENABLE_VERBOSE_LOGS), 'ENABLE_VERBOSE_LOGS');
  if (env.LOG_LEVEL !== undefined) check(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'].includes(env.LOG_LEVEL), 'LOG_LEVEL');

  // Node의 --env-file 파서로 원문이 유지되는 인용 방식만 선택한다.
  const lines = [];
  for (const [key, value] of Object.entries(env)) {
    const quote = ["'", '"', String.fromCharCode(96), ''].find((q) =>
      (!q || !value.includes(q)) && parseEnv(key + '=' + q + value + q + '\n')[key] === value);
    check(quote !== undefined, key);
    lines.push(key + '=' + quote + value + quote);
  }
  const output = lines.join('\n') + '\n';
  const parsed = parseEnv(output);
  check(Object.keys(env).length === Object.keys(parsed).length);
  for (const key of Object.keys(env)) check(env[key] === parsed[key]);
  return output;
}

if (require.main === module) {
  try {
    process.stdout.write(render(JSON.parse(readFileSync(0, 'utf8'))));
  } catch (error) {
    if (error instanceof InvalidSetting) process.stderr.write(error.message);
    process.exitCode = 1;
  }
}

module.exports = { render };
