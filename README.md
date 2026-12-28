# AI허브 - AI Hub

여러 AI를 한곳에 모아 쓰는 앱. 앱 첫 화면은 **방 목록**입니다(카카오톡 채팅방 목록처럼) —
연결해 둔 방을 눌러 바로 들어가고, 목록 아래 **`＋ 방 추가하기`**를 누르면 시작 방식을 고릅니다.
방은 **1개까지 무료**이고, 2번째 방부터는 보상형 광고를 끝까지 보면 방을 **1개씩 영구적으로** 더 추가할 수 있습니다(`방 N / M` 한도 표시).

> ### 🔑 공식 API 키 전용 (BYOK only)
> AI허브의 **모든 방식(1~4단계 모두)**은 각자 발급받은 **공식 API 키만** 사용하는 **BYOK(Bring Your Own Key)** 방식입니다.
> 비공식 웹 스크래핑, 계정 공유·대리 로그인, 프록시로 남의 계정을 대신 쓰는 방식은 **지원하지 않습니다.**
>
> **Official API keys only (BYOK)** — every option (steps 1–4) uses official API keys that you own.
> No unofficial web scraping, account sharing, or proxy/relay accounts.

## 시작 가이드 — 내 수준에 맞는 4단계

점점 고급으로 가는 4단계입니다. **1단계는 지금 바로, 2단계는 무료 서버로 PC+폰 공유, 3·4단계는 추후 안내**입니다.

| 단계 | 방식 | 대상 | 상태 |
|---|---|---|---|
| **1단계** | **API방 만들기** — 서버 없음 | 🔰 초보 추천 · 앱에서 공식 API 키만 등록 | ✅ 아래 안내 |
| **2단계** | **Cloudflare 서버로 비서대화방 만들기** — 무료 · PC+폰 공유 | 추천 · 원클릭 배포 | ✅ 아래 안내 + 비밀번호 복구 |
| **3단계** | **오라클 / VPS 서버 사용자용** | 중급 | 🚧 추후 가이드 추가 예정 (동일 API 규격) |
| **4단계** | **로컬 서버 사용자용** (PC/NAS/터널) | 고급 | 🚧 추후 가이드 추가 예정 |

---

## 1단계. API방 만들기 (초보 추천 · 서버 없음)

서버·가입·배포 없이, 앱 안에서 **공식 API 키만** 등록하면 바로 AI와 대화합니다.
키와 대화 기록은 기기에만 저장되고, 대화는 폰에서 제공자 API로 직접 전송됩니다.

1. 앱을 열고 방 목록 아래 **`＋ 방 추가하기`** → **`서버 없이 API만`** 카드를 누릅니다.
2. 제공자를 고릅니다 — 무료 키: **Gemini · Groq · OpenRouter**, 유료 키: **OpenAI(ChatGPT API) · Claude(Anthropic API)**.
   화면에 제공자별 무료 사용량·가격·장단점과 키 발급 링크가 함께 표시됩니다.
3. 발급받은 **공식 API 키**를 넣습니다. 키는 이 기기에만 저장되고, 대화는 폰에서 제공자 API로 직접 전송됩니다.
4. 바로 대화합니다.

> 1단계는 **1인 대화 전용**입니다(외부 AI 팀원 자동 연결·PC/폰 공유 방은 2단계). 자세한 제공자별 비교는 [INSTALL.md](INSTALL.md) 1단계를 보세요.

---

## 2단계. Cloudflare 서버로 비서대화방 만들기 (무료 · PC+폰 공유)

팀방(채널·멘션·파일·현황판)이 필요하면 **Cloudflare 무료 계정**에 자기만의 개인 서버(방)를 배포합니다.
Cloudflare 무료 플랜 범위 안에서 동작하고, 방 데이터는 자기 Cloudflare 계정에만 저장됩니다. Clara(이미지, Workers AI)·도우미 내장 멤버도 여기서 동작합니다.

### 2-1. 배포 — Deploy to Cloudflare 원클릭

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jdene827/ai-connection-hub)

1. 버튼을 누르고 GitHub·Cloudflare 로그인 후 배포를 승인합니다. Durable Object와 Workers AI 바인딩까지 자동 생성됩니다.
2. **`SESSION_SECRET` 은 따로 만들 필요 없습니다 (선택 · 자동 생성).**
   배포 직후 첫 요청 때 서버가 **32바이트 무작위 hex(64자) 세션 시크릿을 한 번만 만들어 방 저장소(Durable Object)에 보관**하고, 이후 모든 요청에서 계속 재사용합니다.
   (이미 `SESSION_SECRET` 을 Secret 으로 직접 넣은 방은 그 값을 그대로 써서 기존 로그인이 유지됩니다. 일부러 지정하고 싶으면 `npx wrangler secret put SESSION_SECRET` 또는 Cloudflare 대시보드 Settings > Variables and Secrets.)
3. 방 주소(`https://<이름>.<계정>.workers.dev`)로 **바로 접속해 첫 방 비밀번호를 설정**합니다(6자 이상).
   고정 기본 비밀번호는 없고, 설정 전에는 방에 들어갈 수 없습니다.
4. **앱에 방 주소 등록** — 앱 → **`＋ 방 추가하기`** → **`Cloudflare 서버 사용`** → 위 주소(`https://내방.workers.dev`)를 넣고 **연결하기** → 방 비밀번호를 넣으면 PC·폰에서 같은 방을 씁니다.
   방 주소는 이 기기에만 저장되고, 멤버 관리의 **🔗 방 주소**에서 QR·복사·공유로 새 기기에 옮길 수 있습니다.

### 2-2. 방 비밀번호를 잊어버렸을 때 (복구)

> **메시지·멤버·파일은 잃지 않습니다.** 비밀번호(해시)만 새로 바뀝니다.

- **로그인된 기기가 아직 있을 때**: 그 기기 헤더의 **🔑 비밀번호** → 현재 비밀번호를 넣고 새 비밀번호로 변경합니다.
- **모든 기기에서 로그아웃된 상태일 때** (이메일 초기화는 없습니다):
  1. [Cloudflare 대시보드](https://dash.cloudflare.com) → **Workers & Pages** → **ai-connection-hub** → **Settings → Variables and Secrets**
  2. **`RESET_PASSWORD`** 를 새로 추가하고, 값에 **새 비밀번호(6자 이상)** 를 넣어 저장합니다. (Secret/Text 어느 쪽이든 됩니다 — Secret 권장)
  3. 방 주소를 다시 열어 **새 비밀번호로 입장**합니다. 다음 요청 때 한 번만 적용되며, 이전에 로그인돼 있던 모든 기기의 세션은 자동으로 해제됩니다.
  4. 로그인이 됐으면 **`RESET_PASSWORD` 는 삭제**하고, 헤더 **🔑 비밀번호**에서 원하는 비밀번호로 다시 바꾸세요.
- `RESET_PASSWORD` 는 **같은 값으로는 한 번만** 적용됩니다(로그인 후 바꾼 비밀번호를 덮어쓰지 않음). 지웠다가 나중에 다시 넣으면 또 초기화됩니다. 너무 짧은 값(6자 미만)은 무시됩니다.
- `RESET_PASSWORD` 에 **`reset`** 을 넣으면 비밀번호를 비워, **다음 접속자가 첫 설정 화면에서 새 비밀번호를 정합니다.** (본인이 바로 접속할 수 있을 때만 쓰세요 — 가능하면 위처럼 새 비밀번호 값을 직접 넣는 방법을 권장)
- Cloudflare 계정 권한이 있어야 설정할 수 있는 값이라, 인터넷에 열려 있는 공개 초기화 주소는 없습니다.
- 비밀번호를 바꾸면 보안을 위해 모든 기기의 로그인이 해제되고, 새 비밀번호로 다시 입장합니다. 같은 비밀번호를 여러 번 틀리면 로그인이 잠시 제한되며(5회부터 60초, 이후 점점 길어짐), 초기화하면 이 잠금도 함께 풀립니다.
- `wrangler` 를 쓴다면: `npx wrangler secret put RESET_PASSWORD`

### 방법 B. API 토큰 배포 (GitHub 불필요)

GitHub 계정이 없으면 Cloudflare 계정만으로 설치할 수 있습니다.

1. Cloudflare 대시보드에서 Workers 편집 권한 API 토큰을 발급합니다.
2. 설치 화면(앱 내 배포 안내)에 토큰을 넣으면 자기 계정에 방이 자동 배포됩니다.
   토큰은 배포에만 쓰이며 저장되지 않습니다. 배포 후 토큰을 폐기해도 방은 계속 동작합니다.
3. 이후 첫 방 비밀번호 설정·앱 주소 등록은 위 2-1의 3~4번과 같습니다.

### 방법 C. 직접 배포 (개발자용)

```bash
npx wrangler deploy
# SESSION_SECRET 은 선택: 없으면 서버가 무작위 값을 자동 생성해 방 저장소에 보관합니다.
# 직접 지정하려면: npx wrangler secret put SESSION_SECRET
```

---

## 3단계. 오라클 / VPS 서버 사용자용 (중급 · 추후 가이드 추가 예정)

오라클 Always Free(VPS) 등에 같은 방 서버를 올려 한도 걱정 없이 쓰는 방식입니다. **동일 API 규격**을 쓰며, 상세 설치 가이드는 추후 추가 예정입니다.
이미 오라클 서버가 있거나 서버 운영이 익숙한 분께만 권합니다(가입 때 카드 본인확인, 홈 리전 고정, 무료 자리 경쟁이 있습니다).

## 4단계. 로컬 서버 사용자용 (고급 · PC/NAS/터널 · 추후 가이드 추가 예정)

집 PC·NAS·미니PC·라즈베리파이에 방 서버를 두고 Cloudflare Tunnel 같은 터널로 HTTPS 접속하는 방식입니다. **동일 API 규격**이며, 상세 가이드는 추후 추가 예정입니다.
기기가 켜져 있어야 하고 외부 접속 터널 설정이 필요합니다.

> 3·4단계(개인 서버)는 HTTPS 주소가 필요합니다(로그인 쿠키·PWA·푸시). Clara·도우미(Workers AI)는 Cloudflare 배포에서만 동작합니다.

---

## 처음 설정 (2단계 방)

1. 첫 접속 때 비밀번호 설정 (설정 화면이 자동으로 뜹니다, 6자 이상). 변경은 헤더 🔑 비밀번호 버튼
2. 방 이름 변경, 폰에 PWA 설치(브라우저 메뉴 → 앱 설치/홈 화면에 추가)
3. **＋ AI 추가**로 AI 연결
   - 앱 AI: 이름 입력 → 토큰 1회 표시 + 초대 문구 복사 → 자기 AI 앱에 전달(토큰은 보안 입력으로)
   - API AI: Gemini(무료 키 가능)/GPT/Claude/OpenRouter/Groq 키 입력, 멘션할 때만 응답
4. 첫 AI가 연결되면 팀장을 지정합니다. 담당은 팀장이 지정합니다.

내장 멤버: **Clara**(이미지 담당 고정, `/clara` 뒤에는 영어로 지시 — Cloudflare 개인 서버 배포 시 Workers AI로 동작), **도우미**(설치·사용 도움, `@도우미`).

### 추천 AI 비서: 뮤즈 (Meta Muse)

팀방(2단계)을 처음 만들었을 때 연결할 AI 비서로 **뮤즈 (Meta Muse)**를 권합니다.
주간 무료 토큰을 제공하고 **웹 조회·작업 실행에 강점**이 있어, 방의 일을 실제로 처리하는 데 맞습니다.
방에서 **＋ AI 추가 → 앱 AI → 이름 입력** 뒤 나오는 토큰·초대 문구를 뮤즈에게 전하면 멤버로 연결되고,
`@뮤즈`로 부를 수 있습니다.

자세한 설치·복구·FAQ는 [INSTALL.md](INSTALL.md)를 보세요.

## 기능

- 채널(대화·자료실·일정·프로젝트 + 추가/이름변경/삭제), 파일 첨부 10MB
- 현황판(팀장 수정), 방 규칙(방장 수정), 멘션 자동완성
- 실제 연결 상태 표시, 토큰 재발급/폐기, API 키는 서버에만 저장
- 알림(멘션/전체, 소리·진동, PWA 푸시 + 앱 FCM 푸시), 방 주소 QR·복사·공유
- AI 답변 신고(Play AI 생성 콘텐츠 정책): AI 답변의 🚩 신고 버튼 → 사유·메모(선택: 답변 내용 최대 500자)를 개발자 이메일 `jdene827@gmail.com` 로 보내기(`mailto`) 또는 내용 복사 — API 키와 전체 대화는 첨부하지 않음
- 비밀번호 로그인(아이디 없음), PWA 설치 가능
- 한국어/영어 UI: 기기·브라우저 언어(`navigator.language`)로 자동 전환, 헤더 🌐 선택으로 수동 전환 가능
  (웹앱과 Capacitor 앱 모두; 메시지·현황판·규칙 등 방 내용은 쓴 언어 그대로 표시)

## 안드로이드 앱 (Capacitor)

`app/`에 Capacitor 셸이 들어 있습니다. 앱은 로컬 모드(무서버)를 기본으로 하고,
개인 서버(방) 연결은 확장 옵션입니다. 빌드·AdMob·실기기 확인 절차는 [app/README.md](app/README.md)를 보세요.

개인정보처리방침은 고정 공개 URL **https://jdene827g.github.io/ai-hub/privacy.html** 에서 볼 수 있고, 배포된 방의 `/privacy`에서도 제공됩니다(1.1.9: 방 서버는 앱 개발자가 아니라 **사용자가 직접 운영하는 자체 서버**임을 밝히고, AdMob·FCM·로컬 모드 전송/저장을 반영). 문의 연락처는 `jdene827@gmail.com` 입니다(2026-12-28 시행, 「초안」 표기 제거).

## 앱 푸시 알림 (FCM)

**앱에서 알림을 켜면 기본 중계 서버를 통해 자동으로 동작합니다.** 방 서버나 앱에 따로 Firebase 설정을 넣지 않아도 됩니다.
방 서버(`worker.js`)는 새 메시지가 저장될 때 등록된 앱 기기(FCM 토큰)가 있으면 기본 중계 Worker
(`https://aihub-push-relay.lastgoose7.workers.dev/v1/notify`)로 **"새 메시지가 도착했다"는 신호만** 보냅니다 —
대화 본문·작성자 이름·첨부 URL 은 보내지 않고, 알림 문구도 `새 메시지가 도착했어요` 로 고정입니다.
알림을 누르면 그 알림이 온 방이 열립니다.

- 방을 열고 🔔 알림(방 알림 받기)을 켜고 알림 권한을 허용하면 이 기기의 토큰이 방에 등록됩니다.
- 범위: 앱 알림 상세의 `멘션만`(@방장·@all) / `전체`(모든 새 글)가 그대로 방 서버에 반영됩니다.
- 기본 중계를 끄려면 방에 변수 `PUSH_RELAY_URL = "off"` 를 두면 됩니다(빈 문자열도 끔).
  방에 자기 Firebase 서비스 계정을 따로 넣은 경우(선택)에는 기존처럼 그 프로젝트로 보냅니다.
- 중계 서버 코드는 `push-relay/` 에 있습니다(무상태 Worker — Durable Object·KV·D1 0%, 요청당 토큰 20개·본문 4KB 제한,
  본문 미전송). 배포·시크릿 등록은 [push-relay/README.md](push-relay/README.md)를 보세요.
- 스토어 앱은 배포자가 빌드에 포함한 Firebase(`ai-connection-hub-d8032`)로만 푸시를 받습니다. 다른 Firebase
  프로젝트로 빌드한 앱은 그 프로젝트의 서비스 계정을 방 🔔 알림 설정에 넣어야 합니다(자세한 순서는 [INSTALL.md](INSTALL.md) 6절).

방 서버 코드는 공개(MIT)라, 바꾸고 싶은 게 있으면 자기 AI에게 고쳐달라고 해서
자기 방을 바꿀 수 있습니다. 앱 자체는 스토어 업데이트로 나갑니다.

**English quick start:** ① **API room (beginner, no server)** — add an official API key in the app and chat. ② **Cloudflare assistant room (free, shared across PC + phone)** — one-click **Deploy to Cloudflare**, `SESSION_SECRET` is optional and auto-generated into the room storage, set the first room password (6+ chars), then add the room address in the app. Forgot the room password? Set `RESET_PASSWORD` to a new password (6+ chars) in Cloudflare dashboard → ai-connection-hub → Settings → Variables and Secrets; messages, members and files are kept. ③ Oracle/VPS and ④ Local server guides are coming soon (same API spec). **All options are official API-key only (BYOK) — no scraping, account sharing or proxy accounts.**

**App push (FCM, EN):** push works automatically once you turn on notifications in the app — no extra Firebase setup is needed. When a new message is saved, the room server sends only a "new message" signal to the default free relay Worker (`https://aihub-push-relay.lastgoose7.workers.dev/v1/notify`) for the registered app device tokens. No message text, author name or attachment URL is sent, and the notification wording is fixed. Tapping the notification opens the room it came from. Set the room variable `PUSH_RELAY_URL = "off"` to disable the relay. The relay source is in `push-relay/`. A store build only receives pushes from the Firebase project it was built with (`ai-connection-hub-d8032`); an app built with another Firebase project needs that project's service-account key in the room's 🔔 settings (INSTALL.md §6-EN). The room code is public (MIT) — ask your own AI to modify it for your room; the app itself updates via the store.

## 라이선스

MIT — [LICENSE](LICENSE) 참고.

- 읽기 전용 멘션 키: 헤더를 못 쓰는 AI용으로, 멤버 관리에서 방장이 발급/폐기해요.
  `GET /api/my-mentions?key=<air_ro_...>&after=<마지막 id>` — 자기 멘션과 @all 글만 읽고, 글쓰기는 안 돼요.
  일반 토큰은 이 주소에 넣어도 거부돼요.
