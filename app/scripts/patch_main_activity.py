#!/usr/bin/env python3
"""AI허브 안드로이드 네이티브 패치 — `npx cap add android` 뒤에 실행한다.

CI 는 매번 `npx cap add android` 로 android/ 를 새 템플릿으로 만들기 때문에 손으로 고친
파일이 남지 않는다. 그래서 이 스크립트가 빌드 때마다 아래를 다시 쓴다.
(워크플로에서 `npx cap add android`·`cap sync` 뒤에 도는
`scripts/configure-signing.py` 가 이 스크립트를 먼저 호출한다.)

1) MainActivity (1.1.4·1.1.5·1.1.7·1.1.9·1.1.10)
   * 뒤로가기: WebView 히스토리를 먼저 되돌리고, 더 없으면(첫 화면 = 방 목록)
     "종료하시겠습니까?" AlertDialog 로 확인한다.
   * 배너 여백(1.1.7): 상단 AdMob 배너 컨테이너의 실제 아래 끝만큼 BridgeWebView 의
     topMargin 을 내려 방 화면 상단 버튼 줄을 가리지 않게 한다.
   * 상태바·내비바 인셋(1.1.10): targetSdk 36 은 Android 15/16 에서 edge-to-edge 를 강제해
     WebView 가 상태바·내비게이션 바 밑까지 그려진다. ViewCompat.setOnApplyWindowInsetsListener 로
     systemBars() | displayCutout() / ime() 인셋을 받아 BridgeWebView 의 topMargin 을
     Math.max(statusBarTopPx, bannerBottomPx) 로, bottomMargin 을 Math.max(navBarBottomPx, imeBottomPx) 로,
     좌우 여백을 displayCutout 좌우 인셋으로 맞춘다(배너가 숨겨진 방 화면에서도 상단 버튼 줄이
     상태바 아래에서 시작). 상단 배너 자체도 상태바 아래로 내리고(status bar 만큼 topMargin),
     루트 배경을 앱 다크 배경(#0b0e1a)으로 칠하고 WindowCompat 로 밝은 상태바/내비바 아이콘을
     강제한다(DayNight 테마의 밝은 모드에서 어두운 아이콘이 어두운 배경에 묻히지 않게).
   * styles.xml(1.1.10): AppTheme.NoActionBar 에 android:windowBackground·statusBarColor·
     navigationBarColor 를 #0b0e1a 로 넣는다.
   * 내비게이션 가드(1.1.9): `allowNavigation: ['*']` 를 없앴다. WebView 안에서 허용하는
     출처는 **앱 셸(https://localhost)** 과 **사용자가 저장한 방 출처(https)** 뿐이다.
     그 외 링크(임의의 외부 사이트·http)는 WebView 에서 열지 않고 시스템 브라우저(Intent)로
     보낸다 → 외부 사이트에 Capacitor 브리지/앱 권한이 노출되지 않는다.
     앱 셸은 `window.AIHubNative.setRoomOrigins(json)` 로 저장된 방 출처 목록을 넘기고,
     네이티브는 "현재 페이지가 앱 셸일 때만" 그 목록을 받아들인다.

2) AndroidManifest 백업 차단(1.1.9)
   * `android:allowBackup="false"`, `android:fullBackupContent="@xml/backup_rules"`,
     `android:dataExtractionRules="@xml/data_extraction_rules"`,
     `android:usesCleartextTraffic="false"` 를 넣고 두 xml 을 만든다.
     로컬 모드 API 키(localStorage)가 클라우드 백업으로 새지 않게 하고, http cleartext 도 막는다.

3) targetSdk/compileSdk 36 (1.1.9) · minSdk 23 (1.1.24)
   * `android/variables.gradle` 의 compileSdkVersion·targetSdkVersion 을 36 으로 바꾼다.
   * 1.1.24: `user-messaging-platform:4.0.0` 이 minSdk 23 이상을 요구해 템플릿 기본
     minSdkVersion 22 를 23 으로 올린다(그보다 높으면 그대로 둠).

4) styles.xml 테마 배경 (1.1.10)
   * `android/app/src/main/res/values/styles.xml` 의 `AppTheme.NoActionBar` 에
     `android:windowBackground`·`android:statusBarColor`·`android:navigationBarColor` 를
     `#0b0e1a` 로 넣는다(DayNight 테마의 밝은 모드 흰 창 배경 방지).

5) Google UMP 동의 (1.1.24)
   * `android/app/build.gradle` 에 `implementation "com.google.android.ump:user-messaging-platform:4.0.0"`
     를 넣고 `proguard-rules.pro` 에 keep 규칙을 추가한다(이미 있으면 건너뜀).
   * MainActivity 에 UMP 브리지(`window.AIHubConsent`)를 넣는다:
     `requestConsent()` → `UserMessagingPlatform` 동의 정보 갱신 + `loadAndShowConsentFormIfRequired`
     (동의가 필요한 EEA·영국·스위스에서만 양식 표시), `getConsentState()` →
     `{finished, canRequestAds, privacyOptionsRequired, privacyFormRunning, privacyFormDoneCount}`,
     `showPrivacyOptions()` → `UserMessagingPlatform.showPrivacyOptionsForm`.
     앱 셸 페이지에서만 동작하고, 광고 초기화·요청은 JS 가 canRequestAds === true 일 때만 한다.
     (UMP 애드몹 플러그인 6.x 에는 canRequestAds·privacyOptionsRequired·showPrivacyOptionsForm 이
     없어서 네이티브로 직접 연결한다. Java 소스는 익명 클래스만 쓴다.)

6) 파일 저장·열기 브리지 (1.1.28)
   * 앱 내 채팅(셸 출처 https://localhost)이 방 파일을 X-Room-Session 헤더로 fetch → blob 받은 뒤
     base64 로 넘기면, `window.AIHubNative.saveFile(base64, filename, mime)` 이 기기에 저장한다.
     Android 10(API 29)+ 는 `MediaStore.Downloads` 로 `Download/AIHub/<파일명>` 에 저장(권한 없음,
     `IS_PENDING` 사용), Android 9 이하는 앱 전용 외부 Downloads 폴더에 저장한다.
   * `window.AIHubNative.openFile(uri, mime)` 은 저장된 파일을 `ACTION_VIEW` +
     `FLAG_GRANT_READ_URI_PERMISSION` 으로 연다(미리보기를 지원하지 않는 HTML·PDF 등을 바로 열기).
   * 두 메서드 모두 앱 셸 페이지(webView URL = shellOrigin)에서만 동작한다.

동작:
  * `android/` 가 없으면 1 로 끝나 빌드를 멈춘다.
  * 여러 번 실행해도 같은 결과다(이미 같으면 다시 쓰지 않는다).
"""

import pathlib
import re
import sys

MARKER = "// ==== AI Hub back/exit patch (auto-injected: app/scripts/patch_main_activity.py) ===="
DEFAULT_APP_ID = "com.jdene.aiconnectionhub"
TARGET_SDK = 36
# 1.1.24: com.google.android.ump:user-messaging-platform:4.0.0 은 minSdk 23 이상이 필요하다
# (Capacitor 6 템플릿 기본값은 22). 23 보다 낮을 때만 올린다.
MIN_SDK_UMP = 23

# Java 소스는 ASCII 로만 둔다(빌드 러너 로캘과 무관하게 javac 인코딩 문제를 없애기 위해).
# 한국어 문구는 \\uXXXX 유니코드 이스케이프로 넣는다 — javac 가 토큰화 전에 풀어 준다.
JAVA_TEMPLATE = """package __PACKAGE__;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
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
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.RequiresApi;
import androidx.appcompat.app.AlertDialog;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import androidx.core.graphics.Insets;
import androidx.core.view.OnApplyWindowInsetsListener;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.google.android.ump.ConsentForm;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.FormError;
import com.google.android.ump.UserMessagingPlatform;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import org.json.JSONArray;
import org.json.JSONObject;

__MARKER__
// The room (https://<room>.workers.dev) is opened as an external URL inside the WebView,
// where Capacitor JS plugins are not available. Handle the Android back gesture/button here
// in native code: go back in the WebView history first (for example the room's image viewer
// uses history.pushState), and when there is nothing left to go back to (the app's first
// screen = room list) ask the user before closing the app instead of finishing straight away.
//
// 1.1.9: allowNavigation wildcard removed. Only the app shell (local origin) and the room
// origins the user saved (https, sent by the shell through window.AIHubNative) load inside
// the WebView. Every other link opens in the system browser (Intent), so arbitrary web
// sites never run next to the Capacitor bridge.
public class MainActivity extends BridgeActivity {

    // "Exit the app?", "Exit", "Cancel" in Korean. Unicode-escaped to keep this file ASCII.
    private static final String MSG_KO = "\\uc885\\ub8cc\\ud558\\uc2dc\\uaca0\\uc2b5\\ub2c8\\uae4c?";
    private static final String YES_KO = "\\uc885\\ub8cc";
    private static final String NO_KO = "\\ucde8\\uc18c";
    private static final String MSG_EN = "Exit the app?";
    private static final String YES_EN = "Exit";
    private static final String NO_EN = "Cancel";

    // 1.1.10: same dark navy as the web shell/room pages (index.html --bg #0b0e1a and
    // capacitor.config.ts backgroundColor). Painted behind the transparent system bars.
    private static final int APP_BG_COLOR = 0xFF0B0E1A;

    private AlertDialog exitDialog;
    private final Set<String> allowedRoomOrigins = Collections.synchronizedSet(new HashSet<String>());
    private String shellOrigin = "";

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

        configureEdgeToEdgeBackground();
        installNavigationGuard();
        installBannerOffset();
    }

    // ------------------------------------------------------------------
    // 1.1.10 edge-to-edge: paint the window/root with the app's dark navy and force light
    // status bar / navigation bar icons. The AppCompat DayNight theme resolves to Light in
    // day mode, which would draw dark icons on the dark transparent bar background.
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
    // 1.1.9 navigation guard: shell + saved room origins only in the WebView.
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
        webView.addJavascriptInterface(new RoomOriginsInterface(webView), "AIHubNative");
        webView.addJavascriptInterface(new ConsentInterface(webView), "AIHubConsent");
        BridgeWebViewClient existing = bridge.getWebViewClient();
        if (existing != null) {
            webView.setWebViewClient(new AllowedNavigationClient(existing, this));
        }
    }

    // ------------------------------------------------------------------
    // 1.1.24 UMP consent: refresh consent info at start and show Google's official form only
    // where consent is required (EEA / UK / Switzerland). Korea / US etc. finish right away with
    // canRequestAds() = true and no form. The shell asks for this state through the AIHubConsent
    // bridge before it initializes AdMob or requests any ad.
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

    // Only the app shell page may drive consent / privacy options; room pages loaded in the same
    // WebView are ignored. Called on the UI thread.
    private boolean isShellPage(WebView webView) {
        if (webView == null || shellOrigin.isEmpty()) {
            return false;
        }
        String current = webView.getUrl();
        return current != null && shellOrigin.equals(originOf(Uri.parse(current)));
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
        if ((scheme.equals("https") || scheme.equals("http")) && isAllowedRoomOrigin(origin)) {
            return false;
        }
        openExternally(uri);
        return true;
    }

    private boolean isAllowedRoomOrigin(String origin) {
        if (origin == null || origin.isEmpty()) {
            return false;
        }
        synchronized (allowedRoomOrigins) {
            return allowedRoomOrigins.contains(origin);
        }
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

    private static String normalizeRoomOrigin(String raw) {
        if (raw == null) {
            return null;
        }
        String value = raw.trim();
        if (value.isEmpty()) {
            return null;
        }
        Uri uri = Uri.parse(value);
        if (uri == null || uri.getScheme() == null || uri.getHost() == null) {
            return null;
        }
        if (!uri.getScheme().toLowerCase(Locale.ROOT).equals("https")) {
            return null;
        }
        return originOf(uri);
    }

    // Only the app shell (local origin) may change the room allowlist; a room page that
    // calls window.AIHubNative.setRoomOrigins is ignored because its URL is not the shell.
    public final class RoomOriginsInterface {
        private final WebView webView;

        RoomOriginsInterface(WebView webView) {
            this.webView = webView;
        }

        @JavascriptInterface
        public void setRoomOrigins(final String json) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    String current = webView.getUrl();
                    if (current == null || shellOrigin.isEmpty()) {
                        return;
                    }
                    if (!shellOrigin.equals(originOf(Uri.parse(current)))) {
                        return;
                    }
                    ArrayList<String> next = new ArrayList<String>();
                    try {
                        JSONArray arr = new JSONArray(json == null ? "[]" : json);
                        for (int i = 0; i < arr.length() && i < 50; i++) {
                            String origin = normalizeRoomOrigin(arr.optString(i, ""));
                            if (origin != null && !next.contains(origin)) {
                                next.add(origin);
                            }
                        }
                    } catch (Exception e) {
                        return;
                    }
                    synchronized (allowedRoomOrigins) {
                        allowedRoomOrigins.clear();
                        allowedRoomOrigins.addAll(next);
                    }
                }
            });
        }

        // ---- 1.1.28: file save/open bridge for the in-app room (AIHubNative.saveFile/openFile) ----
        // The shell page fetches a room file with the X-Room-Session header and hands the bytes
        // here as base64. Android 10+ writes to Download/AIHub via MediaStore (no storage
        // permission); older versions fall back to the app's own external Downloads folder.
        private boolean isShellPageBlocking(final WebView target) {
            if (target == null) {
                return false;
            }
            if (Looper.myLooper() == Looper.getMainLooper()) {
                return isShellPage(target);
            }
            final boolean[] result = new boolean[] { false };
            final CountDownLatch latch = new CountDownLatch(1);
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    try {
                        result[0] = isShellPage(target);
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

        @JavascriptInterface
        public String saveFile(final String base64, final String filename, final String mimeType) {
            if (!isShellPageBlocking(webView)) {
                return jsonError("not shell");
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
                    return DownloadsSaver.save(MainActivity.this, bytes, name, mime);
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
                JSONObject out = new JSONObject();
                out.put("ok", true);
                out.put("path", dest.getAbsolutePath());
                out.put("uri", Uri.fromFile(dest).toString());
                out.put("api", Build.VERSION.SDK_INT);
                return out.toString();
            } catch (Exception e) {
                return jsonError(String.valueOf(e.getMessage()));
            }
        }

        @JavascriptInterface
        public String openFile(final String uriString, final String mimeType) {
            if (!isShellPageBlocking(webView)) {
                return jsonError("not shell");
            }
            try {
                if (uriString == null || uriString.isEmpty()) {
                    return jsonError("empty");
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
                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                resolver.update(item, done, null, null);
                out.put("ok", true);
                out.put("path", Environment.DIRECTORY_DOWNLOADS + "/AIHub/" + name);
                out.put("uri", item.toString());
                out.put("api", Build.VERSION.SDK_INT);
                return out.toString();
            } catch (Exception e) {
                return jsonError(String.valueOf(e.getMessage()));
            }
        }
    }

    // JS bridge for UMP consent (1.1.24). requestConsent / showPrivacyOptions check the page
    // origin on the UI thread; getConsentState is a read-only snapshot for the shell.
    public final class ConsentInterface {
        private final WebView webView;

        ConsentInterface(WebView webView) {
            this.webView = webView;
        }

        @JavascriptInterface
        public void requestConsent() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (!isShellPage(webView)) {
                        return;
                    }
                    startConsentFlow();
                }
            });
        }

        @JavascriptInterface
        public void showPrivacyOptions() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (!isShellPage(webView)) {
                        return;
                    }
                    showPrivacyOptionsForm();
                }
            });
        }

        @JavascriptInterface
        public String getConsentState() {
            return consentStateJson();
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
            delegate.onPageStarted(view, url, favicon);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            delegate.onPageFinished(view, url);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            delegate.onReceivedError(view, request, error);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
            delegate.onReceivedHttpError(view, request, errorResponse);
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            return delegate.onRenderProcessGone(view, detail);
        }
    }

    // 1.1.7: the AdMob TOP_CENTER banner is a native overlay inside the same
    // CoordinatorLayout that holds the BridgeWebView. The room page is an external URL
    // (Capacitor JS plugins are not available there), so HTML cannot reserve space for
    // the banner. Watch that layout instead and push the whole WebView down by the
    // banner container's bottom edge; reset the margin to 0 when the banner is hidden,
    // removed or has zero height.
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

        // The AdMob plugin adds/removes its banner container on this parent. Calling
        // CoordinatorLayout.setOnHierarchyChangeListener keeps its own internal listener
        // and stores this one alongside it, so behavior changes keep working.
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
    // so the room header (banner hidden) and the shell both clear the status bar / cutout,
    // and bottomMargin clears the navigation bar and the keyboard; left/right margins clear
    // the display cutout in landscape.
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
            // Only a banner placed at the top of the shell. The AdMob plugin sets
            // CoordinatorLayout.LayoutParams.gravity = Gravity.TOP for TOP_CENTER; skip
            // bottom/center overlays (and full-screen children).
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
    "installBannerOffset",
    "updateBannerOffset",
    "applyWebViewInsets",
    "setOnHierarchyChangeListener",
    "OnGlobalLayoutListener",
    "CoordinatorLayout.LayoutParams",
    "topMargin",
    "bottomMargin",
    # 1.1.10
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
    # 1.1.9
    "installNavigationGuard",
    "AIHubNative",
    "setRoomOrigins",
    "shouldOverrideUrlLoading",
    "openExternally",
    "allowedRoomOrigins",
    # 1.1.24 UMP consent
    "AIHubConsent",
    "requestConsent",
    "showPrivacyOptions",
    "getConsentState",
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
    # 1.1.28 file save/open bridge (AIHubNative)
    "saveFile",
    "openFile",
    "DownloadsSaver",
    "MediaStore.Downloads",
    "IS_PENDING",
    "FLAG_GRANT_READ_URI_PERMISSION",
    "Base64.decode",
    "isShellPageBlocking",
    "RequiresApi(29)",
    "sanitizeFileName",
    "sanitizeMime",
    "jsonError",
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


def build_java(app_id: str) -> str:
    return JAVA_TEMPLATE.replace("__PACKAGE__", app_id).replace("__MARKER__", MARKER)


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
    """styles.xml 의 AppTheme.NoActionBar 를 앱 다크 배경(#0b0e1a)으로 맞춘다 (1.1.10).

    Capacitor 템플릿의 AppTheme.NoActionBar 는 Theme.AppCompat.DayNight.NoActionBar 라
    밝은 모드에서 창 배경이 흰색이다. edge-to-edge 에서 상태바·내비바 뒤로 창 배경이
    비치므로 앱·방 페이지와 같은 #0b0e1a 로 맞춘다. styles.xml 이나 해당 style 이 없으면
    건너뛴다(배경색은 MainActivity 가 decor 배경으로도 칠하므로 실패로 보지 않는다).
    """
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


def patch_ump_dependency(app_root: pathlib.Path) -> bool:
    """1.1.24: UMP SDK(user-messaging-platform:4.0.0)를 app/build.gradle 의존성에 넣는다.

    @capacitor-community/admob 6.x 에는 canRequestAds·privacyOptionsRequired·
    showPrivacyOptionsForm API 가 없어 MainActivity 에서 UMP 를 직접 호출한다. AdMob 플러그인의
    play-services-ads-lite 가 가져오는 UMP 3.0.0보다 높은 4.0.0이 선택되며, 4.0.0 에는 플러그
    인이 쓰는 예전 API(getConsentStatus·isConsentFormAvailable·loadConsentForm)도 남아 있다.
    """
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

    proguard = app_root / "android" / "app" / "proguard-rules.pro"
    if proguard.is_file():
        ptext = proguard.read_text(encoding="utf-8")
        if UMP_PROGUARD_RULE not in ptext:
            proguard.write_text(ptext.rstrip("\n") + "\n" + UMP_PROGUARD_RULE + "\n", encoding="utf-8")
            log("proguard-rules.pro 에 UMP keep 규칙 추가")
    return True


def patch_main_activity(app_root: pathlib.Path | None = None) -> int:
    """MainActivity·매니페스트·SDK·UMP 를 패치한다. 성공하면 0."""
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
        log(f"MainActivity 뒤로가기·종료확인·내비게이션 가드·인셋·UMP 동의 패치 적용: {target.relative_to(app_root)} ({len(written)} bytes)")

    if not patch_manifest_security(app_root):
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
