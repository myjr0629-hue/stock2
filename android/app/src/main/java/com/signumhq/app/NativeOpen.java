package com.signumhq.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;

import java.io.File;
import java.io.IOException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

final class NativeOpen {
    private static final Executor WORKER = Executors.newSingleThreadExecutor();

    static void onLaunch(Context app, Intent intent) {
        if (intent == null || !Intent.ACTION_MAIN.equals(intent.getAction()) ||
                !intent.hasCategory(Intent.CATEGORY_LAUNCHER) ||
                (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;

        WORKER.execute(() -> {
            try {
                PackageInfo info = app.getPackageManager().getPackageInfo(app.getPackageName(), 0);
                deliver(new File(app.getNoBackupFilesDir(), "native_open"), info.versionName,
                        info.firstInstallTime == info.lastUpdateTime, NativeOpen::post);
            } catch (IOException | PackageManager.NameNotFoundException | RuntimeException ignored) {
                // State survives a failed attempt. Telemetry must not interrupt launch.
            }
        });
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
