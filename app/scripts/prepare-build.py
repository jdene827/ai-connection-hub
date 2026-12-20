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

환경변수:
  ADMOB_USE_PROD  `true`/`false` 로 테스트·운영 모드를 직접 지정. 없으면 아래 순서로 판단.
  ADMOB_APP_ID    실제 AdMob 앱 ID (`ca-app-pub-…~…`). 있으면(테스트 ID가 아니면) 운영 모드.
  GITHUB_ACTIONS  GitHub Actions(CI)에서 실행 중이면 운영 모드(실제 ID) — CI 빌드가
                  사용자에게 배포하는 고정 서명 APK 다. 로컬 `npm install` 은 테스트 모드.
  FCM_ENABLED     `true`/`false` 로 푸시 등록을 직접 지정. 없으면 google-services.json
                  포함 여부로 판단한다.
"""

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


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    post_sync = "--post-sync" in args or (os.environ.get("CAP_POST_SYNC") or "").strip() == "1"
    if not index_html.is_file():
        print(f"[prepare-build][실패] index.html 이 없습니다: {index_html}", file=sys.stderr)
        return 1

    notes.append("실행 시점: " + ("cap sync 뒤 (--post-sync)" if post_sync else "postinstall (npm install)"))
    index_text = index_html.read_text(encoding="utf-8")
    use_prod, app_id = resolve_admob_mode(index_text)
    patch_admob_manifest(app_id, use_prod)
    new_index = patch_admob_mode(index_text, use_prod)
    new_index = patch_fcm_flag(new_index)
    if new_index != index_text:
        index_html.write_text(new_index, encoding="utf-8")

    for note in notes:
        print(f"[prepare-build] {note}")
    for message in failed:
        print(f"[prepare-build][실패] {message}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
