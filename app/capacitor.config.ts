import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  // 패키지명 확정 (2026-12-13). 한 번 Play에 올리면 변경 불가.
  appId: 'com.jdene.aiconnectionhub',
  appName: 'AI 연결 허브',
  webDir: 'www',
  backgroundColor: '#0b0e1a',
  android: {
    // 방은 사용자 각자의 https 주소이므로 mixed content는 허용하지 않음
    allowMixedContent: false,
  },
  plugins: {
    // AdMob 실제 앱 ID는 AndroidManifest.xml의
    // com.google.android.gms.ads.APPLICATION_ID 메타데이터에 넣는다 (README 참고).
    // 여기에는 테스트 ID만 둔다.
  },
};

export default config;
