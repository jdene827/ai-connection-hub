#!/usr/bin/env python3
"""AI허브 고정 서명 설정 — `npx cap add android` 로 android/ 를 새로 만든 뒤 실행한다.

왜 필요한가 (2026-12-17):
  CI가 매번 새 Debug 키로 서명해 APK를 만들기 때문에, 기기에서는 서명이 달라
  새 버전을 "지우고 새로 설치"할 수밖에 없었다. 항상 같은 키로 서명하면
  새 버전을 그냥 덮어써서 설치할 수 있고 앱 데이터·설정도 유지된다.

입력(환경변수 = GitHub Actions Secrets):
  KEYSTORE_BASE64    .jks 키스토어 파일의 Base64 (한 줄)
  KEYSTORE_PASSWORD  키스토어 비밀번호
  KEY_PASSWORD       키(alias) 비밀번호 — 없으면 KEYSTORE_PASSWORD 와 같다고 본다
  KEY_ALIAS          키 alias — 없으면 aihub

동작:
  * 제일 먼저 scripts/prepare-build.py --post-sync 를 실행한다(1.1.9). CI 는
    `npx cap add android && npx cap sync android` 뒤에 이 스크립트를 돌리므로, 그 시점에야
    생기는 android/app/google-services.json 으로 FCM_ENABLED 를 다시 판정하고 운영 AdMob
    게시자 일치도 한 번 더 검증한다(워크플로 파일을 고치지 않아도 된다).
  * 다음으로 scripts/patch_main_activity.py 로 MainActivity·매니페스트(백업/cleartext 차단)·
    SDK 36 패치를 적용한다(서명 시크릿 유무와 관계없이 항상).
  * KEYSTORE_BASE64 가 비어 있으면 서명은 아무 것도 바꾸지 않고 끝난다(기존 Debug 서명 폴백).
  * 키스토어가 있는데 비밀번호가 없거나, Base64·키스토어가 깨졌으면 1로 끝나
    빌드를 멈춘다(서명이 조용히 틀어진 APK가 나가는 것보다 낫다).
  * 비밀번호는 절대 출력하지 않는다. 진단용으로 alias·인증서 지문만 출력한다.
"""

import base64
import binascii
import os
import pathlib
import shutil
import subprocess
import sys

# 같은 scripts/ 폴더의 스크립트. CI 는 `npx cap add android && npx cap sync android` 뒤에 이
# 스크립트를 실행하므로, 서명 시크릿 유무와 관계없이 여기서 post-sync 빌드 판정과 네이티브 패치도 함께 한다.
import importlib.util  # noqa: E402

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from patch_main_activity import patch_main_activity  # noqa: E402


def run_prepare_build_post_sync() -> int:
    """scripts/prepare-build.py --post-sync 를 실행한다 (FCM 감지·AdMob 게시자 검증)."""
    script = pathlib.Path(__file__).resolve().parent / "prepare-build.py"
    spec = importlib.util.spec_from_file_location("prepare_build", script)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.main(["--post-sync"])

MARKER = "// ==== AI허브 고정 서명 (자동 주입: app/scripts/configure-signing.py) ===="

GRADLE_BLOCK = MARKER + """
// GitHub Secrets 로 키스토어가 준비된 빌드에서만 붙는다. debug·release 모두 같은 키로
// 서명해, 새 버전을 지우지 않고 덮어써 설치할 수 있게 한다.
android {
    signingConfigs {
        aihubFixed {
            def aihubProps = new Properties()
            file('keystore.properties').withInputStream { aihubProps.load(it) }
            storeFile file(aihubProps.getProperty('storeFile'))
            storePassword aihubProps.getProperty('storePassword')
            keyAlias aihubProps.getProperty('keyAlias')
            keyPassword aihubProps.getProperty('keyPassword')
            storeType aihubProps.getProperty('storeType', 'JKS')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.aihubFixed
        }
        release {
            signingConfig signingConfigs.aihubFixed
        }
    }
}
"""

root = pathlib.Path(__file__).resolve().parent.parent  # app/
app_android = root / "android" / "app"
build_gradle = app_android / "build.gradle"
keystore_file = app_android / "keystore.jks"
props_file = app_android / "keystore.properties"


def log(message: str) -> None:
    print(f"[configure-signing] {message}")


def set_output(**pairs: str) -> None:
    """워크플로 스텝 output 으로 넘길 값(GITHUB_OUTPUT 이 있을 때만)."""
    target = os.environ.get("GITHUB_OUTPUT")
    if not target:
        return
    with open(target, "a", encoding="utf-8") as handle:
        for key, value in pairs.items():
            handle.write(f"{key}={value}\n")


def fail(message: str) -> int:
    print(f"[configure-signing][실패] {message}", file=sys.stderr)
    return 1


def find_keytool() -> str | None:
    found = shutil.which("keytool")
    if found:
        return found
    java_home = os.environ.get("JAVA_HOME")
    if java_home:
        candidate = pathlib.Path(java_home) / "bin" / "keytool"
        if candidate.is_file():
            return str(candidate)
    return None


def props_escape(value: str) -> str:
    out = []
    for index, char in enumerate(value):
        if char in "\\:=#!" or (char == " " and index == 0):
            out.append("\\")
        out.append(char)
    return "".join(out)


def main() -> int:
    # 0-pre) cap sync 뒤 재판정: FCM_ENABLED (google-services.json) + AdMob 게시자 일치.
    if run_prepare_build_post_sync() != 0:
        return 1

    # 0) MainActivity·매니페스트·SDK 패치 (android/ 가 새로 만들어진 뒤라야 파일이 있다).
    if patch_main_activity() != 0:
        return 1

    b64 = (os.environ.get("KEYSTORE_BASE64") or "").strip()
    store_password = os.environ.get("KEYSTORE_PASSWORD") or ""
    key_password = os.environ.get("KEY_PASSWORD") or store_password
    key_alias = (os.environ.get("KEY_ALIAS") or "").strip() or "aihub"

    if not b64:
        log("KEYSTORE_BASE64 시크릿이 없어 고정 서명을 건너뜁니다 (기존 Debug 서명으로 빌드).")
        log("  → 고정 서명하려면 GitHub Secrets 에 KEYSTORE_BASE64·KEYSTORE_PASSWORD·KEY_ALIAS·KEY_PASSWORD 를 등록하세요.")
        set_output(signing="debug")
        return 0

    if not store_password:
        return fail("KEYSTORE_BASE64 는 있는데 KEYSTORE_PASSWORD 가 없습니다. 같은 값으로 두 시크릿을 모두 등록하세요.")

    if not app_android.is_dir():
        return fail(f"안드로이드 프로젝트가 없습니다: {app_android} (npx cap add android 를 먼저 실행해야 합니다)")

    # 1) Base64 → 키스토어 파일
    try:
        raw = base64.b64decode(b64, validate=False)
    except (binascii.Error, ValueError) as error:
        return fail(f"KEYSTORE_BASE64 을 디코드하지 못했습니다(붙여넣기가 잘렸을 수 있음): {error}")

    if len(raw) < 1000:
        return fail(f"디코드한 키스토어가 너무 작습니다({len(raw)} bytes). KEYSTORE_BASE64 값이 잘렸는지 확인하세요.")

    if raw[:4] != b"\xfe\xed\xfe\xed" and not raw.startswith(b"0"):
        return fail("디코드한 값이 JKS/PKCS12 키스토어 형식이 아닙니다. KEYSTORE_BASE64 값을 다시 확인하세요.")

    store_type = "JKS" if raw[:4] == b"\xfe\xed\xfe\xed" else "PKCS12"
    keystore_file.write_bytes(raw)
    keystore_file.chmod(0o600)

    # 2) 키스토어가 이 비밀번호로 열리고 alias 가 있는지 확인
    keytool = find_keytool()
    if keytool:
        listed = subprocess.run(
            [keytool, "-list", "-keystore", str(keystore_file), "-storepass", store_password],
            capture_output=True,
            text=True,
        )
        if listed.returncode != 0:
            tail = (listed.stdout + listed.stderr).strip().splitlines()
            reason = tail[-1] if tail else "keytool 오류"
            return fail(
                "키스토어를 열지 못했습니다. KEYSTORE_PASSWORD 가 이 키스토어의 비밀번호와 같은지 확인하세요. (" + reason + ")"
            )
        if key_alias not in listed.stdout:
            return fail(f"키스토어에 alias '{key_alias}' 가 없습니다. KEY_ALIAS 값을 확인하세요.")

        detail = subprocess.run(
            [keytool, "-list", "-v", "-keystore", str(keystore_file), "-storepass", store_password, "-alias", key_alias],
            capture_output=True,
            text=True,
        )
        for line in detail.stdout.splitlines():
            if "SHA256:" in line:
                log(f"인증서 지문 {line.strip()}")
    else:
        log("keytool 이 없어 키스토어 검증은 건너뜁니다.")

    # 3) Gradle 이 읽을 서명 정보 파일
    props_file.write_text(
        "\n".join(
            [
                f"storeFile={keystore_file.name}",
                f"storePassword={props_escape(store_password)}",
                f"keyAlias={props_escape(key_alias)}",
                f"keyPassword={props_escape(key_password)}",
                f"storeType={store_type}",
                "",
            ]
        ),
        encoding="utf-8",
    )
    props_file.chmod(0o600)

    # 4) build.gradle 에 서명 설정 붙이기 (두 번 실행해도 한 번만 붙는다)
    text = build_gradle.read_text(encoding="utf-8")
    if MARKER in text:
        log("build.gradle 에 고정 서명 설정이 이미 있습니다 — 그대로 진행합니다.")
    else:
        build_gradle.write_text(text.rstrip("\n") + "\n\n" + GRADLE_BLOCK, encoding="utf-8")
        log("build.gradle 에 고정 서명 설정을 추가했습니다 (debug·release 모두 같은 키).")

    log(f"고정 서명 준비 완료 — alias '{key_alias}', {store_type} 키스토어 {keystore_file.name} ({len(raw)} bytes)")
    set_output(signing="fixed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
