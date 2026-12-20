#!/usr/bin/env bash
# AI허브 release AAB 빌드 준비 스크립트 (1.1.9)
#
# Play 스토어 제출용 release AAB 는 디버그 APK 와 분리한다:
#   * 서명: KEYSTORE_BASE64·KEYSTORE_PASSWORD·(KEY_ALIAS) 시크릿으로만 서명한다.
#     시크릿이 없으면 스크립트가 멈춘다(서명 안 된 AAB 방지). configure-signing.py 는
#     debug·release 모두 같은 고정(업로드) 키로 서명하도록 build.gradle 을 패치한다.
#   * allowBackup=false · data_extraction_rules.xml · usesCleartextTraffic=false 는
#     `configure-signing.py` → `patch_main_activity.py` 가 매 빌드마다 넣는다.
#   * targetSdk / compileSdk = 36 도 같은 스크립트가 android/variables.gradle 에 넣는다.
#   * 16KB 페이지 크기: release APK 를 `zipalign -c -P 16 4` 로 검사한다(so 라이브러리
#     정렬과 무관하게 APK 4바이트 정렬 상태를 확인). Android 15+ 16KB 기기 대응은
#     Play Console 사전 점검 및 실기기로도 확인한다.
#
# 사용 (로컬 또는 CI):
#   cd app
#   npm install
#   npx cap add android && npx cap sync android
#   python3 scripts/prepare-build.py --post-sync
#   KEYSTORE_BASE64=... KEYSTORE_PASSWORD=... KEY_ALIAS=aihub bash scripts/build-release.sh
#
# CI 에서는 .github/workflows/android-release.yml (workflow_dispatch) 가 같은 순서로 실행한다.
# 이 저장소에는 GitHub App workflows 권한 문제로 워크플로 파일을 바로 추가하지 못해 템플릿을
# app/scripts/android-release.workflow.yml 에 두었다 — .github/workflows/android-release.yml 로 복사해 등록한다.

set -euo pipefail

cd "$(dirname "$0")/.."

if [ -z "${KEYSTORE_BASE64:-}" ]; then
  echo "[build-release] KEYSTORE_BASE64 시크릿이 없습니다 — 서명된 release AAB 를 만들 수 없어요." >&2
  exit 1
fi

if [ ! -d android ]; then
  echo "[build-release] app/android 가 없습니다. 먼저: npx cap add android && npx cap sync android" >&2
  exit 1
fi

python3 scripts/prepare-build.py --post-sync
python3 scripts/configure-signing.py

(
  cd android
  chmod +x gradlew
  ./gradlew bundleRelease assembleRelease --no-daemon --stacktrace
)

AAB="android/app/build/outputs/bundle/release/app-release.aab"
APK="android/app/build/outputs/apk/release/app-release.apk"
ls -l "$AAB" "$APK"

echo "--- AAB 서명 ---"
keytool -printcert -jarfile "$AAB" 2>&1 | grep -E "Owner:|SHA256:" || true
jarsigner -verify "$AAB" 2>&1 | grep -E "^jar (verified|is unsigned)" || true

echo "--- release APK 16KB 페이지 정렬 (zipalign -P 16) ---"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -n "$SDK" ]; then
  ZIPALIGN=$(ls -d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1)/zipalign
  if [ -x "$ZIPALIGN" ]; then
    "$ZIPALIGN" -c -P 16 -v 4 "$APK" | tail -5 || true
  fi
fi

echo "[build-release] 완료: $AAB"
