package de.haekchen.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Benachrichtigungen. Google liefert nur ein leeres Wecksignal, die Texte kommen
 * direkt vom eigenen Server. Funktioniert deshalb auch ohne laufende Oberfläche.
 */
final class Push {

    static final String CHANNEL = "aenderungen";
    private static final String TAG = "HaekchenPush";
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor();

    /** Ist die App gerade sichtbar? Dann aktualisiert sich die Liste ohnehin von selbst. */
    static volatile boolean visible;
    /** Wird aufgerufen, wenn sich der Status ändert. */
    static volatile Runnable listener;

    private Push() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("push", Context.MODE_PRIVATE);
    }

    static boolean allowed(Context c) {
        boolean granted = Build.VERSION.SDK_INT < 33
            || ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        return granted && NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    static String status(Context c) {
        SharedPreferences p = prefs(c);
        if (!p.contains("token")) return "off";
        if (!allowed(c)) return "denied";
        return p.getString("status", "pending");
    }

    private static void setStatus(Context c, String status) {
        prefs(c).edit().putString("status", status).apply();
        Runnable l = listener;
        if (l != null) l.run();
    }

    static void createChannel(Context c) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Änderungen in geteilten Listen", NotificationManager.IMPORTANCE_DEFAULT);
        c.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    static void enable(Context c, String server, String token, String config) {
        SharedPreferences p = prefs(c);
        SharedPreferences.Editor e = p.edit();
        // Andere Anmeldung: Zähler zurücksetzen, er gehört zum vorigen Konto oder Server.
        if (!token.equals(p.getString("token", null)) || !server.equals(p.getString("server", null))) e.remove("last");
        e.putString("server", server).putString("token", token).putString("config", config).putString("status", "pending").commit();
        register(c);
    }

    static void disable(Context c) {
        SharedPreferences p = prefs(c);
        String server = p.getString("server", null), token = p.getString("token", null);
        p.edit().clear().commit();
        NotificationManagerCompat.from(c).cancelAll();
        if (server == null || token == null) return;
        WORKER.execute(() -> {
            try {
                request(server, token, "DELETE", "/api/push", null);
            } catch (IOException | JSONException x) {
                Log.i(TAG, "Abmelden nicht übertragen: " + x.getMessage());
            }
        });
    }

    /** Richtet Firebase mit den vom Server gelieferten Projektdaten ein. */
    static synchronized boolean initFirebase(Context c) {
        String config = prefs(c).getString("config", null);
        if (config == null) return false;
        try {
            JSONObject j = new JSONObject(config);
            FirebaseOptions options = new FirebaseOptions.Builder()
                .setProjectId(j.getString("projectId"))
                .setApplicationId(j.getString("appId"))
                .setApiKey(j.getString("apiKey"))
                .setGcmSenderId(j.getString("senderId"))
                .build();
            if (!FirebaseApp.getApps(c).isEmpty()) {
                FirebaseApp app = FirebaseApp.getInstance();
                if (app.getOptions().equals(options)) return true;
                app.delete();
            }
            FirebaseApp.initializeApp(c, options);
            return true;
        } catch (JSONException | IllegalArgumentException x) {
            Log.w(TAG, "Firebase-Daten ungültig", x);
            return false;
        }
    }

    static void register(Context c) {
        if (!allowed(c)) {
            setStatus(c, "pending");
            return;
        }
        if (!initFirebase(c)) {
            setStatus(c, "Firebase-Daten des Servers sind ungültig");
            return;
        }
        try {
            // Das Ergebnis kommt in PushService.onRegistered an.
            FirebaseMessaging.getInstance().register().addOnFailureListener(x -> {
                Log.w(TAG, "Registrierung fehlgeschlagen", x);
                setStatus(c, "Google-Anmeldung fehlgeschlagen. Internet und Google-Play-Dienste prüfen.");
            });
        } catch (RuntimeException x) {
            Log.w(TAG, "Registrierung nicht möglich", x);
            setStatus(c, "Google-Play-Dienste sind nicht verfügbar");
        }
    }

    /** Meldet die Installation beim eigenen Server an. Nicht im Hauptthread aufrufen. */
    static void sendRegistration(Context c, String fid) {
        SharedPreferences p = prefs(c);
        String server = p.getString("server", null), token = p.getString("token", null);
        if (server == null || token == null) return;
        try {
            JSONObject r = request(server, token, "POST", "/api/push", new JSONObject().put("fid", fid));
            if (!p.contains("last")) p.edit().putLong("last", r.getLong("last")).commit();
            setStatus(c, "ok");
        } catch (IOException | JSONException x) {
            Log.w(TAG, "Anmeldung beim Server fehlgeschlagen", x);
            setStatus(c, "Server nicht erreichbar. Nächster Versuch beim Öffnen der App.");
        }
    }

    /** Holt neue Meldungen und zeigt sie an. Nicht im Hauptthread aufrufen. */
    static synchronized void fetchAndShow(Context c) {
        SharedPreferences p = prefs(c);
        String server = p.getString("server", null), token = p.getString("token", null);
        if (server == null || token == null) return;
        JSONArray items = null;
        for (int attempt = 0; attempt < 2 && items == null; attempt++) {
            try {
                items = request(server, token, "POST", "/api/notifications", new JSONObject().put("after", p.getLong("last", 0))).getJSONArray("items");
            } catch (IOException | JSONException x) {
                Log.w(TAG, "Meldungen nicht abrufbar: " + x.getMessage());
            }
        }
        // Zwischenzeitlich abgemeldet?
        if (!token.equals(p.getString("token", null))) return;
        if (items == null) {
            if (!visible) show(c, 0, "Häkchen", "Es gibt Neuigkeiten in einer geteilten Liste.", null);
            return;
        }
        for (int i = 0; i < items.length(); i++) {
            JSONObject n = items.optJSONObject(i);
            if (n == null) continue;
            long id = n.optLong("id");
            p.edit().putLong("last", id).commit();
            String target = n.isNull("listId") ? null : n.optString("listId") + (n.isNull("taskId") ? "" : "/" + n.optString("taskId"));
            if (!visible || target == null) show(c, (int) id, n.optString("title"), n.optString("body"), target);
        }
    }

    private static void show(Context c, int id, String title, String body, String target) {
        if (!allowed(c)) return;
        Intent open = new Intent(c, MainActivity.class).setAction("de.haekchen.app.OPEN." + id)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra("target", target);
        PendingIntent tap = PendingIntent.getActivity(c, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(0xFF2F5FD0)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(NotificationCompat.CATEGORY_SOCIAL)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(tap)
            .setAutoCancel(true);
        try {
            NotificationManagerCompat.from(c).notify(id, b.build());
        } catch (SecurityException x) {
            Log.w(TAG, "Keine Berechtigung", x);
        }
    }

    private static JSONObject request(String server, String token, String method, String path, JSONObject body) throws IOException, JSONException {
        HttpURLConnection h = (HttpURLConnection) new URL(server + path).openConnection();
        try {
            h.setConnectTimeout(5000);
            h.setReadTimeout(5000);
            h.setRequestMethod(method);
            h.setInstanceFollowRedirects(false);
            h.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null) {
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type", "application/json");
                h.getOutputStream().write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (h.getResponseCode() != 200) throw new IOException("HTTP " + h.getResponseCode());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in = h.getInputStream()) {
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            }
            return new JSONObject(out.toString("UTF-8"));
        } finally {
            h.disconnect();
        }
    }
}
