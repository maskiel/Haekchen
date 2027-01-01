package de.haekchen.app;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private volatile String sharedText;
    private volatile String openTarget;
    private ActivityResultLauncher<String> askPermission;

    /** In JavaScript als window.HaekchenNative erreichbar. */
    private class Native {
        @JavascriptInterface
        public String takeSharedText() {
            String text = sharedText;
            sharedText = null;
            return text;
        }

        @JavascriptInterface
        public String takeOpenTarget() {
            String target = openTarget;
            openTarget = null;
            return target;
        }

        @JavascriptInterface
        public void enablePush(String server, String token, String config) {
            Push.enable(getApplicationContext(), server, token, config);
            if (Build.VERSION.SDK_INT >= 33 && !Push.allowed(MainActivity.this)) {
                runOnUiThread(() -> askPermission.launch(Manifest.permission.POST_NOTIFICATIONS));
            }
        }

        @JavascriptInterface
        public void disablePush() {
            Push.disable(getApplicationContext());
            emit("haekchen-push");
        }

        @JavascriptInterface
        public String pushStatus() {
            return Push.status(getApplicationContext());
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Nach einem Neuaufbau der Activity nicht denselben Inhalt noch einmal anbieten.
        if (savedInstanceState == null) readIntent(getIntent());
        askPermission = registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
            if (granted) Push.register(getApplicationContext());
            emit("haekchen-push");
        });
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        WebView web = getBridge().getWebView();
        web.addJavascriptInterface(new Native(), "HaekchenNative");
        web.reload(); // Die Schnittstelle ist erst ab dem nächsten Laden sichtbar.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                web.evaluateJavascript("!!globalThis.haekchenBack?.()", handled -> {
                    if (!"true".equals(handled)) moveTaskToBack(true);
                });
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        Push.visible = true;
        Push.listener = () -> emit("haekchen-push");
        // Nach Rückkehr aus den Android-Einstellungen oder einem Fehlversuch erneut anmelden.
        if (Push.prefs(this).contains("token") && !"ok".equals(Push.status(this))) Push.register(getApplicationContext());
        emit("haekchen-push");
    }

    @Override
    public void onPause() {
        Push.visible = false;
        Push.listener = null;
        super.onPause();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String event = readIntent(intent);
        if (event != null) emit(event);
    }

    private void emit(String event) {
        runOnUiThread(() -> {
            if (getBridge() != null) getBridge().getWebView().evaluateJavascript("dispatchEvent(new Event('" + event + "'))", null);
        });
    }

    private String readIntent(Intent intent) {
        if (intent == null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null;
        String target = intent.getStringExtra("target");
        if (target != null && target.matches("[\\w-]+(/[\\w-]+)?")) {
            openTarget = target;
            return "haekchen-open";
        }
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (text == null) return null;
        sharedText = subject != null && !text.contains(subject) ? subject + " " + text : text;
        return "haekchen-share";
    }
}
