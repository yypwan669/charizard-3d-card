package com.banana3.rainyparallax;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.hardware.SensorManager;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;

public final class ParallaxRenderer {
    private static final int BG_COLOR = 0xFF070A12;
    private static final int MAX_DROPS = 150;
    private static final int BASE_DROPS = 90;
    private static final float RAIN_SLANT = -0.14f;

    private final List<Bitmap> layers = new ArrayList<>();
    private final Object sceneLock = new Object();
    private int loadedSceneVersion = -1;

    private final Matrix drawMatrix = new Matrix();
    private final Paint layerPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Paint fxPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint vignettePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int vigWidth = -1;
    private int vigHeight = -1;

    // Pre-allocated particle arrays (zero GC allocations during 165Hz rendering)
    private final float[] rx = new float[MAX_DROPS];
    private final float[] ry = new float[MAX_DROPS];
    private final float[] rDepth = new float[MAX_DROPS];
    private final float[] rSpeed = new float[MAX_DROPS];
    private final float[] rLen = new float[MAX_DROPS];
    private final int[] rAlpha = new int[MAX_DROPS];
    private final float[] rWidth = new float[MAX_DROPS];
    private final float[] rPhase = new float[MAX_DROPS];
    private final boolean[] rAlt = new boolean[MAX_DROPS];

    // Quaternion gyroscope state [w, x, y, z]
    private final float[] qCur = new float[4];
    private final float[] qRef = new float[4];
    private boolean hasQuatRef = false;
    private long lastSensorNanos = 0L;

    // Accelerometer fallback baseline
    private boolean hasAccelBase = false;
    private float axBase = 0f;
    private float ayBase = 0f;
    private float azBase = 0f;

    // Input tilt channels in [-1, 1]
    private float sensorX = 0f;
    private float sensorY = 0f;
    private float touchX = 0f;
    private float touchY = 0f;
    private float pageX = 0f;

    // Smoothed camera parallax state
    private float curX = 0f;
    private float curY = 0f;
    private float idlePhase = 0f;
    private float elapsedSec = 0f;
    private long lastFrameNanos = 0L;

    // Cached preferences
    private float parallaxStrength = 1.0f;
    private float gyroSensitivity = 1.0f;
    private float fxIntensity = 1.0f;
    private String fxType = "rain";
    private boolean gyroEnabled = true;
    private boolean idleMotionEnabled = true;

    public ParallaxRenderer(Context context) {
        initParticles();
        fxPaint.setStrokeCap(Paint.Cap.ROUND);
        reloadSceneIfNeeded(context, Prefs.getPrefs(context), true);
    }

    public void reloadPrefs(SharedPreferences sp) {
        parallaxStrength = Prefs.getParallaxStrength(sp);
        gyroSensitivity = Prefs.getGyroSensitivity(sp);
        fxIntensity = Prefs.getRainIntensity(sp);
        fxType = Prefs.getFxType(sp);
        gyroEnabled = Prefs.isGyroEnabled(sp);
        idleMotionEnabled = Prefs.isIdleMotionEnabled(sp);
    }

    public void reloadSceneIfNeeded(Context context, SharedPreferences sp, boolean force) {
        int ver = Prefs.getSceneVersion(sp);
        if (!force && ver == loadedSceneVersion) return;

        List<Bitmap> nextBitmaps = CustomSceneStore.loadBitmaps(context, Prefs.isUseCustomScene(sp));
        synchronized (sceneLock) {
            for (Bitmap old : layers) {
                if (old != null && !old.isRecycled()) {
                    old.recycle();
                }
            }
            layers.clear();
            layers.addAll(nextBitmaps);
            loadedSceneVersion = ver;
        }
    }

    private void initParticles() {
        Random rng = new Random(42L);
        for (int i = 0; i < MAX_DROPS; i++) {
            rx[i] = rng.nextFloat();
            ry[i] = rng.nextFloat();
            rPhase[i] = rng.nextFloat() * (float) (2.0 * Math.PI);
            rAlt[i] = rng.nextBoolean();
            if (i % 3 == 0) {
                rDepth[i] = 1.02f + rng.nextFloat() * 0.53f;
                rAlpha[i] = 75 + rng.nextInt(85);
                rWidth[i] = 1.8f + rng.nextFloat() * 1.4f;
                rLen[i] = 48f + rng.nextFloat() * 52f;
                rSpeed[i] = 0.62f + rng.nextFloat() * 0.34f;
            } else {
                rDepth[i] = 0.45f + rng.nextFloat() * 0.53f;
                rAlpha[i] = 42 + rng.nextInt(62);
                rWidth[i] = 1.1f + rng.nextFloat() * 1.0f;
                rLen[i] = 28f + rng.nextFloat() * 34f;
                rSpeed[i] = 0.42f + rng.nextFloat() * 0.28f;
            }
        }
    }

    public void resetReference() {
        hasQuatRef = false;
        hasAccelBase = false;
        lastSensorNanos = 0L;
        lastFrameNanos = 0L;
        sensorX = 0f;
        sensorY = 0f;
    }

    public void onRotationVector(float[] values, long timestampNanos) {
        if (values == null || values.length < 3) return;
        SensorManager.getQuaternionFromVector(qCur, values);
        normalizeQuat(qCur);

        if (!hasQuatRef) {
            System.arraycopy(qCur, 0, qRef, 0, 4);
            hasQuatRef = true;
            lastSensorNanos = timestampNanos;
            return;
        }

        float sensorDt = 0.016f;
        if (lastSensorNanos > 0L && timestampNanos > lastSensorNanos) {
            sensorDt = clamp((timestampNanos - lastSensorNanos) * 1e-9f, 0.001f, 0.1f);
        }
        lastSensorNanos = timestampNanos;

        float dot = qRef[0] * qCur[0] + qRef[1] * qCur[1] + qRef[2] * qCur[2] + qRef[3] * qCur[3];
        if (dot < 0f) {
            qCur[0] = -qCur[0];
            qCur[1] = -qCur[1];
            qCur[2] = -qCur[2];
            qCur[3] = -qCur[3];
        }

        float rw = qRef[0], rxq = qRef[1], ryq = qRef[2], rzq = qRef[3];
        float cw = qCur[0], cxq = qCur[1], cyq = qCur[2], czq = qCur[3];
        float dw = rw * cw + rxq * cxq + ryq * cyq + rzq * czq;
        float dx = rw * cxq - rxq * cw - ryq * czq + rzq * cyq;
        float dy = rw * cyq + rxq * czq - ryq * cw - rzq * cxq;
        if (dw < 0f) {
            dw = -dw;
            dx = -dx;
            dy = -dy;
        }

        float pitchRad = 2f * (float) Math.atan2(dx, dw);
        float rollRad = 2f * (float) Math.atan2(dy, dw);
        float scaleRad = 0.36f / Math.max(0.4f, gyroSensitivity);

        sensorX = (float) Math.tanh(rollRad / scaleRad);
        sensorY = (float) Math.tanh(-pitchRad / scaleRad);

        float alphaRef = (float) (1.0 - Math.exp(-sensorDt / 4.0));
        for (int i = 0; i < 4; i++) {
            qRef[i] += alphaRef * (qCur[i] - qRef[i]);
        }
        normalizeQuat(qRef);
    }

    public void onAccelerometer(float ax, float ay, float az, long timestampNanos) {
        float norm = (float) Math.sqrt(ax * ax + ay * ay + az * az);
        if (norm < 1e-3f) return;
        float nx = ax / norm;
        float ny = ay / norm;
        float nz = az / norm;

        if (!hasAccelBase) {
            axBase = nx;
            ayBase = ny;
            azBase = nz;
            hasAccelBase = true;
            lastSensorNanos = timestampNanos;
            return;
        }

        float sensorDt = 0.016f;
        if (lastSensorNanos > 0L && timestampNanos > lastSensorNanos) {
            sensorDt = clamp((timestampNanos - lastSensorNanos) * 1e-9f, 0.001f, 0.1f);
        }
        lastSensorNanos = timestampNanos;

        float dx = nx - axBase;
        float dy = ny - ayBase;
        float dz = nz - azBase;
        float scale = 0.36f / Math.max(0.4f, gyroSensitivity);
        sensorX = (float) Math.tanh(-dx / scale);
        sensorY = (float) Math.tanh((dy + dz * 0.5f) / scale);

        float alphaRef = (float) (1.0 - Math.exp(-sensorDt / 4.0));
        axBase += alphaRef * dx;
        ayBase += alphaRef * dy;
        azBase += alphaRef * dz;
    }

    public void setTouchTilt(float tx, float ty) {
        touchX = clamp(tx, -1f, 1f);
        touchY = clamp(ty, -1f, 1f);
    }

    public void setPageOffset(float xOffset, float xOffsetStep) {
        if (xOffsetStep <= 0f || xOffsetStep >= 1f) {
            pageX = 0f;
        } else {
            pageX = clamp((xOffset - 0.5f) * 2f * 0.22f, -0.22f, 0.22f);
        }
    }

    public void draw(Canvas canvas, int sw, int sh, long frameTimeNanos) {
        if (canvas == null || sw <= 0 || sh <= 0) return;

        float dt = 0.016f;
        if (lastFrameNanos > 0L && frameTimeNanos > lastFrameNanos) {
            dt = clamp((frameTimeNanos - lastFrameNanos) * 1e-9f, 0.001f, 0.05f);
        }
        lastFrameNanos = frameTimeNanos;
        elapsedSec += dt;

        float targetX = clamp((gyroEnabled ? sensorX : 0f) + touchX + pageX, -1.25f, 1.25f);
        float targetY = clamp((gyroEnabled ? sensorY : 0f) + touchY, -1.25f, 1.25f);
        float smoothK = (float) (1.0 - Math.exp(-dt * 9.5));
        curX += (targetX - curX) * smoothK;
        curY += (targetY - curY) * smoothK;

        float idleX = 0f;
        float idleY = 0f;
        float heroBobY = 0f;
        float heroRotDeg = 0f;
        if (idleMotionEnabled) {
            idlePhase += dt * ((float) (2.0 * Math.PI) / 8.5f);
            if (idlePhase > (float) (2.0 * Math.PI)) {
                idlePhase -= (float) (2.0 * Math.PI);
            }
            idleX = 0.14f * (float) Math.sin(idlePhase);
            idleY = 0.08f * (float) Math.cos(2.0 * idlePhase);
            heroBobY = 3.5f * (float) Math.sin(2.0 * idlePhase);
            heroRotDeg = 0.55f * (float) Math.sin(idlePhase);
        }

        float px = curX + idleX;
        float py = curY + idleY;

        canvas.drawColor(BG_COLOR);

        int activeDrops = "none".equals(fxType)
                ? 0
                : Math.min(MAX_DROPS, Math.max(0, Math.round(BASE_DROPS * fxIntensity)));
        if (activeDrops > 0) {
            updateParticles(activeDrops, dt);
        }

        synchronized (sceneLock) {
            int n = layers.size();
            for (int i = 0; i < n; i++) {
                if (activeDrops > 0 && n > 1 && i == n - 1) {
                    drawFxPass(canvas, sw, sh, activeDrops, px, py, false);
                }

                float t = (n <= 1) ? 0.5f : (i / (float) (n - 1));
                float depthWeight = (n <= 1) ? 0.45f : (-0.35f + t * 1.20f);
                float overscan = (n <= 1) ? 1.12f : (1.10f + t * 0.04f);
                boolean isFrontHero = (i == n - 1);

                drawLayer(
                        canvas,
                        layers.get(i),
                        sw,
                        sh,
                        overscan,
                        depthWeight,
                        px,
                        py,
                        isFrontHero ? heroBobY : 0f,
                        isFrontHero ? heroRotDeg : 0f,
                        isFrontHero ? 18f : 4f
                );
            }
        }

        if (activeDrops > 0) {
            drawFxPass(canvas, sw, sh, activeDrops, px, py, true);
        }

        ensureVignette(sw, sh);
        canvas.drawRect(0f, 0f, sw, sh, vignettePaint);
    }

    private void drawLayer(
            Canvas canvas,
            Bitmap bmp,
            int sw,
            int sh,
            float overscan,
            float depthWeight,
            float px,
            float py,
            float extraBobY,
            float extraRotDeg,
            float edgeMarginPx
    ) {
        if (bmp == null || bmp.isRecycled()) return;
        int bw = bmp.getWidth();
        int bh = bmp.getHeight();
        if (bw <= 0 || bh <= 0) return;

        float sCover = Math.max((float) sw / bw, (float) sh / bh);
        float scale = sCover * overscan;
        float dw = bw * scale;
        float dh = bh * scale;

        float availX = Math.max(0f, (dw - sw) * 0.5f - edgeMarginPx);
        float availY = Math.max(0f, (dh - sh) * 0.5f - edgeMarginPx);

        float rawShiftX = px * sw * 0.055f * parallaxStrength * depthWeight;
        float rawShiftY = py * sh * 0.025f * parallaxStrength * depthWeight + extraBobY;

        float shiftX = clamp(rawShiftX, -availX, availX);
        float shiftY = clamp(rawShiftY, -availY, availY);

        drawMatrix.reset();
        drawMatrix.postScale(scale, scale);
        drawMatrix.postTranslate((sw - dw) * 0.5f + shiftX, (sh - dh) * 0.5f + shiftY);
        if (extraRotDeg != 0f) {
            drawMatrix.postRotate(extraRotDeg, sw * 0.5f, sh * 0.85f);
        }

        canvas.drawBitmap(bmp, drawMatrix, layerPaint);
    }

    private void updateParticles(int count, float dt) {
        if ("rain".equals(fxType)) {
            for (int i = 0; i < count; i++) {
                float dy = rSpeed[i] * dt;
                float ny = ry[i] + dy;
                if (ny >= 1f) ny -= (float) Math.floor(ny);
                ry[i] = ny;

                float nx = rx[i] + dy * RAIN_SLANT;
                if (nx < 0f) nx += 1f;
                else if (nx >= 1f) nx -= 1f;
                rx[i] = nx;
            }
        } else if ("embers".equals(fxType)) {
            for (int i = 0; i < count; i++) {
                float dy = rSpeed[i] * 0.16f * dt;
                float ny = ry[i] - dy;
                if (ny < 0f) ny += 1f;
                ry[i] = ny;
            }
        }
    }

    private void drawFxPass(
            Canvas canvas,
            int sw,
            int sh,
            int count,
            float px,
            float py,
            boolean foregroundPass
    ) {
        float parallaxScaleX = px * sw * 0.045f * parallaxStrength;
        float parallaxScaleY = py * sh * 0.025f * parallaxStrength;
        float densityScale = sw / 1080f;

        if ("rain".equals(fxType)) {
            fxPaint.setStyle(Paint.Style.STROKE);
            for (int i = 0; i < count; i++) {
                float d = rDepth[i];
                if ((d >= 1.0f) != foregroundPass) continue;

                float x = wrap(rx[i] * sw + parallaxScaleX * d, sw);
                float y = wrap(ry[i] * sh + parallaxScaleY * d, sh);
                float len = rLen[i] * densityScale;

                fxPaint.setStrokeWidth(rWidth[i] * densityScale);
                fxPaint.setColor(foregroundPass
                        ? Color.argb(rAlpha[i], 208, 228, 255)
                        : Color.argb(rAlpha[i], 185, 215, 245));
                canvas.drawLine(x, y, x + len * RAIN_SLANT, y + len, fxPaint);
            }
            return;
        }

        fxPaint.setStyle(Paint.Style.FILL);
        boolean isEmbers = "embers".equals(fxType);
        for (int i = 0; i < count; i++) {
            float d = rDepth[i];
            if ((d >= 1.0f) != foregroundPass) continue;

            float sway = (isEmbers ? 24f : 10f)
                    * densityScale
                    * (float) Math.sin(elapsedSec * (isEmbers ? 1.4f : 0.7f) + rPhase[i]);
            float x = wrap(rx[i] * sw + sway + parallaxScaleX * d, sw);
            float y = wrap(ry[i] * sh + parallaxScaleY * d, sh);

            float twinkle = 0.45f + 0.55f * (float) Math.sin(elapsedSec * (1.8f + (i % 3)) + rPhase[i]);
            int baseA = Math.min(240, Math.max(18, Math.round(rAlpha[i] * twinkle * (isEmbers ? 1.35f : 1.15f))));
            float rad = (2.0f + (rWidth[i] - 1.0f) * 1.9f) * Math.max(0.75f, densityScale);

            int r, g, b;
            if (isEmbers) {
                r = 255;
                g = rAlt[i] ? 168 : 210;
                b = rAlt[i] ? 72 : 118;
            } else {
                r = rAlt[i] ? 168 : 255;
                g = rAlt[i] ? 220 : 228;
                b = rAlt[i] ? 255 : 152;
            }

            fxPaint.setColor(Color.argb(Math.round(baseA * 0.28f), r, g, b));
            canvas.drawCircle(x, y, rad * 2.4f, fxPaint);

            fxPaint.setColor(Color.argb(baseA, r, g, b));
            canvas.drawCircle(x, y, rad, fxPaint);
        }
    }

    private void ensureVignette(int sw, int sh) {
        if (vigWidth == sw && vigHeight == sh) return;
        vigWidth = sw;
        vigHeight = sh;
        float radius = (float) Math.hypot(sw * 0.5f, sh * 0.5f);
        RadialGradient rg = new RadialGradient(
                sw * 0.5f,
                sh * 0.48f,
                Math.max(1f, radius),
                new int[]{0x00000000, 0x00000000, 0x3D04060C},
                new float[]{0.0f, 0.62f, 1.0f},
                Shader.TileMode.CLAMP
        );
        vignettePaint.setShader(rg);
    }

    public void release() {
        synchronized (sceneLock) {
            for (Bitmap bmp : layers) {
                if (bmp != null && !bmp.isRecycled()) {
                    bmp.recycle();
                }
            }
            layers.clear();
        }
        vignettePaint.setShader(null);
    }

    private static void normalizeQuat(float[] q) {
        float norm = (float) Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
        if (norm > 1e-6f) {
            float inv = 1f / norm;
            q[0] *= inv;
            q[1] *= inv;
            q[2] *= inv;
            q[3] *= inv;
        } else {
            q[0] = 1f;
            q[1] = 0f;
            q[2] = 0f;
            q[3] = 0f;
        }
    }

    private static float wrap(float v, float max) {
        float m = v % max;
        return m < 0f ? m + max : m;
    }

    private static float clamp(float v, float min, float max) {
        return Math.max(min, Math.min(max, v));
    }
}
