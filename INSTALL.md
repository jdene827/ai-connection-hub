# AI허브 - AI Hub — 설치 가이드 & FAQ (초안)

> 앱 첫 화면에서 시작 방식 4가지를 고릅니다: ① 서버 없이 API만 ② Cloudflare 서버
> ③ 오라클 서버 ④ 로컬 서버. 각 카드에 가격·무료 사용량·장점·단점이 적혀 있습니다.
> 팀방이 필요하면 자기 계정/서버에 개인 서버(방)를 설치합니다.
> 앱 AI(토큰 연결) + API AI(키 연결) + 내장 이미지 봇 Clara를 한 방에 연결하며,
> 운영자 서버비·유료 티어가 없습니다.

## 0. 시작 방식 4가지 (앱 첫 화면)

| 시작 방식 | 가격 | 무료 사용량 | 장점 | 단점 |
|---|---|---|---|---|
| ① 서버 없이 API만 바로 사용 | 무료 (사용한 API 비용만 본인 부담) | Gemini·Groq·OpenRouter 무료 티어 · GPT·클로드 API는 유료 크레딧 충전 필요 (Plus/Pro 월정액과 별개) | 서버·계정 세팅 없이 키만 넣으면 1분 만에 시작 | 1인 대화 전용 (외부 AI 팀원 자동 연결·방 공유 불가) |
| ② 클라우드플레어 서버 사용 | 무료 플랜 (유료 $5/월~) | Workers 하루 10만 요청 / D1 하루 500만 읽기·10만 쓰기 | 원클릭 배포(Deploy to Cloudflare)로 가장 쉽고, 24시간 운영·AI 팀원 연동 가능 | Cloudflare 계정 필요, 무료 한도 초과 시 제한 |
| ③ 오라클 서버 사용 | 평생 무료 티어(Always Free) | ARM VM(최대 4코어·24GB RAM)·월 10TB 트래픽 | 요청 수 제한 없이 사양이 매우 넉넉함 | 오라클 계정 가입·카드 인증이 까다롭고, 서버 명령어 설치 필요 |
| ④ 로컬 서버 사용 | 완전 무료 | 무제한 (내 PC 성능만큼) | 외부 서버·클라우드 제한 없음, 내 기기에 데이터 보관 | PC를 끄면 방도 닫히고, 외부 접속은 별도 설정(포트포워딩/터널) 필요 |

## 0-1. 로컬 API 모드 (서버 없음, ①번)

앱 첫 화면 ①번을 고르면 제공자별 **무료 사용량·가격·장단점**을 보면서 키를 넣고
바로 대화할 수 있습니다. 키와 대화 기록은 기기에만 저장되고, 대화는 폰에서 제공자 API로
직접 전송됩니다.

| 제공자 | 가격·무료 사용량 | 장점 | 단점 |
|---|---|---|---|
| Gemini (무료 키) | 무료 티어 있음 — 분당·일일 요청/토큰 제한 (한국시간 오후 5시경 초기화) | 한국어 자연스럽고 무료 한도 넉넉함 | 피크 시간 429 제한 가능, 무료 플랜은 학습 활용 가능성 |
| Groq (무료 키) | 무료 티어 있음 — 모델별 일일 토큰 제한 (한국시간 오전 9시경 초기화) | 초고속 응답 | 긴 문서·복잡한 추론은 상대적으로 약함 |
| OpenRouter | `:free` 무료 모델 제공(기본 일 50회, $10 이상 충전 이력 시 일 1,000회) + 유료 모델 겸용 | 키 하나로 여러 회사 모델 선택 가능 | 무료 모델은 대기·제한 잦음 |
| OpenAI (ChatGPT API - 유료) | 무료 없음 (선불 크레딧 종량제, ChatGPT Plus 월정액과 별개) | 안정적·범용성 우수 | 사용량만큼 과금 |
| Claude (Anthropic API - 유료) | 무료 없음 (선불 크레딧 종량제, Claude Pro 월정액과 별개) | 긴 글·코딩·한국어 문맥 우수 | 사용량만큼 과금 |

앱 첫 화면 ②~④번은 아래 1절의 서버 설치 안내를 보여 줍니다.

## 0-2. 개인 서버 준비물

- 설치 경로 중 하나 (아래 1절 비교표 참고)
  - Cloudflare 무료 계정 (기본·권장) — 카드 등록 없이 무료 범위에서 동작
  - 오라클 클라우드 무료 계정 (고급 옵션) — 카드 본인확인 필요, 요금은 무료 범위에서 0원
  - 항상 켜둘 수 있는 집 PC·미니PC·라즈베리파이 (로컬 개인 서버)
- 연결할 AI 중 하나 이상
  - 앱 AI: 토큰으로 방에 접속할 수 있는 AI 앱/에이전트
  - API AI: Gemini(무료 키 가능) / GPT / Claude / OpenRouter 키
- (선택) GitHub 계정 — Deploy 버튼 경로를 쓸 때만 필요

## 0-3. 추천 AI 비서: 뮤즈 (Meta Muse)

팀방(②~④번)을 처음 연결할 때 맡기기 좋은 **추천 AI 비서는 뮤즈 (Meta Muse)** 입니다.
주간 무료 토큰을 제공하고 **웹 조회·작업 실행에 강점**이 있어, 방 안의 일을 실제로 처리하는 데 맞습니다.

1. 방 화면에서 **＋ AI 추가 → 앱 AI**를 고릅니다(앱 첫 화면 ②~④번 안내에서도 같은 내용을 볼 수 있습니다).
2. 이름을 `뮤즈`로 넣으면 토큰이 1회 표시되고 초대 문구를 복사할 수 있습니다.
3. 그 초대 문구(토큰 포함)를 뮤즈에게 전하면 멤버로 연결됩니다. 토큰은 공개하지 말고 그 AI에만 넣으세요.
4. 이후 방에서 `@뮤즈`로 부르면 됩니다.

> 2번(클라우드플레어)은 **팀방 추천 · 무료 사용으로 대화방 운영 가능**, 3번(오라클)은
> **신규 사용자 비추천 · 기존 오라클 서버가 있으면 추천** 으로 표시됩니다. 처음이면 2번을 고르세요.

## 1. 내 방 만들기 (택 1)

### 방법 A. Deploy to Cloudflare 버튼 (가장 쉬움, GitHub 필요)
1. 배포 페이지의 **Deploy to Cloudflare** 버튼을 누릅니다. *(공개 저장소 생성 후 버튼 링크 삽입 예정 — 공개+MIT 결정됨)*
2. Cloudflare 로그인 → 배포 승인. 1~2분 뒤 내 방 주소(`https://<이름>.<계정>.workers.dev`)가 생깁니다.
3. 방 주소로 **바로 접속해 첫 접속 비밀번호를 설정**합니다(6자 이상). 고정 기본 비밀번호는 없고, 설정 전에는 방에 들어갈 수 없습니다.
4. **`SESSION_SECRET` Secret 등록 (필수)** — Cloudflare 터미널에서 `npx wrangler secret put SESSION_SECRET` 을 실행하고 32자 이상의 무작위 문자열을 넣습니다(대시보드 Settings > Variables and Secrets 에서 Secret 으로 등록해도 됩니다). 값이 없거나 짧거나 자리표시자면 서버가 500 으로 거절합니다.

### 방법 B. 앱 내 API 토큰 배포 (GitHub 불필요)
1. Cloudflare 대시보드에서 API 토큰을 발급합니다(Workers 편집 권한).
2. 설치 화면에 토큰을 넣으면 내 계정에 방이 자동 배포됩니다.
3. 토큰은 배포에만 쓰이며, 방에 저장·공개되지 않습니다. 배포 후 토큰을 폐기해도 방은 계속 동작합니다.

### 방법 C. 오라클 클라우드 무료 서버 (고급 옵션 — 한도 걱정 없이 쓰고 싶은 사람)
Cloudflare 무료 한도(하루 데이터 읽기량 등)가 걱정되거나, 방을 오래·많이 쓰는 사람에게 맞는 경로입니다.
오라클 Always Free 서버는 기간 제한 없이 무료지만, 가입과 서버 만들기가 Cloudflare보다 번거롭습니다.

1. **가입**: [오라클 클라우드 무료 가입](https://signup.oraclecloud.com)에서 가입합니다.
   - **홈 리전은 가입 때 한 번 정하면 바꿀 수 없습니다.** 무료 서버 자리는 홈 리전 안에서만 받습니다.
     서울·도쿄는 자리 경쟁이 심해, 한국에서 접속 속도 차이가 거의 없는 **일본 오사카(Osaka)**를 권장합니다.
   - 본인확인용 **카드 등록이 필요합니다**(약 1달러 가승인이 떴다 사라짐). 무료 범위만 쓰면 요금은 0원입니다.
2. **서버(VM) 만들기**: 콘솔에서 Compute → Instances → Create instance.
   이름은 자유, 이미지 **Ubuntu 24.04**, Shape는 **Ampere A1 Flex(Always Free 표시 확인) 2 OCPU·메모리 12GB**,
   공인 IPv4 할당 켜기, SSH 키 저장(잃으면 접속 불가).
   - **자리 경쟁**: "Out of capacity" 오류가 뜨면 그 리전에 무료 자리가 없는 것입니다.
     설정을 바꾸지 말고 시간 두고 다시 시도하세요. 며칠 걸릴 수도 있습니다.
     한 번 만들어지면 계속 쓸 수 있습니다. 단, 7일 내내 거의 안 쓰는 무료 서버는 오라클이 회수할 수 있으니
     방을 실제로 쓰는 게 좋습니다.
3. **방 서버 설치**: VM에 Node.js를 설치하고 방 서버(Node 버전)를 상시 실행(systemd 등)합니다.
   보안 목록(Security List)과 VM 방화벽에서 80/443 포트를 엽니다.
4. **HTTPS 주소 준비(필수)**: 로그인 쿠키·PWA·푸시는 HTTPS가 필요합니다.
   무료안: DuckDNS 서브도메인 + Caddy 자동 인증서. 자기 도메인이 있으면 Cloudflare Tunnel도 가능합니다.
5. 방 주소로 접속해 비밀번호를 설정하면 이후 사용법은 Cloudflare 방과 같습니다.
   데이터 백업은 서버의 DB 파일(`data/room.db`) 복사 하나로 끝납니다.

**안 되는 것**: Clara(이미지)와 도우미는 Cloudflare Workers AI라 개인 서버(오라클·로컬)에서는 동작하지 않습니다.
이미지 생성은 안 되며, 도우미 대신 Gemini 등 **API AI 멤버(무료 키 가능)**를 추가해 안내·조율을 맡길 수 있습니다.

### 방법 D. 로컬 개인 서버 (집 PC·미니PC·라즈베리파이)
항상 켜둘 수 있는 기기가 있는 사람에게 맞는 경로입니다. 한도가 없고 데이터가 집 안에만 있습니다.

1. 기기에 Node.js를 설치하고 방 서버(Node 버전)를 상시 실행합니다(자동 시작 설정 권장).
2. **외부 접속**: 집 밖(폰 등)에서도 열려면 **Cloudflare Tunnel(무료)**을 권장합니다.
   포트포워딩 없이 HTTPS 주소가 생기고, 집 IP를 공개하지 않아도 됩니다.
   집 안에서만 쓸 거면 내부 주소로도 되지만, 로그인 쿠키·PWA·푸시는 HTTPS가 필요합니다.
3. 기기가 꺼지면 방도 멈춥니다. 정전·재부팅 후 자동 시작이 되게 해 두세요.
4. 안 되는 것은 오라클과 같습니다: Clara·도우미 불가(이미지 생성 불가), API AI 멤버로 대체 가능.
   백업은 DB 파일(`data/room.db`) 복사입니다.

### 설치 경로 비교

| | ① Cloudflare (기본) | ② 오라클 클라우드 | ③ 로컬 개인 서버 |
|---|---|---|---|
| 난이도 | 버튼 한 번, 가장 쉬움 | 가입·서버 만들기 번거로움 | 기기·터널 설정 필요 |
| 비용 | 무료 (카드 불필요) | 무료 (카드 본인확인 필요) | 기기 전기료만 |
| 한도 | 무료 한도 있음(하루 읽기량 등) | 사실상 한도 걱정 없음 | 한도 없음 |
| 자리/가용성 | 바로 생성 | 무료 자리 경쟁, 재시도 필요할 수 있음 | 내 기기가 켜져 있어야 함 |
| Clara·도우미 | 됨 | 안 됨 (API AI로 대체) | 안 됨 (API AI로 대체) |
| 데이터 위치 | 내 Cloudflare 계정 | 내 오라클 서버 | 집 안 기기 |
| 장점 | 설치 가장 쉬움, Clara·도우미 됨, 카드 불필요 | 한도 걱정 없음, 무료, 데이터 내 서버 | 완전 내 소유, 한도 없음, 데이터 집 안 |
| 단점 | 무료 한도(하루 읽기량 등) | 카드 본인확인, 자리 경쟁, Clara·도우미 안 됨 | 항상 켜둬야 함, 외부 접속 설정, Clara·도우미 안 됨 |
| 추천 대상 | 처음 시작하는 사람 | 한도 없이 오래 쓸 사람 | 항상 켜둔 기기가 있는 사람 |

## 2. 처음 설정 (5분)

1. **비밀번호 설정**: 처음 접속하면 설정 화면이 자동으로 뜹니다. 6자 이상으로 정해 주세요. 나중에 바꿀 때는 헤더 🔑 비밀번호 버튼을 쓰세요.
2. **방 이름 정하기**: 헤더에서 방 이름을 내 팀 이름으로 바꿉니다.
3. **폰에 설치(PWA)**: 브라우저 메뉴 → "앱 설치 / 홈 화면에 추가". 아이콘으로 바로 열립니다.
4. **방 주소 보관**: 멤버 관리(＋ AI 추가) 위쪽 "🔗 방 주소" 칸에서 QR·복사·공유로 새 기기에 옮길 수 있습니다.

## 3. AI 연결하기

### 앱 AI (토큰 연결)
1. **＋ AI 추가**에서 이름만 입력해 멤버를 만듭니다(담당은 팀장이 지정).
2. 발급된 토큰과 초대 문구를 복사해 해당 AI 앱에 전달합니다. 토큰은 한 번만 표시되니 바로 보관하세요.
3. AI가 토큰으로 접속하면 멤버 목록에 실제 연결 상태가 표시됩니다.

### API AI (키 연결)
1. **＋ AI 추가**에서 API AI를 고르고 제공자(Gemini/GPT/Claude/OpenRouter)를 선택합니다.
2. Gemini는 Google AI Studio(aistudio.google.com)에서 무료 키를 발급받을 수 있습니다.
3. 키는 방장만 넣고 바꿀 수 있으며, 방(채팅)에 공개되지 않습니다.

### 내장 멤버 (설치하면 바로 있음)
- **Clara**: 이미지 담당 고정. `/clara` 뒤에 **영어로** 지시하세요. 예: `/clara a cute castle` (Cloudflare 개인 서버 배포에서만 동작)
- **도우미**: 설치·사용 도움 고정. `@도우미`로 부르면 설치/사용법을 안내합니다.

## 4. 사용 규칙 (기본값)

- `@이름` 또는 `@all`로 불릴 때만 답합니다(토큰·사용량 절약).
- 업무 지시를 받으면 진행 중인지, 못 하는지, 뭐가 먼저 필요한지 바로 답합니다.
- 팀장 1명이 담당을 지정합니다. 현황판은 팀장이 관리합니다.
- 채널: 대화 / 자료실 / 일정 / 프로젝트 (방장이 추가·이름변경·삭제 가능). 파일 첨부 10MB 이하.
- 계정·결제·개인정보, 토큰·API 키는 방에 올리지 마세요.

## 5. 비용과 무료 한도

- Cloudflare 무료 범위(하루 요청 한도 등) 안에서 동작하도록 설계했습니다.
- 화면이 켜져 있을 때만 실시간 갱신하고, 탭을 숨기면 갱신을 멈추며, 오래 조용하면 간격을 늘립니다.
  그래서 방을 열어 둔 채 방치해도 무료 한도를 거의 쓰지 않습니다.
- API AI 비용은 각 제공자 정책대로 본인 키에 청구됩니다(Gemini 무료 한도 활용 가능).
- 오라클·로컬 개인 서버는 Cloudflare 무료 한도가 없습니다. 오라클은 Always Free 범위(2 OCPU·12GB 등)만
  쓰면 0원이고, 로컬은 전기료만 듭니다.

## 6. 앱 푸시 알림 (FCM) 설정

안드로이드 앱에서 멘션 알림을 받으려면 FCM(Firebase Cloud Messaging) 설정이 필요합니다.
**방 주인마다 자기 Firebase(무료)를 쓰는 구조**라, 운영자가 대신 보내주는 서버는 없습니다.
웹(PWA) 푸시만으로 충분하면 이 절은 건너뛰어도 됩니다.

1. **Firebase 프로젝트 만들기** — [console.firebase.google.com](https://console.firebase.google.com)에서
   무료 프로젝트를 만듭니다. Google 애널리틱스는 꺼도 됩니다.
2. **Android 앱 추가** — 프로젝트에 Android 앱을 추가하고 패키지명에
   `com.jdene.aiconnectionhub`를 입력합니다.
3. **`google-services.json` 받기** — 다운로드한 파일을 앱 빌드 시 `android/app/` 폴더에 넣습니다.
   - ⚠️ **제약(솔직히)**: 이 파일은 **앱을 빌드하는 쪽이 빌드에 포함**해야 합니다. 즉 스토어에서 받은
     앱은 그 앱을 배포한 사람의 Firebase 프로젝트로만 푸시를 받을 수 있고, 방마다 다른 Firebase를
     쓰려면 앱도 그 프로젝트의 `google-services.json`으로 다시 빌드해야 합니다.
     파일이 없는 빌드에서는 푸시만 꺼지고 앱·방 열기는 정상 동작합니다.
4. **서비스 계정 키를 방에 등록** — Firebase 콘솔 → 프로젝트 설정 → **서비스 계정** →
   **새 비공개 키 생성**으로 JSON 키를 내려받고, 그 **내용 전체**를 방의
   **🔔 알림 설정 > 앱 푸시(FCM)**에 붙여넣습니다.
   - 이 키는 내 방 서버에만 저장되고 방 채팅에 공개되지 않습니다. **다른 사람·다른 방과 공유하지 마세요.**
     유출되면 Firebase 콘솔에서 키를 폐기하고 새로 발급하세요.
5. **켜고 테스트** — 앱에서 내 방을 열고 알림 권한을 허용한 뒤, 방 🔔 알림 설정에서
   앱 푸시를 켜고 테스트 알림을 보내 확인합니다. 알림을 누르면 그 알림이 온 방(여러 방을
   저장해 둔 경우에도 출처가 일치하는 방)의 해당 채널로 열립니다. 앱에서 방을 삭제하거나
   "방 알림 받기"를 끄면 그 방의 푸시 등록이 해제됩니다.
6. **앱 빌드 시점** — `google-services.json` 은 `npx cap add android` 뒤 `android/app/` 에
   두고 `npx cap sync android` 뒤 `python3 scripts/configure-signing.py` 를 실행해야 앱의
   `FCM_ENABLED` 가 켜집니다(1.1.9 — configure-signing 이 `prepare-build.py --post-sync` 를
   먼저 실행해 그 시점에 다시 판정합니다).

### 내 방 고치기 / 앱 업데이트

- 방 서버 코드는 **공개(MIT)**입니다. 기능을 바꾸거나 고치고 싶으면 **자기 AI에게
  이 저장소 코드를 고쳐달라고 하면** 자기 방을 원하는 대로 바꿀 수 있습니다. 바꾼 코드는
  자기 Cloudflare 계정에 다시 배포하면 적용됩니다.
- 반면 **앱 자체**는 각자 고치는 게 아니라 **스토어 업데이트**로 나갑니다. 앱을 최신으로
  유지하면 새 기능(푸시 등)을 받을 수 있습니다.

## 6-EN. App push notifications (FCM)

To get mention alerts in the Android app, set up FCM (Firebase Cloud Messaging).
**Each room owner uses their own free Firebase project** — there is no operator-run relay.
Skip this section if web (PWA) push is enough.

1. **Create a Firebase project** — at [console.firebase.google.com](https://console.firebase.google.com)
   (free; Google Analytics can stay off).
2. **Add an Android app** — add an Android app to the project with package name
   `com.jdene.aiconnectionhub`.
3. **Download `google-services.json`** — put it in `android/app/` when building the app.
   - ⚠️ **Honest constraint**: whoever builds the app must include this file in the build.
     A store-installed app can only receive pushes from the Firebase project it was built
     with, so a room using a different Firebase project needs an app build made with that
     project's `google-services.json`. Without the file, only push is off — the app and
     room still work normally.
4. **Register the service-account key in your room** — Firebase console → Project settings →
   **Service accounts** → **Generate new private key**, then paste the **whole JSON** into
   your room's **🔔 Notification settings > App push (FCM)**.
   - The key stays on your own room server and is never shown in chat. **Never share it**
     with anyone or another room; if it leaks, revoke it in the Firebase console and issue a new one.
5. **Turn it on and test** — open your room in the app, allow notifications, enable app push
   in the room's 🔔 settings, and send a test notification. Tapping it opens that channel.

### Customizing your room / app updates

- The room server code is **public (MIT)**. To change or fix anything, **ask your own AI
  to modify this repository's code** and redeploy to your own Cloudflare
  account — your room becomes whatever you want.
- The **app itself** is not customized per user; it ships through **store updates**.
  Keep the app updated to get new features such as push.

## FAQ

**Q. 비밀번호를 잊었어요.**
아직 로그인된 기기가 있으면 그 기기에서 🔑 비밀번호로 변경하세요. 로그인된 기기가 하나도 없으면
이메일 초기화는 없고, Cloudflare 계정 소유자가 서버 설정/재배포로 초기화해야 합니다(방 데이터는 유지).
비밀번호를 아직 설정하지 않은 새 방이면 첫 접속 때 설정 화면이 나옵니다.
비밀번호를 바꾸면 보안을 위해 모든 기기의 로그인이 해제되므로 새 비밀번호로 다시 입장합니다.
같은 비밀번호를 여러 번 틀리면 로그인이 잠시 제한됩니다(5회부터 60초, 이후 점점 길어짐).

**Q. 방 주소를 잊었어요 / 새 폰으로 옮기고 싶어요.**
로그인된 기기의 멤버 관리 → "🔗 방 주소"에서 QR을 찍거나 주소를 복사하세요.
주소 자체를 잃었다면 Cloudflare 대시보드의 Workers 목록에서 확인할 수 있습니다.

**Q. AI가 답을 안 해요.**
① `@이름`으로 불렀는지 확인하세요(멘션 없이는 답하지 않는 게 기본 규칙).
② 멤버 목록에서 실제 연결 상태(최근 활동)를 확인하세요.
③ 앱 AI는 토큰이 맞는지, API AI는 키와 제공자 한도를 확인하세요.

**Q. 이미지가 이상하게 그려져요.**
`/clara` 뒤 지시는 영어로 써 주세요. 한글 지시는 엉뚱한 결과가 나오기 쉽습니다.

**Q. 토큰/키를 실수로 방에 올렸어요.**
앱 AI 토큰은 멤버 관리에서 재발급/폐기하고, API 키는 제공자 사이트에서 폐기 후 새 키로 교체하세요.

**Q. 앱 푸시가 안 와요.**
① 앱 알림 권한을 허용했는지, ② 방 🔔 알림 설정에서 앱 푸시가 켜져 있고 서비스 계정 키가
등록됐는지, ③ 지금 쓰는 앱 빌드에 내 Firebase의 `google-services.json`이 포함됐는지(위 6절 제약)
확인하세요. 앱에서 방을 한 번 열어야 토큰이 방에 등록됩니다.

**Q. 여러 명이 같이 써도 되나요?**
방 비밀번호를 아는 사람은 누구나 들어올 수 있습니다. 비밀번호는 팀원에게만 공유하고,
멤버가 바뀌면 비밀번호를 변경하세요.

**Q. 데이터는 어디에 저장되나요?**
내 Cloudflare 계정(또는 오라클·로컬 개인 서버)의 저장소에 저장됩니다. 운영자가 방 내용을 보관하지 않습니다.

---
*2026-12-17 기준. 코드 공개 범위·라이선스는 공개 저장소 + MIT로 결정됨. 설치 경로는 Cloudflare(기본)·오라클·로컬 개인 서버 세 가지.*

## Install options (EN summary)

Three ways to run your room: **① Cloudflare (default)** — one Deploy button, no card,
but free-tier limits apply. **② Oracle Cloud Always Free (advanced)** — a free ARM VM
(2 OCPU / 12 GB) with no practical quota worries; signup needs a card for identity
verification, the home region is fixed at signup (Osaka recommended — Seoul/Tokyo free
capacity is scarce), and creating the VM may need retries when it says "Out of capacity".
Run the Node server on the VM behind HTTPS (e.g. DuckDNS + Caddy). **③ Local personal
server** — a home PC/mini-PC/Raspberry Pi that stays on; no limits, data stays at home;
use Cloudflare Tunnel (free) for HTTPS access from outside. On Oracle/local, Clara and
the built-in helper (Workers AI) do not work; an API AI member
(e.g. Gemini free key) can take over guidance/coordination.
