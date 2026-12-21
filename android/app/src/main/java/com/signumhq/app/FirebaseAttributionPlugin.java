package com.signumhq.app;

import android.os.Bundle;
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
    public void logEvent(PluginCall call) {
        call.resolve();
        try {
            String name = call.getString("name");
            Bundle params = null;
            if (FirebaseAnalytics.Event.PURCHASE.equals(name)) {
                String currency = call.getString("currency");
                Double value = call.getDouble("value");
                if (currency != null && currency.matches("[A-Z]{3}") &&
                        value != null && Double.isFinite(value) && value > 0) {
                    params = new Bundle();
                    params.putString(FirebaseAnalytics.Param.CURRENCY, currency);
                    params.putDouble(FirebaseAnalytics.Param.VALUE, value);
                }
            } else if ("trial_start".equals(name)) {
                NativeOpen.onTrial(getContext().getApplicationContext());
            } else {
                return;
            }
            FirebaseAnalytics.getInstance(getContext().getApplicationContext()).logEvent(name, params);
        } catch (RuntimeException ignored) {
            // Analytics must never interrupt purchases.
        }
    }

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
