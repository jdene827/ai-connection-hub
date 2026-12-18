#!/usr/bin/env python3
"""AI허브 MainActivity 패치 — `npx cap add android` 뒤에 실행한다.

왜 필요한가 (2026-12-18 AI허브 1.1.4·1.1.5):
  방 화면(https://<내방>.workers.dev)은 `allowNavigation: ['*']` 로 WebView 가 외부 URL 을
  직접 연다. 그림 크게 보기처럼 방 페이지가 `history.pushState(...)` 로 화면을 바꿔 두어도
  Capacitor Android 셸은 WebView 히스토리를 보지 않고 앱을 바로 닫아 버렸다.
  외부 URL 페이지에는 Capacitor JS 플러그인(`@capacitor/app`)이 없으므로 안드로이드
  네이티브 MainActivity 에서 뒤로가기를 받아, WebView 가 뒤로 갈 수 있으면 먼저
  `WebView.goBack()` 을 부르고, 더 갈 곳이 없을 때만 앱을 닫는다.
  1.1.5 부터는 그 마지막 순간(첫 화면 = 방 목록)에 바로 닫지 않고
  "종료하시겠습니까?" AlertDialog(취소 / 종료)를 띄워, 종료를 누를 때만 `finish()` 한다.

  CI 는 매번 `npx cap add android` 로 android/ 를 새 템플릿으로 만들기 때문에(기본
  MainActivity 는 빈 BridgeActivity 하위 클래스) 손으로 고친 파일이 남지 않는다.
  그래서 이 스크립트가 빌드 때마다 MainActivity.java 를 다시 쓴다.
  워크플로 실행 순서상 `npx cap add android` 이후에 도는 `scripts/configure-signing.py`
  (고정 서명 준비 단계)가 이 스크립트를 먼저 호출한다.

동작:
  * `app/capacitor.config.ts` 의 appId 로 패키지 경로를 찾아
    `app/android/app/src/main/java/<appId 경로>/MainActivity.java` 를 덮어쓴다.
  * `android/` 가 없으면(실행 순서가 틀리면) 1 로 끝나 빌드를 멈춘다.
  * 여러 번 실행해도 같은 결과다(이미 같으면 다시 쓰지 않는다).
"""

import pathlib
import re
import sys

MARKER = "// ==== AI Hub back/exit patch (auto-injected: app/scripts/patch_main_activity.py) ===="
DEFAULT_APP_ID = "com.jdene.aiconnectionhub"

# Java 소스는 ASCII 로만 둔다(빌드 러너 로캘과 무관하게 javac 인코딩 문제를 없애기 위해).
# 한국어 문구는 \\uXXXX 유니코드 이스케이프로 넣는다 — javac 가 토큰화 전에 풀어 준다.
JAVA_TEMPLATE = """package __PACKAGE__;

import android.content.DialogInterface;
import android.os.Bundle;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;

__MARKER__
// The room (https://<room>.workers.dev) is opened as an external URL inside the WebView
// (allowNavigation: '*'), where Capacitor JS plugins are not available. Handle the
// Android back gesture/button here in native code: go back in the WebView history first
// (for example the room's image viewer uses history.pushState), and when there is
// nothing left to go back to (the app's first screen = room list) ask the user before
// closing the app instead of finishing straight away.
public class MainActivity extends BridgeActivity {

    // "Exit the app?", "Exit", "Cancel" in Korean. Unicode-escaped to keep this file ASCII.
    private static final String MSG_KO = "\\uc885\\ub8cc\\ud558\\uc2dc\\uaca0\\uc2b5\\ub2c8\\uae4c?";
    private static final String YES_KO = "\\uc885\\ub8cc";
    private static final String NO_KO = "\\ucde8\\uc18c";
    private static final String MSG_EN = "Exit the app?";
    private static final String YES_EN = "Exit";
    private static final String NO_EN = "Cancel";

    private AlertDialog exitDialog;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // API 33+ predictive back and older Android back both arrive through the dispatcher.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                Bridge bridge = getBridge();
                WebView webView = bridge != null ? bridge.getWebView() : null;

                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                    return;
                }

                // Nothing left in the WebView history: this is the room list (first screen).
                confirmExit();
            }
        });
    }

    // The shell follows the device language when the user has not picked one in the app.
    private boolean preferKorean() {
        String language = java.util.Locale.getDefault().getLanguage();
        return language == null || language.isEmpty() || language.startsWith("ko");
    }

    private void confirmExit() {
        if (isFinishing()) {
            return;
        }
        if (exitDialog != null && exitDialog.isShowing()) {
            return; // back pressed twice: one dialog is enough
        }

        final boolean ko = preferKorean();
        exitDialog = new AlertDialog.Builder(this)
                .setMessage(ko ? MSG_KO : MSG_EN)
                .setPositiveButton(ko ? YES_KO : YES_EN, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        finish();
                    }
                })
                .setNegativeButton(ko ? NO_KO : NO_EN, null)
                .setCancelable(true)
                .show();
    }
}
"""

REQUIRED_TOKENS = (
    MARKER,
    "extends BridgeActivity",
    "OnBackPressedCallback",
    "getOnBackPressedDispatcher()",
    "canGoBack()",
    "goBack()",
    "AlertDialog",
    "confirmExit",
    "setPositiveButton",
    "finish();",
)

# 화면에 보이는 한국어가 그대로(비ASCII) 들어가지 않았는지 확인한다.
FORBIDDEN_KOREAN = "종료하시겠습니까"


def log(message: str) -> None:
    print(f"[patch-main-activity] {message}")


def read_app_id(app_root: pathlib.Path) -> str | None:
    """app/capacitor.config.ts (또는 .json) 에서 appId 를 읽는다."""
    for name in ("capacitor.config.ts", "capacitor.config.json"):
        config = app_root / name
        if not config.is_file():
            continue
        text = config.read_text(encoding="utf-8")
        match = re.search(r"""appId\s*:\s*['"]([^'"]+)['"]""", text)
        if match:
            return match.group(1).strip() or None
    return None


def build_java(app_id: str) -> str:
    return JAVA_TEMPLATE.replace("__PACKAGE__", app_id).replace("__MARKER__", MARKER)


def patch_main_activity(app_root: pathlib.Path | None = None) -> int:
    """MainActivity.java 를 뒤로가기·종료확인 패치본으로 바꾼다. 성공하면 0."""
    root = pathlib.Path(__file__).resolve().parent.parent  # app/
    app_root = app_root or root

    app_id = read_app_id(app_root)
    if not app_id:
        # 설정을 못 읽어도 패키지는 바뀌지 않았으므로 기본값으로 계속한다.
        log(f"capacitor.config 에서 appId 를 못 읽어 기본값을 씁니다: {DEFAULT_APP_ID}")
        app_id = DEFAULT_APP_ID
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+", app_id):
        print(f"[patch-main-activity][실패] appId 형식이 이상합니다: {app_id!r}", file=sys.stderr)
        return 1

    android_dir = app_root / "android"
    if not android_dir.is_dir():
        print(
            "[patch-main-activity][실패] app/android 가 없습니다 — `npx cap add android` 뒤에 실행해야 합니다.",
            file=sys.stderr,
        )
        return 1

    java_dir = android_dir / "app" / "src" / "main" / "java"
    expected = java_dir.joinpath(*app_id.split(".")) / "MainActivity.java"
    if expected.is_file():
        target = expected
    else:
        matches = sorted(java_dir.rglob("MainActivity.java")) if java_dir.is_dir() else []
        if len(matches) != 1:
            print(
                f"[patch-main-activity][실패] MainActivity.java 를 찾지 못했습니다 (기대 경로: {expected}, 찾은 수: {len(matches)})",
                file=sys.stderr,
            )
            return 1
        target = matches[0]

    desired = build_java(app_id)
    if FORBIDDEN_KOREAN in desired or any(ord(ch) > 127 for ch in desired):
        print("[patch-main-activity][실패] 생성한 MainActivity.java 에 비ASCII 글자가 있습니다.", file=sys.stderr)
        return 1

    current = target.read_text(encoding="utf-8") if target.is_file() else ""
    if current == desired:
        log(f"이미 적용됨: {target.relative_to(app_root)}")
        return 0

    target.write_text(desired, encoding="utf-8")

    written = target.read_text(encoding="utf-8")
    missing = [token for token in REQUIRED_TOKENS if token not in written]
    if missing or f"package {app_id};" not in written:
        print(
            f"[patch-main-activity][실패] 패치 내용이 올바르게 들어가지 않았습니다 (빠진 항목: {missing})",
            file=sys.stderr,
        )
        return 1

    log(f"MainActivity 뒤로가기·종료확인 패치 적용: {target.relative_to(app_root)} ({len(written)} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(patch_main_activity())
