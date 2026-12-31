#!/usr/bin/env python3
"""AI허브 1.1.37 단일 웹 화면 + AndroidBridge 계약 정적 검사 (의존성 없음).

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
    check("package.json 1.1.37 (10137)", version == "1.1.37" and version_code == 10137, (version, version_code))
    check("index APP_VERSION == package.json", f'var APP_VERSION = "{version}";' in index)
    check("index APP_VERSION_CODE == versionCode", f"var APP_VERSION_CODE = {version_code};" in index)
    check("worker SERVER_VERSION == 1.1.37", 'const SERVER_VERSION = "1.1.37";' in worker)
    check("worker SW_VERSION v180 · CACHE ai-room-v180",
          'const SW_VERSION = "v180";' in worker and "\"const CACHE='ai-room-v180';\"" in worker)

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
    check("다시 시도: 카드 유지 + 버튼 '연결 중…'(카드 숨기지 않음)",
          "연결 중…" in index and "retryBtn.disabled = true" in index
          and 'classList.remove("error")' not in index)

    print("== 3. worker.js PAGE (단일 웹 화면) ==")
    check("HTTP 보안 헤더: HTML 응답에 CSP frame-src 'self'",
          'HTML_FRAME_HEADERS = { "Content-Security-Policy": "frame-src \'self\'" }' in worker
          and worker.count("...HTML_FRAME_HEADERS") >= 2)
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
    check("AI 답변 신고 버튼: 🚩 신고 + 로컬 기록 + 확인 토스트",
          'data-act="report"' in page_src and "🚩 신고" in page_src and "airoom-ai-reports" in page_src
          and "function reportAiReply" in page_src and "function isAiReply" in page_src
          and "신고 접수됨" in page_src)
    check("UX: 응원 버튼 클릭 즉시 '광고를 불러오는 중…' 토스트",
          "andToast('광고를 불러오는 중…')" in page_src)
    check("UX: 알림 켜기 성공(브리지 경로)은 alert 대신 andToast",
          "andToast('새 글 알림을 켰어요. (모든 새 글 · 앱 알림)')" in page_src
          and "alert('새 글 알림을 켰어요. (모든 새 글 · 앱 알림)')" not in page_src)
    check("UX: 파일 받기 실패 토스트는 쉬운 말(원문 오류 코드 없음)",
          "andToast('파일을 받지 못했어요 (잠시 후 다시 시도해 주세요)')" in page_src
          and "andToast('파일을 받지 못했어요 (' +" not in page_src)
    check("UX: 새 방 추가 토스트는 짧게 '새 방 여는 중…'", "andToast('새 방 여는 중…')" in page_src and '새 방을 추가하고 여는 중' not in page_src)

    print("== 3b. 1.1.37 사용량 라벨(일/주 · 리셋 시점) + 지원 안됨 + 상태 보고 API ==")
    check("사용량 라벨 헬퍼: selfUsageLabel · selfUsageResetText · pctNumText",
          "function selfUsageLabel(m){" in page_src and "function selfUsageResetText(m){" in page_src
          and "function pctNumText(v){" in page_src and "function selfUsagePeriodTag(m){" in page_src)
    check("사용량 라벨 규칙: (일)/(주) · 리셋 · 리셋 모름 · 지원 안됨",
          "return pct+'('+tag+(rst?' · '+rst:'')+')';" in page_src
          and "return '리셋 모름';" in page_src and "if(!has)return '지원 안됨';" in page_src)
    check("사용량 라벨: 방장 제외 · lastSeenText/usageBadge/usageMemberListHtml 반영",
          "if(!m||m.kind==='owner')return '-';" in page_src
          and "📊 '+esc(selfUsageLabel(m))" in page_src
          and "valTxt='지원 안됨'" in page_src and "selfUsagePeriodText(m)" in page_src)
    check("DB 마이그레이션: self_usage_period · self_usage_reset 컬럼 추가",
          'ADD COLUMN self_usage_period TEXT' in worker and 'ADD COLUMN self_usage_reset TEXT' in worker)
    check("멤버 목록·사용량 응답에 self_usage_period · self_usage_reset 포함",
          'self_usage_pct,self_usage_at,self_usage_period,self_usage_reset FROM members' in worker
          and worker.count('self_usage_period: (m.self_usage_period === "day" || m.self_usage_period === "week") ? m.self_usage_period : null') >= 2
          and worker.count('self_usage_reset: m.self_usage_reset || null') >= 2)
    check("상태 API: name/member 별칭 · usage_period/usage_reset 저장 · 사용량만 보고 시 상태 유지",
          'const name = String(body.name || body.member || "").trim();' in worker
          and 'body.usage_period !== undefined' in worker and 'body.usage_reset !== undefined' in worker
          and 'if (body.work_status !== undefined || body.current_task !== undefined || body.status_note !== undefined) {' in worker)
    check("상태 API: 링크 키·읽기 키는 본인 상태 보고만 허용(scopedKeyMember)",
          'async function scopedKeyMember(env, key)' in worker
          and 'scopedActor = await scopedKeyMember(env, bearerToken(req) || url.searchParams.get("key") || "");' in worker
          and 'actor: author || scopedActor || null, is_owner: !!logged' in worker)
    page_norm = page_src.replace('\\"', '"')
    check("초대 안내문: usage_period(day|week)·usage_reset 1줄 안내",
          '\"usage_period\":\"day\"|\"week\"(선택)' in page_norm
          and '\"usage_reset\":\"매일 00:00\"(선택, 최대 40자)' in page_norm)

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
                "saveFile", "openFile", "shareText",
                "getRooms", "addRoom", "removeRoom", "switchRoom", "unlockRoomSlot"]
    check("브리지 계약 19개 메서드 (기존 14 + 방 전환/슬롯 5)", methods == expected, methods)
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
    # 1.1.36 교차검토 수정 사항
    check("F1: 브리지 주석에 메인 프레임 출처 검사 한계·CSP frame-src 'self' 명시",
          "frame-src 'self'" in java and "MAIN FRAME" in java and "HTML_FRAME_HEADERS" in java)
    check("F2: Android 9 이하 saveFile 은 FileProvider content:// (Uri.fromFile 없음)",
          "FileProvider.getUriForFile" in java and 'getPackageName() + ".fileprovider"' in java
          and "Uri.fromFile(" not in java and "FLAG_GRANT_READ_URI_PERMISSION" in java)
    check("openFile: saveFile 이 만든 URI 만 허용(allowlist)",
          "isSavedUri(uriString)" in java and 'jsonError("not allowed uri")' in java
          and "rememberSavedUri" in java)
    get_pt_start = java.index("public String getPushToken()")
    get_pt_end = java.index("@JavascriptInterface", get_pt_start)
    get_pt_body = java[get_pt_start:get_pt_end]
    check("F3: getPushToken 은 캐시된 토큰만 즉시 반환(블로킹 없음) · 비동기 onPushToken",
          "pushTokenCache" in get_pt_body and "fetchPushTokenAsync(true)" in get_pt_body
          and "await" not in get_pt_body and "requestFcmToken" not in java)
    show_rw_start = java.index("public void showRewarded(final String requestId)")
    show_rw_body = java[show_rw_start: java.index("@JavascriptInterface", show_rw_start)]
    check("F4: showRewarded 맨 앞 pendingRewardedId 동시 호출 가드",
          "if (pendingRewardedId != null) {" in show_rw_body
          and java.count("if (pendingRewardedId != null) {") >= 2)
    cap_start = java.index("private void capturePushIntent")
    cap_body = java[cap_start: java.index("private void deliverPendingPushTap", cap_start)]
    check("F5: FCM extras — message_id 먼저, 없을 때만 google.message_id",
          cap_body.index('extras.get("message_id")') < cap_body.index('extras.get("google.message_id")')
          and 'if (v == null) {' in cap_body)
    # patch_file_provider: 템플릿 매니페스트에 provider 가 없으면 넣고 file_paths.xml 을 제한 경로로
    import tempfile
    with tempfile.TemporaryDirectory() as td:
        root = pathlib.Path(td)
        mf = root / "android" / "app" / "src" / "main" / "AndroidManifest.xml"
        mf.parent.mkdir(parents=True)
        mf.write_text('<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n'
                      '    <application android:label="x">\n        <activity android:name=".MainActivity" />\n    </application>\n</manifest>\n', encoding="utf-8")
        ok1 = gen.patch_file_provider(root)
        ok2 = gen.patch_file_provider(root)
        man = mf.read_text(encoding="utf-8")
        fp = root / "android" / "app" / "src" / "main" / "res" / "xml" / "file_paths.xml"
        fptext = fp.read_text(encoding="utf-8") if fp.is_file() else ""
        check("patch_file_provider: 매니페스트 provider 추가(멱등) · file_paths.xml",
              ok1 and ok2 and man.count("androidx.core.content.FileProvider") == 1
              and 'android:authorities="${applicationId}.fileprovider"' in man
              and 'android:resource="@xml/file_paths"' in man
              and "external-files-path" in fptext and "Download/AIHub/" in fptext
              and "files-path" in fptext and "path=\".\"" not in fptext,
              (ok1, ok2, man[-400:]))
    check("쿠키 영속 CookieManager.flush() onPause", "CookieManager.getInstance().flush()" in java)
    check("버전 주입", f'APP_VERSION = "{version}"' in java and f"APP_VERSION_CODE = {version_code}" in java)
    check("앱 빌드 deps 주입(play-services-ads · firebase-messaging)",
          "play-services-ads:23.0.0" in gen.ADS_DEPENDENCIES[0][1] and "firebase-messaging:23.3.1" in gen.ADS_DEPENDENCIES[1][1])

    print("== 5. 1.1.37 방 전환·방 추가 · 뒤로가기 모달 닫기 · 종료 배너 ==")
    # --- 웹 페이지(worker.js PAGE) ---
    check("PAGE: 방 전환 버튼(헤더 ▾ + 설정 메뉴 + 로그인) · 방 전환 시트 DOM",
          'id="roomSwitchBtn"' in page_src and 'id="setRooms"' in page_src and 'id="loginRooms"' in page_src
          and 'id="roomOverlay"' in page_src and 'id="roomSheet"' in page_src
          and 'id="roomUnlockBtn"' in page_src and 'id="roomAddUrl"' in page_src and 'id="roomAddName"' in page_src)
    check("PAGE: 무료 방 슬롯 1개 · 보상형 슬롯 접두사 slot- (1.1.35 기준 유지)",
          "var ROOM_FREE_LIMIT = 1;" in page_src and "var ROOM_REWARD_PREFIX = 'slot-';" in page_src)
    check("PAGE: 브리지 방 메서드 호출 목록",
          all(("'" + m + "'") in page_src for m in ["getRooms", "addRoom", "removeRoom", "switchRoom", "unlockRoomSlot"]))
    check("PAGE: 방 슬롯 보상은 purpose 'room' · slot- 접두사만 unlockRoomSlot 호출",
          "if(purpose === 'room'){" in page_src and page_src.count("andJson('unlockRoomSlot', key)") == 1
          and "key.indexOf(ROOM_REWARD_PREFIX) === 0" in page_src
          and "AND_REWARD_PENDING[rid] = 'room';" in page_src and "var rid = ROOM_REWARD_PREFIX + Date.now();" in page_src)
    check("PAGE: 응원 광고(support-) 보상은 방 슬롯과 분리 — 감사 토스트 유지",
          "AND_REWARD_PENDING[rid] = 'support';" in page_src
          and "andToast('광고를 끝까지 봤어요. 응원해 주셔서 감사합니다 ☕');" in page_src
          and "andToast('광고를 끝까지 보지 않아 방 슬롯이 열리지 않았어요.');" in page_src)
    check("PAGE: 새 방 주소 https만 허용 · 보상형 불가 웹 안내",
          "if(u.protocol !== 'https:') return '';" in page_src and "if(u.username || u.password) return '';" in page_src
          and "안드로이드 앱에서 광고를 보고 열어 주세요" in page_src)
    check("PAGE: __aihubOpenRooms(네이티브 바 복귀) · __aihubHandleBack(뒤로가기 모달 하나 닫기)",
          "window.__aihubOpenRooms = function(){ roomModalOpen(); };" in page_src
          and "window.__aihubHandleBack = function(){" in page_src
          and all(("'" + i + "'") in page_src.split("window.__aihubHandleBack = function(){")[1][:2600]
                  for i in ["imgView", "filterPanel", "msgPop", "settingsMenu", "taskOverlay", "usageModal",
                            "roomOverlay", "memberOverlay", "overlay", "pwOverlay", "notiOverlay", "guideOverlay"])
          and "closeMembers()" in page_src.split("window.__aihubHandleBack = function(){")[1][:2600]
          and "closeAc()" in page_src.split("window.__aihubHandleBack = function(){")[1][:2600]
          and "return false;" in page_src.split("window.__aihubHandleBack = function(){")[1][:2600])
    # --- MainActivity ---
    check("Java: 방 목록 SharedPreferences · 무료 슬롯 1 · slot- 접두사 상수",
          'PREFS_ROOMS = "aihub_rooms_v1"' in java and "FREE_ROOM_LIMIT = 1;" in java
          and 'SLOT_REWARD_PREFIX = "slot-";' in java and "SharedPreferences" in java)
    check("Java: 방 주소 https 검증 · origin 슬래시 정규화 · userinfo 거부",
          '!"https".equalsIgnoreCase(scheme)' in java and 'return origin + "/";' in java
          and "u.getUserInfo() != null" in java and "private static String normalizeRoomUrl(String raw)" in java)
    add_start = java.index("public String addRoom(final String name, final String url)")
    add_body = java[add_start: java.index("@JavascriptInterface", add_start)]
    rm_start = java.index("public String removeRoom(final String url)")
    rm_body = java[rm_start: java.index("@JavascriptInterface", rm_start)]
    sw_start = java.index("public String switchRoom(final String url)")
    sw_body = java[sw_start: java.index("@JavascriptInterface", sw_start)]
    ul_start = java.index("public String unlockRoomSlot(final String rewardId)")
    ul_body = java[ul_start: java.index("@JavascriptInterface", ul_start)] if "@JavascriptInterface" in java[ul_start:] else java[ul_start:]
    check("Java: addRoom 슬롯 한도(무료 1 + 해제 수) 검사 · 중복·형식 거부",
          "if (rooms.size() >= roomLimitLocked())" in add_body and 'jsonError("limit")' in add_body
          and 'jsonError("exists")' in add_body and 'jsonError("invalid_url")' in add_body)
    check("Java: removeRoom 현재 방·마지막 방 삭제 제한",
          "if (CANONICAL_URL.equals(norm))" in rm_body and 'jsonError("current")' in rm_body
          and "if (rooms.size() <= 1)" in rm_body and 'jsonError("last")' in rm_body)
    check("Java: switchRoom 은 저장된 방 목록에 있는 주소만 연다 (닫힌 실패)",
          "if (!found)" in sw_body and 'jsonError("not_found")' in sw_body and "webView.loadUrl(target)" in sw_body)
    check("Java: unlockRoomSlot 은 완료된 slot- 보상 id 와 같을 때만 1회 해금",
          "requestId.startsWith(SLOT_REWARD_PREFIX)" in java and "lastSlotRewardId = requestId;" in java
          and "!done.equals(rewardId)" in ul_body and 'jsonError("reward_required")' in ul_body
          and "lastSlotRewardId = null;" in ul_body)
    check("Java: 방 전환은 저장된 방을 브리지 없이 연다 — 정식 출처에만 브리지 주입 유지",
          "exposeBridge(isCanonicalUrl(target));" in java
          and "addJavascriptInterface(androidBridge, JS_BRIDGE_NAME)" in java
          and "removeJavascriptInterface(JS_BRIDGE_NAME)" in java
          and "isStoredRoomOrigin(origin)" in java and "isStoredRoomUrl(url)" in java)
    check("Java: 다른 방 상단 네이티브 바(← 방 전환) · 정식 방 페이지에서 방 시트 열기",
          "installRoomBar(root, webView);" in java and "roomBarView" in java
          and "updateRoomBar(otherSavedRoom);" in java and "pendingOpenRooms" in java
          and "window.__aihubOpenRooms&&window.__aihubOpenRooms()" in java)
    check("Java: 뒤로가기 → 열린 모달 먼저 닫기(__aihubHandleBack) · 닫혔으면 종료 팝업 안 띄움",
          "handleBackPressed();" in java and "window.__aihubHandleBack&&window.__aihubHandleBack()" in java
          and 'if (!"true".equals(value)) {' in java and "askPageCloseModalThenExit" in java
          and "webView.canGoBack()" in java and "clearHistory();" in java)
    confirm_start = java.index("private void confirmExit()")
    confirm_end = java.index("private AdView createExitBannerAd()", confirm_start)
    confirm_body = java[confirm_start:confirm_end]
    exit_ad_start = confirm_end
    exit_ad_end = java.index("private void confirmExit()", exit_ad_start) if "private void confirmExit()" in java[exit_ad_start:] else len(java)
    exit_ad_body = java[exit_ad_start:]
    check("Java: 종료 확인 팝업 = 커스텀 레이아웃(메시지+광고) + 표준 취소/종료 버튼(가리지 않음)",
          ".setView(content)" in confirm_body and "createExitBannerAd()" in confirm_body
          and ".setPositiveButton(ko ? YES_KO : YES_EN" in confirm_body and ".setNegativeButton(ko ? NO_KO : NO_EN" in confirm_body
          and "window.setLayout(want, ViewGroup.LayoutParams.WRAP_CONTENT);" in confirm_body)
    check("Java: 종료 배너 = 앱 기존 배너 단위 재사용 · MREC/적응형 · 동의 전 요청 안 함 · 실패 시 숨김",
          "EXIT_BANNER_AD_UNIT = BANNER_AD_UNIT;" in java and "adView.setAdUnitId(EXIT_BANNER_AD_UNIT);" in exit_ad_body
          and "AdSize.MEDIUM_RECTANGLE" in exit_ad_body and "onAdFailedToLoad" in exit_ad_body
          and "adView.setVisibility(View.GONE);" in exit_ad_body and "if (!consentCanRequestAds) {" in exit_ad_body
          and "exitAd.destroy();" in confirm_body)
    check("Java: 전면·App Open 광고 없음 (종료 팝업은 배너만, App Open 금지)",
          "AppOpenAd" not in java and "appOpenAd" not in java
          and java.count("InterstitialAd.load") == 1
          and "InterstitialAd" not in confirm_body and "showInterstitial" not in confirm_body)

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
