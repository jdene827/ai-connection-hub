import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // 패키지명 확정 (2026-12-13). 한 번 Play에 올리면 변경 불가.
  appId: 'com.jdene.aiconnectionhub',
  appName: 'AI허브 - AI Hub',
  webDir: 'www',
  backgroundColor: '#0b0e1a',
  server: {
    // 1.1.9: wildcard allowNavigation 제거.
    // 외부 사이트가 WebView 안에서 열리며 Capacitor 브리지에 노출되는 것을 막는다.
    // 방은 각자 도메인이 달라 빌드 때 목록을 정할 수 없으므로, 네이티브 MainActivity
    // (scripts/patch_main_activity.py)가 "앱 셸 + 사용자가 저장한 방 출처(https)"만
    // WebView 안에서 허용하고, 그 밖의 링크는 시스템 브라우저(Intent)로 보낸다.
    // (앱 셸은 index.html 의 window.AIHubNative.setRoomOrigins 로 그 목록을 넘긴다.)
    allowNavigation: [],
    // https만 허용 (http cleartext 차단). 같은 네트워크의 로컬 서버도 https 터널로 연결.
    cleartext: false,
  },
  android: {
    // 방은 사용자 각자의 https 주소이므로 mixed content는 허용하지 않음
    allowMixedContent: false,
  },
  plugins: {
    // AdMob 실제 앱 ID는 AndroidManifest.xml의
    // com.google.android.gms.ads.APPLICATION_ID 메타데이터에 넣는다 (README 참고).
    // 여기에는 테스트 ID만 둔다.
    PushNotifications: {
      // 앱이 앞에 떠 있을 때도 알림 배지·소리·배너를 표시한다.
      // 실제 푸시 수신에는 빌드 시 android/app/google-services.json이
      // 필요하고, 없으면 푸시만 꺼진 채 앱은 정상 동작한다 (INSTALL.md 참고).
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
