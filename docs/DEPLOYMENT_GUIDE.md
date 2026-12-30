#  배포 가이드

OCI에서는 [GitHub Actions](../.github/workflows/portfolio-release.yml)로 웹과 API를 함께 배포합니다. 서버의 Ansible이 `portfolio-api.service`와 `portfolio-web.service`를 전환하고 상태를 확인합니다. Jenkins에서 공통 Node.js와 API 운영 설정을 관리합니다.

API 설정을 바꿀 때는 Jenkins의 `Portfolio-ENV`를 실행합니다. DB 주소, 포트, 사용자명, 스키마는 첫 실행에 모두 입력하며 이후에는 변경할 항목만 입력합니다. DB 비밀번호, JWT와 키는 Jenkins Credentials에서 관리합니다. 검증을 통과하면 [환경 적용 워크플로](../.github/workflows/portfolio-env-apply.yml)가 요청 ID를 받아 API만 재시작하고 상태를 확인합니다. 첫 배포 전에는 설정만 저장합니다. 운영 값은 GitHub에 입력하지 않습니다.

첫 배포와 NAS 빌드 API 전환 순서는 Portfolio2 작업 폴더의 `deploy/ansible/README.md`, Jenkins 등록 항목과 복구 절차는 `deploy/ansible/ENVIRONMENT.md`에 있습니다. 아래에는 API를 별도로 운영할 때 사용할 설정 예시를 정리했습니다.

## 공개 범위와 사이트 콘텐츠 배포

기존 016 사이트에 적용할 때는 [017 배포 준비와 복구](RELEASE-017.md)를 따릅니다. 공개 도메인과 이미지 출처는 두 저장소의 빌드 변수와 API 운영 설정을 함께 맞춥니다. 배포 수신기의 공개 주소 파일 지원과 서버 설정 검증기 갱신도 확인합니다.

## GIF 경량 영상 도입과 복구

1. `media_files`, `media_usage`, `schema_migrations`와 공유 저장소의 `uploads/images/.media`를 함께 백업합니다. 별도 DB에 복원해 행과 파일의 SHA-256을 확인합니다.
2. API 전환 전에 [015_media_stream.sql](../migrations/015_media_stream.sql)을 적용하고 마이그레이션 이력을 확인합니다. 기존 파일은 새 열이 비어 있어도 정상 동작합니다.
3. API를 배포하고 운영 API와 같은 앱 계정, 환경 변수, 공유 저장소와 FFmpeg를 사용하는 백엔드 디렉터리에서 실행합니다.

```sh
node --import tsx scripts/prepare-media-streams.ts
node --import tsx scripts/prepare-media-streams.ts --apply
```

첫 명령은 해시가 없는 행을 집계합니다. 두 번째 명령은 파일별로 행을 잠그고 경량 영상이 없거나 해시가 다를 때만 원본을 검증해 `stream.mp4`를 만듭니다. 도중에 중단해도 다시 실행할 수 있습니다. 재실행 결과의 `created`가 0인지 확인합니다. 새 GIF 등록 시에는 두 영상이 자동으로 생성됩니다.

4. 웹을 배포하고 공개 표지의 원본, 기존 `.motion.mp4`와 새 `.stream.mp4`를 각각 DB 해시와 대조합니다. 공개 여부는 모든 요청에서 재확인합니다. 마지막 참조가 사라진 뒤 7일이 지나면 두 영상도 함께 정리됩니다.

문제가 생기면 웹부터 이전 릴리스로 복구하고 필요하면 API도 되돌립니다. 기존 API는 추가된 열을 읽지 않으므로 배포를 되돌릴 때 새 열과 공유 파일을 삭제할 필요가 없습니다. 미디어 데이터 자체를 복구할 때는 백업 이후의 등록·수정 내역을 먼저 대조합니다.

##  **배포 전 체크리스트**

###  **1. 의존성 확인**

```bash
# 주요 의존성 설치 확인
npm list express mysql2 bcryptjs jsonwebtoken
```

###  **2. 환경 변수 설정**

```env
# .env 파일 생성
NODE_ENV=production
PORT=3333
TRUST_PROXY=1

# 데이터베이스 설정
DB_HOST=your-db-host
DB_PORT=3300
DB_USER=your-db-user
DB_PASSWORD=your-secure-password
DB_SCHEMA=portfolio_db

# JWT 시크릿 (강력한 랜덤 문자열)
JWT_SECRET=your-super-secure-jwt-secret-key-min-32-chars
JWT_REFRESH_SECRET=your-super-secure-refresh-secret-key-min-32-chars

# 요청 제한
REQUEST_TIMEOUT=3000
AI_REQUEST_TIMEOUT=15000
AI_ROUTE_TIMEOUT=14500

# OpenAI 연동 (선택 사항)
OPENAI_API_KEY=
OPENAI_MODEL=gpt-6.2-sol

# CORS 허용 도메인
LOCALHOST=http://localhost:3000
MY_HOST=https://yourdomain.com
```

위 값은 형식을 보여주는 예시입니다. 운영 환경에서는 `your-*`, `change_me`, `example.com` 같은 placeholder 값을 그대로 사용할 수 없으며, 서버가 시작 단계에서 이를 차단합니다.

Nginx 리버스 프록시 뒤에서 운영할 때는 `TRUST_PROXY=1`을 설정하세요. 이 값이 없으면 관리자 토큰 IP 검증과 rate limit이 실제 클라이언트가 아니라 프록시 IP를 기준으로 동작할 수 있습니다.

#### **OpenAI 연동**

API 크레딧이 있는 OpenAI API 조직의 프로젝트 키를 발급해 백엔드 프로세스의 `OPENAI_API_KEY`로 주입합니다. 키는 배포 환경의 비밀 설정이나 서버에서만 읽을 수 있는 `.env`에 보관합니다. 키를 프런트엔드 설정, 버전 관리, 컨테이너 이미지에 포함하지 마세요. `OPENAI_MODEL`을 생략하면 `gpt-6.2-sol`이 사용됩니다. [OpenAI API 빠른 시작](https://developers.openai.com/api/docs/quickstart) · [GPT-6.2 Sol 모델](https://developers.openai.com/api/docs/models/gpt-6.2-sol) · [API 크레딧 안내](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)

백엔드는 Responses API를 `store: false`로 호출하며 요약과 키워드를 함께 요청하면 한 번의 호출로 처리합니다. 키를 비워 두거나 OpenAI 요청에 실패하면 로컬 방식으로 생성합니다.

`AI_ROUTE_TIMEOUT`은 AI 처리 제한이며 기본값은 14,500밀리초입니다. 이 제한이 먼저 만료되면 HTTP `504`로 응답합니다. `AI_REQUEST_TIMEOUT`은 `/admin/ai/*`의 전체 요청에 적용되는 미들웨어 제한이며 기본값은 15,000밀리초입니다. 미들웨어 제한이 먼저 만료되면 HTTP `408`로 응답합니다.

###  **3. 보안 설정**

#### **초기 관리자 계정 생성**

기본 관리자 계정은 코드에 내장되어 있지 않습니다. 배포 전 마이그레이션을 실행할 때 다음 환경 변수를 설정해 초기 `super_admin` 계정을 생성하세요.

```env
ADMIN_BOOTSTRAP_USERNAME=admin
ADMIN_BOOTSTRAP_EMAIL=admin@company.com
ADMIN_BOOTSTRAP_PASSWORD=StrongBootstrapPass!2026
```

`ADMIN_BOOTSTRAP_PASSWORD`는 12자 이상, UTF-8 기준 72바이트 이하여야 하며 운영 환경에서 placeholder를 사용할 수 없습니다. 서버는 `NODE_ENV=production`에서 필수 환경 변수와 약한 예시값을 검증하고, 안전하지 않으면 시작하지 않습니다.

#### **데이터베이스 사용자 생성**

```sql
-- 전용 DB 사용자 생성 (최소 권한 원칙)
CREATE USER 'portfolio_user'@'%' IDENTIFIED BY 'secure_password';
GRANT SELECT, INSERT, UPDATE, DELETE ON portfolio_db.* TO 'portfolio_user'@'%';
FLUSH PRIVILEGES;
```

##  **배포 방법**

### **방법 1: PM2를 사용한 배포**

```bash
# 1. npm 캐시나 PM2 홈 디렉토리 권한 문제가 있을 때
sudo mkdir -p ~/.npm ~/.pm2
sudo chown -R "$(id -u):$(id -g)" ~/.npm ~/.pm2

# 2. PM2 전역 설치
npm install -g pm2

# 3. 의존성 설치
npm ci

# 4. 저장소에 포함된 ecosystem.config.cjs 확인

# 5. 운영 환경 변수 검증 전 로컬 PM2 기동 확인 (선택)
npm run pm2:start
npm run pm2:stop

# 6. 운영 환경 변수를 실제 값으로 채운 뒤 애플리케이션 시작
npm run pm2:start:prod

# 7. PM2 프로세스 저장 (재부팅 시 자동 시작)
npm run pm2:save
npm run pm2:startup
```

`npm run pm2:start:prod`는 `NODE_ENV=production`으로 실행되므로 운영 환경 변수 검증을 통과해야 합니다. `JWT_SECRET`, `JWT_REFRESH_SECRET`은 32자 이상의 서로 다른 실제 값이어야 하며 `change_me`, `your-*`, `example.com` 같은 예시값은 차단됩니다. `MY_HOST`에는 실제 운영 도메인 URL을 넣어야 합니다.

### **방법 2: Docker를 사용한 배포**

```bash
# 1. 아래 예시를 Dockerfile로 저장한 뒤 이미지 빌드
docker build -t portfolio-server .

# 2. Docker 컨테이너 실행
docker run -d \
  --name portfolio-server \
  -p 3333:3333 \
  -v /path/to/.env:/app/.env:ro \
  portfolio-server
```

### **방법 3: systemd 서비스 (Linux)**

```bash
# 1. 아래 예시를 portfolio-server.service로 저장한 뒤 서비스 파일 등록
sudo cp portfolio-server.service /etc/systemd/system/

# 2. 서비스 활성화
sudo systemctl enable portfolio-server
sudo systemctl start portfolio-server

# 3. 상태 확인
sudo systemctl status portfolio-server
```

##  **설정 파일 예시**

`ecosystem.config.cjs`는 저장소에 포함되어 있으며 PM2 cluster 모드로 서버를 실행합니다. Dockerfile과 systemd 서비스 파일은 배포 환경에 맞게 생성해서 사용하는 예시입니다.
PM2 npm 스크립트는 운영 서버에 전역 설치된 `pm2`를 사용합니다. 기본 PM2 홈을 공유하므로 `pm2 list`에서 프론트엔드와 백엔드 프로세스를 함께 확인할 수 있습니다.

### **ecosystem.config.cjs (PM2)**

```bash
# 로컬 검증 (선택)
npm run pm2:start
npm run pm2:stop

# 기본 1개 워커
npm run pm2:start:prod

# 모든 CPU 코어 사용
PM2_INSTANCES=max npm run pm2:start:prod

# 특정 워커 수 지정
PM2_INSTANCES=4 npm run pm2:start:prod
```

PM2 cluster 모드에서는 같은 `PORT`를 여러 워커가 공유합니다. 기본값은 저사양 서버의 메모리 사용량을 낮추기 위해 `1`개 워커입니다. 다만 `express-rate-limit`와 `node-cache`는 현재 프로세스 메모리 기반이므로 워커를 2개 이상으로 늘리면 rate limit 카운터와 캐시는 워커별로 분리됩니다. 강한 전역 제한이나 공유 캐시가 필요하면 Redis store를 붙이는 방식으로 확장하세요.

### **Dockerfile**

```dockerfile
FROM node:18-alpine

# 작업 디렉토리 설정
WORKDIR /app

# package.json 복사 및 의존성 설치
COPY package*.json ./
RUN npm ci --only=production

# 소스 코드 복사
COPY . .

# uploads 디렉토리 생성
RUN mkdir -p uploads

# 포트 노출
EXPOSE 3333

# 애플리케이션 시작
CMD ["node", "--import", "tsx", "server.ts"]
```

### **portfolio-server.service (systemd)**

```ini
[Unit]
Description=Portfolio Server
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/var/www/portfolio-server
ExecStart=/usr/bin/node --import tsx server.ts
Restart=on-failure
RestartSec=10
Environment=NODE_ENV=production
EnvironmentFile=/var/www/portfolio-server/.env

[Install]
WantedBy=multi-user.target
```

##  **Nginx 리버스 프록시 설정**

```nginx
server {
    listen 80;
    server_name yourdomain.com;
    return 301 https://$server_name$request_uri;
}

server {
    listen 443 ssl http2;
    server_name yourdomain.com;

    ssl_certificate /path/to/ssl/certificate.crt;
    ssl_certificate_key /path/to/ssl/private.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers HIGH:!aNULL:!MD5;

    # 업로드 파일 크기 제한
    client_max_body_size 10M;

    # API 프록시: TLS는 Nginx에서 종료하고 Node 서버는 내부 HTTP로 실행
    location / {
        proxy_pass http://localhost:3333;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
    }

    # 정적 파일 직접 서빙
    location /uploads/images/ {
        alias /var/www/portfolio-server/uploads/images/;
        expires 1y;
        add_header Cache-Control "public, immutable";
    }

    # 보안 헤더
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "no-referrer-when-downgrade" always;
    add_header Content-Security-Policy "default-src 'self'" always;
}
```

##  **모니터링 설정**

### **헬스체크 스크립트**

아래 내용은 선택적으로 `healthcheck.js` 파일로 저장해서 외부 프로세스 매니저나 컨테이너 헬스체크에서 사용할 수 있는 예시입니다. Node 서버는 내부 HTTP로 실행되므로 내부 헬스체크는 `http` 모듈을 사용하고, 외부 HTTPS 헬스체크는 Nginx의 `/health` 프록시를 사용하세요.

```javascript
// healthcheck.js
const http = require("http");

const options = {
  hostname: "localhost",
  port: process.env.PORT || 3333,
  path: "/health",
  method: "GET",
  timeout: 5000,
};

const req = http.request(options, (res) => {
  if (res.statusCode === 200) {
    process.exit(0);
  } else {
    process.exit(1);
  }
});

req.on("error", () => {
  process.exit(1);
});

req.on("timeout", () => {
  req.destroy();
  process.exit(1);
});

req.end();
```

### **로그 관리**

```bash
# 로그 디렉토리 생성
mkdir -p logs

# 로그 로테이션 설정 (logrotate)
# /etc/logrotate.d/portfolio-server
/var/www/portfolio-server/logs/*.log {
    daily
    missingok
    rotate 30
    compress
    delaycompress
    notifempty
    create 644 www-data www-data
    postrotate
        pm2 reloadLogs
    endscript
}
```

##  **보안 강화**

### **1. 방화벽 설정**

```bash
# UFW 사용 (Ubuntu)
sudo ufw allow ssh
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw deny 3333/tcp  # 직접 접근 차단
sudo ufw enable
```

### **2. 침입 탐지 (Fail2ban)**

```ini
# /etc/fail2ban/jail.local
[portfolio-server]
enabled = true
filter = portfolio-server
logpath = /var/www/portfolio-server/logs/combined.log
maxretry = 5
bantime = 3600
findtime = 600
```

### **3. SSL/TLS 강화**

```bash
# Let's Encrypt 인증서 자동 갱신
0 12 * * * /usr/bin/certbot renew --quiet
```

##  **성능 최적화**

### **1. Redis 캐싱 (선택사항)**

```bash
# Redis 설치 및 설정
sudo apt install redis-server
```

### **2. 데이터베이스 최적화**

```sql
-- 인덱스 확인 및 최적화
ANALYZE TABLE blog_posts;
OPTIMIZE TABLE blog_posts;

-- 슬로우 쿼리 로그 활성화
SET GLOBAL slow_query_log = 'ON';
SET GLOBAL long_query_time = 2;
```

### **3. 압축 설정**

```javascript
// app.ts 또는 미들웨어 설정에 추가
const compression = require("compression");
app.use(compression());
```

##  **문제 해결**

### **일반적인 문제들**

#### **1. 모듈을 찾을 수 없음**

```bash
# node_modules 재설치
rm -rf node_modules package-lock.json
npm install
```

#### **2. 데이터베이스 연결 실패**

```bash
# 연결 테스트
mysql -h DB_HOST -u DB_USER -p DB_SCHEMA
```

#### **3. Nginx TLS 인증서 문제**

```bash
# Nginx에서 사용하는 인증서 권한 확인
sudo chown www-data:www-data /path/to/ssl/*
sudo chmod 600 /path/to/ssl/private.key
sudo chmod 644 /path/to/ssl/certificate.crt
```

#### **4. 메모리 부족**

```bash
# Node.js 메모리 제한 늘리기
node --import tsx --max-old-space-size=2048 server.ts
```

##  **배포 후 확인사항**

### **1. 기능 테스트**

```bash
# API 엔드포인트 테스트
curl https://yourdomain.com/health
curl https://yourdomain.com/public/posts
```

### **2. 보안 테스트**

```bash
# SSL 등급 확인
https://www.ssllabs.com/ssltest/

# 보안 헤더 확인
curl -I https://yourdomain.com
```

### **3. 성능 테스트**

```bash
# 부하 테스트 (선택사항)
npm install -g artillery
artillery quick --count 10 --num 50 https://yourdomain.com/health
```

이 가이드를 따라하면 안전하고 안정적인 프로덕션 환경에서 포트폴리오 서버를 운영할 수 있습니다! 
