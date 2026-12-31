#!/usr/bin/env python3
"""AI허브 1.1.36 단일 웹 화면 + AndroidBridge 계약 정적 검사 (의존성 없음).

실행:
  python3 app/tests/test_single_webview_contract.py

검사 내용:
  1) 버전 일치 — app/package.json · app/www/index.html APP_VERSION · worker.js SERVER_VERSION / SW_VERSION
  2) app/www/index.html(오프라인 폴백) — 다시 시도·앱 버전·정식 주소만, 광고/푸시 코드 없음
  3) worker.js PAGE — AndroidBridge 가 있을 때만 앱 전용 버튼·광고·FCM·파일 코드가 동작
  4) app/scripts/patch_main_activity.py 가 만드는 MainActivity —
     정식 출처 상수 · AndroidBridge 14개 메서드 전부 출처 확인(allowed()) · 옛 셸 브리지 없음 ·
     ASCII only · 광고 단위 운영/테스트 분리 · FCM 비활성 가드
"""
import importlib.util
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]  # repo root
failures = []


def check(name, cond, detail=""):
    print(("  OK   " if cond else "  FAIL ") + name + ((" — " + str(detail)) if detail != "" else ""))
    if not cond:
        failures.append(name)


def load_generator():
    path = ROOT / "app" / "scripts" / "patch_main_activity.py"
    spec = importlib.util.spec_from_file_location("patch_main_activity", str(path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def main():
    worker = (ROOT / "worker.js").read_text(encoding="utf-8")
    index = (ROOT / "app" / "www" / "index.html").read_text(encoding="utf-8")
    pkg = json.loads((ROOT / "app" / "package.json").read_text(encoding="utf-8"))
    version = pkg.get("version", "")
    major, minor, patch = (int(x) for x in version.split("."))
    version_code = major * 10000 + minor * 100 + patch

    print("== 1. 버전 ==")
    check("package.json 1.1.36 (10136)", version == "1.1.36" and version_code == 10136, (version, version_code))
    check("index APP_VERSION == package.json", f'var APP_VERSION = "{version}";' in index)
    check("index APP_VERSION_CODE == versionCode", f"var APP_VERSION_CODE = {version_code};" in index)
    check("worker SERVER_VERSION == 1.1.36", 'const SERVER_VERSION = "1.1.36";' in worker)
    check("worker SW_VERSION v179 · CACHE ai-room-v179",
          'const SW_VERSION = "v179";' in worker and "\"const CACHE='ai-room-v179';\"" in worker)

    print("== 2. app/www/index.html (오프라인 폴백) ==")
    check("다시 시도 버튼 + 정식 주소 재이동",
          'id="retry"' in index and 'CANONICAL_URL = "https://ai-room.lastgoose7.workers.dev/"' in index
          and "location.replace(CANONICAL_URL)" in index)
    check("오류 코드/메시지 + 앱 버전 표시", "codeStr" in index and "errMsg" in index and "APP_VERSION_CODE" in index)
    check("파라미터 없으면 빈 배경(idle)", 'class="idle"' in index and "body.error #card" in index)
    check("광고·푸시·브리지 코드 없음",
          all(x not in index for x in ["AIHubConsent", "AIHubNative", "AndroidBridge", "PushNotifications", "showBanner"]))
    check("prepare-build 가 읽는 상수 유지", 'var ADMOB_USE_PROD = false;' in index and 'var FCM_ENABLED = false;' in index
          and 'var ADMOB_BANNER_PROD_ID = "ca-app-pub-1638720085697677/8256183242";' in index
          and 'var ADMOB_REWARDED_PROD_ID = "ca-app-pub-1638720085697677/4312748005";' in index)

    print("== 3. worker.js PAGE (단일 웹 화면) ==")
    start = worker.index("const PAGE = `")
    end = worker.index("\n`;", start)
    page_src = worker[start:end]
    check("앱 전용 버튼 2개 기본 숨김", page_src.count('id="setSupport"') == 1 and page_src.count('id="setPrivacy"') == 1
          and 'id="setSupport" type="button" style="display:none' in page_src
          and 'id="setPrivacy" type="button" style="display:none' in page_src)
    check("AndroidBridge 감지: getAppInfo → bridge === 1", "typeof b.getAppInfo !== 'function'" in page_src and "info.bridge !== 1" in page_src)
    check("브리지 없으면 서비스워커만 등록(!AND)", "if('serviceWorker' in navigator && !AND){" in page_src)
    check("서버 등록은 andPushEnabled() && fcmToken 일 때만", "if(AND&&!andPushEnabled())return false;" in page_src)
    check("동의 완료 폴링 후 canRequestAds 일 때만 showBanner",
          "if(AND_AD.canRequestAds) andCall('showBanner')" in page_src and "andCall('requestConsent')" in page_src)
    check("브리지 메서드 호출 목록", all(k in page_src for k in [
        "'getConsentState'", "'requestConsent'", "'showPrivacyOptions'", "'showBanner'", "'hideBanner'",
        "'showRewarded'", "'getPushToken'", "'requestPushPermission'", "'getPendingPushTap'",
        "'saveFile'", "'openFile'", "'shareText'"]))
    check("콜백 핸들러 4종", all(k in page_src for k in [
        "__aihubNative.onRewarded", "__aihubNative.onPushToken", "__aihubNative.onPushPermission", "__aihubNative.onPushTap"]))
    check("파일 클릭 가로채기(/api/files/) → saveFile → openFile",
          "href.indexOf('/api/files/') === 0" in page_src and "andJson('saveFile'" in page_src and "andCall('openFile'" in page_src)
    check("응원 광고 문구(한국어) 유지",
          "광고를 끝까지 봤어요. 응원해 주셔서 감사합니다 ☕" in page_src
          and "광고를 끝까지 보지 않아 응원이 전달되지 않았어요." in page_src)

    print("== 4. MainActivity 생성 (patch_main_activity.py) ==")
    gen = load_generator()
    java = gen.build_java("com.jdene.aiconnectionhub", version, version_code, gen.ad_units_for_mode(True))
    check("ASCII only", all(ord(c) < 128 for c in java))
    check("REQUIRED_TOKENS 모두 포함", [t for t in gen.REQUIRED_TOKENS if t not in java] == [])
    check("FORBIDDEN 토큰 없음", all(f not in java for f in gen.FORBIDDEN_JAVA_TOKENS))
    check("정식 출처 고정", 'CANONICAL_ORIGIN = "https://ai-room.lastgoose7.workers.dev"' in java)
    check("브리지 이름 AndroidBridge · 콜백 __aihubNative",
          'JS_BRIDGE_NAME = "AndroidBridge"' in java and 'JS_NATIVE_CALLBACK = "__aihubNative"' in java)
    methods = re.findall(r"@JavascriptInterface\s+public\s+(?:synchronized\s+)?[\w<>\[\]]+\s+(\w+)\s*\([^)]*\)\s*\{", java)
    expected = ["getAppInfo", "getConsentState", "requestConsent", "showPrivacyOptions", "showBanner", "hideBanner",
                "showRewarded", "showInterstitial", "getPushToken", "requestPushPermission", "getPendingPushTap",
                "saveFile", "openFile", "shareText"]
    check("브리지 계약 14개 메서드", methods == expected, methods)
    bridge_start = java.find("public final class AndroidBridgeInterface")
    missing_allowed = []
    for m in methods:
        idx = java.find(" " + m + "(", bridge_start)
        if "if (!allowed())" not in java[idx: idx + 260]:
            missing_allowed.append(m)
    check("모든 브리지 메서드가 출처 확인(allowed()) — 닫힌 실패", missing_allowed == [], missing_allowed)
    check("출처 확인은 isCanonicalPageBlocking (UI 스레드에서 getUrl)",
          "isCanonicalPageBlocking" in java and "CANONICAL_ORIGIN.equals(originOf(Uri.parse(current)))" in java)
    check("브리지 주입/제거 add/remove",
          "addJavascriptInterface(androidBridge, JS_BRIDGE_NAME)" in java and "removeJavascriptInterface(JS_BRIDGE_NAME)" in java)
    check("내비게이션: 정식 출처·로컬 폴백만 WebView, 나머지 외부 브라우저",
          "CANONICAL_ORIGIN.equals(origin)" in java and "openExternally(uri);" in java)
    check("메인 프레임 오류 → index.html?code= 폴백", "/index.html?code=" in java and "request.isForMainFrame()" in java)
    check("동의 전 광고 요청 금지(3곳: 배너·보상형·전면)", java.count("if (!consentCanRequestAds) {") >= 3)
    check("운영 광고 단위(배너·보상형) · 전면 빈 값",
          'BANNER_AD_UNIT = "ca-app-pub-1638720085697677/8256183242"' in java
          and 'REWARDED_AD_UNIT = "ca-app-pub-1638720085697677/4312748005"' in java
          and 'INTERSTITIAL_AD_UNIT = "";' in java)
    test_java = gen.build_java("com.jdene.aiconnectionhub", version, version_code, gen.ad_units_for_mode(False))
    check("테스트 광고 단위 3종", all(x in test_java for x in [
        "ca-app-pub-3940256099942544/6300978111",
        "ca-app-pub-3940256099942544/5224354917",
        "ca-app-pub-3940256099942544/1033173712"]))
    check("FCM: FirebaseApp 없으면 비활성 · POST_NOTIFICATIONS 권한 · intent extras",
          "FirebaseApp.getApps" in java and "Manifest.permission.POST_NOTIFICATIONS" in java
          and 'extras.get("channel_id")' in java and '"new_message".equals(type)' in java)
    check("쿠키 영속 CookieManager.flush() onPause", "CookieManager.getInstance().flush()" in java)
    check("버전 주입", f'APP_VERSION = "{version}"' in java and f"APP_VERSION_CODE = {version_code}" in java)
    check("앱 빌드 deps 주입(play-services-ads · firebase-messaging)",
          "play-services-ads:23.0.0" in gen.ADS_DEPENDENCIES[0][1] and "firebase-messaging:23.3.1" in gen.ADS_DEPENDENCIES[1][1])

    print("\n========================================")
    if failures:
        print(f"FAILURES: {len(failures)}")
        for f in failures:
            print("  - " + f)
        return 1
    print("ALL OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
