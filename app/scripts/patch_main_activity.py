#!/usr/bin/env python3
"""AI허브 안드로이드 네이티브 패치 — `npx cap add android` 뒤에 실행한다.

CI 는 매번 `npx cap add android` 로 android/ 를 새 템플릿으로 만들기 때문에 손으로 고친
파일이 남지 않는다. 그래서 이 스크립트가 빌드 때마다 아래를 다시 쓴다.
(워크플로에서 `npx cap add android`·`cap sync` 뒤에 도는
`scripts/configure-signing.py` 가 이 스크립트를 먼저 호출한다.)

1) MainActivity — 1.1.36 "단일 웹 화면 + 네이티브 브리지"
   * 앱은 자기 화면 사본(app/www/index.html)을 더 이상 쓰지 않고, **단일 웹 화면
     `https://ai-room.lastgoose7.workers.dev/`** 를 WebView 로 바로 연다. www/index.html 은
     오프라인·연결 오류 때만 보이는 폴백 화면(다시 시도 버튼 + 앱 버전)이다.
   * **보안 잠금(CRITICAL)**: JS→네이티브 브리지 `window.AndroidBridge` 는 WebView 가
     **정확히 `https://ai-room.lastgoose7.workers.dev` 출처일 때만** 주입한다
     (onPageStarted·onPageFinished·시작 로드에서 add/remove). 그 밖의 페이지
     (로컬 폴백 https://localhost, 외부 사이트)에는 넣지 않고, 브리지의 **모든 메서드도
     호출 시점에 현재 페이지 출처를 다시 확인**한다(isCanonicalPageBlocking — 닫힌 실패).
     외부 링크는 WebView 에서 열지 않고 시스템 브라우저(Intent)로 보낸다.
     Capacitor 자체 브리지(window.Capacitor 플러그인)는 Capacitor 설정대로 앱 로컬 출처
     (https://localhost, 번들 자산)에만 주입되므로 이 외부 웹 화면에는 닿지 않는다.
   * 브리지 계약(window.AndroidBridge, bridgeVersion 1):
       getAppInfo() → {app, bridge:1, platform:'android', version, versionCode, fcm}
       getConsentState() → {finished, canRequestAds, privacyOptionsRequired,
                            privacyFormRunning, privacyFormDoneCount}
       requestConsent() · showPrivacyOptions()
       showBanner() · hideBanner()
       showRewarded(requestId) → JS callback window.__aihubNative.onRewarded(id, ok, err)
       showInterstitial(requestId) → JS callback window.__aihubNative.onInterstitial(id, ok, err)
       getPushToken() → {available, permission, token}
       requestPushPermission() → JS callback window.__aihubNative.onPushPermission(state)
       getPendingPushTap() → JSON or "" (one-shot, 알림 탭으로 앱이 열렸을 때)
       saveFile(base64, filename, mime) → {ok, path, uri} | {ok:false, error}
       openFile(uri, mime) → {ok} | {ok:false, error}
       shareText(text) → {ok} | {ok:false, error}
     앱→JS 콜백: window.__aihubNative.onRewarded / onInterstitial / onPushToken /
       onPushPermission / onPushTap  (evaluateJavascript)
   * **AdMob**: 1.1.24 UMP 동의(user-messaging-platform 4.0.0)는 네이티브가 그대로 담당하고,
     광고는 이제 Capacitor 플러그인 JS 대신 네이티브 SDK(play-services-ads)로 직접 요청한다
     (외부 웹 화면에는 Capacitor 플러그인 JS 가 없으므로). 동의(canRequestAds) 전에는
     초기화·배너·보상형을 절대 요청하지 않는다. 상단 배너는 CoordinatorLayout 의 TOP 자식으로
     붙고, 1.1.7·1.1.10 의 배너/인셋 오프셋 로직(installBannerOffset·updateBannerOffset·
     applyWindowInsets)이 그 높이만큼 WebView 의 topMargin 을 내려 화면을 가리지 않게 한다.
     광고 단위 ID 는 빌드 때 scripts/prepare-build.py 가 www/index.html 에 써 둔
     `ADMOB_USE_PROD` 로 정한다 — CI(운영) 빌드는 운영 단위, 로컬 디버그 빌드는 Google 공식
     테스트 단위. 전면(interstitial)은 등록된 AdMob 단위가 없어 운영 빌드에서는 비활성
     (no_unit)이고, 화면에 전면 광고를 쓰는 곳도 아직 없다(브리지만 제공).
   * **FCM 푸시**: FirebaseMessaging 으로 토큰을 읽어(브리지 getPushToken·onPushToken)
     웹 화면이 기존 `/api/push/register` 로 방 서버에 등록한다. 1.1.36 교차검토(F3):
     getPushToken 은 **캐시된 토큰만 즉시 반환**(없으면 token:"")하고, 새 토큰은 비동기
     fetchPushTokenAsync() → onPushToken 콜백으로만 전달한다(첫 실행 4초 멈춤 해소).
     Android 13+ 알림 권한(POST_NOTIFICATIONS)은 브리지 requestPushPermission() 으로 요청한다.
     알림 탭으로 앱이 열리면 intent extras(message_id 우선, 없으면 google.message_id,
     channel_id·type·room_hint·url)를 읽어 getPendingPushTap()·onPushTap 으로 넘겨 그 채널을
     연다. google-services.json 이 없는 빌드는 FirebaseApp 이 없어 자동으로 꺼진다
     (fcm:false, 앱은 정상 동작).
   * **파일 저장/열기·공유**(1.1.28 을 AndroidBridge 로 이동): saveFile 은 Android 10+ 에서
     MediaStore.Downloads → Download/AIHub/<파일명>(권한 없음, IS_PENDING), 9 이하는 앱 전용
     외부 Downloads 폴더에 쓰고 **FileProvider(content://) URI** 를 돌려준다(1.1.36 교차검토 F2:
     Uri.fromFile 은 FileUriExposedException 때문에 쓰지 않는다). openFile 은 saveFile 이
     돌려준 URI(최근 저장 목록 allowlist, 최대 32개)만 ACTION_VIEW +
     FLAG_GRANT_READ_URI_PERMISSION 으로 연다 — 임의 URI 실행 차단. shareText 는 ACTION_SEND
     선택창. FileProvider 는 Capacitor 템플릿의 `${applicationId}.fileprovider` 를 쓰고
     res/xml/file_paths.xml 을 앱 다운로드 폴더만 가리키도록 다시 쓴다(patch_file_provider).
   * **오프라인 폴백**: 메인 프레임 로드 실패(onReceivedError·5xx onReceivedHttpError·
     SSL 오류)면 `https://localhost/index.html?code=..&error=..` 로 앱 내장 폴백 화면을
     띄운다(다시 시도 → 정식 주소로 이동). 그 화면에서는 브리지를 제거하고 배너를 숨긴다.
   * 쿠키(로그인 세션)는 onPause 마다 CookieManager.flush() 로 디스크에 남긴다.
   * **1.1.37 방 전환·방 추가 + 뒤로가기/종료 팝업**:
       - 저장된 방 목록·방 슬롯(무료 1 + 보상형 1회당 +1, 최대 99)을 SharedPreferences 에 둔다.
         브리지 메서드 getRooms / addRoom / removeRoom / switchRoom / unlockRoomSlot 을 추가하고
         모두 allowed() 로 정식 출처를 확인한다. switchRoom 은 저장된 목록에 있는 https URL 만 연다.
       - 정식 출처가 아닌 저장된 방은 AndroidBridge 없이 WebView 로 열고(출처 잠금 유지), 상단
         네이티브 바("← 방 전환")로 정식 방 페이지로 돌아가 방 시트를 연다.
       - unlockRoomSlot(rewardId) 은 보상형 콜백이 완료된 'slot-' 요청 id 와 정확히 같을 때만 1회 슬롯을
         연다 — 응원 광고('support-') 보상으로는 슬롯이 늘지 않는다.
       - 뒤로가기: WebView 히스토리 → 페이지의 window.__aihubHandleBack() 으로 열린 모달 하나 닫기
         → 다 없을 때만 종료 확인 다이얼로그(커스텀 레이아웃 + 배너 광고 EXIT_BANNER_AD_UNIT, 앱 기존
         배너 단위 재사용, 동의 전·로드 실패 시 숨김, 전면 광고·App Open 광고 없음).

2) AndroidManifest 백업 차단(1.1.9)
   * `android:allowBackup="false"`, `android:fullBackupContent="@xml/backup_rules"`,
     `android:dataExtractionRules="@xml/data_extraction_rules"`,
     `android:usesCleartextTraffic="false"` 를 넣고 두 xml 을 만든다.

3) targetSdk/compileSdk 36 (1.1.9) · minSdk 23 (1.1.24)
   * `android/variables.gradle` 의 compileSdkVersion·targetSdkVersion 을 36 으로.
   * UMP 4.0.0 이 minSdk 23 이상을 요구해 템플릿 기본 22 를 23 으로 올린다.

4) styles.xml 테마 배경 (1.1.10) — #0b0e1a.

5) Gradle 의존성 (1.1.24 UMP · 1.1.36 광고/FCM SDK)
   * app/build.gradle 에 `com.google.android.ump:user-messaging-platform:4.0.0`,
     `com.google.android.gms:play-services-ads:23.0.0`,
     `com.google.firebase:firebase-messaging:23.3.1` 을 넣는다(이미 있으면 건너뜀).
     두 SDK 는 @capacitor-community/admob · @capacitor/push-notifications 플러그인이
     이미 쓰는 것과 같은 버전이고, 플러그인은 `implementation` 의존성이라 앱 모듈에서
     직접 import 하려면 app/build.gradle 에 한 번 더 적어야 한다.

동작:
  * `android/` 가 없으면 1 로 끝나 빌드를 멈춘다.
  * 여러 번 실행해도 같은 결과다(이미 같으면 다시 쓰지 않는다).
"""

import json
import os
import pathlib
import re
import sys

MARKER = "// ==== AI Hub back/exit patch (auto-injected: app/scripts/patch_main_activity.py) ===="
DEFAULT_APP_ID = "com.jdene.aiconnectionhub"
TARGET_SDK = 36
# 1.1.24: com.google.android.ump:user-messaging-platform:4.0.0 은 minSdk 23 이상이 필요하다
# (Capacitor 6 템플릿 기본값은 22). 23 보다 낮을 때만 올린다.
MIN_SDK_UMP = 23

# 1.1.36: 광고 단위(빌드 모드에 따라 다름). prepare-build.py 가 www/index.html 의
# `ADMOB_USE_PROD` 와 빌드 환경으로 운영/테스트를 가른다 — 여기서는 그 값을 읽어 고른다.
ADMOB_TEST_BANNER_UNIT = "ca-app-pub-3940256099942544/6300978111"
ADMOB_TEST_REWARDED_UNIT = "ca-app-pub-3940256099942544/5224354917"
ADMOB_TEST_INTERSTITIAL_UNIT = "ca-app-pub-3940256099942544/1033173712"
ADMOB_PROD_BANNER_UNIT = "ca-app-pub-1638720085697677/8256183242"      # AI허브_상단배너
ADMOB_PROD_REWARDED_UNIT = "ca-app-pub-1638720085697677/4312748005"    # AI허브_보상형
# 운영 전면(interstitial) 단위는 AdMob 콘솔에 등록된 것이 없다 → 비워 둔다(요청하지 않음).
ADMOB_PROD_INTERSTITIAL_UNIT = ""

TEST_ADMOB_APP_ID = "ca-app-pub-3940256099942544~3347511713"

# Java 소스는 ASCII 로만 둔다(빌드 러너 로캘과 무관하게 javac 인코딩 문제를 없애기 위해).
# 한국어 문구는 \\uXXXX 유니코드 이스케이프로 넣는다 — javac 가 토큰화 전에 풀어 준다.
JAVA_TEMPLATE = """package __PACKAGE__;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.ViewTreeObserver;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.RequiresApi;
import androidx.appcompat.app.AlertDialog;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.OnApplyWindowInsetsListener;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.OnUserEarnedRewardListener;
import com.google.android.gms.ads.RequestConfiguration;
import com.google.android.gms.ads.initialization.InitializationStatus;
import com.google.android.gms.ads.initialization.OnInitializationCompleteListener;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;
import com.google.android.gms.ads.rewarded.RewardItem;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.gms.tasks.OnCompleteListener;
import com.google.android.gms.tasks.Task;
import com.google.android.ump.ConsentForm;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.FormError;
import com.google.android.ump.UserMessagingPlatform;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import org.json.JSONObject;

__MARKER__
// 1.1.36: single web UI + native bridge.
// The app no longer bundles its own copy of the room UI. The WebView loads the canonical web UI
// (CANONICAL_URL) and the native side keeps only Android-only features: AdMob (banner, support
// rewarded, interstitial), Google UMP consent, FCM push, file save/open/share.
//
// Security: the JS-to-native object "AndroidBridge" is injected ONLY while the WebView shows the
// canonical origin, and every @JavascriptInterface method re-checks the current page origin
// (isCanonicalPageBlocking). Other pages (the bundled offline fallback at https://localhost, any
// external site) never get the object, and links to other sites are opened in the system browser.
// Capacitor's own plugin bridge is injected only for the local app origin, never for this page.
// Limit of the origin check (cross-review F1): isCanonicalPageBlocking reads WebView.getUrl(),
// which is the MAIN FRAME url. It cannot tell which frame issued a JS call, so a third-party
// iframe embedded in the page would pass it. That is blocked on the server side: the room HTML
// is served with Content-Security-Policy "frame-src 'self'" (worker.js HTML_FRAME_HEADERS),
// so no third-party iframe can load inside the page.
public class MainActivity extends BridgeActivity {

    // "Exit the app?", "Exit", "Cancel" in Korean. Unicode-escaped to keep this file ASCII.
    private static final String MSG_KO = "\\uc885\\ub8cc\\ud558\\uc2dc\\uaca0\\uc2b5\\ub2c8\\uae4c?";
    private static final String YES_KO = "\\uc885\\ub8cc";
    private static final String NO_KO = "\\ucde8\\uc18c";
    private static final String MSG_EN = "Exit the app?";
    private static final String YES_EN = "Exit";
    private static final String NO_EN = "Cancel";

    // 1.1.10: same dark navy as the web page (--bg #0b0e1a and capacitor.config.ts backgroundColor).
    private static final int APP_BG_COLOR = 0xFF0B0E1A;

    // 1.1.36: the single canonical web UI and the only origin that may use AndroidBridge.
    private static final String CANONICAL_ORIGIN = "https://ai-room.lastgoose7.workers.dev";
    private static final String CANONICAL_URL = CANONICAL_ORIGIN + "/";
    private static final String JS_BRIDGE_NAME = "AndroidBridge";
    private static final String JS_NATIVE_CALLBACK = "__aihubNative";
    private static final String APP_VERSION = "__APP_VERSION__";
    private static final int APP_VERSION_CODE = __APP_VERSION_CODE__;

    // Ad unit IDs resolved at build time from www/index.html ADMOB_USE_PROD.
    // CI (release) builds use the production units of ca-app-pub-1638720085697677;
    // local debug builds use Google's official test units. Empty = never requested.
    private static final String BANNER_AD_UNIT = "__BANNER_AD_UNIT__";
    private static final String REWARDED_AD_UNIT = "__REWARDED_AD_UNIT__";
    private static final String INTERSTITIAL_AD_UNIT = "__INTERSTITIAL_AD_UNIT__";
    // 1.1.37: banner shown inside the custom exit confirmation dialog (a banner inside a custom
    // dialog is allowed by AdMob; a full-screen interstitial on back press is not, and is never
    // used). It reuses this app's existing top banner unit (no separate exit unit is registered
    // for AI Hub); change this one line if a dedicated unit is created later.
    private static final String EXIT_BANNER_AD_UNIT = BANNER_AD_UNIT;

    private static final int REQ_PUSH_PERMISSION = 7351;

    // 1.1.37: saved room list + room slots. The list lives in SharedPreferences and is reachable
    // only from the canonical page through AndroidBridge (getRooms / addRoom / removeRoom /
    // switchRoom / unlockRoomSlot). Another saved room opens in the WebView WITHOUT AndroidBridge
    // (the origin lock is unchanged) and shows a small native top bar ("<- Rooms") that returns to
    // the canonical room page and opens the room sheet there.
    private static final String PREFS_ROOMS = "aihub_rooms_v1";
    private static final String KEY_ROOMS = "rooms";
    private static final String KEY_LAST_ROOM = "last_url";
    private static final String KEY_ROOM_UNLOCKS = "unlocks";
    private static final int FREE_ROOM_LIMIT = 1;
    private static final int MAX_ROOM_UNLOCKS = 99;
    private static final String SLOT_REWARD_PREFIX = "slot-";
    private final Object roomLock = new Object();
    private TextView roomBarView = null;
    private boolean pendingOpenRooms = false;
    private boolean initialHistoryCleared = false;
    private volatile String lastSlotRewardId = null;

    private AlertDialog exitDialog;
    private String shellOrigin = "";
    private boolean pageReady = false;
    private AndroidBridgeInterface androidBridge;

    // 1.1.24: Google UMP consent (EEA / UK / Switzerland). Ads are requested only after
    // canRequestAds() is true. Marked volatile because the JS bridge thread reads the state
    // while the UI thread updates it.
    private static final String CONSENT_TAG = "AIHubConsent";
    private volatile ConsentInformation consentInformation;
    private final Object consentLock = new Object();
    private boolean consentGathering = false;
    private boolean consentAttempted = false;
    private volatile boolean consentFinished = false;
    private volatile boolean consentCanRequestAds = false;
    private volatile boolean consentPrivacyOptionsRequired = false;
    private volatile boolean privacyFormRunning = false;
    private volatile int privacyFormDoneCount = 0;

    // 1.1.36: AdMob state (direct SDK calls - the remote web page has no Capacitor plugin JS).
    private boolean mobileAdsInitStarted = false;
    private AdView bannerAdView = null;
    // Volatile: the JS bridge thread checks it in showRewarded (one rewarded request at a time)
    // while the UI thread sets and clears it.
    private volatile String pendingRewardedId = null;
    private boolean rewardedCallbackDone = false;
    private String pendingInterstitialId = null;
    private boolean interstitialCallbackDone = false;

    // 1.1.36: FCM state.
    private volatile String pushTokenCache = "";
    private volatile boolean pushTokenFetching = false;
    private volatile String pendingPushTap = null;

    // 1.1.36 [cross-review]: URIs that AndroidBridge.saveFile produced (bounded, most recent 32).
    // openFile only accepts these - an arbitrary URI handed in from JS is rejected.
    private final java.util.LinkedHashSet<String> savedFileUris = new java.util.LinkedHashSet<String>();

    private synchronized void rememberSavedUri(String uri) {
        if (uri == null || uri.isEmpty()) {
            return;
        }
        savedFileUris.add(uri);
        while (savedFileUris.size() > 32) {
            java.util.Iterator<String> it = savedFileUris.iterator();
            if (!it.hasNext()) {
                break;
            }
            it.next();
            it.remove();
        }
    }

    private synchronized boolean isSavedUri(String uri) {
        return uri != null && savedFileUris.contains(uri);
    }

    // 1.1.10 window insets (px). Updated by the OnApplyWindowInsetsListener on the root.
    private int statusBarTopPx = 0;
    private int navBarBottomPx = 0;
    private int sideLeftPx = 0;
    private int sideRightPx = 0;
    private int imeBottomPx = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // API 33+ predictive back and older Android back both arrive through the dispatcher.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBackPressed();
            }
        });

        configureEdgeToEdgeBackground();
        installNavigationGuard();
        installBannerOffset();
        capturePushIntent(getIntent());
        startCanonicalPage();
    }

    @Override
    public void onPause() {
        super.onPause();
        // 1.1.36: keep the room login cookie on disk (WebView flushes cookies in batches).
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        try {
            setIntent(intent);
        } catch (Throwable ignored) {
        }
        capturePushIntent(intent);
    }

    // ------------------------------------------------------------------
    // 1.1.37: Android back button.
    //   1) WebView history first (goBack).
    //   2) Inside another saved room with no history: go back to the canonical room page.
    //   3) On the canonical page: ask the page to close ONE open modal/sheet/drawer/
    //      (window.__aihubHandleBack() -> true when it closed something). Only when nothing was
    //      open does the exit confirmation dialog appear.
    // ------------------------------------------------------------------
    private void handleBackPressed() {
        Bridge bridge = getBridge();
        final WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) {
            confirmExit();
            return;
        }
        if (webView.canGoBack()) {
            webView.goBack();
            return;
        }
        String curUrl = webView.getUrl();
        String curOrigin = originOf(Uri.parse(curUrl == null ? "" : curUrl));
        if (!isCanonicalPageNow() && (shellOrigin == null || !shellOrigin.equals(curOrigin))
                && isStoredRoomOrigin(curOrigin)) {
            try {
                webView.loadUrl(CANONICAL_URL);
            } catch (Throwable ignored) {
            }
            return;
        }
        if (!isCanonicalPageNow()) {
            confirmExit();
            return;
        }
        askPageCloseModalThenExit();
    }

    // evaluateJavascript result arrives asynchronously on the UI thread. If the page does not
    // answer within 700ms (detached WebView, busy page) fall back to the exit dialog.
    private void askPageCloseModalThenExit() {
        final boolean[] settled = new boolean[] { false };
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Bridge bridge = getBridge();
                    final WebView webView = bridge != null ? bridge.getWebView() : null;
                    if (webView == null) {
                        settled[0] = true;
                        confirmExit();
                        return;
                    }
                    webView.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            if (settled[0]) {
                                return;
                            }
                            settled[0] = true;
                            confirmExit();
                        }
                    }, 700);
                    webView.evaluateJavascript(
                            "(function(){try{return !!(window.__aihubHandleBack&&window.__aihubHandleBack())}catch(e){return false}})()",
                            new ValueCallback<String>() {
                                @Override
                                public void onReceiveValue(String value) {
                                    if (settled[0]) {
                                        return;
                                    }
                                    settled[0] = true;
                                    if (!"true".equals(value)) {
                                        confirmExit();
                                    }
                                }
                            });
                } catch (Throwable t) {
                    if (!settled[0]) {
                        settled[0] = true;
                        confirmExit();
                    }
                }
            }
        });
    }

    // ------------------------------------------------------------------
    // 1.1.36: load the single canonical web UI right after the Capacitor bridge has set up.
    // ------------------------------------------------------------------
    private void startCanonicalPage() {
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) {
            return;
        }
        // 1.1.37: open the room the user used last (default: the canonical room). AndroidBridge is
        // exposed only for the canonical origin; another saved room opens without it.
        String target;
        synchronized (roomLock) {
            target = lastRoomUrlLocked(loadRoomsLocked());
        }
        // The Capacitor bridge starts loading the bundled fallback page (www/index.html, which
        // draws nothing without an error query); replace it with the room URL at once.
        exposeBridge(isCanonicalUrl(target));
        try {
            webView.loadUrl(target);
        } catch (Throwable ignored) {
        }
    }

    // ------------------------------------------------------------------
    // 1.1.10 edge-to-edge: paint the window/root with the app's dark navy and force light
    // status bar / navigation bar icons.
    // ------------------------------------------------------------------
    private void configureEdgeToEdgeBackground() {
        Window window = getWindow();
        if (window != null) {
            View decor = window.getDecorView();
            if (decor != null) {
                decor.setBackgroundColor(APP_BG_COLOR);
                WindowCompat.getInsetsController(window, decor).setAppearanceLightStatusBars(false);
                WindowCompat.getInsetsController(window, decor).setAppearanceLightNavigationBars(false);
            }
        }
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView != null && webView.getParent() instanceof View) {
            ((View) webView.getParent()).setBackgroundColor(APP_BG_COLOR);
        }
    }

    // ------------------------------------------------------------------
    // 1.1.36 navigation guard: only the canonical origin and the bundled fallback page
    // (local shell origin, https://localhost) load inside the WebView. Links to any other site
    // open in the system browser. AndroidBridge is injected only for the canonical origin.
    // ------------------------------------------------------------------
    private void installNavigationGuard() {
        Bridge bridge = getBridge();
        if (bridge == null) {
            return;
        }
        final WebView webView = bridge.getWebView();
        if (webView == null) {
            return;
        }
        String appUrl = bridge.getAppUrl();
        shellOrigin = originOf(Uri.parse(appUrl == null ? "" : appUrl));
        BridgeWebViewClient existing = bridge.getWebViewClient();
        if (existing != null) {
            webView.setWebViewClient(new AllowedNavigationClient(existing, this));
        }
    }

    private void exposeBridge(boolean on) {
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) {
            return;
        }
        if (androidBridge == null) {
            androidBridge = new AndroidBridgeInterface(webView);
        }
        try {
            if (on) {
                webView.addJavascriptInterface(androidBridge, JS_BRIDGE_NAME);
            } else {
                webView.removeJavascriptInterface(JS_BRIDGE_NAME);
            }
        } catch (Throwable ignored) {
        }
    }

    private static String originOf(Uri uri) {
        if (uri == null) {
            return "";
        }
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (scheme == null || host == null) {
            return "";
        }
        scheme = scheme.toLowerCase(Locale.ROOT);
        host = host.toLowerCase(Locale.ROOT);
        int port = uri.getPort();
        return port > 0 ? scheme + "://" + host + ":" + port : scheme + "://" + host;
    }

    private boolean isCanonicalPage(final WebView webView) {
        if (webView == null) {
            return false;
        }
        String current = webView.getUrl();
        return current != null && CANONICAL_ORIGIN.equals(originOf(Uri.parse(current)));
    }

    private boolean isCanonicalPageNow() {
        Bridge bridge = getBridge();
        return isCanonicalPage(bridge != null ? bridge.getWebView() : null);
    }

    private boolean isCanonicalUrl(String url) {
        return url != null && CANONICAL_ORIGIN.equals(originOf(Uri.parse(url)));
    }

    // ------------------------------------------------------------------
    // 1.1.37: room list + room slots (SharedPreferences behind AndroidBridge).
    // ------------------------------------------------------------------
    private static final class RoomEntry {
        final String name;
        final String url;
        RoomEntry(String name, String url) {
            this.name = name;
            this.url = url;
        }
    }

    private static String defaultRoomName() {
        // "AI Hub - default room" in Korean (unicode-escaped to keep this file ASCII)
        return "AI\\uD5C8\\uBE0C \\uAE30\\uBCF8 \\ubc29";
    }

    private SharedPreferences roomPrefs() {
        return getSharedPreferences(PREFS_ROOMS, Context.MODE_PRIVATE);
    }

    // https only, no user info, origin + "/" (trailing slash normalised). "" = rejected.
    private static String normalizeRoomUrl(String raw) {
        if (raw == null) {
            return "";
        }
        String s = raw.trim();
        if (s.isEmpty() || s.length() > 300) {
            return "";
        }
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c <= 32 || c == 127) {
                return "";
            }
        }
        Uri u;
        try {
            u = Uri.parse(s);
        } catch (Exception e) {
            return "";
        }
        String scheme = u.getScheme();
        if (scheme == null || !"https".equalsIgnoreCase(scheme)) {
            return "";
        }
        if (u.getUserInfo() != null) {
            return "";
        }
        String host = u.getHost();
        if (host == null || host.isEmpty() || host.length() > 253) {
            return "";
        }
        host = host.toLowerCase(Locale.ROOT);
        for (int i = 0; i < host.length(); i++) {
            char c = host.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '.' || c == '-'
                    || c == ':' || c == '[' || c == ']';
            if (!ok) {
                return "";
            }
        }
        int port = u.getPort();
        if (port > 65535) {
            return "";
        }
        String origin = "https://" + host + (port > 0 && port != 443 ? ":" + port : "");
        return origin + "/";
    }

    private static String sanitizeRoomName(String raw, String url) {
        String s = raw == null ? "" : raw;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length() && sb.length() < 40; i++) {
            char c = s.charAt(i);
            if (c < 32 || c == 127) {
                continue;
            }
            sb.append(c);
        }
        String name = sb.toString().trim();
        if (name.length() > 40) {
            name = name.substring(0, 40).trim();
        }
        if (name.isEmpty()) {
            name = url;
            try {
                String h = Uri.parse(url).getHost();
                if (h != null && !h.isEmpty()) {
                    name = h;
                }
            } catch (Exception ignored) {
            }
        }
        return name;
    }

    private java.util.List<RoomEntry> loadRoomsLocked() {
        java.util.List<RoomEntry> out = new java.util.ArrayList<RoomEntry>();
        String raw = "[]";
        try {
            raw = roomPrefs().getString(KEY_ROOMS, "[]");
        } catch (Throwable ignored) {
        }
        try {
            org.json.JSONArray arr = new org.json.JSONArray(raw == null ? "[]" : raw);
            int cap = FREE_ROOM_LIMIT + MAX_ROOM_UNLOCKS;
            for (int i = 0; i < arr.length() && out.size() < cap; i++) {
                org.json.JSONObject o = arr.optJSONObject(i);
                if (o == null) {
                    continue;
                }
                String url = normalizeRoomUrl(o.optString("url", ""));
                if (url.isEmpty()) {
                    continue;
                }
                boolean dup = false;
                for (int j = 0; j < out.size(); j++) {
                    if (out.get(j).url.equals(url)) {
                        dup = true;
                        break;
                    }
                }
                if (dup) {
                    continue;
                }
                out.add(new RoomEntry(sanitizeRoomName(o.optString("name", ""), url), url));
            }
        } catch (Throwable ignored) {
        }
        if (out.isEmpty()) {
            out.add(new RoomEntry(defaultRoomName(), CANONICAL_URL));
        }
        return out;
    }

    private void saveRoomsLocked(java.util.List<RoomEntry> rooms) {
        org.json.JSONArray arr = new org.json.JSONArray();
        for (int i = 0; i < rooms.size(); i++) {
            RoomEntry r = rooms.get(i);
            try {
                org.json.JSONObject o = new org.json.JSONObject();
                o.put("name", r.name);
                o.put("url", r.url);
                arr.put(o);
            } catch (Exception ignored) {
            }
        }
        try {
            roomPrefs().edit().putString(KEY_ROOMS, arr.toString()).apply();
        } catch (Throwable ignored) {
        }
    }

    private int roomUnlocksLocked() {
        int n = 0;
        try {
            n = roomPrefs().getInt(KEY_ROOM_UNLOCKS, 0);
        } catch (Throwable ignored) {
        }
        if (n < 0) {
            n = 0;
        }
        if (n > MAX_ROOM_UNLOCKS) {
            n = MAX_ROOM_UNLOCKS;
        }
        return n;
    }

    private int roomLimitLocked() {
        return FREE_ROOM_LIMIT + roomUnlocksLocked();
    }

    private String lastRoomUrlLocked(java.util.List<RoomEntry> rooms) {
        String saved = "";
        try {
            saved = normalizeRoomUrl(roomPrefs().getString(KEY_LAST_ROOM, ""));
        } catch (Throwable ignored) {
        }
        for (int i = 0; i < rooms.size(); i++) {
            if (rooms.get(i).url.equals(saved)) {
                return saved;
            }
        }
        return rooms.get(0).url;
    }

    private String roomsStateJsonLocked(java.util.List<RoomEntry> rooms) {
        JSONObject out = new JSONObject();
        try {
            out.put("ok", true);
            out.put("bridge", 1);
            out.put("free", FREE_ROOM_LIMIT);
            out.put("unlocks", roomUnlocksLocked());
            out.put("limit", roomLimitLocked());
            out.put("current", CANONICAL_URL);
            org.json.JSONArray arr = new org.json.JSONArray();
            for (int i = 0; i < rooms.size(); i++) {
                RoomEntry r = rooms.get(i);
                org.json.JSONObject o = new org.json.JSONObject();
                o.put("name", r.name);
                o.put("url", r.url);
                o.put("current", CANONICAL_URL.equals(r.url));
                arr.put(o);
            }
            out.put("rooms", arr);
        } catch (Exception ignored) {
        }
        return out.toString();
    }

    private boolean isStoredRoomUrl(String url) {
        String norm = normalizeRoomUrl(url);
        if (norm.isEmpty()) {
            return false;
        }
        synchronized (roomLock) {
            java.util.List<RoomEntry> rooms = loadRoomsLocked();
            for (int i = 0; i < rooms.size(); i++) {
                if (rooms.get(i).url.equals(norm)) {
                    return true;
                }
            }
        }
        return false;
    }

    private boolean isStoredRoomOrigin(String origin) {
        if (origin == null || origin.isEmpty()) {
            return false;
        }
        synchronized (roomLock) {
            java.util.List<RoomEntry> rooms = loadRoomsLocked();
            for (int i = 0; i < rooms.size(); i++) {
                if (originOf(Uri.parse(rooms.get(i).url)).equals(origin)) {
                    return true;
                }
            }
        }
        return false;
    }

    // 1.1.37: small native top bar shown only while the WebView displays another saved room
    // (where AndroidBridge is not injected). Tapping it goes back to the canonical room page and
    // opens the room sheet there.
    private void installRoomBar(ViewGroup root, WebView webView) {
        if (roomBarView != null) {
            return;
        }
        TextView bar = new TextView(this);
        bar.setText(preferKorean() ? "\\u2190 \\ubc29 \\uc804\\ud658" : "\\u2190 Rooms");
        bar.setTextColor(0xFFEEF1FF);
        bar.setTextSize(13f);
        bar.setBackgroundColor(0xFF101826);
        float density = getResources().getDisplayMetrics().density;
        int padH = Math.round(14 * density);
        int padV = Math.round(10 * density);
        bar.setPadding(padH, padV, padH, padV);
        bar.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
        bar.setClickable(true);
        CoordinatorLayout.LayoutParams lp = new CoordinatorLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.gravity = Gravity.TOP | Gravity.START;
        bar.setLayoutParams(lp);
        bar.setVisibility(View.GONE);
        bar.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openRoomSheetFromNative();
            }
        });
        roomBarView = bar;
        root.addView(bar);
    }

    private void updateRoomBar(final boolean show) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (roomBarView == null) {
                    return;
                }
                int want = show ? View.VISIBLE : View.GONE;
                if (roomBarView.getVisibility() != want) {
                    roomBarView.setVisibility(want);
                }
                Bridge bridge = getBridge();
                WebView webView = bridge != null ? bridge.getWebView() : null;
                if (webView != null && webView.getParent() instanceof ViewGroup) {
                    scheduleBannerOffsetUpdate((ViewGroup) webView.getParent(), webView);
                }
            }
        });
    }

    private void openRoomSheetFromNative() {
        if (isCanonicalPageNow()) {
            evaluateJs("window.__aihubOpenRooms&&window.__aihubOpenRooms()");
            return;
        }
        pendingOpenRooms = true;
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Bridge bridge = getBridge();
                WebView webView = bridge != null ? bridge.getWebView() : null;
                if (webView == null) {
                    pendingOpenRooms = false;
                    return;
                }
                try {
                    webView.loadUrl(CANONICAL_URL);
                } catch (Throwable t) {
                    pendingOpenRooms = false;
                }
            }
        });
    }

    // Called from the Java bridge thread: hop to the UI thread to read WebView.getUrl().
    private boolean isCanonicalPageBlocking(final WebView target) {
        if (target == null) {
            return false;
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return isCanonicalPage(target);
        }
        final boolean[] result = new boolean[] { false };
        final CountDownLatch latch = new CountDownLatch(1);
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    result[0] = isCanonicalPage(target);
                } catch (Exception ignored) {
                }
                latch.countDown();
            }
        });
        try {
            latch.await(3, TimeUnit.SECONDS);
        } catch (InterruptedException ignored) {
        }
        return result[0];
    }

    private boolean handleNavigation(Uri uri) {
        if (uri == null) {
            return true;
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (scheme.equals("data") || scheme.equals("blob") || scheme.equals("about")) {
            return false;
        }
        if (scheme.equals("javascript")) {
            return true;
        }
        String origin = originOf(uri);
        if (!shellOrigin.isEmpty() && shellOrigin.equals(origin)) {
            return false;
        }
        if ((scheme.equals("https") || scheme.equals("http")) && CANONICAL_ORIGIN.equals(origin)) {
            return false;
        }
        // 1.1.37: a room the user saved stays inside the WebView (AndroidBridge is still injected
        // for the canonical origin only, so another saved room runs without any bridge). Every
        // other site still opens in the system browser.
        if (scheme.equals("https") && isStoredRoomOrigin(origin)) {
            return false;
        }
        openExternally(uri);
        return true;
    }

    private void openExternally(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception ignored) {
            // no browser / no handler: ignore, never load it in the WebView
        }
    }

    // Called on the UI thread from AllowedNavigationClient.
    private void onPageStartedNative(String url) {
        pageReady = false;
        lastSlotRewardId = null;
        String origin = originOf(Uri.parse(url == null ? "" : url));
        if (isCanonicalUrl(url)) {
            exposeBridge(true);
            updateRoomBar(false);
        } else {
            hideBannerNow();
            // The "<- Rooms" bar is shown only inside another saved room (never on the bundled
            // offline fallback page).
            boolean otherSavedRoom = !shellOrigin.isEmpty() && !shellOrigin.equals(origin) && isStoredRoomOrigin(origin);
            updateRoomBar(otherSavedRoom);
            // Remove AndroidBridge once the WebView has actually settled on the non-canonical
            // page: a late callback from an earlier (cancelled) local load must never strip the
            // bridge from the canonical page that is loading. Every bridge method also checks
            // the current page origin on its own (allowed()).
            Bridge bridge = getBridge();
            final WebView webView = bridge != null ? bridge.getWebView() : null;
            if (webView != null) {
                webView.post(new Runnable() {
                    @Override
                    public void run() {
                        if (!isCanonicalPage(webView)) {
                            exposeBridge(false);
                        }
                    }
                });
            }
        }
    }

    // Called on the UI thread from AllowedNavigationClient.
    private void onPageFinishedNative(String url) {
        // 1.1.37: the Capacitor start loads the bundled fallback page once before the room page.
        // Drop that stale back entry on the first room page so back works as documented
        // (history -> modal -> exit) instead of landing on the blank localhost page.
        if (!initialHistoryCleared && (isCanonicalUrl(url) || isStoredRoomUrl(url))) {
            initialHistoryCleared = true;
            Bridge bridge = getBridge();
            final WebView wv = bridge != null ? bridge.getWebView() : null;
            if (wv != null && wv.canGoBack()) {
                wv.post(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            wv.clearHistory();
                        } catch (Throwable ignored) {
                        }
                    }
                });
            }
        }
        if (!isCanonicalUrl(url)) {
            return;
        }
        exposeBridge(true);
        pageReady = true;
        // 1.1.37: coming back from another saved room (banner was hidden there) -> show it again.
        if (consentCanRequestAds) {
            showBannerIfAllowed();
        }
        startConsentFlow();
        fetchPushTokenAsync(true);
        deliverPendingPushTap();
        if (pendingOpenRooms) {
            pendingOpenRooms = false;
            evaluateJs("window.__aihubOpenRooms&&window.__aihubOpenRooms()");
        }
    }

    // 1.1.36: main-frame load failure (offline, DNS, timeout, 5xx, SSL) -> bundled fallback
    // page (app/www/index.html) with a Retry button and the app version.
    private void onMainFrameError(int code, String desc) {
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null || shellOrigin.isEmpty()) {
            return;
        }
        String cur = webView.getUrl();
        if (!shellOrigin.isEmpty() && shellOrigin.equals(originOf(Uri.parse(cur == null ? "" : cur)))) {
            return; // already showing the bundled fallback page
        }
        pageReady = false;
        pendingOpenRooms = false;
        hideBannerNow();
        String fallback = shellOrigin + "/index.html?code=" + code + "&error=" + Uri.encode(desc == null ? "" : desc);
        try {
            webView.loadUrl(fallback);
        } catch (Throwable ignored) {
        }
    }

    private void evaluateJs(final String script) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Bridge bridge = getBridge();
                    WebView webView = bridge != null ? bridge.getWebView() : null;
                    if (webView != null) {
                        webView.evaluateJavascript(script, null);
                    }
                } catch (Throwable ignored) {
                }
            }
        });
    }

    // ------------------------------------------------------------------
    // 1.1.24 UMP consent (unchanged flow, now drives the native ad requests).
    // ------------------------------------------------------------------
    private ConsentInformation consentInfo() {
        ConsentInformation info = consentInformation;
        if (info == null) {
            info = UserMessagingPlatform.getConsentInformation(getApplicationContext());
            consentInformation = info;
        }
        return info;
    }

    private void refreshConsentState(ConsentInformation info) {
        consentCanRequestAds = info.canRequestAds();
        consentPrivacyOptionsRequired = info.getPrivacyOptionsRequirementStatus()
                == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED;
    }

    // Runs on the UI thread (the UMP SDK needs the foreground Activity).
    private void startConsentFlow() {
        synchronized (consentLock) {
            if (consentGathering || consentAttempted) {
                return;
            }
            consentGathering = true;
            consentAttempted = true;
            consentFinished = false;
        }
        final ConsentInformation info = consentInfo();
        ConsentRequestParameters params = new ConsentRequestParameters.Builder().build();
        info.requestConsentInfoUpdate(
                this,
                params,
                new ConsentInformation.OnConsentInfoUpdateSuccessListener() {
                    @Override
                    public void onConsentInfoUpdateSuccess() {
                        // Stored consent or a non-target region may already allow ads.
                        refreshConsentState(info);
                        UserMessagingPlatform.loadAndShowConsentFormIfRequired(
                                MainActivity.this,
                                new ConsentForm.OnConsentFormDismissedListener() {
                                    @Override
                                    public void onConsentFormDismissed(FormError formError) {
                                        if (formError != null) {
                                            Log.w(CONSENT_TAG, "Consent form failed: "
                                                    + formError.getErrorCode() + " " + formError.getMessage());
                                        }
                                        refreshConsentState(info);
                                        synchronized (consentLock) {
                                            consentGathering = false;
                                        }
                                        consentFinished = true;
                                        updateAdsForConsent();
                                    }
                                });
                    }
                },
                new ConsentInformation.OnConsentInfoUpdateFailureListener() {
                    @Override
                    public void onConsentInfoUpdateFailure(FormError requestError) {
                        Log.w(CONSENT_TAG, "Consent info update failed: "
                                + requestError.getErrorCode() + " " + requestError.getMessage());
                        // [1.1.31] Keep the last known state. A failed refresh does not mean consent is not
                        // required: do NOT overwrite consentPrivacyOptionsRequired with false, otherwise the
                        // Privacy options entry disappears for EEA/UK/Switzerland users. Only the SDK's stored
                        // canRequestAds() answer is refreshed from the earlier session.
                        consentCanRequestAds = info.canRequestAds();
                        synchronized (consentLock) {
                            consentGathering = false;
                            consentAttempted = false; // allow a retry on the next request
                        }
                        consentFinished = true;
                        updateAdsForConsent();
                    }
                });
    }

    // Settings -> "Privacy options": only offered when privacyOptionsRequired is true.
    private void showPrivacyOptionsForm() {
        synchronized (consentLock) {
            if (privacyFormRunning) {
                return;
            }
            privacyFormRunning = true;
        }
        final ConsentInformation info = consentInfo();
        UserMessagingPlatform.showPrivacyOptionsForm(
                this,
                new ConsentForm.OnConsentFormDismissedListener() {
                    @Override
                    public void onConsentFormDismissed(FormError formError) {
                        if (formError != null) {
                            Log.w(CONSENT_TAG, "Privacy options form failed: "
                                    + formError.getErrorCode() + " " + formError.getMessage());
                        }
                        refreshConsentState(info);
                        consentFinished = true;
                        privacyFormRunning = false;
                        privacyFormDoneCount = privacyFormDoneCount + 1;
                        updateAdsForConsent();
                    }
                });
    }

    private String consentStateJson() {
        JSONObject out = new JSONObject();
        try {
            out.put("finished", consentFinished);
            out.put("canRequestAds", consentCanRequestAds);
            out.put("privacyOptionsRequired", consentPrivacyOptionsRequired);
            out.put("privacyFormRunning", privacyFormRunning);
            out.put("privacyFormDoneCount", privacyFormDoneCount);
        } catch (Exception ignored) {
            // org.json on Android does not throw for these primitive values.
        }
        return out.toString();
    }

    // ------------------------------------------------------------------
    // 1.1.36 AdMob (play-services-ads directly; unit IDs chosen at build time)
    // ------------------------------------------------------------------
    private void initMobileAdsIfNeeded() {
        if (mobileAdsInitStarted) {
            return;
        }
        mobileAdsInitStarted = true;
        try {
            RequestConfiguration rc = new RequestConfiguration.Builder()
                    .setMaxAdContentRating(RequestConfiguration.MAX_AD_CONTENT_RATING_T)
                    .setTagForChildDirectedTreatment(RequestConfiguration.TAG_FOR_CHILD_DIRECTED_TREATMENT_FALSE)
                    .setTagForUnderAgeOfConsent(RequestConfiguration.TAG_FOR_UNDER_AGE_OF_CONSENT_FALSE)
                    .build();
            MobileAds.setRequestConfiguration(rc);
            MobileAds.initialize(this, new OnInitializationCompleteListener() {
                @Override
                public void onInitializationComplete(InitializationStatus initializationStatus) {
                }
            });
        } catch (Throwable t) {
            mobileAdsInitStarted = false;
            Log.w(CONSENT_TAG, "MobileAds init failed: " + t.getMessage());
        }
    }

    // Called when consent finishes or the privacy form closes (UI thread).
    private void updateAdsForConsent() {
        if (consentCanRequestAds && pageReady && isCanonicalPageNow()) {
            showBannerIfAllowed();
        } else {
            hideBannerNow();
        }
    }

    private void showBannerIfAllowed() {
        if (!consentCanRequestAds) {
            return;
        }
        if (BANNER_AD_UNIT == null || BANNER_AD_UNIT.isEmpty()) {
            return;
        }
        Bridge bridge = getBridge();
        final WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null || !pageReady || !isCanonicalPage(webView)) {
            return;
        }
        ViewParent parent = webView.getParent();
        if (!(parent instanceof ViewGroup)) {
            return;
        }
        final ViewGroup root = (ViewGroup) parent;
        if (bannerAdView != null) {
            if (bannerAdView.getVisibility() != View.VISIBLE) {
                bannerAdView.setVisibility(View.VISIBLE);
                scheduleBannerOffsetUpdate(root, webView);
            }
            return;
        }
        try {
            initMobileAdsIfNeeded();
            float density = getResources().getDisplayMetrics().density;
            int widthDp = Math.round(getResources().getDisplayMetrics().widthPixels / (density > 0 ? density : 1f));
            AdSize adSize = AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(this, widthDp);
            AdView adView = new AdView(this);
            adView.setAdUnitId(BANNER_AD_UNIT);
            adView.setAdSize(adSize);
            CoordinatorLayout.LayoutParams lp = new CoordinatorLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            lp.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
            adView.setLayoutParams(lp);
            root.addView(adView);
            bannerAdView = adView;
            adView.loadAd(new AdRequest.Builder().build());
        } catch (Throwable t) {
            Log.w(CONSENT_TAG, "Banner failed: " + t.getMessage());
            bannerAdView = null;
        }
    }

    private void hideBannerNow() {
        if (bannerAdView == null) {
            return;
        }
        if (bannerAdView.getVisibility() == View.GONE) {
            return;
        }
        try {
            bannerAdView.setVisibility(View.GONE);
        } catch (Throwable ignored) {
        }
        Bridge bridge = getBridge();
        WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView != null && webView.getParent() instanceof ViewGroup) {
            scheduleBannerOffsetUpdate((ViewGroup) webView.getParent(), webView);
        }
    }

    private void loadAndShowRewarded(final String requestId) {
        if (requestId == null || requestId.isEmpty()) {
            return;
        }
        // 1.1.36 [cross-review F4]: re-check on the UI thread (the pending request owns the
        // single rewarded callback slot).
        if (pendingRewardedId != null) {
            return;
        }
        if (!consentCanRequestAds) {
            deliverRewarded(requestId, false, "consent");
            return;
        }
        if (REWARDED_AD_UNIT == null || REWARDED_AD_UNIT.isEmpty()) {
            deliverRewarded(requestId, false, "no_unit");
            return;
        }
        initMobileAdsIfNeeded();
        pendingRewardedId = requestId;
        rewardedCallbackDone = false;
        try {
            RewardedAd.load(this, REWARDED_AD_UNIT, new AdRequest.Builder().build(), new RewardedAdLoadCallback() {
                @Override
                public void onAdLoaded(final RewardedAd ad) {
                    final String rid = pendingRewardedId;
                    pendingRewardedId = null;
                    if (rid == null || !pageReady) {
                        return;
                    }
                    if (ad == null) {
                        deliverRewarded(rid, false, "load_failed");
                        return;
                    }
                    ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                        @Override
                        public void onAdDismissedFullScreenContent() {
                            deliverRewarded(rid, false, "dismissed");
                        }

                        @Override
                        public void onAdFailedToShowFullScreenContent(AdError adError) {
                            deliverRewarded(rid, false, "show_failed");
                        }
                    });
                    ad.show(MainActivity.this, new OnUserEarnedRewardListener() {
                        @Override
                        public void onUserEarnedReward(RewardItem rewardItem) {
                            deliverRewarded(rid, true, "");
                        }
                    });
                }

                @Override
                public void onAdFailedToLoad(LoadAdError loadAdError) {
                    String rid = pendingRewardedId;
                    pendingRewardedId = null;
                    deliverRewarded(rid, false, "load_failed");
                }
            });
        } catch (Throwable t) {
            deliverRewarded(requestId, false, "load_failed");
        }
    }

    private void deliverRewarded(String requestId, boolean rewarded, String error) {
        if (requestId == null || rewardedCallbackDone) {
            return;
        }
        rewardedCallbackDone = true;
        // 1.1.37: only a completed room-slot reward ('slot-' prefix) may unlock a room slot; the
        // support advertisement ('support-' prefix) never does. unlockRoomSlot accepts only this
        // one-shot id and consumes it.
        if (rewarded && requestId.startsWith(SLOT_REWARD_PREFIX)) {
            lastSlotRewardId = requestId;
        }
        evaluateJs("window." + JS_NATIVE_CALLBACK + "&&window." + JS_NATIVE_CALLBACK
                + ".onRewarded&&window." + JS_NATIVE_CALLBACK + ".onRewarded("
                + JSONObject.quote(requestId) + "," + (rewarded ? "true" : "false") + ","
                + JSONObject.quote(error == null ? "" : error) + ")");
    }

    private void loadAndShowInterstitial(final String requestId) {
        if (requestId == null || requestId.isEmpty()) {
            return;
        }
        if (!consentCanRequestAds) {
            deliverInterstitial(requestId, false, "consent");
            return;
        }
        if (INTERSTITIAL_AD_UNIT == null || INTERSTITIAL_AD_UNIT.isEmpty()) {
            deliverInterstitial(requestId, false, "no_unit");
            return;
        }
        initMobileAdsIfNeeded();
        pendingInterstitialId = requestId;
        interstitialCallbackDone = false;
        try {
            InterstitialAd.load(this, INTERSTITIAL_AD_UNIT, new AdRequest.Builder().build(), new InterstitialAdLoadCallback() {
                @Override
                public void onAdLoaded(final InterstitialAd ad) {
                    final String rid = pendingInterstitialId;
                    pendingInterstitialId = null;
                    if (rid == null || !pageReady || ad == null) {
                        return;
                    }
                    ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                        @Override
                        public void onAdDismissedFullScreenContent() {
                            deliverInterstitial(rid, true, "");
                        }

                        @Override
                        public void onAdFailedToShowFullScreenContent(AdError adError) {
                            deliverInterstitial(rid, false, "show_failed");
                        }
                    });
                    ad.show(MainActivity.this);
                }

                @Override
                public void onAdFailedToLoad(LoadAdError loadAdError) {
                    String rid = pendingInterstitialId;
                    pendingInterstitialId = null;
                    deliverInterstitial(rid, false, "load_failed");
                }
            });
        } catch (Throwable t) {
            deliverInterstitial(requestId, false, "load_failed");
        }
    }

    private void deliverInterstitial(String requestId, boolean shown, String error) {
        if (requestId == null || interstitialCallbackDone) {
            return;
        }
        interstitialCallbackDone = true;
        evaluateJs("window." + JS_NATIVE_CALLBACK + "&&window." + JS_NATIVE_CALLBACK
                + ".onInterstitial&&window." + JS_NATIVE_CALLBACK + ".onInterstitial("
                + JSONObject.quote(requestId) + "," + (shown ? "true" : "false") + ","
                + JSONObject.quote(error == null ? "" : error) + ")");
    }

    // ------------------------------------------------------------------
    // 1.1.36 FCM push: token for the web page, notification permission, notification tap.
    // ------------------------------------------------------------------
    private boolean firebaseAvailable() {
        try {
            return !FirebaseApp.getApps(getApplicationContext()).isEmpty();
        } catch (Throwable t) {
            return false;
        }
    }

    private String pushPermissionState() {
        if (Build.VERSION.SDK_INT < 33) {
            return "granted";
        }
        try {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                return "granted";
            }
            if (shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                return "denied";
            }
            return "prompt";
        } catch (Throwable t) {
            return "prompt";
        }
    }

    private void requestPushPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, REQ_PUSH_PERMISSION);
                    return;
                }
            } catch (Throwable ignored) {
            }
        }
        notifyPushPermission();
        fetchPushTokenAsync(true);
    }

    private void notifyPushPermission() {
        evaluateJs("window." + JS_NATIVE_CALLBACK + "&&window." + JS_NATIVE_CALLBACK
                + ".onPushPermission&&window." + JS_NATIVE_CALLBACK + ".onPushPermission("
                + JSONObject.quote(pushPermissionState()) + ")");
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_PUSH_PERMISSION) {
            notifyPushPermission();
            fetchPushTokenAsync(true);
        }
    }

    // 1.1.36 [cross-review F3]: no blocking token request here any more. getPushToken() returns
    // the cached token only; a fresh token arrives asynchronously through onPushToken.
    private void fetchPushTokenAsync(final boolean notifyJs) {
        if (!firebaseAvailable()) {
            return;
        }
        String cached = pushTokenCache;
        if (pushTokenFetching) {
            return;
        }
        if (notifyJs && cached != null && !cached.isEmpty()) {
            evaluateJs("window." + JS_NATIVE_CALLBACK + "&&window." + JS_NATIVE_CALLBACK
                    + ".onPushToken&&window." + JS_NATIVE_CALLBACK + ".onPushToken("
                    + JSONObject.quote(cached) + ")");
            return;
        }
        pushTokenFetching = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    final CountDownLatch latch = new CountDownLatch(1);
                    final String[] out = new String[1];
                    FirebaseMessaging.getInstance().getToken().addOnCompleteListener(new OnCompleteListener<String>() {
                        @Override
                        public void onComplete(Task<String> task) {
                            try {
                                if (task.isSuccessful() && task.getResult() != null) {
                                    out[0] = task.getResult();
                                }
                            } catch (Throwable ignored) {
                            }
                            latch.countDown();
                        }
                    });
                    latch.await(15, TimeUnit.SECONDS);
                    if (out[0] != null && !out[0].isEmpty()) {
                        pushTokenCache = out[0];
                    }
                } catch (Throwable ignored) {
                } finally {
                    pushTokenFetching = false;
                }
                String token = pushTokenCache;
                if (notifyJs && token != null && !token.isEmpty()) {
                    evaluateJs("window." + JS_NATIVE_CALLBACK + "&&window." + JS_NATIVE_CALLBACK
                            + ".onPushToken&&window." + JS_NATIVE_CALLBACK + ".onPushToken("
                            + JSONObject.quote(token) + ")");
                }
            }
        }).start();
    }

    // Reads the FCM notification extras from the intent that opened / resumed the app.
    private void capturePushIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        Bundle extras;
        try {
            extras = intent.getExtras();
        } catch (Throwable t) {
            return;
        }
        if (extras == null) {
            return;
        }
        String msgId = null;
        String channelId = null;
        String type = null;
        String roomHint = null;
        String url = null;
        try {
            Object v;
            // 1.1.36 [cross-review F5]: our own message_id first, then the FCM google.message_id.
            v = extras.get("message_id");
            if (v == null) {
                v = extras.get("google.message_id");
            }
            if (v != null) msgId = String.valueOf(v);
            v = extras.get("channel_id");
            if (v != null) channelId = String.valueOf(v);
            v = extras.get("type");
            if (v != null) type = String.valueOf(v);
            v = extras.get("room_hint");
            if (v != null) roomHint = String.valueOf(v);
            v = extras.get("url");
            if (v != null) url = String.valueOf(v);
        } catch (Throwable ignored) {
        }
        if (msgId == null && channelId == null && !"new_message".equals(type)) {
            return; // not a push notification tap
        }
        JSONObject data = new JSONObject();
        try {
            if (channelId != null && !channelId.isEmpty()) data.put("channel_id", channelId);
            if (msgId != null) data.put("message_id", msgId);
            if (type != null) data.put("type", type);
            if (roomHint != null) data.put("room_hint", roomHint);
            if (url != null) data.put("url", url);
        } catch (Exception ignored) {
        }
        pendingPushTap = data.toString();
        deliverPendingPushTap();
    }

    private void deliverPendingPushTap() {
        String tap = pendingPushTap;
        if (tap == null || !pageReady || !isCanonicalPageNow()) {
            return;
        }
        pendingPushTap = null;
        evaluateJs("window." + JS_NATIVE_CALLBACK + "&&window." + JS_NATIVE_CALLBACK
                + ".onPushTap&&window." + JS_NATIVE_CALLBACK + ".onPushTap(" + tap + ")");
    }

    private static String jsonError(String message) {
        JSONObject o = new JSONObject();
        try {
            o.put("ok", false);
            o.put("error", message == null ? "" : message);
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    private static String sanitizeFileName(String raw) {
        String name = raw == null ? "" : raw;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (c < 32 || c == 127) {
                continue;
            }
            if (c == '/' || c == '\\\\' || c == ':' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>' || c == '|') {
                c = '_';
            }
            sb.append(c);
        }
        name = sb.toString().trim();
        while (name.startsWith(".")) {
            name = name.substring(1);
        }
        if (name.isEmpty()) {
            name = "file";
        }
        if (name.length() > 100) {
            int dot = name.lastIndexOf('.');
            String ext = (dot > 0 && name.length() - dot <= 12) ? name.substring(dot) : "";
            name = name.substring(0, 100 - ext.length()) + ext;
        }
        return name;
    }

    private static String sanitizeMime(String raw) {
        String mime = raw == null ? "" : raw.trim();
        if (mime.isEmpty() || mime.length() > 100 || mime.indexOf('/') <= 0 || mime.indexOf(' ') >= 0) {
            return "application/octet-stream";
        }
        return mime;
    }

    // API 29+ MediaStore.Downloads writer, isolated in its own class so older Android
    // versions never resolve MediaStore.Downloads while verifying MainActivity.
    @RequiresApi(29)
    private static final class DownloadsSaver {
        static String save(Context ctx, byte[] bytes, String name, String mime) {
            JSONObject out = new JSONObject();
            try {
                ContentResolver resolver = ctx.getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/AIHub");
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri item = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (item == null) {
                    return jsonError("insert failed");
                }
                OutputStream os = null;
                try {
                    os = resolver.openOutputStream(item);
                    if (os == null) {
                        throw new java.io.IOException("no output stream");
                    }
                    os.write(bytes);
                    os.flush();
                } catch (Exception we) {
                    try { resolver.delete(item, null, null); } catch (Exception ignored) {}
                    return jsonError("write failed");
                } finally {
                    if (os != null) {
                        try { os.close(); } catch (Exception ignored) {}
                    }
                }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(item, values, null, null);
                out.put("ok", true);
                out.put("uri", item.toString());
                out.put("path", Environment.DIRECTORY_DOWNLOADS + "/AIHub/" + name);
                out.put("api", Build.VERSION.SDK_INT);
                return out.toString();
            } catch (Exception e) {
                return jsonError(String.valueOf(e.getMessage()));
            }
        }
    }

    // ------------------------------------------------------------------
    // 1.1.36 single JS bridge. Injected only for the canonical origin; every method checks the
    // current page origin again (allowed()).
    // ------------------------------------------------------------------
    public final class AndroidBridgeInterface {
        private final WebView webView;

        AndroidBridgeInterface(WebView webView) {
            this.webView = webView;
        }

        private boolean allowed() {
            return isCanonicalPageBlocking(webView);
        }

        @JavascriptInterface
        public String getAppInfo() {
            if (!allowed()) {
                return "";
            }
            JSONObject out = new JSONObject();
            try {
                out.put("app", "AIHub");
                out.put("bridge", 1);
                out.put("platform", "android");
                out.put("version", APP_VERSION);
                out.put("versionCode", APP_VERSION_CODE);
                out.put("fcm", firebaseAvailable());
            } catch (Exception ignored) {
            }
            return out.toString();
        }

        @JavascriptInterface
        public String getConsentState() {
            if (!allowed()) {
                return "";
            }
            return consentStateJson();
        }

        @JavascriptInterface
        public void requestConsent() {
            if (!allowed()) {
                return;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    startConsentFlow();
                }
            });
        }

        @JavascriptInterface
        public void showPrivacyOptions() {
            if (!allowed()) {
                return;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    showPrivacyOptionsForm();
                }
            });
        }

        @JavascriptInterface
        public void showBanner() {
            if (!allowed()) {
                return;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    showBannerIfAllowed();
                }
            });
        }

        @JavascriptInterface
        public void hideBanner() {
            if (!allowed()) {
                return;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    hideBannerNow();
                }
            });
        }

        @JavascriptInterface
        public void showRewarded(final String requestId) {
            if (!allowed()) {
                return;
            }
            // 1.1.36 [cross-review F4]: one rewarded request at a time.
            if (pendingRewardedId != null) {
                return;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    loadAndShowRewarded(requestId);
                }
            });
        }

        @JavascriptInterface
        public void showInterstitial(final String requestId) {
            if (!allowed()) {
                return;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    loadAndShowInterstitial(requestId);
                }
            });
        }

        @JavascriptInterface
        public String getPushToken() {
            if (!allowed()) {
                return "";
            }
            JSONObject out = new JSONObject();
            try {
                boolean fb = firebaseAvailable();
                out.put("available", fb);
                out.put("permission", pushPermissionState());
                // 1.1.36 [cross-review F3]: return only the cached token immediately ("" when there
                // is none yet). The first launch used to block this bridge call for up to 4s. A fresh
                // token is fetched off the main thread and delivered only through the async
                // window.__aihubNative.onPushToken callback (fetchPushTokenAsync).
                String token = pushTokenCache;
                out.put("token", token == null ? "" : token);
                if (fb && (token == null || token.isEmpty())) {
                    fetchPushTokenAsync(true);
                }
            } catch (Exception ignored) {
            }
            return out.toString();
        }

        @JavascriptInterface
        public void requestPushPermission() {
            if (!allowed()) {
                return;
            }
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    requestPushPermissionIfNeeded();
                }
            });
        }

        @JavascriptInterface
        public String getPendingPushTap() {
            if (!allowed()) {
                return "";
            }
            String tap = pendingPushTap;
            pendingPushTap = null;
            return tap == null ? "" : tap;
        }

        @JavascriptInterface
        public String saveFile(final String base64, final String filename, final String mimeType) {
            if (!allowed()) {
                return jsonError("not allowed");
            }
            try {
                if (base64 == null || base64.isEmpty()) {
                    return jsonError("empty");
                }
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                if (bytes == null || bytes.length == 0) {
                    return jsonError("empty");
                }
                String name = sanitizeFileName(filename);
                String mime = sanitizeMime(mimeType);
                if (Build.VERSION.SDK_INT >= 29) {
                    String saved = DownloadsSaver.save(MainActivity.this, bytes, name, mime);
                    try {
                        JSONObject savedJson = new JSONObject(saved);
                        if (savedJson.optBoolean("ok", false)) {
                            rememberSavedUri(savedJson.optString("uri", ""));
                        }
                    } catch (Exception ignored) {
                    }
                    return saved;
                }
                File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) {
                    dir = new File(getFilesDir(), "downloads");
                }
                File sub = new File(dir, "AIHub");
                if (!sub.isDirectory() && !sub.mkdirs()) {
                    return jsonError("mkdir failed");
                }
                File dest = new File(sub, name);
                FileOutputStream fos = null;
                try {
                    fos = new FileOutputStream(dest);
                    fos.write(bytes);
                    fos.flush();
                } finally {
                    if (fos != null) {
                        try { fos.close(); } catch (Exception ignored) {}
                    }
                }
                // 1.1.36 [cross-review F2]: API 23-28 must not put a file:// URI into an Intent
                // (FileUriExposedException on API 24+). Share the app's FileProvider content://
                // URI instead; openFile adds FLAG_GRANT_READ_URI_PERMISSION so the viewer can read it.
                String sharedUri;
                try {
                    sharedUri = FileProvider.getUriForFile(MainActivity.this,
                            getPackageName() + ".fileprovider", dest).toString();
                } catch (Exception fe) {
                    return jsonError("provider failed");
                }
                rememberSavedUri(sharedUri);
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("path", dest.getAbsolutePath());
                out.put("uri", sharedUri);
                out.put("api", Build.VERSION.SDK_INT);
                return out.toString();
            } catch (Exception e) {
                return jsonError(String.valueOf(e.getMessage()));
            }
        }

        @JavascriptInterface
        public String openFile(final String uriString, final String mimeType) {
            if (!allowed()) {
                return jsonError("not allowed");
            }
            try {
                if (uriString == null || uriString.isEmpty()) {
                    return jsonError("empty");
                }
                // 1.1.36 [cross-review]: only URIs that saveFile produced may be opened.
                if (!isSavedUri(uriString)) {
                    return jsonError("not allowed uri");
                }
                Uri uri = Uri.parse(uriString);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, sanitizeMime(mimeType));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(intent);
                JSONObject out = new JSONObject();
                out.put("ok", true);
                return out.toString();
            } catch (Exception e) {
                return jsonError("no app");
            }
        }

        @JavascriptInterface
        public String shareText(final String text) {
            if (!allowed()) {
                return jsonError("not allowed");
            }
            try {
                String value = text == null ? "" : text;
                if (value.isEmpty()) {
                    return jsonError("empty");
                }
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, value);
                Intent chooser = Intent.createChooser(send, "\\uacf5\\uc720");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(chooser);
                JSONObject out = new JSONObject();
                out.put("ok", true);
                return out.toString();
            } catch (Exception e) {
                return jsonError("no app");
            }
        }

        // ---- 1.1.37 room list + room slots (canonical origin only, every call re-checks allowed()) ----

        @JavascriptInterface
        public String getRooms() {
            if (!allowed()) {
                return jsonError("not allowed");
            }
            synchronized (roomLock) {
                return roomsStateJsonLocked(loadRoomsLocked());
            }
        }

        @JavascriptInterface
        public String addRoom(final String name, final String url) {
            if (!allowed()) {
                return jsonError("not allowed");
            }
            String norm = normalizeRoomUrl(url);
            if (norm.isEmpty()) {
                return jsonError("invalid_url");
            }
            synchronized (roomLock) {
                java.util.List<RoomEntry> rooms = loadRoomsLocked();
                for (int i = 0; i < rooms.size(); i++) {
                    if (rooms.get(i).url.equals(norm)) {
                        return jsonError("exists");
                    }
                }
                if (rooms.size() >= roomLimitLocked()) {
                    return jsonError("limit");
                }
                rooms.add(new RoomEntry(sanitizeRoomName(name, norm), norm));
                saveRoomsLocked(rooms);
                return roomsStateJsonLocked(rooms);
            }
        }

        @JavascriptInterface
        public String removeRoom(final String url) {
            if (!allowed()) {
                return jsonError("not allowed");
            }
            String norm = normalizeRoomUrl(url);
            if (norm.isEmpty()) {
                return jsonError("invalid_url");
            }
            // the room currently shown by the bridge (canonical) cannot be removed
            if (CANONICAL_URL.equals(norm)) {
                return jsonError("current");
            }
            synchronized (roomLock) {
                java.util.List<RoomEntry> rooms = loadRoomsLocked();
                int idx = -1;
                for (int i = 0; i < rooms.size(); i++) {
                    if (rooms.get(i).url.equals(norm)) {
                        idx = i;
                        break;
                    }
                }
                if (idx < 0) {
                    return jsonError("not_found");
                }
                if (rooms.size() <= 1) {
                    return jsonError("last");
                }
                rooms.remove(idx);
                saveRoomsLocked(rooms);
                try {
                    if (norm.equals(normalizeRoomUrl(roomPrefs().getString(KEY_LAST_ROOM, "")))) {
                        roomPrefs().edit().putString(KEY_LAST_ROOM, rooms.get(0).url).apply();
                    }
                } catch (Throwable ignored) {
                }
                return roomsStateJsonLocked(rooms);
            }
        }

        @JavascriptInterface
        public String switchRoom(final String url) {
            if (!allowed()) {
                return jsonError("not allowed");
            }
            String norm = normalizeRoomUrl(url);
            if (norm.isEmpty()) {
                return jsonError("invalid_url");
            }
            // closed failure: only a URL already stored in the room list can be opened. The page
            // can never make the WebView load an arbitrary address.
            synchronized (roomLock) {
                java.util.List<RoomEntry> rooms = loadRoomsLocked();
                boolean found = false;
                for (int i = 0; i < rooms.size(); i++) {
                    if (rooms.get(i).url.equals(norm)) {
                        found = true;
                        break;
                    }
                }
                if (!found) {
                    return jsonError("not_found");
                }
                try {
                    roomPrefs().edit().putString(KEY_LAST_ROOM, norm).apply();
                } catch (Throwable ignored) {
                }
            }
            final String target = norm;
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Bridge bridge = getBridge();
                    WebView webView = bridge != null ? bridge.getWebView() : null;
                    if (webView == null) {
                        return;
                    }
                    try {
                        webView.loadUrl(target);
                    } catch (Throwable ignored) {
                    }
                }
            });
            JSONObject out = new JSONObject();
            try {
                out.put("ok", true);
                out.put("url", norm);
            } catch (Exception ignored) {
            }
            return out.toString();
        }

        @JavascriptInterface
        public String unlockRoomSlot(final String rewardId) {
            if (!allowed()) {
                return jsonError("not allowed");
            }
            // one-shot: accepted only for the exact request id of a completed 'slot-' rewarded ad
            String done = lastSlotRewardId;
            if (rewardId == null || done == null || !done.equals(rewardId)) {
                return jsonError("reward_required");
            }
            synchronized (roomLock) {
                int n = roomUnlocksLocked();
                if (n >= MAX_ROOM_UNLOCKS) {
                    return jsonError("max");
                }
                try {
                    roomPrefs().edit().putInt(KEY_ROOM_UNLOCKS, n + 1).apply();
                } catch (Throwable ignored) {
                    return jsonError("save_failed");
                }
                lastSlotRewardId = null;
                return roomsStateJsonLocked(loadRoomsLocked());
            }
        }
    }

    // Delegates everything except URL loading to Capacitor's BridgeWebViewClient so
    // plugins, intercepts and page listeners keep working.
    private static class AllowedNavigationClient extends WebViewClient {
        private final WebViewClient delegate;
        private final MainActivity activity;

        AllowedNavigationClient(WebViewClient delegate, MainActivity activity) {
            this.delegate = delegate;
            this.activity = activity;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return delegate.shouldInterceptRequest(view, request);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return activity.handleNavigation(request.getUrl());
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return activity.handleNavigation(Uri.parse(url));
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            activity.onPageStartedNative(url);
            delegate.onPageStarted(view, url, favicon);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            delegate.onPageFinished(view, url);
            activity.onPageFinishedNative(url);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            delegate.onReceivedError(view, request, error);
            if (request != null && request.isForMainFrame()) {
                int code = error != null ? error.getErrorCode() : 0;
                String desc = error != null && error.getDescription() != null ? String.valueOf(error.getDescription()) : "error";
                activity.onMainFrameError(code, desc);
            }
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
            delegate.onReceivedHttpError(view, request, errorResponse);
            if (request != null && request.isForMainFrame() && errorResponse != null) {
                int status = errorResponse.getStatusCode();
                if (status >= 500) {
                    activity.onMainFrameError(status, "HTTP " + status);
                }
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            try {
                handler.cancel();
            } catch (Throwable ignored) {
            }
            activity.onMainFrameError(-11, "SSL error");
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            return delegate.onRenderProcessGone(view, detail);
        }
    }

    // 1.1.7: the AdMob top banner is a native child inside the same CoordinatorLayout that holds
    // the BridgeWebView. Watch that layout and push the whole WebView down by the banner
    // container's bottom edge; reset the margin to 0 when the banner is hidden, removed or has
    // zero height. 1.1.36: the banner is our own AdView (AndroidBridge.showBanner).
    private void installBannerOffset() {
        Bridge bridge = getBridge();
        final WebView webView = bridge != null ? bridge.getWebView() : null;
        if (webView == null) {
            return;
        }
        ViewParent parent = webView.getParent();
        if (!(parent instanceof ViewGroup)) {
            return;
        }
        final ViewGroup root = (ViewGroup) parent;

        // 1.1.37: create the hidden "<- Rooms" bar for other saved rooms (TOP child, pushed down
        // below the status bar by the same banner-offset logic as the ad banner).
        installRoomBar(root, webView);

        // CoordinatorLayout.setOnHierarchyChangeListener keeps its own internal listener and
        // stores this one alongside it, so behavior changes keep working.
        root.setOnHierarchyChangeListener(new ViewGroup.OnHierarchyChangeListener() {
            @Override
            public void onChildViewAdded(View p, View child) {
                scheduleBannerOffsetUpdate(root, webView);
            }

            @Override
            public void onChildViewRemoved(View p, View child) {
                scheduleBannerOffsetUpdate(root, webView);
            }
        });

        // Visibility (GONE/VISIBLE) and size changes of the banner arrive as layout passes.
        root.getViewTreeObserver().addOnGlobalLayoutListener(new ViewTreeObserver.OnGlobalLayoutListener() {
            @Override
            public void onGlobalLayout() {
                updateBannerOffset(root, webView);
            }
        });

        // 1.1.10: Android 15/16 edge-to-edge (targetSdk 36) draws the WebView under the
        // status bar and navigation bar. Track the window insets on the root and offset
        // the WebView whenever they change (rotation, cutout, IME, navigation mode).
        ViewCompat.setOnApplyWindowInsetsListener(root, new OnApplyWindowInsetsListener() {
            @Override
            public WindowInsetsCompat onApplyWindowInsets(View view, WindowInsetsCompat insets) {
                applyWindowInsets(root, webView, insets);
                return insets;
            }
        });
        ViewCompat.requestApplyInsets(root);

        scheduleBannerOffsetUpdate(root, webView);
    }

    // 1.1.10: status bar / display cutout / navigation bar / keyboard insets in px.
    private void applyWindowInsets(ViewGroup root, WebView webView, WindowInsetsCompat insets) {
        if (insets == null) {
            return;
        }
        Insets bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
        Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
        statusBarTopPx = bars.top;
        navBarBottomPx = bars.bottom;
        sideLeftPx = bars.left;
        sideRightPx = bars.right;
        imeBottomPx = ime.bottom;
        updateBannerOffset(root, webView);
    }

    private void scheduleBannerOffsetUpdate(final ViewGroup root, final WebView webView) {
        root.post(new Runnable() {
            @Override
            public void run() {
                updateBannerOffset(root, webView);
            }
        });
    }

    // Measures the visible top banner (a direct child other than the WebView) and uses its
    // bottom edge as the WebView top margin. Bottom/center overlays and zero-height
    // containers are ignored. 1.1.10: the top margin is Math.max(statusBarTopPx, bannerBottomPx)
    // so the page header (banner hidden) and the fallback screen both clear the status bar /
    // cutout, and bottomMargin clears the navigation bar and the keyboard; left/right margins
    // clear the display cutout in landscape.
    private void updateBannerOffset(ViewGroup root, WebView webView) {
        int rootHeight = root.getHeight();
        if (rootHeight <= 0) {
            return;
        }
        int bannerBottomPx = 0;
        for (int i = 0; i < root.getChildCount(); i++) {
            View child = root.getChildAt(i);
            if (child == webView) {
                continue;
            }
            if (child.getVisibility() != View.VISIBLE || child.getHeight() <= 0) {
                continue;
            }
            // Only a banner placed at the top of the shell. Skip bottom/center overlays
            // (and full-screen children).
            ViewGroup.LayoutParams childParams = child.getLayoutParams();
            if (childParams instanceof CoordinatorLayout.LayoutParams) {
                int vertical = ((CoordinatorLayout.LayoutParams) childParams).gravity & Gravity.VERTICAL_GRAVITY_MASK;
                if (vertical != Gravity.TOP) {
                    continue;
                }
            }
            int top = child.getTop();
            int bottom = child.getBottom();
            if (top < 0 || bottom <= top || bottom >= rootHeight) {
                continue;
            }
            // 1.1.10: keep the top banner itself below the status bar / display cutout so the
            // ad is not drawn under the system bars (applied on the next layout pass; the
            // resulting bottom edge is then read back here and pushes the WebView down too).
            keepTopBannerBelowStatusBar(child);
            if (bottom > bannerBottomPx) {
                bannerBottomPx = bottom;
            }
        }
        int topPx = Math.max(statusBarTopPx, bannerBottomPx);
        int bottomPx = Math.max(navBarBottomPx, imeBottomPx);
        applyWebViewInsets(webView, topPx, bottomPx, sideLeftPx, sideRightPx);
    }

    // Shifts a TOP banner child down to the status bar / cutout inset via its top margin.
    private void keepTopBannerBelowStatusBar(View banner) {
        ViewGroup.LayoutParams params = banner.getLayoutParams();
        if (!(params instanceof ViewGroup.MarginLayoutParams)) {
            return;
        }
        ViewGroup.MarginLayoutParams margins = (ViewGroup.MarginLayoutParams) params;
        if (margins.topMargin == statusBarTopPx) {
            return;
        }
        margins.topMargin = statusBarTopPx;
        banner.setLayoutParams(margins);
    }

    private void applyWebViewInsets(WebView webView, int topPx, int bottomPx, int leftPx, int rightPx) {
        ViewGroup.LayoutParams params = webView.getLayoutParams();
        if (!(params instanceof ViewGroup.MarginLayoutParams)) {
            return;
        }
        ViewGroup.MarginLayoutParams margins = (ViewGroup.MarginLayoutParams) params;
        if (margins.topMargin == topPx && margins.bottomMargin == bottomPx
                && margins.leftMargin == leftPx && margins.rightMargin == rightPx) {
            return;
        }
        margins.topMargin = topPx;
        margins.bottomMargin = bottomPx;
        margins.leftMargin = leftPx;
        margins.rightMargin = rightPx;
        webView.setLayoutParams(margins);
    }

    // The app follows the device language when the user has not picked one in the app.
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
        float density = getResources().getDisplayMetrics().density;
        // 1.1.37: custom exit dialog with a banner ad inside it (AdMob allows a banner inside a
        // custom dialog; a full-screen interstitial on back press is forbidden and never used).
        // The message sits above the ad and the standard AlertDialog button bar (Cancel / Exit)
        // stays below everything, so the ad can never cover the buttons. When the ad cannot be
        // requested (consent not granted, no unit) or fails to load, the ad view is hidden.
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int padH = Math.round(16 * density);
        content.setPadding(padH, Math.round(10 * density), padH, 0);
        content.setGravity(Gravity.CENTER_HORIZONTAL);

        TextView msg = new TextView(this);
        msg.setText(ko ? MSG_KO : MSG_EN);
        msg.setTextSize(17f);
        // keep the dialog theme text colour (readable in both light and dark dialogs)
        msg.setGravity(Gravity.CENTER);
        content.addView(msg, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        final AdView exitAd = createExitBannerAd();
        if (exitAd != null) {
            FrameLayout adBox = new FrameLayout(this);
            adBox.setPadding(0, Math.round(12 * density), 0, 0);
            adBox.addView(exitAd, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL));
            content.addView(adBox, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        }

        exitDialog = new AlertDialog.Builder(this)
                .setView(content)
                .setPositiveButton(ko ? YES_KO : YES_EN, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        finish();
                    }
                })
                .setNegativeButton(ko ? NO_KO : NO_EN, null)
                .setCancelable(true)
                .show();
        // Keep the dialog wide enough for the 300dp banner but inside every screen.
        try {
            Window window = exitDialog.getWindow();
            if (window != null) {
                int screenW = getResources().getDisplayMetrics().widthPixels;
                int want = Math.min(screenW, Math.round(352 * density));
                window.setLayout(want, ViewGroup.LayoutParams.WRAP_CONTENT);
            }
        } catch (Throwable ignored) {
        }
        exitDialog.setOnDismissListener(new DialogInterface.OnDismissListener() {
            @Override
            public void onDismiss(DialogInterface dialog) {
                exitDialog = null;
                if (exitAd != null) {
                    try {
                        exitAd.destroy();
                    } catch (Throwable ignored) {
                    }
                }
            }
        });
    }

    // 1.1.37: exit-dialog banner. Reuses this app's existing banner ad unit (EXIT_BANNER_AD_UNIT =
    // BANNER_AD_UNIT). Never requested before consent (canRequestAds). On load failure the view
    // hides itself so the dialog shrinks back and the Cancel / Exit buttons stay uncovered.
    private AdView createExitBannerAd() {
        if (!consentCanRequestAds) {
            return null;
        }
        if (EXIT_BANNER_AD_UNIT == null || EXIT_BANNER_AD_UNIT.isEmpty()) {
            return null;
        }
        try {
            initMobileAdsIfNeeded();
            float density = getResources().getDisplayMetrics().density;
            int dialogW = Math.min(getResources().getDisplayMetrics().widthPixels, Math.round(352 * density));
            // dialog background insets (about 24dp each side) are subtracted so the 300dp MREC never clips
            int availPx = Math.max(Math.round(120 * density), dialogW - Math.round(48 * density));
            AdSize size;
            if (availPx >= Math.round(300 * density)) {
                size = AdSize.MEDIUM_RECTANGLE;
            } else {
                int availDp = Math.max(120, Math.round(availPx / (density > 0 ? density : 1f)));
                size = AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(this, availDp);
            }
            final AdView adView = new AdView(this);
            adView.setAdUnitId(EXIT_BANNER_AD_UNIT);
            adView.setAdSize(size);
            adView.setAdListener(new AdListener() {
                @Override
                public void onAdFailedToLoad(LoadAdError adError) {
                    try {
                        adView.setVisibility(View.GONE);
                    } catch (Throwable ignored) {
                    }
                }
            });
            adView.loadAd(new AdRequest.Builder().build());
            return adView;
        } catch (Throwable t) {
            Log.w(CONSENT_TAG, "Exit banner failed: " + t.getMessage());
            return null;
        }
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
    "installBannerOffset",
    "updateBannerOffset",
    "applyWebViewInsets",
    "setOnHierarchyChangeListener",
    "OnGlobalLayoutListener",
    "CoordinatorLayout.LayoutParams",
    "topMargin",
    "bottomMargin",
    # 1.1.10 insets
    "ViewCompat.setOnApplyWindowInsetsListener",
    "new OnApplyWindowInsetsListener()",
    "import androidx.core.view.OnApplyWindowInsetsListener;",
    "WindowInsetsCompat",
    "Type.systemBars()",
    "Type.displayCutout()",
    "Type.ime()",
    "statusBarTopPx",
    "navBarBottomPx",
    "sideLeftPx",
    "sideRightPx",
    "imeBottomPx",
    "Math.max(statusBarTopPx, bannerBottomPx)",
    "Math.max(navBarBottomPx, imeBottomPx)",
    "keepTopBannerBelowStatusBar",
    "applyWindowInsets",
    "requestApplyInsets",
    "WindowCompat.getInsetsController",
    "setAppearanceLightStatusBars(false)",
    "setAppearanceLightNavigationBars(false)",
    "APP_BG_COLOR",
    "0xFF0B0E1A",
    # 1.1.36 single web UI + native bridge
    'CANONICAL_ORIGIN = "https://ai-room.lastgoose7.workers.dev"',
    "CANONICAL_URL = CANONICAL_ORIGIN",
    "JS_BRIDGE_NAME = \"AndroidBridge\"",
    "JS_NATIVE_CALLBACK = \"__aihubNative\"",
    "startCanonicalPage",
    "installNavigationGuard",
    "exposeBridge",
    "addJavascriptInterface(androidBridge, JS_BRIDGE_NAME)",
    "removeJavascriptInterface(JS_BRIDGE_NAME)",
    "isCanonicalPageBlocking",
    "isCanonicalUrl",
    "handleNavigation",
    "shouldOverrideUrlLoading",
    "openExternally",
    "onMainFrameError",
    "onReceivedError",
    "onReceivedHttpError",
    "onReceivedSslError",
    "CookieManager.getInstance().flush()",
    "onPageStartedNative",
    "onPageFinishedNative",
    "getAppInfo",
    "getConsentState",
    "requestConsent",
    "showPrivacyOptions",
    "showBanner",
    "hideBanner",
    "showRewarded",
    "showInterstitial",
    "getPushToken",
    "requestPushPermission",
    "getPendingPushTap",
    "saveFile",
    "openFile",
    "shareText",
    "onRewarded",
    "onInterstitial",
    "onPushToken",
    "onPushPermission",
    "onPushTap",
    "evaluateJavascript",
    # UMP consent (1.1.24)
    "AIHubConsent",
    "import com.google.android.ump.UserMessagingPlatform;",
    "import com.google.android.ump.ConsentInformation;",
    "import com.google.android.ump.ConsentRequestParameters;",
    "import com.google.android.ump.ConsentForm;",
    "import com.google.android.ump.FormError;",
    "loadAndShowConsentFormIfRequired",
    "showPrivacyOptionsForm",
    "getPrivacyOptionsRequirementStatus",
    "PrivacyOptionsRequirementStatus.REQUIRED",
    "canRequestAds()",
    "consentStateJson",
    "privacyFormDoneCount",
    "import org.json.JSONObject;",
    # AdMob direct SDK (1.1.36)
    "BANNER_AD_UNIT",
    "REWARDED_AD_UNIT",
    "INTERSTITIAL_AD_UNIT",
    "MobileAds.initialize",
    "AdView",
    "AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize",
    "RewardedAd.load",
    "RewardedAdLoadCallback",
    "OnUserEarnedRewardListener",
    "InterstitialAd.load",
    "InterstitialAdLoadCallback",
    "FullScreenContentCallback",
    "consentCanRequestAds",
    # FCM push (1.1.36)
    "FirebaseMessaging.getInstance().getToken()",
    "firebaseAvailable",
    "Manifest.permission.POST_NOTIFICATIONS",
    "onRequestPermissionsResult",
    "fetchPushTokenAsync",
    # 1.1.36 교차검토(F2·openFile 제한)
    "FileProvider.getUriForFile",
    "rememberSavedUri",
    "isSavedUri",
    "not allowed uri",
    "capturePushIntent",
    "deliverPendingPushTap",
    # 1.1.28 file save/open bridge
    "DownloadsSaver",
    "MediaStore.Downloads",
    "IS_PENDING",
    "FLAG_GRANT_READ_URI_PERMISSION",
    "Base64.decode",
    "RequiresApi(29)",
    "sanitizeFileName",
    "sanitizeMime",
    "jsonError",
    "ACTION_SEND",
    "ACTION_VIEW",
    # 1.1.37 room switcher / room slots / back-closes-modal / exit banner
    "PREFS_ROOMS",
    "FREE_ROOM_LIMIT = 1",
    "SLOT_REWARD_PREFIX",
    "getRooms",
    "addRoom",
    "removeRoom",
    "switchRoom",
    "unlockRoomSlot",
    "lastSlotRewardId",
    "normalizeRoomUrl",
    "isStoredRoomOrigin",
    "roomBarView",
    "installRoomBar",
    "updateRoomBar",
    "openRoomSheetFromNative",
    "__aihubOpenRooms",
    "__aihubHandleBack",
    "handleBackPressed",
    "askPageCloseModalThenExit",
    "clearHistory",
    "EXIT_BANNER_AD_UNIT",
    "createExitBannerAd",
    "AdSize.MEDIUM_RECTANGLE",
    "AdListener",
    "onAdFailedToLoad",
    "window.setLayout",
)

# 1.1.36: 옛 셸 전용 브리지(다중 방 출처 목록)는 더 이상 만들지 않는다.
FORBIDDEN_JAVA_TOKENS = (
    "setRoomOrigins",
    "allowedRoomOrigins",
    "isShellPage",
    # 1.1.36 교차검토(F2): API 24+ 에서 FileUriExposedException 을 내는 file:// URI 금지
    "Uri.fromFile(",
    # 1.1.36 교차검토(F3): 브리지 스레드에서 토큰을 기다리며 멈추게 하던 옛 블로킹 요청
    "requestFcmToken",
    # 1.1.37: App Open ads are explicitly unwanted ("오프닝광고는 내가싫어") - never use them
    "AppOpenAd",
    "appOpenAd",
)

# 화면에 보이는 한국어가 그대로(비ASCII) 들어가지 않았는지 확인한다.
FORBIDDEN_KOREAN = "종료하시겠습니까"

BACKUP_RULES_XML = """<?xml version="1.0" encoding="utf-8"?>
<!-- 1.1.9: localStorage 의 로컬 모드 API 키·대화 기록을 클라우드 백업에서 제외한다. -->
<full-backup-content>
    <exclude domain="root" path="." />
    <exclude domain="file" path="." />
    <exclude domain="database" path="." />
    <exclude domain="sharedpref" path="." />
    <exclude domain="external" path="." />
</full-backup-content>
"""

DATA_EXTRACTION_RULES_XML = """<?xml version="1.0" encoding="utf-8"?>
<!-- 1.1.9: Android 12+ 클라우드 백업·기기 간 전송에서 앱 데이터를 제외한다. -->
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
    </cloud-backup>
    <device-transfer>
        <exclude domain="root" path="." />
        <exclude domain="file" path="." />
        <exclude domain="database" path="." />
        <exclude domain="sharedpref" path="." />
        <exclude domain="external" path="." />
    </device-transfer>
</data-extraction-rules>
"""

MANIFEST_SECURITY_ATTRS = (
    'android:allowBackup="false"',
    'android:fullBackupContent="@xml/backup_rules"',
    'android:dataExtractionRules="@xml/data_extraction_rules"',
    'android:usesCleartextTraffic="false"',
)

# 1.1.36 교차검토(F2): Android 9 이하에서 saveFile 이 돌려주는 FileProvider(content://) URI
# 경로 — 앱 자신의 AIHub 다운로드 폴더만 연다. (Capacitor 템플릿 기본 file_paths.xml 은
# 외부 저장소 루트 전체를 가리키므로 이 내용으로 다시 쓴다.)
FILE_PATHS_XML = """<?xml version="1.0" encoding="utf-8"?>
<!-- 1.1.36: FileProvider paths for AndroidBridge.saveFile/openFile on Android 9 and older.
     Only the app's own AIHub download folders are exposed (no shared-storage root). -->
<paths xmlns:android="http://schemas.android.com/apk/res/android">
    <external-files-path name="aihub_downloads" path="Download/AIHub/" />
    <files-path name="aihub_files" path="downloads/AIHub/" />
</paths>
"""

FILE_PROVIDER_BLOCK = """        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
"""


def log(message: str) -> None:
    print(f"[patch-main-activity] {message}")


def read_app_id(app_root: pathlib.Path) -> str | None:
    """app/capacitor.config.ts (또는 .json) 에서 appId 를 읽는다."""
    for name in ("capacitor.config.ts", "capacitor.config.json"):
        config = app_root / name
        if not config.is_file():
            continue
        text = config.read_text(encoding="utf-8")
        match = re.search(r"appId\s*:\s*['\"]([^'\"]+)['\"]", text)
        if match:
            return match.group(1).strip() or None
    return None


def read_app_version(app_root: pathlib.Path) -> tuple[str, int]:
    """app/package.json version → (versionName, versionCode). CI 버전 계산식과 같다:
    major*10000 + minor*100 + patch (1.1.36 → 10136)."""
    pkg = app_root / "package.json"
    version = "1.0.0"
    if pkg.is_file():
        try:
            version = str(json.loads(pkg.read_text(encoding="utf-8")).get("version", "")).strip() or version
        except Exception:  # noqa: BLE001 - 아래 형식 검사에서 걸린다
            pass
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)", version)
    if not match:
        raise ValueError(f"package.json version 형식이 올바르지 않습니다: {version!r}")
    major, minor, patch = (int(x) for x in match.groups())
    return version, major * 10000 + minor * 100 + patch


def read_admob_use_prod(app_root: pathlib.Path) -> bool:
    """광고 단위 모드 — prepare-build.py 가 www/index.html 에 써 둔 `ADMOB_USE_PROD` 를 읽는다.

    index.html 값이 없으면 prepare-build.py 와 같은 환경변수 규칙으로 판단한다:
    CI(GITHUB_ACTIONS=true) 는 운영 ID, 로컬 디버그 빌드는 테스트 ID.
    """
    index_html = app_root / "www" / "index.html"
    if index_html.is_file():
        text = index_html.read_text(encoding="utf-8")
        match = re.search(r"var\s+ADMOB_USE_PROD\s*=\s*(true|false);", text)
        if match:
            return match.group(1) == "true"
    env_use_prod = (os.environ.get("ADMOB_USE_PROD") or "").strip().lower()
    if env_use_prod in ("true", "1", "yes"):
        return True
    if env_use_prod in ("false", "0", "no"):
        return False
    env_app_id = (os.environ.get("ADMOB_APP_ID") or "").strip()
    if env_app_id:
        return env_app_id != TEST_ADMOB_APP_ID
    return (os.environ.get("GITHUB_ACTIONS") or "").strip().lower() == "true"


def ad_units_for_mode(use_prod: bool) -> tuple[str, str, str]:
    if use_prod:
        return ADMOB_PROD_BANNER_UNIT, ADMOB_PROD_REWARDED_UNIT, ADMOB_PROD_INTERSTITIAL_UNIT
    return ADMOB_TEST_BANNER_UNIT, ADMOB_TEST_REWARDED_UNIT, ADMOB_TEST_INTERSTITIAL_UNIT


def build_java(app_id: str, version: str, version_code: int, ad_units: tuple[str, str, str]) -> str:
    banner, rewarded, interstitial = ad_units
    return (
        JAVA_TEMPLATE.replace("__PACKAGE__", app_id)
        .replace("__MARKER__", MARKER)
        .replace("__APP_VERSION__", version)
        .replace("__APP_VERSION_CODE__", str(version_code))
        .replace("__BANNER_AD_UNIT__", banner)
        .replace("__REWARDED_AD_UNIT__", rewarded)
        .replace("__INTERSTITIAL_AD_UNIT__", interstitial)
    )


def patch_manifest_security(app_root: pathlib.Path) -> bool:
    """AndroidManifest 에 백업 차단·cleartext 차단 속성과 xml 리소스를 넣는다."""
    manifest = app_root / "android" / "app" / "src" / "main" / "AndroidManifest.xml"
    if not manifest.is_file():
        print(f"[patch-main-activity][실패] AndroidManifest.xml 이 없습니다: {manifest}", file=sys.stderr)
        return False
    text = manifest.read_text(encoding="utf-8")
    match = re.search(r"<application\b[^>]*>", text)
    if not match:
        print("[patch-main-activity][실패] <application> 태그를 찾지 못했습니다.", file=sys.stderr)
        return False
    tag = match.group(0)
    cleaned = tag
    for attr in ("android:allowBackup", "android:fullBackupContent", "android:dataExtractionRules", "android:usesCleartextTraffic"):
        cleaned = re.sub(r"\s+" + re.escape(attr) + r'="[^"]*"', "", cleaned)
    new_tag = cleaned[:-1].rstrip() + " " + " ".join(MANIFEST_SECURITY_ATTRS) + ">"
    if new_tag != tag:
        text = text[: match.start()] + new_tag + text[match.end():]
        manifest.write_text(text, encoding="utf-8")

    xml_dir = app_root / "android" / "app" / "src" / "main" / "res" / "xml"
    xml_dir.mkdir(parents=True, exist_ok=True)
    backup_rules = xml_dir / "backup_rules.xml"
    data_rules = xml_dir / "data_extraction_rules.xml"
    if not backup_rules.is_file() or backup_rules.read_text(encoding="utf-8") != BACKUP_RULES_XML:
        backup_rules.write_text(BACKUP_RULES_XML, encoding="utf-8")
    if not data_rules.is_file() or data_rules.read_text(encoding="utf-8") != DATA_EXTRACTION_RULES_XML:
        data_rules.write_text(DATA_EXTRACTION_RULES_XML, encoding="utf-8")

    written = manifest.read_text(encoding="utf-8")
    missing = [attr for attr in MANIFEST_SECURITY_ATTRS if attr not in written]
    if missing:
        print(f"[patch-main-activity][실패] 매니페스트에 보안 속성이 빠졌습니다: {missing}", file=sys.stderr)
        return False
    log("AndroidManifest 백업 차단(allowBackup=false)·cleartext 차단(https만) 적용")
    return True


def patch_file_provider(app_root: pathlib.Path) -> bool:
    """1.1.36 교차검토(F2): Android 9 이하 파일 열기를 FileProvider(content://)로.

    res/xml/file_paths.xml 을 앱 다운로드 폴더만 가리키도록 쓰고, 매니페스트에
    androidx.core.content.FileProvider(권한 ${applicationId}.fileprovider)가 없으면 넣는다.
    MainActivity 의 FileProvider.getUriForFile(pkg + ".fileprovider") 와 같은 권한을 쓴다.
    """
    manifest = app_root / "android" / "app" / "src" / "main" / "AndroidManifest.xml"
    if not manifest.is_file():
        print(f"[patch-main-activity][실패] AndroidManifest.xml 이 없습니다: {manifest}", file=sys.stderr)
        return False
    text = manifest.read_text(encoding="utf-8")
    changed = False
    if "androidx.core.content.FileProvider" not in text:
        end = text.find("</application>")
        if end < 0:
            print("[patch-main-activity][실패] 매니페스트에서 </application> 를 찾지 못했습니다.", file=sys.stderr)
            return False
        text = text[:end] + FILE_PROVIDER_BLOCK + text[end:]
        changed = True
        log("AndroidManifest 에 FileProvider(${applicationId}.fileprovider) 추가")
    block = re.search(
        r"<provider\b[^>]*androidx\.core\.content\.FileProvider[^>]*>.*?</provider>", text, re.S
    )
    if not block:
        print("[patch-main-activity][실패] FileProvider 선언을 매니페스트에서 찾지 못했습니다.", file=sys.stderr)
        return False
    fixed = block.group(0)
    fixed = re.sub(r'android:authorities="[^"]*"', 'android:authorities="${applicationId}.fileprovider"', fixed, count=1)
    fixed = re.sub(r'android:resource="@xml/[^"]*"', 'android:resource="@xml/file_paths"', fixed, count=1)
    if fixed != block.group(0):
        text = text[: block.start()] + fixed + text[block.end():]
        changed = True
    if changed:
        manifest.write_text(text, encoding="utf-8")

    xml_dir = app_root / "android" / "app" / "src" / "main" / "res" / "xml"
    xml_dir.mkdir(parents=True, exist_ok=True)
    paths = xml_dir / "file_paths.xml"
    if not paths.is_file() or paths.read_text(encoding="utf-8") != FILE_PATHS_XML:
        paths.write_text(FILE_PATHS_XML, encoding="utf-8")
        log("res/xml/file_paths.xml 을 앱 AIHub 다운로드 폴더 전용으로 설정")

    written = manifest.read_text(encoding="utf-8")
    if ("androidx.core.content.FileProvider" not in written
            or 'android:authorities="${applicationId}.fileprovider"' not in written
            or 'android:resource="@xml/file_paths"' not in written):
        print("[patch-main-activity][실패] FileProvider 선언이 매니페스트에 제대로 들어가지 않았습니다.", file=sys.stderr)
        return False
    return True


def patch_android_sdk(app_root: pathlib.Path) -> bool:
    """compileSdkVersion·targetSdkVersion 을 36 으로 맞춘다 (Android 15/16 요구)."""
    variables = app_root / "android" / "variables.gradle"
    if not variables.is_file():
        print(f"[patch-main-activity][실패] variables.gradle 이 없습니다: {variables}", file=sys.stderr)
        return False
    text = variables.read_text(encoding="utf-8")
    new_text, c1 = re.subn(r"(compileSdkVersion\s*=\s*)\d+", r"\g<1>" + str(TARGET_SDK), text)
    new_text, c2 = re.subn(r"(targetSdkVersion\s*=\s*)\d+", r"\g<1>" + str(TARGET_SDK), new_text)

    # 1.1.24: UMP 4.0.0 은 minSdk 23 이상이다. 템플릿의 22 를 23 으로 올린다(그보다 높으면 그대로).
    min_sdk_changed = [False]

    def _raise_min_sdk(match: re.Match[str]) -> str:
        if int(match.group(2)) < MIN_SDK_UMP:
            min_sdk_changed[0] = True
            return match.group(1) + str(MIN_SDK_UMP)
        return match.group(0)

    new_text = re.sub(r"(minSdkVersion\s*=\s*)(\d+)", _raise_min_sdk, new_text)
    if min_sdk_changed[0]:
        log(f"variables.gradle minSdkVersion → {MIN_SDK_UMP} (UMP 4.0.0 요구)")

    # Capacitor 템플릿이 rootProject.ext.* 변수 대신 직접 적은 경우(app/build.gradle)도 맞춘다.
    app_gradle = app_root / "android" / "app" / "build.gradle"
    if app_gradle.is_file():
        gtext = app_gradle.read_text(encoding="utf-8")
        gnew, g1 = re.subn(r"(compileSdk\s+)\d+", r"\g<1>" + str(TARGET_SDK), gtext)
        gnew, g2 = re.subn(r"(targetSdk\s+)\d+", r"\g<1>" + str(TARGET_SDK), gnew)
        gnew = re.sub(
            r"(minSdk\s+)(\d+)",
            lambda m: m.group(1) + str(max(int(m.group(2)), MIN_SDK_UMP)),
            gnew,
        )
        if gnew != gtext:
            app_gradle.write_text(gnew, encoding="utf-8")
            log(f"app/build.gradle SDK 직접 값 보정 (compileSdk {g1}, targetSdk {g2})")
    if c1 != 1 or c2 != 1:
        print(
            f"[patch-main-activity][실패] variables.gradle 에서 SDK 표기를 찾지 못했습니다 "
            f"(compileSdkVersion {c1}, targetSdkVersion {c2}): {variables}",
            file=sys.stderr,
        )
        return False
    if new_text != text:
        variables.write_text(new_text, encoding="utf-8")
    if f"compileSdkVersion = {TARGET_SDK}" not in new_text or f"targetSdkVersion = {TARGET_SDK}" not in new_text:
        print("[patch-main-activity][실패] variables.gradle SDK 36 반영 확인 실패", file=sys.stderr)
        return False
    min_match = re.search(r"minSdkVersion\s*=\s*(\d+)", new_text)
    if min_match and int(min_match.group(1)) < MIN_SDK_UMP:
        print("[patch-main-activity][실패] minSdkVersion 이 UMP 4.0.0 요구(23)보다 낮습니다.", file=sys.stderr)
        return False
    log(f"Android SDK compileSdk/targetSdk = {TARGET_SDK}, minSdkVersion >= {MIN_SDK_UMP} 적용")
    return True


DARK_THEME_ITEMS = (
    ("android:windowBackground", "#0b0e1a"),
    ("android:statusBarColor", "#0b0e1a"),
    ("android:navigationBarColor", "#0b0e1a"),
)


def patch_styles(app_root: pathlib.Path) -> bool:
    """styles.xml 의 AppTheme.NoActionBar 를 앱 다크 배경(#0b0e1a)으로 맞춘다 (1.1.10)."""
    styles = app_root / "android" / "app" / "src" / "main" / "res" / "values" / "styles.xml"
    if not styles.is_file():
        log("styles.xml 이 없어 테마 배경 패치는 건너뜀")
        return True
    text = styles.read_text(encoding="utf-8")
    block = re.search(r'(<style\s+name="AppTheme\.NoActionBar"[^>]*>)(.*?)(</style>)', text, re.S)
    if not block:
        log("styles.xml 에 AppTheme.NoActionBar 가 없어 테마 배경 패치는 건너뜀")
        return True
    inner = block.group(2)
    for name, value in DARK_THEME_ITEMS:
        item = f'<item name="{name}">{value}</item>'
        existing = re.compile(r'<item\s+name="' + re.escape(name) + r'">[^<]*</item>')
        if existing.search(inner):
            inner = existing.sub(item, inner, count=1)
        else:
            inner = inner.rstrip() + "\n        " + item + "\n    "
    new_text = text[: block.start()] + block.group(1) + inner + block.group(3) + text[block.end():]
    if new_text != text:
        styles.write_text(new_text, encoding="utf-8")
        log("styles.xml AppTheme.NoActionBar 배경·상태바·내비바 색을 #0b0e1a 로 맞춤")
    return True


UMP_MARKER = "// ==== AIHub UMP consent (auto-injected: app/scripts/patch_main_activity.py) ===="
UMP_DEPENDENCY = 'implementation "com.google.android.ump:user-messaging-platform:4.0.0"'
UMP_PROGUARD_RULE = "-keep class com.google.android.ump.** { *; }  // AIHub UMP consent"

# 1.1.36: MainActivity 가 Google Mobile Ads·Firebase Messaging 클래스를 직접 import 한다.
# 두 플러그인(@capacitor-community/admob · @capacitor/push-notifications)은 implementation
# 의존성이라 앱 모듈의 컴파일 클래스패스에 전이되지 않으므로 같은 버전을 여기에 적는다.
ADS_MARKER = "// ==== AIHub 1.1.36 native ads / FCM SDK (auto-injected: app/scripts/patch_main_activity.py) ===="
ADS_DEPENDENCIES = (
    ('com.google.android.gms:play-services-ads', 'implementation "com.google.android.gms:play-services-ads:23.0.0"'),
    ('com.google.firebase:firebase-messaging', 'implementation "com.google.firebase:firebase-messaging:23.3.1"'),
)


def patch_ump_dependency(app_root: pathlib.Path) -> bool:
    """1.1.24 UMP SDK + 1.1.36 play-services-ads·firebase-messaging 의존성을 app/build.gradle 에 넣는다."""
    gradle = app_root / "android" / "app" / "build.gradle"
    if not gradle.is_file():
        print(f"[patch-main-activity][실패] app/build.gradle 이 없습니다: {gradle}", file=sys.stderr)
        return False
    text = gradle.read_text(encoding="utf-8")
    if "com.google.android.ump:user-messaging-platform" not in text:
        match = re.search(r"dependencies\s*\{", text)
        if not match:
            print("[patch-main-activity][실패] app/build.gradle 에서 dependencies { 를 찾지 못했습니다.", file=sys.stderr)
            return False
        block = "\n    " + UMP_MARKER + "\n    " + UMP_DEPENDENCY
        text = text[: match.end()] + block + text[match.end():]
        gradle.write_text(text, encoding="utf-8")
        log("app/build.gradle 에 UMP user-messaging-platform:4.0.0 의존성 추가")
    written = gradle.read_text(encoding="utf-8")
    if UMP_DEPENDENCY not in written:
        print("[patch-main-activity][실패] UMP 의존성이 app/build.gradle 에 들어가지 않았습니다.", file=sys.stderr)
        return False

    missing_ads = [(name, line) for name, line in ADS_DEPENDENCIES if name not in written]
    if missing_ads:
        match = re.search(r"dependencies\s*\{", written)
        if not match:
            print("[patch-main-activity][실패] app/build.gradle 에서 dependencies { 를 찾지 못했습니다.", file=sys.stderr)
            return False
        block_lines = ["", "    " + ADS_MARKER] + ["    " + line for _, line in ADS_DEPENDENCIES]
        written = written[: match.end()] + "\n".join(block_lines) + written[match.end():]
        gradle.write_text(written, encoding="utf-8")
        log("app/build.gradle 에 play-services-ads:23.0.0 · firebase-messaging:23.3.1 의존성 추가")
        written = gradle.read_text(encoding="utf-8")
    still_missing = [name for name, _ in ADS_DEPENDENCIES if name not in written]
    if still_missing:
        print(f"[patch-main-activity][실패] 광고/FCM SDK 의존성이 app/build.gradle 에 없습니다: {still_missing}", file=sys.stderr)
        return False

    proguard = app_root / "android" / "app" / "proguard-rules.pro"
    if proguard.is_file():
        ptext = proguard.read_text(encoding="utf-8")
        if UMP_PROGUARD_RULE not in ptext:
            proguard.write_text(ptext.rstrip("\n") + "\n" + UMP_PROGUARD_RULE + "\n", encoding="utf-8")
            log("proguard-rules.pro 에 UMP keep 규칙 추가")
    return True


def patch_main_activity(app_root: pathlib.Path | None = None) -> int:
    """MainActivity·매니페스트·SDK·의존성을 패치한다. 성공하면 0."""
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

    try:
        version, version_code = read_app_version(app_root)
    except ValueError as exc:
        print(f"[patch-main-activity][실패] {exc}", file=sys.stderr)
        return 1

    admob_use_prod = read_admob_use_prod(app_root)
    ad_units = ad_units_for_mode(admob_use_prod)
    if not ad_units[0] or not ad_units[1]:
        print("[patch-main-activity][실패] 광고 단위 ID가 비어 있습니다.", file=sys.stderr)
        return 1
    log(
        f"앱 버전 {version} ({version_code}) · 광고 단위 "
        + ("운영(production)" if admob_use_prod else "Google 공식 테스트")
        + f" · 배너 {ad_units[0]} · 보상형 {ad_units[1]} · 전면 {ad_units[2] or '(미등록 → 비활성)'}"
    )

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

    desired = build_java(app_id, version, version_code, ad_units)
    if FORBIDDEN_KOREAN in desired or any(ord(ch) > 127 for ch in desired):
        print("[patch-main-activity][실패] 생성한 MainActivity.java 에 비ASCII 글자가 있습니다.", file=sys.stderr)
        return 1
    for forbidden in FORBIDDEN_JAVA_TOKENS:
        if forbidden in desired:
            print(f"[patch-main-activity][실패] 옛 셸 전용 브리지 토큰이 남았습니다: {forbidden}", file=sys.stderr)
            return 1

    current = target.read_text(encoding="utf-8") if target.is_file() else ""
    if current == desired:
        log(f"이미 적용됨: {target.relative_to(app_root)}")
    else:
        target.write_text(desired, encoding="utf-8")
        written = target.read_text(encoding="utf-8")
        missing = [token for token in REQUIRED_TOKENS if token not in written]
        if missing or f"package {app_id};" not in written:
            print(
                f"[patch-main-activity][실패] 패치 내용이 올바르게 들어가지 않았습니다 (빠진 항목: {missing})",
                file=sys.stderr,
            )
            return 1
        log(f"MainActivity 1.1.37 단일 웹 화면·AndroidBridge·방 전환/슬롯·종료 배너 패치 적용: {target.relative_to(app_root)} ({len(written)} bytes)")

    if not patch_manifest_security(app_root):
        return 1
    if not patch_file_provider(app_root):
        return 1
    if not patch_android_sdk(app_root):
        return 1
    if not patch_styles(app_root):
        return 1
    if not patch_ump_dependency(app_root):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(patch_main_activity())
