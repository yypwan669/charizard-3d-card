package com.banana3.rainyparallax;

import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class CustomSceneStore {
    private static final String CUSTOM_DIR = "custom_layers";
    private static final String[] BUILTIN_ASSETS = {"L1.webp", "L2.webp", "L3.webp"};
    private static final int MAX_CUSTOM_LAYERS = 6;
    private static final int MAX_LAYER_WIDTH = 1080;
    private static final Pattern NUM_PATTERN = Pattern.compile("(\\d+|\\D+)");

    private CustomSceneStore() {}

    public static int importFromUris(Context context, List<Uri> rawUris) throws IOException {
        if (rawUris == null || rawUris.size() < 2) {
            throw new IOException("请至少选择 2 张按远→近排序的图层");
        }

        ContentResolver resolver = context.getContentResolver();
        List<NamedUri> items = new ArrayList<>();
        for (int i = 0; i < rawUris.size(); i++) {
            Uri uri = rawUris.get(i);
            if (uri != null) {
                items.add(new NamedUri(uri, queryDisplayName(resolver, uri, i)));
            }
        }
        Collections.sort(items, new Comparator<NamedUri>() {
            @Override
            public int compare(NamedUri a, NamedUri b) {
                return naturalCompare(a.name, b.name);
            }
        });

        int count = Math.min(MAX_CUSTOM_LAYERS, items.size());
        if (count < 2) {
            throw new IOException("有效图片不足 2 张");
        }

        File dir = new File(context.getFilesDir(), CUSTOM_DIR);
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("无法创建壁纸缓存目录");
        }
        File tempDir = new File(context.getFilesDir(), CUSTOM_DIR + "_tmp");
        deleteRecursive(tempDir);
        if (!tempDir.mkdirs()) {
            throw new IOException("无法创建临时目录");
        }

        try {
            for (int i = 0; i < count; i++) {
                Bitmap bmp = decodeScaledBitmap(resolver, items.get(i).uri, MAX_LAYER_WIDTH);
                if (bmp == null) {
                    throw new IOException("无法解析第 " + (i + 1) + " 张图片");
                }
                File outFile = new File(tempDir, "L" + (i + 1) + ".png");
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    bmp.compress(Bitmap.CompressFormat.PNG, 100, fos);
                } finally {
                    bmp.recycle();
                }
            }

            deleteRecursive(dir);
            if (!tempDir.renameTo(dir)) {
                throw new IOException("无法保存自定义图层");
            }
        } catch (IOException e) {
            deleteRecursive(tempDir);
            throw e;
        }

        SharedPreferences sp = Prefs.getPrefs(context);
        Prefs.setSceneState(sp, true, count);
        return count;
    }

    public static void clearCustomScene(Context context) {
        File dir = new File(context.getFilesDir(), CUSTOM_DIR);
        deleteRecursive(dir);
        SharedPreferences sp = Prefs.getPrefs(context);
        Prefs.setSceneState(sp, false, 0);
    }

    public static List<Bitmap> loadBitmaps(Context context, boolean useCustom) {
        if (useCustom) {
            File dir = new File(context.getFilesDir(), CUSTOM_DIR);
            if (dir.isDirectory()) {
                List<Bitmap> custom = new ArrayList<>();
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
                opts.inScaled = false;
                for (int i = 1; i <= MAX_CUSTOM_LAYERS; i++) {
                    File f = new File(dir, "L" + i + ".png");
                    if (!f.isFile()) break;
                    Bitmap bmp = BitmapFactory.decodeFile(f.getAbsolutePath(), opts);
                    if (bmp != null) {
                        custom.add(bmp);
                    }
                }
                if (custom.size() >= 2) {
                    return custom;
                }
                for (Bitmap b : custom) {
                    if (b != null && !b.isRecycled()) b.recycle();
                }
            }
        }

        List<Bitmap> builtins = new ArrayList<>();
        AssetManager assets = context.getAssets();
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
        opts.inScaled = false;
        for (String name : BUILTIN_ASSETS) {
            try (InputStream is = assets.open(name)) {
                Bitmap bmp = BitmapFactory.decodeStream(is, null, opts);
                if (bmp != null) builtins.add(bmp);
            } catch (IOException ignored) {
                // Ignore missing optional asset
            }
        }
        return builtins;
    }

    private static Bitmap decodeScaledBitmap(ContentResolver resolver, Uri uri, int maxWidth)
            throws IOException {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) throw new IOException("无法打开选中的图片");
            BitmapFactory.decodeStream(is, null, bounds);
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            return null;
        }

        int sample = 1;
        while ((bounds.outWidth / (sample * 2)) >= maxWidth) {
            sample *= 2;
        }

        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
        opts.inScaled = false;

        Bitmap decoded;
        try (InputStream is = resolver.openInputStream(uri)) {
            if (is == null) throw new IOException("无法读取图片数据");
            decoded = BitmapFactory.decodeStream(is, null, opts);
        }
        if (decoded == null) return null;

        if (decoded.getWidth() > maxWidth) {
            int newW = maxWidth;
            int newH = Math.max(1, Math.round(decoded.getHeight() * ((float) maxWidth / decoded.getWidth())));
            Bitmap scaled = Bitmap.createScaledBitmap(decoded, newW, newH, true);
            if (scaled != decoded) {
                decoded.recycle();
            }
            return scaled;
        }
        return decoded;
    }

    private static String queryDisplayName(ContentResolver resolver, Uri uri, int fallbackIndex) {
        try (Cursor c = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(0);
                if (name != null && !name.trim().isEmpty()) return name;
            }
        } catch (Throwable ignored) {
            // Fall back to URI segment
        }
        String seg = uri.getLastPathSegment();
        return (seg != null && !seg.isEmpty()) ? seg : ("layer_" + fallbackIndex);
    }

    private static int naturalCompare(String a, String b) {
        Matcher ma = NUM_PATTERN.matcher(a.toLowerCase());
        Matcher mb = NUM_PATTERN.matcher(b.toLowerCase());
        while (ma.find() && mb.find()) {
            String sa = ma.group();
            String sb = mb.group();
            boolean na = Character.isDigit(sa.charAt(0));
            boolean nb = Character.isDigit(sb.charAt(0));
            if (na && nb) {
                try {
                    long va = Long.parseLong(sa);
                    long vb = Long.parseLong(sb);
                    if (va != vb) return Long.compare(va, vb);
                } catch (NumberFormatException ignored) {
                    int cmp = sa.compareTo(sb);
                    if (cmp != 0) return cmp;
                }
            }
            int cmp = sa.compareTo(sb);
            if (cmp != 0) return cmp;
        }
        return a.compareToIgnoreCase(b);
    }

    private static void deleteRecursive(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        target.delete();
    }

    private static final class NamedUri {
        final Uri uri;
        final String name;

        NamedUri(Uri uri, String name) {
            this.uri = uri;
            this.name = name;
        }
    }
}
