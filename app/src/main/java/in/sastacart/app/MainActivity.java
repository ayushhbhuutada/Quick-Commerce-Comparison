package in.sastacart.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * One screen: the app's own page (ui/) on top, and one browser view per store behind it.
 * Store views use the phone's own connection, sign-in and address, exactly like a browser tab.
 */
public class MainActivity extends Activity {
    private static final int ASK_LOCATION = 1;

    /** Store id -> { site the store runs on, its Android app }. */
    private static final Map<String, String[]> STORES = Map.of(
            "zepto", new String[]{"zepto.com", "com.zeptoconsumerapp"},
            "blinkit", new String[]{"blinkit.com", "com.grofers.customerapp"},
            "instamart", new String[]{"swiggy.com", "in.swiggy.android"},
            "amazon", new String[]{"amazon.in", "in.amazon.mShop.android.shopping"},
            "flipkart", new String[]{"flipkart.com", "com.flipkart.android"});

    private final Map<String, WebView> storeViews = new HashMap<>();
    /** Stores the current search is still reading. */
    private final Set<String> searching = new HashSet<>();
    private FrameLayout stack;
    private LinearLayout bar;
    private TextView barTitle;
    private WebView ui;
    private WebView front;
    private String hook;
    private String extract;
    private String geoOrigin;
    private GeolocationPermissions.Callback geoCallback;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        hook = asset("hook.js");
        extract = asset("extract.js");

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);
        bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setVisibility(View.GONE);
        int pad = Math.round(16 * getResources().getDisplayMetrics().density);
        barTitle = new TextView(this);
        barTitle.setPadding(pad, 0, pad, 0);
        barTitle.setTextColor(Color.rgb(24, 32, 27));
        barTitle.setSingleLine(true);
        Button done = new Button(this, null, android.R.attr.borderlessButtonStyle);
        done.setText(R.string.done);
        done.setTextColor(Color.rgb(11, 107, 67));
        done.setOnClickListener(v -> closeStore());
        bar.addView(barTitle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        bar.addView(done);
        stack = new FrameLayout(this);
        root.addView(bar);
        root.addView(stack, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(root);

        ui = new WebView(this);
        ui.getSettings().setJavaScriptEnabled(true);
        ui.getSettings().setDomStorageEnabled(true);
        ui.getSettings().setTextZoom(100);
        ui.addJavascriptInterface(new Bridge(), "Android");
        // The bridge must only ever be reachable from the app's own page.
        ui.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return true;
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                recreate();
                return true;
            }
        });
        stack.addView(ui);
        ui.loadUrl("file:///android_asset/ui/index.html");
    }

    /** Called from ui/app.js. Runs on a background thread, so everything hops to the main one. */
    private class Bridge {
        @JavascriptInterface
        public void load(String store, String url) {
            if (!belongs(store, url)) return;
            runOnUiThread(() -> {
                searching.add(store);
                WebView w = storeView(store);
                if (w.getUrl() == null) {
                    w.loadUrl(url);
                    return;
                }
                // Mark the old page so its prices can't be mistaken for the new search's.
                w.evaluateJavascript("window.__qcStale=true", x -> w.loadUrl(url));
            });
        }

        @JavascriptInterface
        public void read(String store, int token) {
            ask("__qcRead", store, token);
        }

        @JavascriptInterface
        public void report(String store, int token) {
            ask("__qcReport", store, token);
        }

        private void ask(String function, String store, int token) {
            if (!STORES.containsKey(store)) return;
            runOnUiThread(() -> {
                WebView w = storeViews.get(store);
                if (w == null) {
                    ui.evaluateJavascript("onRead(" + token + ",null)", null);
                    return;
                }
                w.evaluateJavascript(extract + ";JSON.stringify(window." + function + "('" + store + "'))",
                        // The result is already a quoted JavaScript string (or null).
                        json -> ui.evaluateJavascript("onRead(" + token + "," + json + ")", null));
            });
        }

        /** The search is done with this store: free its memory unless the person has it open. */
        @JavascriptInterface
        public void close(String store) {
            runOnUiThread(() -> {
                searching.remove(store);
                if (front == null || front != storeViews.get(store)) drop(store);
            });
        }

        @JavascriptInterface
        public void show(String store, String home) {
            if (!belongs(store, home)) return;
            runOnUiThread(() -> {
                WebView w = storeView(store);
                if (w.getUrl() == null) w.loadUrl(home);
                front = w;
                w.getSettings().setBlockNetworkImage(false);
                updateBar(w);
                bar.setVisibility(View.VISIBLE);
                ui.setVisibility(View.INVISIBLE);
                w.bringToFront();
                w.requestFocus();
            });
        }

        @JavascriptInterface
        public void share(String text) {
            runOnUiThread(() -> startActivity(Intent.createChooser(
                    new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null)));
        }

        @JavascriptInterface
        public void order(String store, String url) {
            if (!belongs(store, url)) return;
            runOnUiThread(() -> {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE);
                try {
                    startActivity(new Intent(i).setPackage(STORES.get(store)[1]));
                } catch (ActivityNotFoundException notInstalled) {
                    try {
                        startActivity(i);
                    } catch (ActivityNotFoundException noBrowser) {
                        storeView(store).loadUrl(url);
                        show(store, url);
                    }
                }
            });
        }
    }

    private static boolean belongs(String store, String url) {
        String[] s = STORES.get(store);
        if (s == null || url == null) return false;
        Uri u = Uri.parse(url);
        String host = u.getHost();
        return "https".equals(u.getScheme()) && host != null && (host.equals(s[0]) || host.endsWith("." + s[0]));
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView storeView(String store) {
        WebView existing = storeViews.get(store);
        if (existing != null) return existing;
        WebView w = new WebView(this);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setBlockNetworkImage(true); // only load pictures when the person opens the store
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptCookie(true);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            String site = STORES.get(store)[0];
            WebViewCompat.addDocumentStartJavaScript(w, hook, Set.of("https://" + site, "https://*." + site));
        }
        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                // Stay in the page: ignore "open in app" and Play Store redirects.
                return !"https".equals(r.getUrl().getScheme());
            }

            @Override
            public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                // Android reclaimed the page's memory: drop it, the next search opens it afresh.
                if (v == front) closeStore();
                drop(store);
                return true;
            }

            @Override
            public void doUpdateVisitedHistory(WebView v, String url, boolean reload) {
                if (v == front) updateBar(v);
            }
        });
        w.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                // Only when the person has this store open and asked it to find them.
                if (w != front || !belongs(store, origin)) {
                    cb.invoke(origin, false, false);
                } else if (hasLocation()) {
                    cb.invoke(origin, true, false);
                } else {
                    geoOrigin = origin;
                    geoCallback = cb;
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, ASK_LOCATION);
                }
            }
        });
        stack.addView(w, 0); // behind the app's page, but full size so the store page draws normally
        storeViews.put(store, w);
        return w;
    }

    private boolean hasLocation() {
        return checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == ASK_LOCATION && geoCallback != null) {
            geoCallback.invoke(geoOrigin, hasLocation(), false);
            geoCallback = null;
        }
    }

    private void updateBar(WebView w) {
        String host = w.getUrl() == null ? null : Uri.parse(w.getUrl()).getHost();
        barTitle.setText(host == null ? "" : host);
    }

    /** Sign-in and address live in cookies and site storage, so they survive this. */
    private void drop(String store) {
        WebView w = storeViews.remove(store);
        if (w == null) return;
        stack.removeView(w);
        w.destroy();
    }

    private void closeStore() {
        WebView closing = front;
        front = null;
        for (String store : new HashSet<>(storeViews.keySet())) {
            if (storeViews.get(store) != closing) continue;
            if (!searching.contains(store)) drop(store);
            ui.evaluateJavascript("onStoreClosed('" + store + "')", null);
        }
        bar.setVisibility(View.GONE);
        ui.setVisibility(View.VISIBLE);
        ui.bringToFront();
        ui.requestFocus();
        CookieManager.getInstance().flush();
    }

    @Override
    public void onBackPressed() {
        if (front != null) {
            if (front.canGoBack()) front.goBack(); else closeStore();
            return;
        }
        ui.evaluateJavascript("onBack()", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        for (WebView w : storeViews.values()) w.destroy();
        ui.destroy();
        super.onDestroy();
    }

    private String asset(String name) {
        try (InputStream in = getAssets().open(name)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalStateException("Missing app file " + name, e);
        }
    }
}
