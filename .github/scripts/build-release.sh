#!/usr/bin/env bash
set -euo pipefail

: "${RUNNER_TEMP:?}" "${BUILD_API_URL:?}" "${NEXT_PUBLIC_API_URL:?}" "${NEXT_PUBLIC_SITE_URL:?}"
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { platform, arch, versions } from 'node:process';

if (platform !== 'linux' || arch !== 'arm64') throw new Error('Linux ARM64 빌드가 필요합니다.');
for (const app of ['backend', 'frontend']) {
  if (readFileSync(`${app}/.nvmrc`, 'utf8').trim() !== versions.node) {
    throw new Error(`${app}의 .nvmrc와 빌드 Node.js 버전이 다릅니다.`);
  }
}
const origin = process.env.BUILD_API_URL;
for (const address of [origin, process.env.NEXT_PUBLIC_API_URL, process.env.NEXT_PUBLIC_SITE_URL]) {
  const url = URL.parse(address);
  if (!url || address !== url.origin || url.port === '0' || url.protocol !== 'https:') throw new Error('공개 HTTPS 원본 주소를 지정하세요.');
}
const response = await fetch(`${origin}/public/projects?limit=1`, {
  signal: AbortSignal.timeout(15000),
  redirect: 'error',
});
if (!response.ok || (await response.json()).success !== true) throw new Error('빌드용 프로젝트 조회에 실패했습니다.');
JS

(cd backend && npm ci --omit=dev --include=optional)
(
  cd frontend
  npm ci --include=dev --include=optional
  export INTERNAL_API_URL="$BUILD_API_URL" SERVER_PUBLIC_API_FALLBACK_URL="$BUILD_API_URL"
  npm run build
  npm run prepare:images --if-present
  # 실행 환경에서도 브라우저 빌드와 동일한 공개 주소만 사용한다.
  node --input-type=module <<'JS'
import { writeFileSync } from 'node:fs';
const list = value => (value || '').split(',').map(item => item.trim()).join(',');
const env = process.env;
writeFileSync('.next/portfolio-origins.json', JSON.stringify({
  api: env.NEXT_PUBLIC_API_URL, site: env.NEXT_PUBLIC_SITE_URL,
  media: list(env.NEXT_PUBLIC_LEGACY_MEDIA_ORIGINS), images: list(env.NEXT_PUBLIC_IMAGE_ORIGINS),
}));
JS
)

out="$RUNNER_TEMP/portfolio"
mkdir -m 700 "$out"
tar -C backend --exclude='.env*' --exclude='.git' --exclude='.github' --exclude='./uploads' \
  --exclude='./logs' --exclude='./.cache' -cf - . | gzip -1 > "$out/backend.tar.gz"
tar -C frontend --exclude='.env*' --exclude='.git' --exclude='.github' --exclude='./.next/cache' \
  --exclude='./.verification' --exclude='./.worktrees' -cf - . | gzip -1 > "$out/frontend.tar.gz"
