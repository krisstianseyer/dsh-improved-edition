package com.krisstianseyer.dshclient;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.Menu;
import android.view.MenuItem;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.Toast;

/**
 * Single-activity thin client that renders a remote DeepSeek Harness server in a full-screen
 * WebView. The server address is remembered in SharedPreferences; when it is missing or cleared
 * the activity shows the address screen instead of the WebView.
 */
public final class MainActivity extends Activity {

    private static final String PREFS_NAME = "dsh_client";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String BLANK_PAGE = "about:blank";

    private SharedPreferences prefs;
    private EditText urlInput;
    private View addressPanel;
    private WebView webView;
    private String serverOrigin;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        addressPanel = findViewById(R.id.address_panel);
        urlInput = findViewById(R.id.server_url);
        Button connectButton = findViewById(R.id.connect);
        webView = findViewById(R.id.webview);

        configureWebView();
        connectButton.setOnClickListener(view -> connectFromInput());
        urlInput.setOnEditorActionListener((view, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE
                    || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                connectFromInput();
                return true;
            }
            return false;
        });

        String saved = prefs.getString(KEY_SERVER_URL, null);
        if (saved == null || saved.isEmpty()) {
            showAddressScreen();
            return;
        }
        if (savedInstanceState != null && webView.restoreState(savedInstanceState) != null) {
            serverOrigin = originOf(saved);
            showWebView();
        } else {
            loadServer(saved);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
                if (!scheme.equals("http") && !scheme.equals("https")) {
                    return openExternally(uri);
                }
                if (isSameOrigin(uri)) {
                    return false;
                }
                return openExternally(uri);
            }
        });
    }

    /** Saves the entered address when it is a valid http(s) URL and loads it. */
    private void connectFromInput() {
        String raw = urlInput.getText().toString().trim();
        String normalized = normalize(raw);
        if (normalized == null) {
            Toast.makeText(this, R.string.invalid_url, Toast.LENGTH_LONG).show();
            return;
        }
        prefs.edit().putString(KEY_SERVER_URL, normalized).apply();
        hideKeyboard();
        loadServer(normalized);
    }

    private void loadServer(String url) {
        serverOrigin = originOf(url);
        showWebView();
        webView.loadUrl(url);
    }

    private void showWebView() {
        addressPanel.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.requestFocus();
    }

    private void showAddressScreen() {
        String saved = prefs.getString(KEY_SERVER_URL, null);
        urlInput.setText(saved == null ? "" : saved);
        urlInput.setSelection(urlInput.getText().length());
        webView.stopLoading();
        webView.loadUrl(BLANK_PAGE);
        webView.clearHistory();
        webView.setVisibility(View.GONE);
        addressPanel.setVisibility(View.VISIBLE);
        urlInput.requestFocus();
    }

    /** Clears the saved address, browsing state and cookies, then returns to the address screen. */
    private void changeServer() {
        prefs.edit().remove(KEY_SERVER_URL).apply();
        CookieManager cookies = CookieManager.getInstance();
        cookies.removeAllCookies(null);
        cookies.flush();
        webView.clearCache(true);
        webView.clearHistory();
        webView.clearFormData();
        webView.loadUrl(BLANK_PAGE);
        serverOrigin = null;
        showAddressScreen();
        Toast.makeText(this, R.string.server_cleared, Toast.LENGTH_SHORT).show();
    }

    /**
     * Returns a canonical http(s) URL for the entered text, or null when the text is not a
     * usable server address.
     */
    private static String normalize(String raw) {
        if (raw == null) {
            return null;
        }
        String candidate = raw.trim();
        if (candidate.isEmpty()) {
            return null;
        }
        String lower = candidate.toLowerCase();
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
            return null;
        }
        Uri uri = Uri.parse(candidate);
        String host = uri.getHost();
        if (host == null || host.isEmpty()) {
            return null;
        }
        return candidate;
    }

    private static String originOf(String url) {
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        int port = uri.getPort();
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        return scheme + "://" + host + ":" + (port == -1 ? defaultPort(scheme) : port);
    }

    private static int defaultPort(String scheme) {
        if (scheme.equals("https")) {
            return 443;
        }
        return 80;
    }

    private boolean isSameOrigin(Uri uri) {
        if (serverOrigin == null) {
            return false;
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        int port = uri.getPort();
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        return originOf(scheme + "://" + host + ":" + (port == -1 ? defaultPort(scheme) : port))
                .equals(serverOrigin);
    }

    /** Opens a link in the system browser; returns true so the WebView leaves it untouched. */
    private boolean openExternally(Uri uri) {
        if (!"http".equalsIgnoreCase(uri.getScheme()) && !"https".equalsIgnoreCase(uri.getScheme())) {
            return false;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException ignored) {
            Toast.makeText(this, R.string.no_browser, Toast.LENGTH_SHORT).show();
        }
        return true;
    }

    private void hideKeyboard() {
        InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (manager != null) {
            manager.hideSoftInputFromWindow(urlInput.getWindowToken(), 0);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (addressPanel.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        getMenuInflater().inflate(R.menu.main, menu);
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        if (item.getItemId() == R.id.action_change_server) {
            changeServer();
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.stopLoading();
            webView.setWebViewClient(null);
            ViewParent parent = webView.getParent();
            if (parent instanceof ViewGroup) {
                ((ViewGroup) parent).removeView(webView);
            }
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
