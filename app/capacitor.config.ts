import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // 패키지명 확정 (2026-12-13 제이든 확인, 피클 전달). 한 번 Play에 올리면 변경 불가.
  appId: 'com.jdene.aiconnectionhub',
  appName: 'AI 연결 허브',
  webDir: 'www',
  backgroundColor: '#0b0e1a',
  server: {
    // 방 주소는 사용자마다 다른 도메인이라 전부 허용한다. 주소 입력은
    // 앱 셸에서 https로 검증하고, 사용자가 직접 넣은 주소로만 이동한다.
    // 이게 없으면 방으로 이동할 때 외부 브라우저(크롬)로 나가버린다.
    allowNavigation: ['*'],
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
