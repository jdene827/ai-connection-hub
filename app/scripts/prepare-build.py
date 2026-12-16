#!/usr/bin/env python3
"""빌드 직전 보정 — `npm install` 때 postinstall 로 실행된다.

왜 필요한가 (2026-12-17 AI허브 1.1.0 실행 크래시 원인):

* play-services-ads 는 매니페스트에 `com.google.android.gms.ads.APPLICATION_ID` 가 없으면
  앱 프로세스가 뜨는 순간 `MobileAdsInitProvider` 가
  `IllegalStateException: Missing application ID` 를 던져 앱이 실행 즉시 죽는다.
  (`getApplicationInfo` 전, MainActivity 생성 전이라 화면도 못 뜬다.)
* CI는 `npx cap add android` 로 `android/` 를 매번 새로 만들기 때문에 앱 매니페스트를
  손으로 고친 값은 빌드에 남지 않는다. 그래서 매니페스트 병합에 참여하는
  **AdMob 플러그인 라이브러리 매니페스트**에 앱 ID를 넣는다.
  (앱 매니페스트에 같은 이름이 있으면 앱 값이 우선하므로, 나중에 Android Studio에서
  직접 넣어도 그 값이 이긴다.)

환경변수:
  ADMOB_APP_ID  실제 AdMob 앱 ID (`ca-app-pub-…~…`). 없으면 Google 공식 테스트 앱 ID.
  FCM_ENABLED   `true` 이면 www/index.html 의 푸시 등록을 켠다.
                (google-services.json 이 포함된 빌드에서만 켜야 한다 — 없는데 켜면
                Firebase 기본 앱이 없어 PushNotifications.register() 가 네이티브 예외로
                프로세스를 죽인다.)
"""

import os
import pathlib
import re
import sys

TEST_ADMOB_APP_ID = "ca-app-pub-3940256099942544~3347511713"
META_NAME = "com.google.android.gms.ads.APPLICATION_ID"

root = pathlib.Path(__file__).resolve().parent.parent  # app/
admob_manifest = (
    root / "node_modules" / "@capacitor-community" / "admob" / "android" / "src" / "main" / "AndroidManifest.xml"
)
index_html = root / "www" / "index.html"

notes = []
failed = []


def patch_admob_manifest() -> None:
    """AdMob 플러그인 매니페스트에 앱 ID 메타데이터를 넣는다."""
    if not admob_manifest.is_file():
        notes.append(f"AdMob 플러그인이 없어 건너뜀 (광고 없이 빌드): {admob_manifest}")
        return

    app_id = (os.environ.get("ADMOB_APP_ID") or "").strip() or TEST_ADMOB_APP_ID
    if not re.fullmatch(r"ca-app-pub-\d+~\d+", app_id):
        failed.append(f"ADMOB_APP_ID 형식이 올바르지 않습니다: {app_id!r}")
        return

    text = admob_manifest.read_text(encoding="utf-8")
    meta = f'<meta-data android:name="{META_NAME}" android:value="{app_id}"/>'

    if META_NAME in text:
        text = re.sub(
            r'<meta-data\s+android:name="' + re.escape(META_NAME) + r'"\s+android:value="[^"]*"\s*/?>',
            meta,
            text,
            count=1,
        )
        action = "갱신"
    else:
        block = f'  <application>\n    {meta}\n  </application>\n'
        new_text, count = re.subn(r"</manifest>", block + "</manifest>", text, count=1)
        if count != 1:
            failed.append(f"</manifest> 를 찾지 못했습니다: {admob_manifest}")
            return
        text = new_text
        action = "추가"

    admob_manifest.write_text(text, encoding="utf-8")
    if META_NAME not in admob_manifest.read_text(encoding="utf-8"):
        failed.append("AdMob 앱 ID가 매니페스트에 들어가지 않았습니다")
        return
    notes.append(f"AdMob 앱 ID {action}: {app_id}")


def patch_fcm_flag() -> None:
    """google-services.json 이 없는 빌드에서는 푸시 등록을 끈다."""
    if not index_html.is_file():
        failed.append(f"index.html 이 없습니다: {index_html}")
        return

    env = (os.environ.get("FCM_ENABLED") or "").strip().lower()
    local_config = (root / "android" / "app" / "google-services.json").is_file()
    enabled = env == "true" or (env != "false" and local_config)

    text = index_html.read_text(encoding="utf-8")
    new_text, count = re.subn(
        r"var FCM_ENABLED = (?:true|false);",
        f"var FCM_ENABLED = {'true' if enabled else 'false'};",
        text,
        count=1,
    )
    if count != 1:
        failed.append("www/index.html 에서 'var FCM_ENABLED = ...;' 표시를 찾지 못했습니다")
        return
    if new_text != text:
        index_html.write_text(new_text, encoding="utf-8")
    notes.append(f"FCM_ENABLED = {'true' if enabled else 'false'}")


def main() -> int:
    patch_admob_manifest()
    patch_fcm_flag()
    for note in notes:
        print(f"[prepare-build] {note}")
    for message in failed:
        print(f"[prepare-build][실패] {message}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
