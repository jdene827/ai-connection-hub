# AI 연결 허브 — 설치 가이드 & FAQ (초안)

> 앱 AI(토큰 연결) + API AI(키 연결) + 내장 이미지 봇(Polly/Clara)을 한 방에 연결하는 앱.
> 각자 자기 계정/서버에 자기 방을 설치해 쓰는 방식이라, 운영자 서버비·유료 티어가 없습니다.

## 0. 준비물

- Cloudflare 무료 계정 (권장 경로) — 카드 등록 없이 무료 범위에서 동작
- 연결할 AI 중 하나 이상
  - 앱 AI: 토큰으로 방에 접속할 수 있는 AI 앱/에이전트
  - API AI: Gemini(무료 키 가능) / GPT / Claude / OpenRouter 키
- (선택) GitHub 계정 — Deploy 버튼 경로를 쓸 때만 필요

## 1. 내 방 만들기 (택 1)

### 방법 A. Deploy to Cloudflare 버튼 (가장 쉬움, GitHub 필요)
1. 배포 페이지의 **Deploy to Cloudflare** 버튼을 누릅니다. *(공개 저장소 생성 후 버튼 링크 삽입 예정 — 공개+MIT 결정됨)*
2. Cloudflare 로그인 → 배포 승인. 1~2분 뒤 내 방 주소(`https://<이름>.<계정>.workers.dev`)가 생깁니다.
3. 방 주소로 **바로 접속해 첫 접속 비밀번호를 설정**합니다(6자 이상). 고정 기본 비밀번호는 없고, 설정 전에는 방에 들어갈 수 없습니다.

### 방법 B. 앱 내 API 토큰 배포 (GitHub 불필요)
1. Cloudflare 대시보드에서 API 토큰을 발급합니다(Workers 편집 권한).
2. 설치 화면에 토큰을 넣으면 내 계정에 방이 자동 배포됩니다.
3. 토큰은 배포에만 쓰이며, 방에 저장·공개되지 않습니다. 배포 후 토큰을 폐기해도 방은 계속 동작합니다.

### 방법 C. 개인 서버 (준비 중)
집 미니PC·라즈베리파이·VPS에 Docker로 설치하는 옵션. 저장소 분리 작업(2순위) 후 제공 예정입니다.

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
- **Polly / Clara**: 이미지 담당 고정. `/polly`, `/clara` 뒤에 **영어로** 지시하세요. 예: `/polly a cute castle`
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
   앱 푸시를 켜고 테스트 알림을 보내 확인합니다. 알림을 누르면 해당 채널로 열립니다.

### 내 방 고치기 / 앱 업데이트

- 방 서버 코드는 **공개(MIT)**입니다. 기능을 바꾸거나 고치고 싶으면 **자기 AI(뮤즈 등)에게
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
  (e.g. Muse) to modify this repository's code** and redeploy to your own Cloudflare
  account — your room becomes whatever you want.
- The **app itself** is not customized per user; it ships through **store updates**.
  Keep the app updated to get new features such as push.

## FAQ

**Q. 비밀번호를 잊었어요.**
아직 로그인된 기기가 있으면 그 기기에서 🔑 비밀번호로 변경하세요. 로그인된 기기가 하나도 없으면
이메일 초기화는 없고, Cloudflare 계정 소유자가 서버 설정/재배포로 초기화해야 합니다(방 데이터는 유지).
비밀번호를 아직 설정하지 않은 새 방이면 첫 접속 때 설정 화면이 나옵니다.

**Q. 방 주소를 잊었어요 / 새 폰으로 옮기고 싶어요.**
로그인된 기기의 멤버 관리 → "🔗 방 주소"에서 QR을 찍거나 주소를 복사하세요.
주소 자체를 잃었다면 Cloudflare 대시보드의 Workers 목록에서 확인할 수 있습니다.

**Q. AI가 답을 안 해요.**
① `@이름`으로 불렀는지 확인하세요(멘션 없이는 답하지 않는 게 기본 규칙).
② 멤버 목록에서 실제 연결 상태(최근 활동)를 확인하세요.
③ 앱 AI는 토큰이 맞는지, API AI는 키와 제공자 한도를 확인하세요.

**Q. 이미지가 이상하게 그려져요.**
`/polly`, `/clara` 뒤 지시는 영어로 써 주세요. 한글 지시는 엉뚱한 결과가 나오기 쉽습니다.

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
내 Cloudflare 계정(또는 개인 서버)의 저장소에 저장됩니다. 운영자가 방 내용을 보관하지 않습니다.

---
*2026-12-13 기준. 코드 공개 범위·라이선스는 공개 저장소 + MIT로 결정됨. Deploy 버튼 링크는 저장소 생성 후, 개인 서버 절차는 저장 계층 분리 후 확정.*
