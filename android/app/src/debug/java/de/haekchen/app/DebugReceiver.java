package de.haekchen.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Nur im Debug-Build: spielt Registrierung und Wecksignal ohne Google nach (adb shell am broadcast). */
public class DebugReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Context c = context.getApplicationContext();
        String fid = intent.getStringExtra("fid");
        PendingResult result = goAsync();
        new Thread(() -> {
            if (fid != null) Push.sendRegistration(c, fid);
            else Push.fetchAndShow(c);
            result.finish();
        }).start();
    }
}
