#!/usr/bin/env python3
"""빌드 직전 보정 — `npm install` 때 postinstall 로 실행되고,
`npx cap add android && npx cap sync android` 뒤에는 `--post-sync` 로 한 번 더 실행된다.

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

AdMob 테스트/실제 ID 분리 (1.1.8) + 게시자 일치 검증 (1.1.9):
  `www/index.html` 의 `ADMOB_USE_PROD` 를 빌드 환경에 맞춰 바꾼다.
  * false → Google 공식 테스트 ID (로컬 디버그 빌드 · 웹 미리보기)
  * true  → 실제(운영) ID 상수 `ADMOB_*_PROD_ID` (CI 릴리스 빌드 · 실제 배포)
  운영 모드에서는 앱 ID·배너 단위 ID·보상형 단위 ID 의 **게시자 번호(ca-app-pub-<번호>) 가
  모두 같아야** 하고, AdMob 플러그인이 없으면 빌드를 실패시킨다(닫힌 실패: fail closed).
  광고 단위가 어긋나거나 보상형이 빠진 채 나가는 것을 막기 위해서다.

FCM 판정 시점 (1.1.9):
  이전에는 postinstall 에서만 `android/app/google-services.json` 을 확인했는데, 그 파일은
  `npx cap add android` 뒤에야 생기므로 CI 에서 푸시가 조용히 꺼졌다.
  이제 워크플로가 `cap sync` 뒤 `python3 scripts/prepare-build.py --post-sync` 를 실행해
  그 시점에 다시 판정한다. `FCM_ENABLED=true` 로 강제했는데 파일이 없으면 빌드를 실패시킨다
  (Firebase 기본 앱이 없는 상태로 Push.register() 를 부르면 프로세스가 죽는다).

Android 웹 자산 미러 (1.1.25):
  워크플로 순서는 `cap sync`(www → android/app/src/main/assets/public 복사) → `google-services.json`
  주입 → `--post-sync` 라서, post-sync 가 `www/index.html` 의 FCM_ENABLED 를 true 로 바꿔도
  이미 복사된 `assets/public/index.html` 에는 false 가 그대로 남는다(로그만 true, APK 안은 false).
  그래서 --post-sync 는 바뀐 index.html 을 Android 웹 자산에도 그대로 복사하고 바이트 일치를 확인한다.

환경변수:
  ADMOB_USE_PROD  `true`/`false` 로 테스트·운영 모드를 직접 지정. 없으면 아래 순서로 판단.
  ADMOB_APP_ID    실제 AdMob 앱 ID (`ca-app-pub-…~…`). 있으면(테스트 ID가 아니면) 운영 모드.
  GITHUB_ACTIONS  GitHub Actions(CI)에서 실행 중이면 운영 모드(실제 ID) — CI 빌드가
                  사용자에게 배포하는 고정 서명 APK 다. 로컬 `npm install` 은 테스트 모드.
  FCM_ENABLED     `true`/`false` 로 푸시 등록을 직접 지정. 없으면 google-services.json
                  포함 여부로 판단한다.

런처 아이콘 (1.1.20):
  `npx cap add android` 가 매번 새로 만드는 res 에 Capacitor 기본 아이콘(안드로이드 로봇)이
  들어간다. 저장소에 커밋해 둔 `app/android-res/`(원형 링 말풍선 아이콘 — 원본은
  `app/assets/aihub-icon-ring-1024.png`, 생성기는 `scripts/generate-launcher-icons.py`)를
  `android/app/src/main/res/` 로 복사해 덮어쓰고, 적응형 배경색·전경·레거시 PNG 를 맞추고
  기본 벡터(drawable*/ic_launcher_*.xml)를 지운다. cap sync 뒤(--post-sync)에 실행해야 하며,
  복사 결과가 원본과 바이트 단위로 같은지 확인한다(닫힌 실패).
"""

import json
import os
import pathlib
import re
import sys

TEST_ADMOB_APP_ID = "ca-app-pub-3940256099942544~3347511713"
TEST_ADMOB_BANNER_ID = "ca-app-pub-3940256099942544/6300978111"
TEST_ADMOB_REWARDED_ID = "ca-app-pub-3940256099942544/5224354917"
META_NAME = "com.google.android.gms.ads.APPLICATION_ID"

ADMOB_APP_RE = re.compile(r"ca-app-pub-(\d+)~(\d+)")
ADMOB_UNIT_RE = re.compile(r"ca-app-pub-(\d+)/(\d+)")

root = pathlib.Path(__file__).resolve().parent.parent  # app/
admob_manifest = (
    root / "node_modules" / "@capacitor-community" / "admob" / "android" / "src" / "main" / "AndroidManifest.xml"
)
index_html = root / "www" / "index.html"

# 1.1.20 런처 아이콘(원형 링 말풍선 — 오른쪽 아래 5시 꼬리 + 점 3개)
LAUNCHER_ICON_RES = root / "android-res"
ANDROID_RES = root / "android" / "app" / "src" / "main" / "res"
LAUNCHER_DENSITIES = ("mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi")
LAUNCHER_ICON_FILES = ("ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png")
LAUNCHER_ICON_XMLS = (
    "mipmap-anydpi-v26/ic_launcher.xml",
    "mipmap-anydpi-v26/ic_launcher_round.xml",
    "values/ic_launcher_background.xml",
)
LAUNCHER_BACKGROUND = "#FF0E1528"  # 원본 가장자리 실측 딥네이비(14,21,40)
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"

notes = []
failed = []


def index_const(index_text: str, name: str) -> str:
    """index.html 안의 `var <name> = "…";` 상수 값을 읽는다."""
    match = re.search(r'var\s+' + re.escape(name) + r'\s*=\s*"([^"]*)"', index_text)
    return match.group(1).strip() if match else ""


def app_publisher(app_id: str):
    match = ADMOB_APP_RE.fullmatch(app_id or "")
    return match.group(1) if match else None


def unit_publisher(unit_id: str):
    match = ADMOB_UNIT_RE.fullmatch(unit_id or "")
    return match.group(1) if match else None


def resolve_admob_mode(index_text: str) -> tuple[bool, str]:
    """(use_prod, app_id) 를 결정한다. 잘못된 값이면 failed 에 기록한다."""
    env_use_prod = (os.environ.get("ADMOB_USE_PROD") or "").strip().lower()
    env_app_id = (os.environ.get("ADMOB_APP_ID") or "").strip()

    if env_use_prod in ("true", "1", "yes"):
        use_prod = True
    elif env_use_prod in ("false", "0", "no"):
        use_prod = False
    elif env_app_id:
        use_prod = env_app_id != TEST_ADMOB_APP_ID
    else:
        # CI(GitHub Actions) 빌드 = 사용자에게 배포하는 릴리스 빌드 → 실제 ID
        # 로컬 디버그 빌드 = Google 공식 테스트 ID
        use_prod = (os.environ.get("GITHUB_ACTIONS") or "").strip().lower() == "true"

    if not use_prod:
        app_id = env_app_id or TEST_ADMOB_APP_ID
        if not ADMOB_APP_RE.fullmatch(app_id):
            failed.append(f"AdMob 앱 ID 형식이 올바르지 않습니다: {app_id!r}")
        return False, app_id

    prod_app_id = index_const(index_text, "ADMOB_APP_PROD_ID")
    prod_banner_id = index_const(index_text, "ADMOB_BANNER_PROD_ID")
    prod_rewarded_id = index_const(index_text, "ADMOB_REWARDED_PROD_ID")

    if not ADMOB_APP_RE.fullmatch(prod_app_id) or prod_app_id == TEST_ADMOB_APP_ID:
        failed.append(f"운영 AdMob 앱 ID(ADMOB_APP_PROD_ID)가 비었거나 형식이 올바르지 않습니다: {prod_app_id!r}")
    if not ADMOB_UNIT_RE.fullmatch(prod_banner_id) or prod_banner_id == TEST_ADMOB_BANNER_ID:
        failed.append(f"운영 배너 ID(ADMOB_BANNER_PROD_ID)가 비었거나 형식이 올바르지 않습니다: {prod_banner_id!r}")
    if not ADMOB_UNIT_RE.fullmatch(prod_rewarded_id) or prod_rewarded_id == TEST_ADMOB_REWARDED_ID:
        failed.append(f"운영 보상형 ID(ADMOB_REWARDED_PROD_ID)가 비었거나 형식이 올바르지 않습니다: {prod_rewarded_id!r}")

    app_id = env_app_id or prod_app_id
    if not ADMOB_APP_RE.fullmatch(app_id) or app_id == TEST_ADMOB_APP_ID:
        failed.append(f"운영 AdMob 앱 ID 형식이 올바르지 않습니다: {app_id!r}")

    # 1.1.9: 앱 ID·배너·보상형 ID 의 게시자 번호가 모두 같은지 확인한다.
    # 환경변수로 앱 ID 만 바꿔 매니페스트와 광고 단위가 어긋난 채 빌드되는 것을 막는다.
    app_pub = app_publisher(app_id)
    banner_pub = unit_publisher(prod_banner_id)
    rewarded_pub = unit_publisher(prod_rewarded_id)
    publishers = {"앱 ID": app_pub, "배너 ID": banner_pub, "보상형 ID": rewarded_pub}
    if all(publishers.values()):
        if len(set(publishers.values())) != 1:
            detail = ", ".join(f"{name}=ca-app-pub-{pub}" for name, pub in publishers.items())
            failed.append(f"AdMob 게시자 번호가 서로 일치하지 않습니다: {detail}")
    return True, app_id


def patch_admob_manifest(app_id: str, use_prod: bool) -> None:
    """AdMob 플러그인 매니페스트에 앱 ID 메타데이터를 넣는다."""
    if not admob_manifest.is_file():
        if use_prod:
            # 운영(릴리스) 빌드에서 AdMob 플러그인이 빠지면 광고가 영영 안 뜨고(보상형으로
            # 여는 방 추가도 막힘) 배너도 없어 앱 설명과 어긋난다 → 빌드 실패(fail closed).
            failed.append(f"운영 빌드인데 AdMob 플러그인이 없습니다(앱 ID를 넣을 수 없음): {admob_manifest}")
        else:
            notes.append(f"AdMob 플러그인이 없어 건너뜀 (광고 없이 빌드): {admob_manifest}")
        return

    if not ADMOB_APP_RE.fullmatch(app_id):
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


def patch_admob_mode(index_text: str, use_prod: bool) -> str:
    """index.html 의 ADMOB_USE_PROD 플래그를 빌드 모드에 맞춰 바꾼다."""
    flag = "true" if use_prod else "false"
    new_text, count = re.subn(
        r"var ADMOB_USE_PROD = (?:true|false);",
        f"var ADMOB_USE_PROD = {flag};",
        index_text,
        count=1,
    )
    if count != 1:
        failed.append("www/index.html 에서 'var ADMOB_USE_PROD = ...;' 표시를 찾지 못했습니다")
        return index_text
    mode = "실제(운영) ID" if use_prod else "Google 공식 테스트 ID"
    notes.append(f"AdMob 모드: ADMOB_USE_PROD = {flag} ({mode})")
    return new_text


def fcm_config_paths() -> list[pathlib.Path]:
    # `npx cap add android` 가 만든 android/app 이 정식 위치이고, 로컬에서 미리 app/ 에
    # 두는 경우도 받아 준다.
    return [root / "android" / "app" / "google-services.json", root / "google-services.json"]


def patch_fcm_flag(index_text: str) -> str:
    """google-services.json 이 없는 빌드에서는 푸시 등록을 끈다 (cap sync 뒤 재판정 가능)."""
    env = (os.environ.get("FCM_ENABLED") or "").strip().lower()
    config_path = next((p for p in fcm_config_paths() if p.is_file()), None)
    if env == "true":
        enabled = True
        reason = "FCM_ENABLED=true (환경변수)"
    elif env == "false":
        enabled = False
        reason = "FCM_ENABLED=false (환경변수)"
    else:
        enabled = config_path is not None
        reason = f"google-services.json 발견: {config_path.relative_to(root)}" if config_path else "google-services.json 없음"

    if enabled and config_path is None:
        failed.append(
            "FCM_ENABLED=true 이지만 google-services.json 이 없습니다 "
            f"(확인한 위치: {', '.join(str(p) for p in fcm_config_paths())}). "
            "Firebase 기본 앱이 없으면 Push.register() 가 프로세스를 죽이므로 빌드를 멈춥니다."
        )

    new_text, count = re.subn(
        r"var FCM_ENABLED = (?:true|false);",
        f"var FCM_ENABLED = {'true' if enabled else 'false'};",
        index_text,
        count=1,
    )
    if count != 1:
        failed.append("www/index.html 에서 'var FCM_ENABLED = ...;' 표시를 찾지 못했습니다")
        return index_text
    notes.append(f"FCM_ENABLED = {'true' if enabled else 'false'} ({reason})")
    return new_text


ASSETS_PUBLIC_INDEX = root / "android" / "app" / "src" / "main" / "assets" / "public" / "index.html"


def read_fcm_flag(index_text: str) -> str:
    match = re.search(r"var FCM_ENABLED = (true|false);", index_text)
    return match.group(1) if match else ""


def mirror_index_to_android_assets(index_text: str, post_sync: bool) -> None:
    """1.1.25: cap sync 뒤에 바뀐 www/index.html 을 Android 웹 자산(assets/public/index.html)에도 반영한다.

    cap sync 가 google-services.json 주입보다 먼저 돌기 때문에, 여기서 다시 복사하지 않으면
    로그에는 FCM_ENABLED = true 인데 APK 안 index.html 에는 false 가 남아 푸시 등록이 꺼진다.
    """
    if not ASSETS_PUBLIC_INDEX.is_file():
        if post_sync:
            failed.append(f"cap sync 뒤인데 Android 웹 자산 index.html 이 없습니다: {ASSETS_PUBLIC_INDEX}")
        return
    try:
        current = ASSETS_PUBLIC_INDEX.read_text(encoding="utf-8", errors="replace")
        if current != index_text:
            ASSETS_PUBLIC_INDEX.write_text(index_text, encoding="utf-8")
        baked = ASSETS_PUBLIC_INDEX.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        failed.append(f"Android 웹 자산 index.html 을 쓰지 못했습니다: {ASSETS_PUBLIC_INDEX} ({exc})")
        return
    if baked != index_text:
        failed.append("Android 웹 자산 index.html 에 www/index.html 내용이 반영되지 않았습니다")
        return
    notes.append(
        f"Android 웹 자산 반영: {ASSETS_PUBLIC_INDEX.relative_to(root)} (FCM_ENABLED = {read_fcm_flag(baked)})"
    )


def sync_launcher_icons(post_sync: bool) -> None:
    """1.1.20: 커밋해 둔 `app/android-res/` 아이콘을 cap 이 만든 res 에 덮어쓴다."""
    if not ANDROID_RES.is_dir():
        if post_sync:
            failed.append(f"cap sync 뒤인데 Android 리소스 폴더가 없습니다: {ANDROID_RES}")
        else:
            notes.append(f"Android 리소스 폴더가 아직 없어 런처 아이콘 반영을 건너뜀(cap sync 뒤 재실행): {ANDROID_RES}")
        return
    if not LAUNCHER_ICON_RES.is_dir():
        failed.append(f"준비된 런처 아이콘 리소스가 없습니다: {LAUNCHER_ICON_RES}")
        return

    copied = 0
    for density in LAUNCHER_DENSITIES:
        src_dir = LAUNCHER_ICON_RES / f"mipmap-{density}"
        dst_dir = ANDROID_RES / f"mipmap-{density}"
        for name in LAUNCHER_ICON_FILES:
            src = src_dir / name
            if not src.is_file():
                failed.append(f"런처 아이콘 원본이 없습니다: {src}")
                continue
            data = src.read_bytes()
            if data[:8] != PNG_MAGIC:
                failed.append(f"런처 아이콘이 PNG 가 아닙니다: {src}")
                continue
            try:
                dst_dir.mkdir(parents=True, exist_ok=True)
                dst = dst_dir / name
                dst.write_bytes(data)
                if dst.read_bytes() != data:
                    failed.append(f"런처 아이콘 복사 검증 실패: {dst}")
                    continue
            except OSError as exc:
                failed.append(f"런처 아이콘 복사 실패: {dst_dir / name} ({exc})")
                continue
            copied += 1

    for rel in LAUNCHER_ICON_XMLS:
        src = LAUNCHER_ICON_RES / rel
        dst = ANDROID_RES / rel
        if not src.is_file():
            failed.append(f"런처 아이콘 리소스 XML 이 없습니다: {src}")
            continue
        try:
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(src.read_bytes())
        except OSError as exc:
            failed.append(f"런처 아이콘 XML 복사 실패: {dst} ({exc})")
            continue
        copied += 1

    # 적응형 아이콘 XML 이 배경 @color 와 전경 @mipmap PNG 를 가리키는지, 배경색이 맞는지 확인.
    for rel in LAUNCHER_ICON_XMLS[:2]:
        p = ANDROID_RES / rel
        if p.is_file():
            text = p.read_text(encoding="utf-8", errors="replace")
            if "@color/ic_launcher_background" not in text or "@mipmap/ic_launcher_foreground" not in text:
                failed.append(f"적응형 아이콘 XML 이 올바른 배경/전경을 가리키지 않습니다: {p}")
    bg_xml = ANDROID_RES / "values" / "ic_launcher_background.xml"
    if bg_xml.is_file() and LAUNCHER_BACKGROUND not in bg_xml.read_text(encoding="utf-8", errors="replace").upper():
        failed.append(f"적응형 배경색이 {LAUNCHER_BACKGROUND} 가 아닙니다: {bg_xml}")

    # Capacitor 기본 아이콘 벡터(안드로이드 로봇 전경 · 기본 배경) 제거 — 기본 아이콘이 절대 쓰이지 않게.
    removed = []
    for pattern in ("drawable*/ic_launcher_foreground*.xml", "drawable*/ic_launcher_background*.xml"):
        for path in sorted(ANDROID_RES.glob(pattern)):
            try:
                path.unlink()
                removed.append(str(path.relative_to(ANDROID_RES)))
            except OSError as exc:
                failed.append(f"기본 아이콘 벡터를 지우지 못했습니다: {path} ({exc})")
    leftovers = []
    for pattern in ("drawable*/ic_launcher_foreground*.xml", "drawable*/ic_launcher_background*.xml"):
        leftovers.extend(str(p.relative_to(ANDROID_RES)) for p in ANDROID_RES.glob(pattern))
    if leftovers:
        failed.append(f"기본 아이콘 벡터가 아직 남아 있습니다: {', '.join(leftovers)}")

    notes.append(
        f"런처 아이콘(원형 링 말풍선) 반영: {copied}개 파일 — 5개 밀도 레거시/전경 PNG · "
        f"적응형 XML · 배경 {LAUNCHER_BACKGROUND} · 기본 벡터 {len(removed)}개 제거"
    )


def check_app_version(index_text: str) -> None:
    """1.1.36: www/index.html 의 APP_VERSION 이 package.json version 과 같은지 확인한다(닫힌 실패).

    1.1.36 부터 www/index.html 은 오프라인 폴백 화면만 담당하지만, 버전 표시와
    MainActivity(scripts/patch_main_activity.py 가 package.json 에서 읽어 넣는다)가
    어긋나지 않도록 빌드 때마다 두 값을 맞춰 본다.
    """
    pkg = root / "package.json"
    try:
        pkg_version = str(json.loads(pkg.read_text(encoding="utf-8")).get("version", "")).strip()
    except Exception as exc:  # noqa: BLE001 - 어떤 이유든 버전을 확인하지 못하면 빌드를 멈춘다
        failed.append(f"package.json 을 읽지 못해 버전을 확인할 수 없습니다: {exc}")
        return
    index_version = index_const(index_text, "APP_VERSION")
    if not index_version:
        failed.append("www/index.html 에서 'var APP_VERSION = \"...\";' 표시를 찾지 못했습니다")
        return
    if pkg_version and pkg_version != index_version:
        failed.append(f"버전 불일치: package.json {pkg_version} != www/index.html {index_version}")
        return
    notes.append(f"앱 버전 일치: package.json = www/index.html = {index_version}")


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    post_sync = "--post-sync" in args or (os.environ.get("CAP_POST_SYNC") or "").strip() == "1"
    if not index_html.is_file():
        print(f"[prepare-build][실패] index.html 이 없습니다: {index_html}", file=sys.stderr)
        return 1

    notes.append("실행 시점: " + ("cap sync 뒤 (--post-sync)" if post_sync else "postinstall (npm install)"))
    sync_launcher_icons(post_sync)
    index_text = index_html.read_text(encoding="utf-8")
    check_app_version(index_text)
    use_prod, app_id = resolve_admob_mode(index_text)
    patch_admob_manifest(app_id, use_prod)
    new_index = patch_admob_mode(index_text, use_prod)
    new_index = patch_fcm_flag(new_index)
    if new_index != index_text:
        index_html.write_text(new_index, encoding="utf-8")
    mirror_index_to_android_assets(new_index, post_sync)

    for note in notes:
        print(f"[prepare-build] {note}")
    for message in failed:
        print(f"[prepare-build][실패] {message}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
