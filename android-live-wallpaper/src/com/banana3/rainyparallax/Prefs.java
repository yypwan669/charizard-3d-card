package com.banana3.rainyparallax;

import android.content.Context;
import android.content.SharedPreferences;

public final class Prefs {
    public static final String PREFS_NAME = "rainy_parallax_prefs";

    public static final String KEY_PARALLAX_STRENGTH = "parallax_strength";
    public static final String KEY_GYRO_SENSITIVITY = "gyro_sensitivity";
    public static final String KEY_RAIN_INTENSITY = "rain_intensity";
    public static final String KEY_FX_TYPE = "fx_type";
    public static final String KEY_GYRO_ENABLED = "gyro_enabled";
    public static final String KEY_IDLE_MOTION = "idle_motion";
    public static final String KEY_USE_CUSTOM_SCENE = "use_custom_scene";
    public static final String KEY_CUSTOM_LAYER_COUNT = "custom_layer_count";
    public static final String KEY_SCENE_VERSION = "scene_version";

    private Prefs() {}

    public static SharedPreferences getPrefs(Context context) {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static float getParallaxStrength(SharedPreferences sp) {
        return clamp(sp.getFloat(KEY_PARALLAX_STRENGTH, 1.0f), 0.0f, 1.6f);
    }

    public static void setParallaxStrength(SharedPreferences sp, float value) {
        sp.edit().putFloat(KEY_PARALLAX_STRENGTH, clamp(value, 0.0f, 1.6f)).apply();
    }

    public static float getGyroSensitivity(SharedPreferences sp) {
        return clamp(sp.getFloat(KEY_GYRO_SENSITIVITY, 1.0f), 0.4f, 1.8f);
    }

    public static void setGyroSensitivity(SharedPreferences sp, float value) {
        sp.edit().putFloat(KEY_GYRO_SENSITIVITY, clamp(value, 0.4f, 1.8f)).apply();
    }

    public static float getRainIntensity(SharedPreferences sp) {
        return clamp(sp.getFloat(KEY_RAIN_INTENSITY, 1.0f), 0.0f, 1.6f);
    }

    public static void setRainIntensity(SharedPreferences sp, float value) {
        sp.edit().putFloat(KEY_RAIN_INTENSITY, clamp(value, 0.0f, 1.6f)).apply();
    }

    public static String getFxType(SharedPreferences sp) {
        String v = sp.getString(KEY_FX_TYPE, "rain");
        if ("stars".equals(v) || "embers".equals(v) || "none".equals(v)) return v;
        return "rain";
    }

    public static void setFxType(SharedPreferences sp, String fxType) {
        sp.edit().putString(KEY_FX_TYPE, fxType != null ? fxType : "rain").apply();
    }

    public static boolean isGyroEnabled(SharedPreferences sp) {
        return sp.getBoolean(KEY_GYRO_ENABLED, true);
    }

    public static void setGyroEnabled(SharedPreferences sp, boolean enabled) {
        sp.edit().putBoolean(KEY_GYRO_ENABLED, enabled).apply();
    }

    public static boolean isIdleMotionEnabled(SharedPreferences sp) {
        return sp.getBoolean(KEY_IDLE_MOTION, true);
    }

    public static void setIdleMotionEnabled(SharedPreferences sp, boolean enabled) {
        sp.edit().putBoolean(KEY_IDLE_MOTION, enabled).apply();
    }

    public static boolean isUseCustomScene(SharedPreferences sp) {
        return sp.getBoolean(KEY_USE_CUSTOM_SCENE, false);
    }

    public static int getCustomLayerCount(SharedPreferences sp) {
        return sp.getInt(KEY_CUSTOM_LAYER_COUNT, 0);
    }

    public static int getSceneVersion(SharedPreferences sp) {
        return sp.getInt(KEY_SCENE_VERSION, 1);
    }

    public static void setSceneState(SharedPreferences sp, boolean useCustom, int layerCount) {
        int nextVer = getSceneVersion(sp) + 1;
        sp.edit()
                .putBoolean(KEY_USE_CUSTOM_SCENE, useCustom)
                .putInt(KEY_CUSTOM_LAYER_COUNT, Math.max(0, layerCount))
                .putInt(KEY_SCENE_VERSION, nextVer)
                .commit();
    }

    private static float clamp(float v, float min, float max) {
        return Math.max(min, Math.min(max, v));
    }
}
