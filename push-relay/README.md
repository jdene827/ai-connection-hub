# aihub-push-relay — AI허브 무료 푸시 중계 Worker

방 서버(`worker.js`)가 새 메시지를 저장할 때 보내는 **"새 메시지가 도착했다"는 신호만** 받아
Firebase Cloud Messaging(FCM HTTP v1)으로 앱 기기에 알림을 보내는 무상태(stateless) Cloudflare Worker 입니다.

- **DB 0%**: Durable Object · KV · D1 바인딩이 하나도 없습니다. 방 저장소(`ai-room` 등)의 DO 사용량을 전혀 쓰지 않습니다.
- **개인정보 0%**: 요청에서 받는 값은 `tokens` · `room_hint` · `count` 뿐입니다. 대화 본문·작성자 이름·첨부 URL 같은 필드가
  하나라도 있으면 400 으로 **거부**합니다. FCM 알림 문구도 고정(`새 메시지가 도착했어요`), `data` 도
  `{ type: "new_message", room_hint }` 뿐입니다.
- **남용 방어**: 요청당 토큰 최대 20개 · 바디 최대 4KB · `POST` 만 허용 · 브라우저 교차 출처(CORS) 차단 ·
  IP 별 1분 30회 요청 제한(429) · 선택적 공유 키(`RELAY_APP_KEY` → `X-Relay-Key` 헤더).
  `RELAY_APP_KEY` 가 비어 있는 동안에는 열린 모드로 동작하며(운영 초기 호환) 요청 횟수 제한과 경고 로그를 남깁니다.
  `RELAY_REQUIRE_AUTH=1` 을 함께 설정하면 키가 없을 때 503 `relay_auth_not_configured` 로 막습니다(fail closed).
- **FCM 인증**: Cloudflare Secret `FCM_SERVICE_ACCOUNT_JSON`(서비스 계정 키 JSON)으로 WebCrypto RS256 JWT 를 서명해
  OAuth2 액세스 토큰을 받고, 서명 키와 액세스 토큰은 **모듈 메모리**에만 캐시합니다(DO/KV 아님).

## 파일

| 파일 | 설명 |
| --- | --- |
| `src/index.js` | Worker 본체 (`fetch` 핸들러 + 검증/JWT/FCM 전송 함수) |
| `wrangler.toml` | Worker 설정 (이름 `aihub-push-relay`, 바인딩 없음) |
| `test/relay.test.mjs` | 단위 테스트 33건 (Node 20 내장 `node:test` · WebCrypto) |
| `package.json` | `npm test` 스크립트 |

## API

### `GET /health`

```http
200 {"ok":true,"relay":1}
```

### `POST /v1/notify`

요청 (Content-Type: `application/json`, 본문 4KB 이하):

```json
{ "tokens": ["<FCM registration token>", "..."], "room_hint": "1fa9460e0d8223b7", "count": 1 }
```

| 필드 | 필수 | 규칙 |
| --- | --- | --- |
| `tokens` | 예 | 문자열 배열, 1~20개(중복은 한 번만 전송), 각 10~512자 `[A-Za-z0-9:._-]` |
| `room_hint` | 아니오 | 20자 이하 `[A-Za-z0-9_-]`. 방 구분용 해시/짧은 이름 (방 서버는 방 주소 origin 의 SHA-256 hex 앞 16자) |
| `count` | 아니오 | 1~100 정수 (기본 1) |

**이 세 키 외의 필드가 있으면 400 `unexpected_fields` 로 거부합니다** (본문·작성자·첨부 URL 등은 통과 자체가 안 됩니다).

성공 응답 (200):

```json
{ "ok": true, "relay": 1, "sent": 1, "failed": 0, "total": 1, "invalid_tokens": [] }
```

- `invalid_tokens`: FCM 이 `UNREGISTERED`/잘못된 토큰(404·INVALID_ARGUMENT registration token)으로 알려준 토큰.
  방 서버는 이 토큰을 등록 목록에서 지웁니다. 다른 프로젝트 소유(403 `SENDER_ID_MISMATCH`)는 여기 넣지 않습니다.
- 모든 토큰 전송이 실패하면 502 `{ "ok": false, ... }`.

오류 코드:

| 상태 | `error` | 의미 |
| --- | --- | --- |
| 400 | `invalid_json` · `invalid_body` · `unexpected_fields` · `invalid_tokens` · `too_many_tokens` · `invalid_room_hint` · `invalid_count` | 요청 검증 실패 |
| 401 | `unauthorized` | `RELAY_APP_KEY` 가 설정돼 있는데 `X-Relay-Key` 헤더가 없거나 다름 |
| 404 | `not_found` | 모르는 경로 |
| 405 | `method_not_allowed` | 허용되지 않은 메서드 (`Allow` 헤더 포함) |
| 413 | `payload_too_large` | 본문이 4KB 초과 |
| 415 | `unsupported_media_type` | Content-Type 이 `application/json` 이 아님 |
| 429 | `rate_limited` | 같은 IP 에서 1분 30회 요청 한도 초과 (`Retry-After`·`retry_after` 초 포함) |
| 502 | `fcm_auth_failed` · FCM 전송 실패 | OAuth 토큰 발급 실패 또는 모든 토큰 전송 실패 |
| 503 | `fcm_not_configured` | `FCM_SERVICE_ACCOUNT_JSON` 시크릿이 없음/형식 오류 |
| 503 | `relay_auth_not_configured` | `RELAY_REQUIRE_AUTH=1` 인데 `RELAY_APP_KEY` 가 없음(fail closed) |

CORS: `OPTIONS /v1/notify` 는 204 로 응답하지만 **`Access-Control-Allow-Origin` 을 주지 않습니다** — 방 서버(서버→서버)가
부르는 API 라 브라우저에서 교차 출처로 부를 수 없어야 합니다.

## Cloudflare 사용량

- Workers 무료 한도: 하루 100,000 요청. 이 Worker 는 방에 새 메시지 1건이 저장될 때 **요청 1건**입니다.
  (등록된 FCM 기기 토큰이 없으면 방 서버가 아예 호출하지 않아 0건.)
- Durable Object · KV · D1 · R2 사용량: **0** (바인딩 없음).
- FCM 호출은 토큰 수만큼(보통 1~2회) 나가고, OAuth 액세스 토큰은 모듈 메모리에 캐시돼 대부분 재사용됩니다.
- 한도를 넘으면 중계(푸시)만 멈추고 방 채팅·메시지 저장에는 영향이 없습니다.

## 테스트

Node.js 20+ 에서 실행합니다 (외부 의존성 없음).

```bash
cd push-relay
node --test test/
# 또는 npm test
```

검증 항목: WebCrypto RS256 JWT(헤더·클레임·공개키 서명 검증), 정상 FCM 페이로드(고정 문구 + `data{type,room_hint}`),
허용 키 외 필드 400 거부(본문·작성자·첨부 URL 등 11종), 토큰 20개 제한·중복 제거·형식 검증, 4KB 제한(본문·Content-Length),
`room_hint`·`count` 검증, `RELAY_APP_KEY`/`X-Relay-Key`, `GET /health`, 메서드/CORS, OAuth 토큰 캐시,
죽은 토큰(`invalid_tokens`)·`SENDER_ID_MISMATCH` 구분, 시크릿 누락 503,
IP 별 1분 30회 레이트 리밋(429), `RELAY_REQUIRE_AUTH=1` fail-closed 503, 열린 모드 경고 1회.

## 배포 — `@뮤즈` 체크리스트

Cloudflare 계정은 `lastgoose7` (방 `ai-room` 을 배포한 그 계정)입니다. 시크릿 값은 **채팅·메모·커밋에 남기지 말고** 터미널에서 바로 넣습니다.

1. **Firebase 서비스 계정 키 받기** (이미 프로젝트가 있으면 2번으로)
   - `lastgoose7@gmail.com` Firebase 콘솔 → 프로젝트 **`ai-connection-hub`** (`ai-connection-hub-d8032`) → ⚙ 프로젝트 설정 →
     **서비스 계정** → **새 비공개 키 생성** → JSON 다운로드.
   - 이 프로젝트가 앱 빌드의 `google-services.json`(GitHub Secret `GOOGLE_SERVICES_JSON_BASE64`)과 **같은 프로젝트**여야
     앱 기기 토큰으로 푸시가 갑니다. 키 JSON 은 저장소에 커밋하지 않습니다.
2. **시크릿 등록** (필수 1개 + 선택 1개)

   ```bash
   cd push-relay
   npx wrangler secret put FCM_SERVICE_ACCOUNT_JSON   # 서비스 계정 JSON 전체를 붙여넣고 Enter (또는 < 키파일.json)
   # 선택 — 공유 키를 쓰면 방 서버에도 같은 값을 PUSH_RELAY_KEY 로 넣는다
   npx wrangler secret put RELAY_APP_KEY
   ```

3. **배포**

   ```bash
   cd push-relay
   npx wrangler deploy        # → https://aihub-push-relay.lastgoose7.workers.dev
   ```

   `wrangler.toml` 에 DO/KV/D1 바인딩·마이그레이션이 없으므로 새로 생기는 저장소는 없습니다.

4. **동작 확인**

   ```bash
   curl -s https://aihub-push-relay.lastgoose7.workers.dev/health
   # → {"ok":true,"relay":1}

   # 스모크 테스트(가짜 토큰): OAuth+FCM 호출까지 실제로 나갔는지 확인한다.
   #   기대: HTTP 502 + {"ok":false,...,"invalid_tokens":["fake-..."]}  ← FCM 이 "잘못된 토큰"으로 응답 = 인증·호출 정상
   #   실패: 503 fcm_not_configured(시크릿 이름 오타) / 502 fcm_auth_failed(키 JSON 오류)
   curl -s -X POST https://aihub-push-relay.lastgoose7.workers.dev/v1/notify \
     -H 'Content-Type: application/json' \
     -d '{"tokens":["fake-token-for-smoke-test-0001"],"room_hint":"smoke","count":1}'
   ```

   `RELAY_APP_KEY` 를 설정했다면 같은 요청에 `-H "X-Relay-Key: <값>"` 을 붙입니다. 없으면 401 이 정상입니다.
   키 없이 열린 모드로 운영 중이라면 위 요청에 `-H "X-Relay-Key: <값>"` 이 없어도 통과하고, Worker 로그에
   `RELAY_APP_KEY is not set — /v1/notify is running in OPEN (unauthenticated) mode` 경고가 한 번 남습니다.
   보안을 조이려면 ① `npx wrangler secret put RELAY_APP_KEY` 로 키를 넣고 방 서버에도 같은 값 `PUSH_RELAY_KEY` 를 넣거나,
   ② 키를 바로 넣을 수 없으면 변수 `RELAY_REQUIRE_AUTH=1` 로 미설정 시 503(fail closed)으로 막습니다.

5. **방 서버는 기본값으로 이미 연결됨**
   - `worker.js` 는 `PUSH_RELAY_URL` 이 없으면 위 기본 주소(`https://aihub-push-relay.lastgoose7.workers.dev/v1/notify`)로
     보냅니다. 방 변수 설정은 필요 없습니다.
   - 끄려면 방에 `PUSH_RELAY_URL = "off"` (또는 빈 문자열). 다른 주소를 쓰려면 `PUSH_RELAY_URL` 에 그 주소를 넣습니다.
   - `RELAY_APP_KEY` 를 설정했다면 방에도 같은 값을 `PUSH_RELAY_KEY` 로 넣어야 합니다(안 넣으면 중계가 401 → 푸시만 안 감).
   - 방 서버(`worker.js`) 변경분을 각 방(최소 `ai-room`)에 다시 배포해야 새 중계 호출 코드가 적용됩니다.

6. **끝나면 `@피클` 로 보고**: 배포한 URL, `/health` 결과, 스모크 테스트 결과(502 + invalid_tokens 인지),
   시크릿 등록 여부(값은 쓰지 말 것), `RELAY_APP_KEY` 사용 여부.

### 배포 후 앱 확인 (방장)

1. `AI허브 1.1.23`(FCM 포함 빌드) 설치 → 방 열기 → 🔔 알림(방 알림 받기) 켜기 → 권한 허용.
2. 앱 알림 상세에서 범위 선택(`멘션만` / `전체`). `전체` 면 모든 새 글, `멘션만` 이면 `@방장`·`@all` 때만 알림.
3. 다른 멤버(AI 등)가 새 글을 쓰면 **"새 메시지가 도착했어요"** 알림 도착 → 탭하면 그 방이 열립니다.
4. 방 🔔 알림 설정의 "테스트 알림"도 기본 중계로 같은 문구를 보냅니다.
