package com.signumhq.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;

import com.getcapacitor.CapConfig;

import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

final class NativeOpen {
    private static final Executor WORKER = Executors.newSingleThreadExecutor();

    static void onLaunch(Context app, Intent intent) {
        if (intent == null || BuildConfig.DEBUG) return;

        WORKER.execute(() -> {
            try {
                Bundle extras = intent.getExtras();
                if (!isLauncherOpen(intent.getAction(), intent.getCategories(), intent.getFlags(),
                        extras == null ? null : extras.keySet())) return;
                // Read the same bundled server URL as Bridge, even before the WebView starts.
                if (!hasProductionHost(CapConfig.loadDefault(app).getServerUrl())) return;
                PackageInfo info = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
                deliver(new File(app.getNoBackupFilesDir(), "native_open"), info.versionName,
                        info.firstInstallTime == info.lastUpdateTime, NativeOpen::post);
            } catch (IOException | PackageManager.NameNotFoundException | RuntimeException ignored) {
                // State survives a failed attempt. Telemetry must not interrupt launch.
            }
        });
    }

    static boolean isLauncherOpen(String action, Set<String> categories, int flags, Set<String> extraKeys) {
        if (!Intent.ACTION_MAIN.equals(action) || categories == null || !categories.contains(Intent.CATEGORY_LAUNCHER)
                || (flags & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        if (extraKeys == null) return true;
        for (String key : extraKeys) {
            if (key == null) continue;
            if (key.startsWith("google.") || key.startsWith("gcm.") || key.equals("message_id")
                    || key.equals("from") || key.equals("collapse_key") || key.equals("message_type")
                    || key.startsWith("appWidget") || key.startsWith("android.appwidget.")
                    || key.startsWith("widget")) return false;
        }
        return true;
    }

    static boolean hasProductionHost(String startUrl) {
        if (startUrl == null) return false;
        try {
            return "www.signumhq.com".equalsIgnoreCase(new URI(startUrl).getHost());
        } catch (URISyntaxException ignored) {
            return false;
        }
    }

    interface Sender {
        boolean send(String version) throws IOException;
    }

    // Only the serial worker touches this no-backup directory. The marker name
    // keeps the original version even when a pending install is updated offline.
    static void deliver(File dir, String version, boolean freshInstall, Sender sender) throws IOException {
        File sent = new File(dir, "sent");
        if (sent.exists()) return;
        if (!dir.isDirectory() && (!freshInstall || !dir.mkdir())) return;
        File[] pending = dir.listFiles((parent, name) -> name.startsWith("pending-"));
        if (pending == null) return;
        File marker;
        if (pending.length == 0) {
            if (!freshInstall || version == null || !version.matches("[0-9]{1,3}(\\.[0-9]{1,3}){0,3}")) return;
            marker = new File(dir, "pending-" + version);
            if (!marker.createNewFile()) return;
        } else {
            marker = pending[0];
        }
        if (sender.send(marker.getName().substring("pending-".length())) && !marker.renameTo(sent)) {
            throw new IOException("Unable to persist native open receipt");
        }
    }

    private static boolean post(String version) throws IOException {
        URL url = new URL("https://www.signumhq.com/api/funnel-hit?st=native_open&s=app&p=android&v=" + version);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        try {
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(5000);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("POST");
            conn.setRequestProperty("User-Agent", "SIGNUM-Android");
            conn.setDoOutput(true);
            conn.setFixedLengthStreamingMode(0);
            conn.getOutputStream().close();
            return conn.getResponseCode() == 204 && "1".equals(conn.getHeaderField("X-Signum-Native-Open"));
        } finally {
            conn.disconnect();
        }
    }
}
