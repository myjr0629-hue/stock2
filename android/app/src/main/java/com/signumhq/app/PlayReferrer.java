package com.signumhq.app;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.UnsupportedEncodingException;
import java.net.URLDecoder;
import java.util.concurrent.Callable;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/** Only these two validated query values may leave the Play service reader. */
final class PlayReferrer {
    private static final String TAG = "[A-Za-z0-9_-]{1,64}";

    static String query(String raw) {
        if (raw == null) return "";
        String source = null, campaign = null;
        for (String pair : raw.split("&")) {
            int eq = pair.indexOf('=');
            if (eq < 0) continue;
            String name = pair.substring(0, eq);
            if (!name.equals("utm_source") && !name.equals("utm_campaign")) continue;
            String value;
            try {
                value = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
            } catch (IllegalArgumentException | UnsupportedEncodingException ignored) {
                value = "";
            }
            if (!value.matches(TAG)) value = "";
            // Reject ambiguous duplicates, even if only one value is valid.
            if (name.equals("utm_source")) source = source == null ? value : "";
            else campaign = campaign == null ? value : "";
        }
        if (source == null || source.isEmpty()) return "";
        return "&src=" + source + (campaign == null || campaign.isEmpty() ? "" : "&campaign=" + campaign);
    }

    // The empty file also records a failed/timed-out attempt. Neither a retry of
    // native_open nor a later trial reconnects to Play or stores the raw response.
    static String first(File file, Callable<String> read) {
        try {
            if (!file.createNewFile()) return saved(file);
            FutureTask<String> task = new FutureTask<>(() -> query(read.call()));
            new Thread(task, "signum-play-referrer").start();
            String result;
            try {
                result = task.get(2, TimeUnit.SECONDS);
            } finally {
                task.cancel(true);
            }
            if (!result.isEmpty()) {
                try (DataOutputStream out = new DataOutputStream(new FileOutputStream(file))) {
                    out.writeUTF(result);
                }
            }
            return result;
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        } catch (Exception ignored) {
            // Still deliver the original native_open.
        }
        return "";
    }

    static String saved(File file) {
        if (!file.isFile()) return "";
        try (DataInputStream in = new DataInputStream(new FileInputStream(file))) {
            String result = in.readUTF();
            return result.matches("&src=" + TAG + "(&campaign=" + TAG + ")?") ? result : "";
        } catch (IOException ignored) {
            return "";
        }
    }
}
