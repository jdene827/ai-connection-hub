#!/usr/bin/env python3
"""AI허브 런처 아이콘 생성기 — 원형 링 말풍선(오른쪽 아래 5시 꼬리 + 점 3개) 원본 PNG(1024x1024)에서
Android 런처 리소스(`app/android-res/`)를 만든다.

생성물 (테마별):
  mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher.png            레거시 정사각(둥근 모서리) 48~192
  mipmap-{...}/ic_launcher_round.png                                 레거시 원형 48~192
  mipmap-{...}/ic_launcher_foreground.png                            적응형 전경(투명 배경) 108~432
  mipmap-anydpi-v26/ic_launcher.xml, ic_launcher_round.xml           적응형 아이콘 (배경 @color + 전경 @mipmap)
  values/ic_launcher_background.xml                                  배경 단색 = 원본 가장자리 딥네이비

적응형 아이콘 규칙:
  * 캔버스 108dp 중앙 안전지대(지름 66dp) 안에 글리프 전체가 들어가도록 축소·중앙 정렬한다.
  * 전경은 배경을 투명으로 제거한 글리프만 담는다(배경은 단색 레이어가 담당 → 경계선 없음).

말풍선 내부 점 3개는 배경과 같은 딥네이비라서, 색으로만 배경을 지우면 점이 뚫린다.
그래서 이미지 네 가장자리(모서리)에서 flood-fill 로 **바깥과 이어진 어두운 배경(글로우 포함)** 만
투명으로 바꾸고, 말풍선 안 점 3개·링 안쪽처럼 **바깥과 끊겨 있는 어두운 영역은 원본 그대로 남긴다**.
바깥 글로우(가장자리 배경색 위에 번진 색)는 배경색과의 알파 언믹싱으로 반투명하게 살린다.

의존성: Pillow, numpy. CI 빌드에는 필요 없다(생성된 PNG 를 저장소에 커밋하고 prepare-build.py 가 복사).
"""
import argparse
import pathlib

import numpy as np
from PIL import Image, ImageDraw

DENSITIES = {
    # 이름: (레거시 아이콘 px, 적응형 캔버스 px)
    "mdpi": (48, 108),
    "hdpi": (72, 162),
    "xhdpi": (96, 216),
    "xxhdpi": (144, 324),
    "xxxhdpi": (192, 432),
}
LEGACY_CORNER_RADIUS = 0.18  # 레거시 정사각 아이콘의 둥근 모서리 비율
SAFE_RADIUS_DP = 33.0        # 안전지대 지름 66dp 의 반지름(108dp 캔버스 기준)
SUPERSAMPLE = 4              # 마스크 계단 현상 방지용

BG_TOLERANCE = 45   # 가장자리 배경색과 이 값(max 채널 차) 이하이면 '어두운 배경 후보'(글로우 포함)
NOISE_FLOOR = 12    # 바깥 배경 노이즈(원본 실측 최대 diff 12) — 이 이하는 완전 투명
UNMIX_MIN_ALPHA = 0.03
UNMIX_MAX_ERR = 90

ADAPTIVE_XML = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
"""


def outer_background_mask(bg_like: np.ndarray) -> np.ndarray:
    """이미지 가장자리에서 flood-fill 로 '바깥과 이어진 배경 후보'만 골라낸다(가로×세로 bool)."""
    h, w = bg_like.shape
    mask = Image.fromarray(np.where(bg_like, 255, 0).astype(np.uint8), "L").copy()
    seeds = [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]
    for x, y in seeds:
        if mask.getpixel((x, y)) == 255:
            ImageDraw.floodfill(mask, (x, y), 128, thresh=0)
    return np.array(mask) == 128


def extract_foreground(src_rgb: np.ndarray):
    """원본(딥네이비 배경 위 말풍선 3개 + 원형 링)에서 (전경 RGBA, 배경색 RGB, 중심 최대 반지름 px)을 뽑는다."""
    h, w, _ = src_rgb.shape
    ring = np.concatenate([
        src_rgb[:8].reshape(-1, 3), src_rgb[-8:].reshape(-1, 3),
        src_rgb[:, :8].reshape(-1, 3), src_rgb[:, -8:].reshape(-1, 3),
    ])
    bg = np.round(np.median(ring, axis=0)).astype(int)

    a = src_rgb.astype(np.float64)
    diff = np.abs(a - bg).max(axis=2)

    # 1) 바깥 배경 후보(가장자리 배경색과 비슷한 픽셀) 중 가장자리에서 이어진 부분만 outer.
    #    말풍선 점 3개·링 안쪽처럼 끊겨 있는 어두운 영역은 enclosed 로 남겨 글리프에 포함한다.
    bg_like = diff <= BG_TOLERANCE
    outer = outer_background_mask(bg_like)
    enclosed = bg_like & ~outer
    glyph = ~bg_like

    # 2) 글리프의 순수 색(파랑·민트·화이트 등)을 밝은 픽셀 k-means 로 찾는다(어두운 글로우·경계색은 제외).
    bright = a[diff > 40]
    rng = np.random.default_rng(7)
    k = 5
    cent = bright[rng.choice(len(bright), k, replace=False)]
    for _ in range(30):
        d2 = ((bright[:, None, :] - cent[None, :, :]) ** 2).sum(axis=2)
        lab = d2.argmin(axis=1)
        new = np.array([bright[lab == j].mean(axis=0) if (lab == j).any() else cent[j] for j in range(k)])
        if np.allclose(new, cent, atol=0.1):
            break
        cent = new
    lum = cent @ np.array([0.299, 0.587, 0.114])
    palette = cent[lum > 90]
    if len(palette) < 1:
        raise SystemExit("글리프 색을 찾지 못했습니다")

    # 3) 바깥 배경(글로우) 픽셀만 알파 언믹싱: P = alpha*C + (1-alpha)*B
    p = a.reshape(-1, 3)
    cb = palette - bg
    n2 = (cb * cb).sum(axis=1)
    proj = ((p[:, None, :] - bg) * cb[None, :, :]).sum(axis=2) / n2[None, :]
    alpha_k = np.clip(proj, 0, 1)
    recon = bg + alpha_k[:, :, None] * cb[None, :, :]
    err = ((p[:, None, :] - recon) ** 2).sum(axis=2)
    idx = np.arange(len(p))
    best = err.argmin(axis=1)
    alpha = alpha_k[idx, best]
    minerr = np.sqrt(err[idx, best])

    diff_flat = diff.reshape(-1)
    outer_flat = outer.reshape(-1)
    # 바깥 배경 노이즈(NOISE_FLOOR 이하)는 버리고, 글로우가 있는 픽셀만 반투명 글리프 색으로 남긴다.
    ok = outer_flat & (diff_flat > NOISE_FLOOR) & (alpha >= UNMIX_MIN_ALPHA) & (minerr < UNMIX_MAX_ERR)
    glow = np.where(ok, alpha, 0.0)

    fg = np.zeros((h * w, 4), dtype=np.float64)
    # 글리프 + 끊긴 어두운 영역(점 3개·링 안쪽): 원본 색 그대로 불투명(배경 단색 위에서 원본과 동일하게 합성).
    solid = ~outer_flat
    fg[solid, :3] = p[solid]
    fg[solid, 3] = 255.0
    # 바깥 글로우: 팔레트 색 + 언믹싱 알파.
    fg[ok, :3] = palette[best[ok]]
    fg[ok, 3] = glow[ok] * 255.0
    fg[fg[:, 3] == 0, :3] = bg
    fg = fg.reshape(h, w, 4).round().astype(np.uint8)

    ys, xs = np.where(fg[:, :, 3] > 0)
    cx, cy = (w - 1) / 2.0, (h - 1) / 2.0
    r_px = float(np.sqrt((xs - cx) ** 2 + (ys - cy) ** 2).max())
    return fg, tuple(int(v) for v in bg), r_px


def rounded_mask(size: int, radius: float, circle: bool = False) -> Image.Image:
    """안티에일리어싱 마스크(L). 원형 또는 둥근 사각형."""
    s = size * SUPERSAMPLE
    m = Image.new("L", (s, s), 0)
    d = ImageDraw.Draw(m)
    if circle:
        d.ellipse((0, 0, s - 1, s - 1), fill=255)
    else:
        d.rounded_rectangle((0, 0, s - 1, s - 1), radius=int(round(radius * s)), fill=255)
    return m.resize((size, size), Image.LANCZOS)


def build_adaptive_foreground(fg: Image.Image, r_px: float, canvas: int) -> Image.Image:
    """108dp 캔버스 중앙 66dp 안전지대 안에 글리프 최대 반지름이 들어오도록 축소·중앙 배치."""
    w, h = fg.size
    scale = (SAFE_RADIUS_DP * canvas / 108.0) / r_px
    full = max(1, int(round(max(w, h) * scale)))
    resized = fg.resize((full, full), Image.LANCZOS)
    out = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    off = (canvas - full) // 2
    out.alpha_composite(resized, (off, off))
    return out


def build_legacy(src: Image.Image, size: int, circle: bool) -> Image.Image:
    out = src.resize((size, size), Image.LANCZOS).convert("RGBA")
    mask = rounded_mask(size, LEGACY_CORNER_RADIUS, circle=circle)
    out.putalpha(mask)
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    here = pathlib.Path(__file__).resolve().parent.parent  # app/
    ap.add_argument("--source", default=str(here / "assets" / "aihub-icon-ring-1024.png"))
    ap.add_argument("--out", default=str(here / "android-res"))
    args = ap.parse_args()

    src_path = pathlib.Path(args.source)
    out_dir = pathlib.Path(args.out)
    src = Image.open(src_path).convert("RGB")
    if src.size != (1024, 1024):
        raise SystemExit(f"원본은 1024x1024 여야 합니다: {src.size}")
    src_arr = np.array(src)

    fg_arr, bg, r_px = extract_foreground(src_arr)
    fg = Image.fromarray(fg_arr, "RGBA")
    bg_hex = "#FF%02X%02X%02X" % bg
    print(f"배경색: rgb{bg} {bg_hex}")
    print(f"글리프 최대 반지름: {r_px:.1f}px (원본 1024 기준)")

    for name, (legacy_px, canvas_px) in DENSITIES.items():
        d = out_dir / f"mipmap-{name}"
        d.mkdir(parents=True, exist_ok=True)
        build_legacy(src, legacy_px, circle=False).save(d / "ic_launcher.png", optimize=True)
        build_legacy(src, legacy_px, circle=True).save(d / "ic_launcher_round.png", optimize=True)
        fgc = build_adaptive_foreground(fg, r_px, canvas_px)
        fgc.save(d / "ic_launcher_foreground.png", optimize=True)
        print(f"  mipmap-{name}: legacy {legacy_px}px, foreground {canvas_px}px")

    anydpi = out_dir / "mipmap-anydpi-v26"
    anydpi.mkdir(parents=True, exist_ok=True)
    (anydpi / "ic_launcher.xml").write_text(ADAPTIVE_XML, encoding="utf-8")
    (anydpi / "ic_launcher_round.xml").write_text(ADAPTIVE_XML, encoding="utf-8")
    values = out_dir / "values"
    values.mkdir(parents=True, exist_ok=True)
    (values / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
        f'    <color name="ic_launcher_background">{bg_hex}</color>\n'
        '</resources>\n',
        encoding="utf-8",
    )
    print(f"완료: {out_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
