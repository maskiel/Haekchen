package de.haekchen.app;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** Empfängt das Wecksignal von Google. Alle Aufrufe laufen in einem Hintergrundthread. */
public class PushService extends FirebaseMessagingService {

    @Override
    public void onMessageReceived(RemoteMessage message) {
        Push.fetchAndShow(getApplicationContext());
    }

    @Override
    public void onDeletedMessages() {
        Push.fetchAndShow(getApplicationContext());
    }

    @Override
    public void onRegistered(String installationId) {
        Push.sendRegistration(getApplicationContext(), installationId);
    }
}
