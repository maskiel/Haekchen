package de.haekchen.app;

import android.app.Application;

public class HaekchenApp extends Application {

    @Override
    public void onCreate() {
        super.onCreate();
        Push.createChannel(this);
        // Auch wenn nur ein Wecksignal den Prozess startet, muss Firebase bereitstehen.
        Push.initFirebase(this);
    }
}
