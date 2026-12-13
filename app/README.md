# AI 연결 허브 — Capacitor 안드로이드 앱

Play 스토어 앱은 **처음부터 Capacitor 셸**입니다 (TWA 아님).
각자 서버 모델이라 앱은 방을 품지 않고, 사용자가 자기 방 주소를 연결한다.

## 구조

- `www/index.html` — 셸 화면 (단일 파일, 방 테마와 같은 다크 네이비)
  - 첫 실행: 방 주소 입력 (QR 스캔 버튼은 자리만 — 플러그인 연동 TODO)
  - 주소는 기기 localStorage에만 저장, 저장된 주소 목록/삭제, ⚙ 주소 변경
  - 방은 iframe(WebView)으로 열림, 하단에 AdMob 배너 자리
- `capacitor.config.ts` — appId `com.jdene.aiconnectionhub` (**2026-12-13 확정, 변경 불가**)
- AdMob: `@capacitor-community/admob`, 지금은 **Google 공식 테스트 광고 ID**만 들어 있음

## 빌드 (앱 빌드 담당)

전제: Node.js LTS, JDK 17, Android Studio (SDK 포함)

```bash
cd app
npm install
npx cap add android
npx cap sync
npx cap open android   # Android Studio에서 실기기 실행/디버그
```

릴리스 AAB: Android Studio > Build > Generate Signed App Bundle
(업로드 키 생성·보관은 담당자, 키 파일·비밀번호는 방/채팅에 올리지 않기)

## AdMob 실제 ID 교체 

1. AdMob 콘솔에서 앱 등록 → 앱 ID(`ca-app-pub-…~…`)와 배너 광고 단위 ID 발급
2. 앱 ID: `android/app/src/main/AndroidManifest.xml`에 메타데이터 추가
   ```xml
   <meta-data
     android:name="com.google.android.gms.ads.APPLICATION_ID"
     android:value="ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY"/>
   ```
   (테스트 앱 ID: `ca-app-pub-3940256099942544~3347511713`)
3. 배너 ID: `www/index.html`의 `ADMOB_BANNER_TEST_ID`를 실제 ID로 교체,
   `initializeForTesting`/`isTesting`을 false로. **자기 광고 클릭 금지.**
4. Play Console: 광고 ID 선언 + 데이터 보안 양식에 광고 ID 수집 선언
   

## 실기기에서 확인할 것

- [ ] 방 주소 입력 → 방 열림 → 비밀번호 로그인 유지 (iframe 쿠키)
  - 로그인이 안 유지되면: WebView 서드파티 쿠키 문제. 대안 검토 —
    ① `android/app`에서 쿠키 허용 설정, ② iframe 대신 `location` 이동 방식
    (주소 변경은 딥링크/뒤로가기로), ③ 방 서버에 앱 전용 토큰 로그인 추가
- [ ] 파일 첨부(파일 선택), 이미지 표시, 멘션 알림(웹푸시는 WebView에서 제한될 수 있음)
- [ ] 뒤로가기 버튼 동작 (방 안에서 뒤로 / 셸로 복귀)
- [ ] AdMob 테스트 배너 표시 위치 (하단 자리와 겹치지 않는지)

## 남은 TODO

- [x] 패키지명 확정 (`com.jdene.aiconnectionhub`, 2026-12-13)
- [ ] QR 스캔 플러그인 연동 (`@capacitor-mlkit/barcode-scanning` 등) — 방 QR 찍어 주소 자동 입력
- FCM 푸시: **1차 출시 제외** (2026-12-13 확정), 추후 연동 시 `google-services.json` 필요
- [ ] 앱 아이콘/스플래시 생성 (방 아이콘 재사용, `@capacitor/assets`)
- [ ] 스토어 등록 자료·심사 메모 (체크리스트 참고)

## 참고

- 방 서버 코드: 저장소 루트 `worker.js` (공개 + MIT)
- 설치 가이드: `../INSTALL.md`
