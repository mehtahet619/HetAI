package com.girgit.ai;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.IOException;
import java.util.Collections;
import org.json.JSONObject;

public final class MainActivity extends Activity implements MicrophoneService.Listener {
    private static final String APP_ORIGIN = "https://appassets.androidplatform.net";
    private static final int AUDIO_PERMISSION = 10;
    private WebView web;
    private volatile boolean protectedWindow;
    private boolean requesting;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        applyPrivacy();
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xff090b0f);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        web = new WebView(this);
        web.setBackgroundColor(0xff090b0f);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        web.setWebViewClient(new LocalAssets());
        web.addJavascriptInterface(new MobileBridge(), "HetAIAndroid");
        root.addView(web);
        setContentView(root);
        web.loadUrl(APP_ORIGIN + "/index.html");
    }

    // The bridge is available only to packaged UI code. HTTPS and WSS are
    // permitted for data, never for navigation, external scripts or frames.
    private final class LocalAssets extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!"https".equals(url.getScheme()) || !"appassets.androidplatform.net".equals(url.getAuthority())) {
                if (!request.isForMainFrame() && "https".equals(url.getScheme())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", null);
            }
            String path = url.getPath();
            if (path != null && (path.equals("/index.html") || path.matches("/assets/[a-zA-Z0-9._-]+\\.(js|css)"))) {
                String type = path.endsWith(".js") ? "text/javascript" :
                        path.endsWith(".css") ? "text/css" : "text/html";
                try {
                    return new WebResourceResponse(type, "UTF-8", 200, "OK",
                            Collections.singletonMap("Content-Security-Policy",
                                "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
                                "connect-src https: wss:; base-uri 'none'; form-action 'none'; frame-src 'none'"),
                            getAssets().open(path.substring(1)));
                } catch (IOException ignored) {}
            }
            return new WebResourceResponse("text/plain", "UTF-8", null);
        }
    }

    private void applyPrivacy() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        int flag = WindowManager.LayoutParams.FLAG_SECURE;
        protectedWindow = (getWindow().getAttributes().flags & flag) != 0;
    }

    private void emit(String name, String value) {
        if (web != null) web.evaluateJavascript("window.dispatchEvent(new CustomEvent('hetai-" + name
                + "',{detail:" + JSONObject.quote(value) + "}))", null);
    }

    private final class MobileBridge {
        @JavascriptInterface public boolean privacyEnabled() { return protectedWindow; }
        @JavascriptInterface public void startMicrophone() {
            runOnUiThread(() -> {
                if (web == null || requesting) return;
                requesting = true;
                boolean needsAudio = checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                        != PackageManager.PERMISSION_GRANTED;
                boolean needsNotifications = Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED;
                if (needsAudio || needsNotifications) {
                    if (needsAudio && needsNotifications) {
                        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO,
                                Manifest.permission.POST_NOTIFICATIONS}, AUDIO_PERMISSION);
                    } else {
                        requestPermissions(new String[]{needsAudio ? Manifest.permission.RECORD_AUDIO
                                : Manifest.permission.POST_NOTIFICATIONS}, AUDIO_PERMISSION);
                    }
                } else MicrophoneService.start(MainActivity.this, MainActivity.this);
            });
        }
        @JavascriptInterface public void stopMicrophone() {
            runOnUiThread(() -> {
                requesting = false;
                MicrophoneService.stop(MainActivity.this);
            });
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != AUDIO_PERMISSION || !requesting) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            MicrophoneService.start(this, this);
        } else onStopped("Android requires microphone permission to listen.");
    }

    @Override public void onStarted() { requesting = false; emit("started", ""); }
    @Override public void onAudio(String pcm) { emit("audio", pcm); }
    @Override public void onStopped(String reason) { requesting = false; emit("stopped", reason); }

    @Override protected void onDestroy() {
        MicrophoneService.stop(this);
        web.removeJavascriptInterface("HetAIAndroid");
        ((FrameLayout)web.getParent()).removeView(web);
        web.destroy();
        web = null;
        super.onDestroy();
    }
}
