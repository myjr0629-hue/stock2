package com.signumhq.app;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.analytics.FirebaseAnalytics;
import com.revenuecat.purchases.Purchases;

import java.util.concurrent.atomic.AtomicBoolean;

/** Link once per process, even if the remote WebView reloads. Never expose the ID to JS. */
@CapacitorPlugin(name = "FirebaseAttribution")
public class FirebaseAttributionPlugin extends Plugin {
    private static final AtomicBoolean started = new AtomicBoolean();

    @PluginMethod
    public void linkRevenueCat(PluginCall call) {
        call.resolve();
        try {
            if (!Purchases.isConfigured() || !started.compareAndSet(false, true)) return;
            FirebaseAnalytics.getInstance(getContext().getApplicationContext())
                    .getAppInstanceId().addOnSuccessListener(id -> {
                        if (id == null || id.isEmpty()) return;
                        try {
                            Purchases.getSharedInstance().setFirebaseAppInstanceID(id);
                        } catch (RuntimeException ignored) {
                            // Attribution must never interrupt purchases.
                        }
                    });
        } catch (RuntimeException ignored) {
            // Firebase may be unavailable. Leave purchases and push untouched.
        }
    }
}
