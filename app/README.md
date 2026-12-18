# AI허브 - AI Hub — Capacitor 안드로이드 앱

Play 스토어 앱은 **처음부터 Capacitor 셸**입니다 (TWA 아님).
**기본은 무서버(로컬) 모드** — 첫 실행에서 무료 API 키(Gemini/Groq/OpenRouter 등)를
기기에 저장해 바로 대화한다. 개인 서버(팀방) 연결은 확장 옵션으로 분리돼 있다.

## 구조

- `www/index.html` — 셸 화면 (단일 파일, 방 테마와 같은 다크 네이비)
  - 첫 화면: **방 목록**(카카오톡 채팅방 목록처럼) + 목록 아래 `＋ 방 추가하기`. 저장된 개인 서버(이름·방식·주소)만 행으로 보이고(눌러 입장·✕로 삭제, 한 번 더 확인), 저장된 방이 없으면 안내 문구를 보여준다. 기본 `로컬 방` 행은 없다(2026-12-18 1.1.6에서 제거) — 로컬 대화는 `＋ 방 추가하기` → ②번
  - `＋ 방 추가하기`: 4가지 시작 방식 선택 카드(① 클라우드플레어 서버 ② 서버 없이 API만 ③ 오라클 서버 ④ 로컬 서버 — 2026-12-18 1.1.6에서 ①·② 순서 맞바꿈). 각 카드에 가격·무료 사용량·장점·단점을 표시. `← 방 목록`·🏠 버튼으로 돌아온다
  - ①번: Cloudflare 서버 안내 / ②번: 로컬 API 모드 — 제공자 Gemini(무료)/Groq(무료)/OpenRouter/OpenAI(ChatGPT API - 유료)/Claude(Anthropic API - 유료), 제공자별 무료 사용량·가격·장단점 카드, API 키/모델 입력 + 대화. 키·대화 기록은 기기 localStorage에만 저장
  - ③~④번(+①): 서버 방식 상세 안내(단계별 절차 + 링크 + 방 주소 입력해 연결). Cloudflare는 Deploy to Cloudflare 원클릭 배포, 오라클·로컬은 설치 가이드 절차 요약. QR 스캔 버튼은 자리만 — 플러그인 연동 TODO
  - 주소는 기기 localStorage에만 저장. 로컬 서버는 `http://192.168.x.x:8787` 같은 사설 주소도 허용
  - 화면 이동은 `history.pushState` 로 히스토리를 쌓는다 — 안드로이드 뒤로가기가 이전 화면(방 목록 ← 방 추가 ← 로컬·서버 안내)으로 가고, 방 목록(첫 화면)에서만 "종료하시겠습니까?" 를 묻는다
  - 방은 최상위 이동(top-level navigation)으로 열림 — iframe이면 서드파티 쿠키가 막혀 로그인이 끊기기 때문
  - **제일 위에 AdMob 배너** — 네이티브 배너(ADAPTIVE_BANNER, TOP_CENTER)가 화면 맨 위에 뜨고, **1.1.7부터는 네이티브(MainActivity)가 배너 컨테이너의 실제 높이만큼 `BridgeWebView` 의 `topMargin` 을 내려** 로컬 화면은 물론 외부 URL 방 화면의 상단 버튼 줄까지 가리지 않는다(배너가 없거나 숨겨지면 0으로 복원). 네이티브 셸에서는 로컬 자리표시자(`#adBanner`)를 숨기고, 브라우저 미리보기에서만 56px 자리표시자를 보여준다
- `capacitor.config.ts` — appId `com.jdene.aiconnectionhub` (**2026-12-13 확정, 변경 불가**)
- AdMob: `@capacitor-community/admob`, 지금은 **Google 공식 테스트 광고 ID**만 들어 있음
- FCM 푸시: `@capacitor/push-notifications` — 셸이 토큰을 받아 방 주소에 `?fcm_token=`으로 붙여 넘기고, 방이 로그인 후 등록한다. 알림 탭 시 `?channel=`로 해당 채널을 연다

## 빌드 (앱 빌드 담당)

전제: Node.js LTS, JDK 17, Android Studio (SDK 포함)

```bash
cd app
npm install          # postinstall 로 scripts/prepare-build.py 가 자동 실행된다
npx cap add android
npx cap sync
python3 scripts/configure-signing.py   # MainActivity 뒤로가기 패치 적용 (+ Secrets 있으면 고정 서명)
npx cap open android   # Android Studio에서 실기기 실행/디버그
```

`scripts/patch_main_activity.py` 가 하는 일 (1.1.5·1.1.7):

- **안드로이드 뒤로가기 = WebView 히스토리 먼저**: `npx cap add android` 가 만드는 기본
  `MainActivity`(빈 `BridgeActivity` 하위 클래스)를 덮어써, 뒤로가기를 받으면
  `getBridge().getWebView().canGoBack()` 일 때 `goBack()` 으로 WebView 히스토리를 먼저
  되돌린다(`OnBackPressedCallback` + `OnBackPressedDispatcher` 라서 Android 13/14 API 33+
  뒤로가기에도 대응). 방은 `allowNavigation: ['*']` 로 외부 URL 을 WebView 에서 열어
  Capacitor JS 플러그인이 없으므로(그림 크게 보기는 방 페이지의 `history.pushState`),
  네이티브에서 처리해야 한다. 셸 화면(방 목록 → 방 추가 → 안내)도 `history.pushState` 로
  히스토리를 쌓아 같은 뒤로가기로 이전 화면에 돌아온다.
- **나갈 때 종료 확인 (1.1.5)**: WebView 히스토리가 더 없을 때(첫 화면 = 방 목록) 바로
  `finish()` 하지 않고 네이티브 `AlertDialog` 로 **"종료하시겠습니까?"** (`취소` / `종료`)를
  띄워 `종료` 를 누를 때만 닫는다. 문구는 기기 언어가 한국어면 한국어, 그 밖이면 영어
  (`Exit the app?` / `Exit` / `Cancel`)이고, Java 소스는 ASCII 로 유지하려고 한국어를
  `\uXXXX` 이스케이프로 넣는다.
- **상단 배너만큼 WebView 내리기 (1.1.7)**: `@capacitor-community/admob` 는 `TOP_CENTER`
  배너 컨테이너를 `BridgeWebView` 와 같은 `CoordinatorLayout` 에 자식으로 겹쳐 올린다.
  방 화면(외부 URL)에서는 로컬 `index.html` 의 JS가 실행되지 않으므로, 네이티브에서
  `OnHierarchyChangeListener`·`OnGlobalLayoutListener` 로 배너 컨테이너(맨 위로 정렬된
  자식)의 추가·제거·표시/숨김·크기 변경을 감지해 그 **실제 아래 끝(`getBottom`)만큼
  `BridgeWebView` 의 `topMargin` 을 설정**하고, 배너가 없거나 숨겨지거나 높이가 0이면
  `0`으로 되돌린다.
- CI 는 매번 `android/` 를 새로 만들기 때문에 `.github/workflows/android-build.yml` 의
  `npx cap add android` 뒤에 도는 `scripts/configure-signing.py` 가 이 패치를 먼저 호출한다.

`scripts/prepare-build.py` 가 하는 일 (건너뛰면 앱이 실행 즉시 죽는다):

- **AdMob 앱 ID 주입**: CI는 `android/` 를 매번 새로 만들어서 앱 매니페스트를 손으로
  고칠 수 없다. 그래서 매니페스트 병합에 참여하는 AdMob 플러그인 라이브러리 매니페스트
  (`node_modules/@capacitor-community/admob/android/src/main/AndroidManifest.xml`)에
  `com.google.android.gms.ads.APPLICATION_ID` 를 넣는다. 실제 앱 ID는
  `ADMOB_APP_ID=ca-app-pub-…~… npm install` 처럼 환경변수로 주고, 없으면 공식 테스트 앱 ID다.
  (앱 매니페스트에 같은 이름이 있으면 앱 값이 이기므로, Android Studio에서 직접 넣어도 된다.
  워크플로에 `workflows` 권한이 생기면 이 주입은 CI 단계로 옮기는 게 더 깔끔하다.)
- **FCM 플래그**: `google-services.json` 이 없으면 `www/index.html` 의 `FCM_ENABLED=false`
  로 두어 `Push.register()` 를 부르지 않게 한다(없는데 부르면 Firebase 기본 앱이 없어
  `IllegalStateException` 으로 프로세스가 죽는다). 로컬에서 `android/app/google-services.json`
  을 넣었거나 `FCM_ENABLED=true` 로 실행하면 켜진다.

릴리스 AAB: Android Studio > Build > Generate Signed App Bundle
(업로드 키 생성·보관은 담당자, 키 파일·비밀번호는 방/채팅에 올리지 않기)

## AdMob 실제 ID 교체 

> ⚠️ **앱 ID 누락 = 실행 즉시 크래시.** Google Mobile Ads SDK는 매니페스트에
> `com.google.android.gms.ads.APPLICATION_ID` 가 없으면 앱이 뜨는 순간
> `IllegalStateException: Missing application ID` 로 프로세스를 죽인다(1.1.0 크래시 원인).
> 그래서 `scripts/prepare-build.py`(npm postinstall)가 매 빌드마다 이 값을 넣는다.
> 실제 앱 ID는 `ADMOB_APP_ID=ca-app-pub-…~…` 환경변수로 넘기고, 없으면 Google 공식
> 테스트 앱 ID를 쓴다.

1. AdMob 콘솔에서 앱 등록 → 앱 ID(`ca-app-pub-…~…`)와 배너 광고 단위 ID 발급
2. 앱 ID: `ADMOB_APP_ID` 환경변수로 넘겨 빌드한다(`prepare-build.py` 가 주입).
   직접 넣고 싶으면 `android/app/src/main/AndroidManifest.xml`에 메타데이터 추가
   ```xml
   <meta-data
     android:name="com.google.android.gms.ads.APPLICATION_ID"
     android:value="ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY"/>
   ```
   (테스트 앱 ID: `ca-app-pub-3940256099942544~3347511713`)
3. 배너 ID: `www/index.html`의 `ADMOB_BANNER_TEST_ID`를 실제 ID로 교체,
   `initializeForTesting`/`isTesting`을 false로. **자기 광고 클릭 금지.**
4. Play Console: 광고 ID 선언 + 데이터 보안 양식에 광고 ID 수집 선언
   

## 앱 푸시 알림 (FCM)

방 주인마다 자기 Firebase(무료)를 쓰는 구조다. 운영자 중계 서버는 없다.

1. [console.firebase.google.com](https://console.firebase.google.com)에서 무료 프로젝트 생성
   (애널리틱스 꺼도 됨) → Android 앱 추가, 패키지명 `com.jdene.aiconnectionhub`
2. `google-services.json` 다운로드 → 빌드 전에 `android/app/`에 넣기
   (`npm install` 후 `npx cap sync`로 플러그인 반영)
   - ⚠️ 제약: 앱 배포자가 빌드에 포함해야 하며, 스토어 앱은 그 빌드의 Firebase로만
     푸시를 받는다. 방마다 다른 Firebase면 앱도 그 프로젝트로 빌드해야 한다.
   - 파일이 없어도 빌드·앱 동작은 정상이고 푸시만 꺼진다
     (`android/app/build.gradle`이 파일 있을 때만 google-services 플러그인 적용).
     ⚠️ 파일이 없는데 JS가 `Push.register()` 를 부르면 Firebase 기본 앱이 없어
     네이티브가 `IllegalStateException` 으로 프로세스를 죽인다. 그래서 `www/index.html` 의
     `FCM_ENABLED` 값을 `scripts/prepare-build.py` 가 `google-services.json` 포함 여부에 맞춰
     바꾼다(없으면 false → 권한 요청·register 자체를 하지 않음).
3. Firebase 콘솔 → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성 →
   JSON 내용 전체를 방 🔔 알림 설정 > 앱 푸시(FCM)에 붙여넣기.
   키는 자기 방 서버에만 두고 공유 금지.
4. 앱에서 방 열고 알림 허용 → 방에서 앱 푸시 켜기 → 테스트 알림 확인.

방 서버 코드는 공개(MIT)라 자기 AI에게 고쳐달라고 하면 자기 방을 바꿀 수 있고,
앱 자체는 스토어 업데이트로 나간다.

**App push (FCM, EN):** each room owner uses their own free Firebase project (no operator
relay). Create a project at console.firebase.google.com, add an Android app
(`com.jdene.aiconnectionhub`), put `google-services.json` in `android/app/` before building
(`npm install`, then `npx cap sync`), and paste the service-account key JSON into the
room's 🔔 settings > App push (FCM). The builder must include the file; a store build only
receives pushes from its own Firebase project, and without the file only push is off.
Never share the service-account key. Room code is public (MIT) — ask your own AI to modify
your room; the app itself updates via the store.

## 실기기에서 확인할 것

- [ ] 로컬 모드: 제공자별 키 입력 → 응답 수신 (Gemini/Groq/OpenRouter 무료 키, OpenAI·Claude 유료 크레딧 각각), 앱 재시작 후 키·대화 유지
- [ ] 방 주소 입력 → 방 열림 → 비밀번호 로그인 유지 (최상위 이동 방식, 앱 재시작·백그라운드 복귀 후에도)
  - 로그인이 안 유지되면 방 서버에 앱 전용 토큰 로그인 추가 검토
- [ ] 파일 첨부(파일 선택), 이미지 표시, 멘션 알림(웹푸시는 WebView에서 제한될 수 있음)
- [ ] 뒤로가기 버튼 동작 (방 안에서 뒤로 / 셸로 복귀 / 방 목록 ← 방 추가 ← 로컬·서버 안내)
- [ ] 방 목록 첫 화면: 저장된 방 누르면 입장, ✕ 삭제는 한 번 더 확인, `＋ 방 추가하기` 로 1~4번 화면
- [ ] 앱을 나갈 때(방 목록에서 뒤로) "종료하시겠습니까?" 창이 뜨고 `취소` 는 앱으로 돌아오는지
- [ ] AdMob 테스트 배너가 **제일 위**에 뜨고 헤더·방 목록을 가리지 않는지
- [ ] FCM: 알림 권한 허용 → 토큰 등록 → 테스트 푸시 수신 → 탭하면 해당 채널 열림
- [ ] `google-services.json` 없는 빌드에서도 앱/방 열기가 정상인지 (푸시만 꺼짐)

## 남은 TODO

- [x] 패키지명 확정 (`com.jdene.aiconnectionhub`, 2026-12-13)
- [ ] QR 스캔 플러그인 연동 (`@capacitor-mlkit/barcode-scanning` 등) — 방 QR 찍어 주소 자동 입력
- FCM 푸시 연동됨 — 빌드 시 `google-services.json` 필요 (위 절 참고), 실기기 확인 필요
- [ ] 앱 아이콘/스플래시 생성 (방 아이콘 재사용, `@capacitor/assets`)
- [ ] 스토어 등록 자료·심사 메모 (체크리스트 참고)
- [ ] Play 출시 전: targetSdk 35 상향(현재 34), 16KB 페이지 정렬, cleartext 차단(https만) 확인
- [ ] 개인정보처리방침 고정 공개 URL 준비 (방마다 다른 `/privacy`와 별개), 데이터 보안 양식에 광고 ID·FCM 토큰·대화 전송 표기
- [ ] AdMob 실제 ID 교체 시 `initializeForTesting`/`isTesting` 끄기 (위 AdMob 절)

## 참고

- 방 서버 코드: 저장소 루트 `worker.js` (공개 + MIT)
- 설치 가이드: `../INSTALL.md`
