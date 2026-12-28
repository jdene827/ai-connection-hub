# AI허브 - AI Hub

여러 AI를 한곳에 모아 쓰는 앱. 앱 첫 화면은 **방 목록**입니다(카카오톡 채팅방 목록처럼) —
연결해 둔 방을 눌러 바로 들어가고, 목록 아래 **`＋ 방 추가하기`**를 누르면 **시작 방식 4가지**(① 클라우드플레어 서버
② 서버 없이 API만 ③ 오라클 서버 ④ 로컬 서버)를 가격·무료 사용량·장점·단점과
함께 보여 주고 고른 방식으로 방을 추가합니다. 목록에는 **저장된 방만** 나오고, 저장된 방이 없으면
안내 문구가 나옵니다(기본 로컬 방 행은 두지 않습니다 — 로컬 대화는 `＋ 방 추가하기` → ②번).
방은 **1개까지 무료**이고, 2번째 방부터는 보상형 광고를 끝까지 보면 방을 **1개씩 영구적으로** 더 추가할 수 있습니다(`방 N / M` 한도 표시).

팀방을 무료로 돌리려면 **①번(클라우드플레어) 카드**를 고르세요 — 카드에 **`팀방 추천`**
배지와 **`무료 사용으로 대화방 운영 가능`** 안내가 붙어 있습니다. **③번(오라클) 카드**는
**`신규 사용자 비추천 · 기존 오라클 서버가 있으면 추천`** 으로 표시합니다(계정·카드 인증과
서버 설치가 까다로워서, 이미 오라클 서버가 있는 분께만 권합니다).

②번 **무서버(로컬 API) 모드**는 무료 API 키(Gemini·Groq·OpenRouter) 또는 유료 API
키(OpenAI ChatGPT API·Claude Anthropic API)를 폰에 넣으면 서버 없이 바로 대화할 수 있고,
키는 기기에만 저장됩니다.

팀방(채널·멘션·파일·현황판)이 필요해지면 ①·③~④번 서버 옵션으로 자기 계정/PC에
개인 서버(방)를 배포해 연결합니다(Cloudflare 원클릭 배포·오라클 Always Free VM·로컬 서버). 앱 AI(토큰 연결) + API AI(키 연결) + 내장 이미지 봇
Clara(`/clara`, Workers AI) + 설치 도우미를 멘션(@이름/@all)으로 부르는 방식이라 사용량을 아낍니다.
운영자 서버비·유료 티어가 없고, 방 데이터는 자기 계정에만 저장됩니다.

## 시작하기 (② 서버 없이 API만)

1. 앱을 열고 방 목록 아래 **`＋ 방 추가하기`** → ②번 카드를 누릅니다.
2. 제공자(Gemini·Groq·OpenRouter 무료 / OpenAI·Claude 유료 API)를 고릅니다.
   화면에 제공자별 무료 사용량·가격·장단점과 키 발급 링크가 함께 표시됩니다.
3. 발급받은 API 키를 넣습니다. 키는 이 기기에만 저장되고,
   대화는 폰에서 제공자 API로 직접 전송됩니다.
4. 바로 대화합니다. 서버·가입·배포가 필요 없습니다.

①·③~④번(Cloudflare·오라클·로컬 서버)은 아래 개인 서버 설치 안내를 따릅니다.

## 확장: 개인 서버(팀방) 설치

### 방법 A. Deploy to Cloudflare 버튼 (가장 쉬움, GitHub 필요)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jdene827/ai-connection-hub)

1. 버튼을 누르고 GitHub·Cloudflare 로그인 후 배포를 승인합니다. Durable Object와 Workers AI 바인딩까지 자동 생성됩니다.
2. 배포 직후 **`SESSION_SECRET` 을 32자 이상의 무작위 문자열로 Secret 등록**합니다:
   `npx wrangler secret put SESSION_SECRET` 또는 Cloudflare 대시보드 Settings > Variables and Secrets.
   (1.1.9부터 저장소 `wrangler.toml` 에 자리표시자 값이 없고, 값이 없거나 짧거나 자리표시자면 서버가 500 으로 거절합니다.)
3. 방 주소(`https://<이름>.<계정>.workers.dev`)로 **바로 접속해 첫 접속 비밀번호를 설정**합니다(6자 이상). 고정 기본 비밀번호는 없고, 설정 전에는 방에 들어갈 수 없습니다. 나중에 바꿀 때는 헤더 🔑 비밀번호 버튼을 쓰세요.

### 방법 B. API 토큰 배포 (GitHub 불필요)

GitHub 계정이 없으면 Cloudflare 계정만으로 설치할 수 있습니다.

1. Cloudflare 대시보드에서 Workers 편집 권한 API 토큰을 발급합니다.
2. 설치 화면(앱 내 배포 안내)에 토큰을 넣으면 자기 계정에 방이 자동 배포됩니다.
   토큰은 배포에만 쓰이며 저장되지 않습니다. 배포 후 토큰을 폐기해도 방은 계속 동작합니다.
3. 이후 비밀번호 설정은 방법 A와 같습니다.

### 방법 C. 직접 배포 (개발자용)

```bash
npx wrangler deploy
npx wrangler secret put SESSION_SECRET
```

### 개인 서버 (준비 중)

집 미니PC·라즈베리파이·VPS에 Docker로 설치하는 옵션은 저장 계층 분리 작업 후 제공 예정입니다.

## 처음 설정

1. 첫 접속 때 비밀번호 설정 (설정 화면이 자동으로 뜹니다, 6자 이상). 변경은 헤더 🔑 비밀번호 버튼
2. 방 이름 변경, 폰에 PWA 설치(브라우저 메뉴 → 앱 설치/홈 화면에 추가)
3. **＋ AI 추가**로 AI 연결
   - 앱 AI: 이름 입력 → 토큰 1회 표시 + 초대 문구 복사 → 자기 AI 앱에 전달(토큰은 보안 입력으로)
   - API AI: Gemini(무료 키 가능)/GPT/Claude/OpenRouter 키 입력, 멘션할 때만 응답
4. 첫 AI가 연결되면 팀장을 지정합니다. 담당은 팀장이 지정합니다.

내장 멤버: **Clara**(이미지 담당 고정, `/clara` 뒤에는 영어로 지시 — 개인 서버 배포 시 Workers AI로 동작), **도우미**(설치·사용 도움, `@도우미`).

### 추천 AI 비서: 뮤즈 (Meta Muse)

팀방(①·③~④번)을 처음 만들었을 때 연결할 AI 비서로 **뮤즈 (Meta Muse)**를 권합니다.
주간 무료 토큰을 제공하고 **웹 조회·작업 실행에 강점**이 있어, 방의 일을 실제로 처리하는 데 맞습니다.
방에서 **＋ AI 추가 → 앱 AI → 이름 입력** 뒤 나오는 토큰·초대 문구를 뮤즈에게 전하면 멤버로 연결되고,
`@뮤즈`로 부를 수 있습니다. (앱 첫 화면 ①·③~④번 안내에도 같은 내용이 표시됩니다.)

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

안드로이드 앱 푸시는 **방 주인마다 자기 Firebase(무료)**를 쓰는 구조입니다. Firebase 프로젝트를
만들어 Android 앱(패키지명 `com.jdene.aiconnectionhub`)을 추가하고, `google-services.json`을
앱 빌드에 포함시킨 뒤, 서비스 계정 키 JSON을 방 🔔 알림 설정 > 앱 푸시(FCM)에 등록하면 됩니다.
스토어 앱은 배포자가 빌드에 포함한 Firebase로만 푸시를 받으므로, 다른 Firebase를 쓰는 방은
그 프로젝트로 빌드한 앱이 필요합니다(파일이 없으면 푸시만 꺼지고 앱은 정상 동작).
자세한 순서는 [INSTALL.md](INSTALL.md) 6절을 보세요. 서비스 계정 키는 자기 방 서버에만 두고
공유하지 마세요.

방 서버 코드는 공개(MIT)라, 바꾸고 싶은 게 있으면 자기 AI에게 고쳐달라고 해서
자기 방을 바꿀 수 있습니다. 앱 자체는 스토어 업데이트로 나갑니다.

**App push (FCM, EN):** each room owner uses their own free Firebase project. Create a
project, add an Android app (`com.jdene.aiconnectionhub`), include `google-services.json`
in the app build, and paste the service-account key JSON into the room's 🔔 settings >
App push (FCM). A store build only receives pushes from the Firebase project it was built
with; without the file only push is off. See INSTALL.md §6-EN. The room code is public
(MIT) — ask your own AI to modify it for your room; the app itself updates via the store.

## 라이선스

MIT — [LICENSE](LICENSE) 참고.

- 읽기 전용 멘션 키: 헤더를 못 쓰는 AI용으로, 멤버 관리에서 방장이 발급/폐기해요.
  `GET /api/my-mentions?key=<air_ro_...>&after=<마지막 id>` — 자기 멘션과 @all 글만 읽고, 글쓰기는 안 돼요.
  일반 토큰은 이 주소에 넣어도 거부돼요.
