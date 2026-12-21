package com.signumhq.app;

import java.io.File;
import java.nio.file.Files;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** Standalone JVM checks, no Play service, Android build or network required. */
public final class PlayReferrerTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    public static void main(String[] args) throws Exception {
        String raw = "utm_medium=smartlink&utm_source=share%5Fearn&unused=ignore&utm_campaign=week-1";
        String expected = "&src=share_earn&campaign=week-1";
        check(PlayReferrer.query(raw).equals(expected));
        check(PlayReferrer.query("utm_campaign=x").isEmpty());
        check(PlayReferrer.query("utm_source=a&utm_source=b").isEmpty());
        check(PlayReferrer.query("utm_source=abc%26extra%3Dx").isEmpty());
        check(PlayReferrer.query("utm_source=bad%").isEmpty());
        check(PlayReferrer.query("utm_source=abc&utm_campaign=한글").equals("&src=abc"));
        String max = "A".repeat(64);
        check(PlayReferrer.query("utm_source=" + max).equals("&src=" + max));
        check(PlayReferrer.query("utm_source=" + max + "a").isEmpty());

        File dir = Files.createTempDirectory("referrer-test").toFile();
        File ok = new File(dir, "ok"), failed = new File(dir, "failed"), slow = new File(dir, "slow");
        try {
            AtomicInteger calls = new AtomicInteger();
            for (int i = 0; i < 2; i++) {
                check(PlayReferrer.first(ok, () -> { calls.incrementAndGet(); return raw; }).equals(expected));
                check(PlayReferrer.first(failed, () -> { calls.incrementAndGet(); throw new Exception(); }).isEmpty());
                long start = System.nanoTime();
                check(PlayReferrer.first(slow, () -> {
                    calls.incrementAndGet();
                    Thread.sleep(10000);
                    return raw;
                }).isEmpty());
                long ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
                check(i == 0 ? ms >= 1900 && ms < 3500 : ms < 1000);
            }
            check(calls.get() == 3);
            check(PlayReferrer.saved(slow).isEmpty() && PlayReferrer.saved(failed).isEmpty());
            check(PlayReferrer.saved(ok).equals(expected) && ok.length() == expected.length() + 2);
        } finally {
            for (File f : new File[]{ok, failed, slow, dir}) Files.deleteIfExists(f.toPath());
        }
    }
}
