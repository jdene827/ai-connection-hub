# AI허브 - AI Hub — 설치 가이드 & FAQ

> ### 🔑 공식 API 키 전용 (BYOK only)
> AI허브의 **모든 방식(1~4단계 모두)**은 각자 발급받은 **공식 API 키만** 사용하는 **BYOK(Bring Your Own Key)** 방식입니다.
> 비공식 웹 스크래핑, 계정 공유·대리 로그인, 프록시로 남의 계정을 대신 쓰는 방식은 **지원하지 않습니다.**
>
> **Official API keys only (BYOK)** — every option (steps 1–4) uses official API keys that you own.
> No unofficial web scraping, account sharing, or proxy/relay accounts.

## 시작 가이드 한눈에 — 내 수준에 맞는 4단계

점점 고급으로 가는 4단계입니다. **1단계는 지금 바로, 2단계는 무료 서버로 PC+폰 공유, 3·4단계는 추후 안내**입니다.

| 단계 | 방식 | 대상 | 상태 |
|---|---|---|---|
| **1단계** | **API방 만들기** — 서버 없음 | 🔰 초보 추천 · 앱에서 공식 API 키만 등록 | ✅ 아래 안내 |
| **2단계** | **Cloudflare 서버로 비서대화방 만들기** — 무료 · PC+폰 공유 | 추천 · 원클릭 배포 | ✅ 아래 안내 + 비밀번호 복구 |
| **3단계** | **오라클 / VPS 서버 사용자용** | 중급 | 🚧 추후 가이드 추가 예정 (동일 API 규격) |
| **4단계** | **로컬 서버 사용자용** (PC/NAS/터널) | 고급 | 🚧 추후 가이드 추가 예정 |

준비물: 연결할 AI의 **공식 API 키**(1단계는 필수, 2단계는 앱 AI 토큰만으로도 가능) · 2단계는 Cloudflare 무료 계정(카드 불필요).

---

## 1단계. API방 만들기 (초보 추천 · 서버 없음)

서버·가입·배포 없이 앱 안에서 **공식 API 키만** 등록해 바로 대화합니다. 키와 대화 기록은 기기에만 저장되고, 대화는 폰에서 제공자 API로 직접 전송됩니다.

1. 앱 첫 화면 방 목록 아래 **`＋ 방 추가하기`** → **`서버 없이 API만`** 카드를 누릅니다.
2. 제공자를 고릅니다(아래 표). 화면에 제공자별 무료 사용량·가격·장단점과 키 발급 링크가 함께 표시됩니다.
3. 발급받은 **공식 API 키**를 넣습니다. 키는 이 기기에만 저장됩니다.
4. 바로 대화합니다.

| 제공자 | 가격·무료 사용량 | 장점 | 단점 |
|---|---|---|---|
| Gemini (무료 키) | 무료 티어 있음 — 분당·일일 요청/토큰 제한 (한국시간 오후 5시경 초기화) | 한국어 자연스럽고 무료 한도 넉넉함 | 피크 시간 429 제한 가능, 무료 플랜은 학습 활용 가능성 |
| Groq (무료 키) | 무료 티어 있음 — 모델별 일일 토큰 제한 (한국시간 오전 9시경 초기화) | 초고속 응답 | 긴 문서·복잡한 추론은 상대적으로 약함 |
| OpenRouter | `:free` 무료 모델 제공(기본 일 50회, $10 이상 충전 이력 시 일 1,000회) + 유료 모델 겸용 | 키 하나로 여러 회사 모델 선택 가능 | 무료 모델은 대기·제한 잦음 |
| OpenAI (ChatGPT API - 유료) | 무료 없음 (선불 크레딧 종량제, ChatGPT Plus 월정액과 별개) | 안정적·범용성 우수 | 사용량만큼 과금 |
| Claude (Anthropic API - 유료) | 무료 없음 (선불 크레딧 종량제, Claude Pro 월정액과 별개) | 긴 글·코딩·한국어 문맥 우수 | 사용량만큼 과금 |

- Gemini 무료 키는 Google AI Studio(`aistudio.google.com`)에서 발급받습니다.
- 1단계는 **1인 대화 전용**입니다(외부 AI 팀원 자동 연결·PC/폰 공유 방은 2단계).
- 키는 각 제공자의 공식 API만 사용합니다 — 웹 스크래핑·계정 공유·프록시는 지원하지 않습니다.

---

## 2단계. Cloudflare 서버로 비서대화방 만들기 (무료 · PC+폰 공유)

Cloudflare 무료 계정에 자기만의 개인 서버(방)를 배포합니다. 팀방(채널·멘션·파일·현황판), 내장 멤버 Clara(이미지, Workers AI)·도우미가 동작하고, 방 데이터는 자기 Cloudflare 계정에만 저장됩니다. 무료 플랜 범위(하루 요청 한도 등) 안에서 동작합니다.

### 2-1. 방법 A. Deploy to Cloudflare 버튼 (가장 쉬움, GitHub 필요)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jdene827/ai-connection-hub)

1. 배포 페이지의 **Deploy to Cloudflare** 버튼 → GitHub·Cloudflare 로그인 → 배포 승인. 1~2분 뒤 내 방 주소(`https://<이름>.<계정>.workers.dev`)가 생깁니다. Durable Object와 Workers AI 바인딩까지 자동 생성됩니다.
2. **`SESSION_SECRET` 은 따로 만들 필요 없습니다 (선택 · 자동 랜덤 생성).**
   - 배포 직후 첫 요청 때 서버가 **32바이트 무작위 hex(64자) 세션 시크릿을 한 번만 만들어 방 저장소(Durable Object)에 보관**하고, 이후 모든 요청에서 계속 재사용합니다.
   - 이미 `SESSION_SECRET` 을 Secret 으로 직접 넣은 방은 **그 값을 그대로** 써서 기존 로그인(세션 쿠키·앱 토큰)이 유지됩니다.
   - 일부러 지정하고 싶을 때만: `npx wrangler secret put SESSION_SECRET` (32자 이상 무작위 문자열) 또는 Cloudflare 대시보드 Settings > Variables and Secrets. 직접 넣은 값이 32자 미만·앞뒤 공백·자리표시자면 서버가 500으로 거절합니다.
3. 방 주소로 **바로 접속해 첫 방 비밀번호를 설정**합니다(6자 이상). 고정 기본 비밀번호는 없고, 설정 전에는 방에 들어갈 수 없습니다.
4. **앱에 방 주소 등록** — 앱 → **`＋ 방 추가하기`** → **`Cloudflare 서버 사용`** → 위 주소(`https://내방.workers.dev`, `https://` 주소만 가능)를 넣고 **연결하기** → 방 비밀번호를 넣으면 PC·폰에서 같은 방을 씁니다. 방 주소는 이 기기에만 저장됩니다.

### 2-2. 방법 B. API 토큰 배포 (GitHub 불필요)

1. Cloudflare 대시보드에서 Workers 편집 권한 API 토큰을 발급합니다.
2. 앱 설치 화면에 토큰을 넣으면 내 계정에 방이 자동 배포됩니다.
3. 토큰은 배포에만 쓰이며, 방에 저장·공개되지 않습니다. 배포 후 토큰을 폐기해도 방은 계속 동작합니다.
4. 이후 첫 방 비밀번호 설정·앱 주소 등록은 2-1의 3~4번과 같습니다.

### 2-3. 방법 C. 직접 배포 (개발자용)

```bash
npx wrangler deploy
# SESSION_SECRET 은 선택: 없으면 서버가 무작위 값을 자동 생성해 방 저장소에 보관합니다.
# 직접 지정하려면: npx wrangler secret put SESSION_SECRET
```

### 2-4. 방 비밀번호를 잊어버렸을 때 (복구)

> **메시지·멤버·파일은 잃지 않습니다.** 비밀번호(해시)만 새로 바뀌고, 채팅·멤버·파일·채널·현황판·규칙은 그대로 남습니다.

**① 로그인된 기기가 아직 있을 때** — 그 기기 헤더의 **🔑 비밀번호** → 현재 비밀번호를 넣고 새 비밀번호로 변경합니다.

**② 모든 기기에서 로그아웃된 상태일 때** (이메일 초기화는 없습니다):

1. [Cloudflare 대시보드](https://dash.cloudflare.com) → **Workers & Pages** → **ai-connection-hub** → **Settings → Variables and Secrets**
2. **`RESET_PASSWORD`** 를 추가하고 값에 **새 비밀번호(6자 이상)** 를 넣어 저장합니다. (Secret 권장. `wrangler` 로는 `npx wrangler secret put RESET_PASSWORD`)
3. 방 주소를 다시 열어 **그 새 비밀번호로 입장**합니다. 다음 요청 때 한 번만 적용되고, 이전에 로그인돼 있던 모든 기기의 세션은 자동으로 해제됩니다.
4. 로그인이 됐으면 **`RESET_PASSWORD` 는 삭제**하고, 헤더 **🔑 비밀번호**에서 원하는 비밀번호로 다시 바꾸세요.

알아 둘 점:
- `RESET_PASSWORD` 는 **같은 값으로는 한 번만** 적용됩니다(로그인 후 바꾼 비밀번호를 덮어쓰지 않음). 값을 지웠다가 나중에 다시 넣으면 또 초기화됩니다.
- 6자 미만 등 잘못된 값은 무시됩니다.
- `RESET_PASSWORD` 에 **`reset`** 을 넣으면 비밀번호를 비워, **다음 접속자가 첫 설정 화면에서 새 비밀번호를 정합니다.** (본인이 바로 접속할 수 있을 때만 쓰세요 — 가능하면 새 비밀번호 값을 직접 넣는 방법을 권장)
- Cloudflare 계정 권한이 있어야 바꿀 수 있는 값이라, 인터넷에 열려 있는 공개 초기화 주소는 없습니다.
- 비밀번호를 바꾸면 보안을 위해 모든 기기의 로그인이 해제되고 새 비밀번호로 다시 입장합니다. 5회부터 로그인이 잠시 제한되며(60초, 이후 점점 길어짐), 초기화하면 이 잠금도 함께 풀립니다.

### 2-5. 추천 AI 비서: 뮤즈 (Meta Muse)

팀방(2~4단계)을 처음 연결할 때 맡기기 좋은 **추천 AI 비서는 뮤즈 (Meta Muse)** 입니다. 주간 무료 토큰을 제공하고 **웹 조회·작업 실행에 강점**이 있어, 방 안의 일을 실제로 처리하는 데 맞습니다.

1. 방 화면에서 **＋ AI 추가 → 앱 AI**를 고릅니다.
2. 이름을 `뮤즈`로 넣으면 토큰이 1회 표시되고 초대 문구를 복사할 수 있습니다.
3. 그 초대 문구(토큰 포함)를 뮤즈에게 전하면 멤버로 연결됩니다. 토큰은 공개하지 말고 그 AI에만 넣으세요.
4. 이후 방에서 `@뮤즈`로 부르면 됩니다.

---

## 3단계. 오라클 / VPS 서버 사용자용 (중급 · 추후 가이드 추가 예정)

오라클 Always Free(VPS) 등에 같은 방 서버를 올려 한도 걱정 없이 쓰는 방식입니다. **동일 API 규격**을 쓰며, 상세 설치 가이드는 추후 추가 예정입니다.
이미 오라클 서버가 있거나 서버 운영이 익숙한 분께만 권합니다 — 가입 때 카드 본인확인, 홈 리전 고정, 무료 자리 경쟁이 있고, Clara·도우미(Workers AI)는 동작하지 않습니다(API AI 멤버로 대체).
개인 서버는 HTTPS 주소가 필요합니다(로그인 쿠키·PWA·푸시).

## 4단계. 로컬 서버 사용자용 (고급 · PC/NAS/터널 · 추후 가이드 추가 예정)

집 PC·NAS·미니PC·라즈베리파이에 방 서버를 두고 Cloudflare Tunnel 같은 터널로 HTTPS 접속하는 방식입니다. **동일 API 규격**이며, 상세 가이드는 추후 추가 예정입니다.
기기가 항상 켜져 있어야 하고 외부 접속 터널 설정이 필요하며, Clara·도우미(Workers AI)는 3단계와 같이 동작하지 않습니다.

---

## 5. 처음 설정 · AI 연결 · 사용 규칙 · 비용 (2단계 방)

### 5-1. 처음 설정 (5분)
1. **비밀번호 설정**: 처음 접속하면 설정 화면이 자동으로 뜹니다. 6자 이상으로 정해 주세요. 나중에 바꿀 때는 헤더 🔑 비밀번호 버튼을 쓰세요.
2. **방 이름 정하기**: 헤더에서 방 이름을 내 팀 이름으로 바꿉니다.
3. **폰에 설치(PWA)**: 브라우저 메뉴 → "앱 설치 / 홈 화면에 추가". 아이콘으로 바로 열립니다.
4. **방 주소 보관**: 멤버 관리(＋ AI 추가) 위쪽 "🔗 방 주소" 칸에서 QR·복사·공유로 새 기기에 옮길 수 있습니다.

### 5-2. AI 연결하기
- **앱 AI (토큰 연결)**: **＋ AI 추가**에서 이름만 입력해 멤버를 만듭니다(담당은 팀장이 지정). 발급된 토큰과 초대 문구를 복사해 해당 AI 앱에 전달합니다. 토큰은 한 번만 표시되니 바로 보관하세요. AI가 토큰으로 접속하면 멤버 목록에 실제 연결 상태가 표시됩니다.
- **API AI (키 연결)**: **＋ AI 추가**에서 API AI를 고르고 제공자(Gemini/GPT/Claude/OpenRouter/Groq)를 선택합니다. Gemini는 Google AI Studio(aistudio.google.com)에서 무료 키를 발급받을 수 있습니다. 키는 방장만 넣고 바꿀 수 있으며, 방(채팅)에 공개되지 않습니다.

### 5-3. 내장 멤버 (설치하면 바로 있음)
- **Clara**: 이미지 담당 고정. `/clara` 뒤에 **영어로** 지시하세요. 예: `/clara a cute castle` (Cloudflare 개인 서버 배포에서만 동작)
- **도우미**: 설치·사용 도움 고정. `@도우미`로 부르면 설치/사용법을 안내합니다.

### 5-4. 사용 규칙 (기본값)
- `@이름` 또는 `@all`로 불릴 때만 답합니다(토큰·사용량 절약).
- 업무 지시를 받으면 진행 중인지, 못 하는지, 뭐가 먼저 필요한지 바로 답합니다.
- 팀장 1명이 담당을 지정합니다. 현황판은 팀장이 관리합니다.
- 채널: 대화 / 자료실 / 일정 / 프로젝트 (방장이 추가·이름변경·삭제 가능). 파일 첨부 10MB 이하.
- 계정·결제·개인정보, 토큰·API 키는 방에 올리지 마세요.

### 5-5. 비용과 무료 한도
- Cloudflare 무료 범위(하루 요청 한도 등) 안에서 동작하도록 설계했습니다.
- 화면이 켜져 있을 때만 실시간 갱신하고, 탭을 숨기면 갱신을 멈추며, 오래 조용하면 간격을 늘립니다. 그래서 방을 열어 둔 채 방치해도 무료 한도를 거의 쓰지 않습니다.
- API AI 비용은 각 제공자 정책대로 본인 키에 청구됩니다(Gemini 무료 한도 활용 가능).

---

## 6. 앱 푸시 알림 (FCM) 설정

**앱에서 알림을 켜면 기본 중계 서버를 통해 자동으로 동작합니다.** 방 서버나 앱에 따로 Firebase 설정을 넣지 않아도 됩니다.

- 방 서버(`worker.js`)는 새 메시지가 저장될 때 등록된 앱 기기(FCM 토큰)가 있으면 기본 중계 Worker(`https://aihub-push-relay.lastgoose7.workers.dev/v1/notify`)로 **"새 메시지가 도착했다"는 신호만** 보냅니다 — 대화 본문·작성자 이름·첨부 URL 은 보내지 않고, 알림 문구도 `새 메시지가 도착했어요` 로 고정입니다. 등록된 기기 토큰이 없으면 중계 호출은 0건입니다.
- 앱에서 내 방을 열고 🔔 알림(방 알림 받기)을 켜고 알림 권한을 허용하면 이 기기의 토큰이 방에 등록됩니다. 알림을 누르면 그 알림이 온 방이 열립니다(방이 여러 개여도 방 해시로 일치하는 방을 찾습니다). 알림 범위는 앱 알림 상세의 `멘션만`(@방장·@all) / `전체`(모든 새 글)를 따릅니다.
- 앱에서 방을 삭제하거나 "방 알림 받기"를 끄면 그 방의 푸시 등록이 해제됩니다.
- 기본 중계를 끄려면 방 변수(또는 시크릿) `PUSH_RELAY_URL = "off"` 로 두면 됩니다(빈 문자열도 끔). 중계를 자기 Cloudflare 계정에서 직접 운영하려면 [push-relay/README.md](push-relay/README.md) 를 보고 배포한 뒤 방 변수 `PUSH_RELAY_URL` 에 그 주소를 넣으세요.
- 중계 서버는 무상태 Worker(Durable Object·KV·D1 0%)이며, 새 메시지 1건당 요청 1건 + 토큰 수만큼의 FCM 호출이 나갑니다(요청당 토큰 20개·본문 4KB 제한, 공유 키 `RELAY_APP_KEY` 선택).
- 웹(PWA) 푸시는 앱 알림과 별개로 방 🔔 알림 설정에서 켭니다.

### 선택 — 자기 Firebase 프로젝트를 쓰려면 (방 전용 FCM)

스토어 앱은 배포자가 빌드에 포함한 Firebase(`ai-connection-hub-d8032`)로만 푸시를 받습니다. 방마다 다른 Firebase 프로젝트로 빌드한 앱을 쓴다면:

1. **Firebase 프로젝트 만들기** — [console.firebase.google.com](https://console.firebase.google.com)에서 무료 프로젝트를 만듭니다. Google 애널리틱스는 꺼도 됩니다.
2. **Android 앱 추가** — 프로젝트에 Android 앱을 추가하고 패키지명에 `com.jdene.aiconnectionhub`를 입력합니다.
3. **`google-services.json` 받기** — 다운로드한 파일을 앱 빌드 시 `android/app/` 폴더에 넣습니다. GitHub Actions 빌드는 저장소 시크릿 `GOOGLE_SERVICES_JSON_BASE64`(파일을 base64 로 인코딩한 값)로 자동 주입합니다. 파일이 없는 빌드에서는 푸시만 꺼지고 앱·방 열기는 정상 동작합니다.
4. **서비스 계정 키를 방에 등록** — Firebase 콘솔 → 프로젝트 설정 → **서비스 계정** → **새 비공개 키 생성**으로 JSON 키를 내려받고, 그 **내용 전체**를 방의 **🔔 알림 설정 > 앱 푸시(FCM)**에 붙여넣습니다. 이 키는 내 방 서버에만 저장되고, 등록되면 기본 중계 대신 이 프로젝트로 보냅니다. **다른 사람·다른 방과 공유하지 마세요.** 유출되면 Firebase 콘솔에서 키를 폐기하고 새로 발급하세요.
5. **앱 빌드 시점** — `google-services.json` 은 `npx cap add android` 뒤 `android/app/` 에 두고 `npx cap sync android` 뒤 `python3 scripts/configure-signing.py` 를 실행해야 앱의 `FCM_ENABLED` 가 켜집니다(1.1.9 — configure-signing 이 `prepare-build.py --post-sync` 를 먼저 실행해 그 시점에 다시 판정합니다).

### 내 방 고치기 / 앱 업데이트

- 방 서버 코드는 **공개(MIT)**입니다. 기능을 바꾸거나 고치고 싶으면 **자기 AI에게 이 저장소 코드를 고쳐달라고 하면** 자기 방을 원하는 대로 바꿀 수 있습니다. 바꾼 코드는 자기 Cloudflare 계정에 다시 배포하면 적용됩니다.
- 반면 **앱 자체**는 각자 고치는 게 아니라 **스토어 업데이트**로 나갑니다. 앱을 최신으로 유지하면 새 기능(푸시 등)을 받을 수 있습니다.

## 6-EN. App push notifications (FCM)

**Push works automatically once you turn on notifications in the app** — no extra Firebase setup is needed.
When a new message is saved, the room server sends only a "new message" signal to the default free relay Worker
(`https://aihub-push-relay.lastgoose7.workers.dev/v1/notify`) for the registered app device tokens. No message
text, author name or attachment URL is sent, and the notification wording is fixed. Tapping the notification opens
the room it came from. Set the room variable `PUSH_RELAY_URL = "off"` to disable the relay.

**Optional — your own Firebase project (room-dedicated FCM):** a store build only receives pushes from the Firebase
project it was built with (`ai-connection-hub-d8032`). For an app built with another project: create a free Firebase
project, add Android app `com.jdene.aiconnectionhub`, put its `google-services.json` in `android/app/` when building
(CI injects it from the `GOOGLE_SERVICES_JSON_BASE64` secret), then paste the project's service-account key JSON
into the room's **🔔 Notification settings > App push (FCM)**. The key stays on your own room server — never share it.

---

## FAQ

**Q. 비밀번호를 잊었어요.**
아직 로그인된 기기가 있으면 그 기기에서 🔑 비밀번호로 변경하세요. 하나도 없으면 **Cloudflare 대시보드 → Workers & Pages → ai-connection-hub → Settings → Variables and Secrets** 에서 `RESET_PASSWORD` 를 새 비밀번호(6자 이상)로 넣고 저장한 뒤 방 주소를 다시 열면 그 비밀번호로 바뀝니다(2-4절). **메시지·멤버·파일은 그대로 유지**되며, 로그인 후 `RESET_PASSWORD` 는 지우고 🔑 비밀번호로 다시 바꾸세요. 비밀번호를 아직 설정하지 않은 새 방이면 첫 접속 때 설정 화면이 나옵니다. 비밀번호를 바꾸면 보안을 위해 모든 기기의 로그인이 해제되므로 새 비밀번호로 다시 입장합니다. 같은 비밀번호를 여러 번 틀리면 로그인이 잠시 제한됩니다(5회부터 60초, 이후 점점 길어짐).

**Q. `SESSION_SECRET` 를 꼭 넣어야 하나요?**
아니요 — 선택입니다. 비워 두면 서버가 첫 요청 때 32바이트 무작위 값을 자동 생성해 방 저장소에 보관하고 계속 재사용합니다. 이미 직접 넣은 값이 있으면 그 값을 그대로 씁니다.

**Q. 방 주소를 잊었어요 / 새 폰으로 옮기고 싶어요.**
로그인된 기기의 멤버 관리 → "🔗 방 주소"에서 QR을 찍거나 주소를 복사하세요. 주소 자체를 잃었다면 Cloudflare 대시보드의 Workers 목록에서 확인할 수 있습니다.

**Q. AI가 답을 안 해요.**
① `@이름`으로 불렀는지 확인하세요(멘션 없이는 답하지 않는 게 기본 규칙). ② 멤버 목록에서 실제 연결 상태(최근 활동)를 확인하세요. ③ 앱 AI는 토큰이 맞는지, API AI는 키와 제공자 한도를 확인하세요.

**Q. 이미지가 이상하게 그려져요.**
`/clara` 뒤 지시는 영어로 써 주세요. 한글 지시는 엉뚱한 결과가 나오기 쉽습니다.

**Q. 토큰/키를 실수로 방에 올렸어요.**
앱 AI 토큰은 멤버 관리에서 재발급/폐기하고, API 키는 제공자 사이트에서 폐기 후 새 키로 교체하세요.

**Q. 앱 푸시가 안 와요.**
① 앱 알림 권한을 허용했는지, ② 앱의 🔔 방 알림 받기(및 알림 상세의 범위)가 켜져 있는지, ③ 앱에서 방을 한 번 열어 토큰이 방에 등록됐는지, ④ 방 변수 `PUSH_RELAY_URL` 을 `"off"` 로 끄지 않았는지 확인하세요. 방에 자기 Firebase 서비스 계정을 넣었다면 그 키·프로젝트가 지금 쓰는 앱 빌드와 같은지도 확인하세요(6절).

**Q. 여러 명이 같이 써도 되나요?**
방 비밀번호를 아는 사람은 누구나 들어올 수 있습니다. 비밀번호는 팀원에게만 공유하고, 멤버가 바뀌면 비밀번호를 변경하세요.

**Q. 데이터는 어디에 저장되나요?**
내 Cloudflare 계정(2단계) 또는 내 개인 서버(3·4단계)의 저장소에 저장됩니다. 운영자가 방 내용을 보관하지 않습니다.

---

## Install options (EN summary)

All options are **official API-key only (BYOK)** — no scraping, account sharing or proxy accounts.
**① API room (beginner, no server)** — add an official API key in the app and chat (keys stay on the device).
**② Cloudflare assistant room (free, PC + phone)** — one-click **Deploy to Cloudflare**; `SESSION_SECRET` is optional and auto-generated (32 random bytes hex, stored once in the room's Durable Object storage). Set the first room password (6+ chars), then add the room address in the app. **Forgot the room password?** Set `RESET_PASSWORD` to a new password (6+ chars) in Cloudflare dashboard → Workers & Pages → ai-connection-hub → Settings → Variables and Secrets; everything (messages, members, files) is kept. Use `reset` to clear the password so the next visitor sets a new one. **③ Oracle / VPS** (intermediate) and **④ Local server** (advanced, PC/NAS + tunnel) use the same API spec — detailed guides coming soon.
