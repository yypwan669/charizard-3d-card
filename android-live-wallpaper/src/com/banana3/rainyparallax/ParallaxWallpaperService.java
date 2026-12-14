package com.banana3.rainyparallax;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.service.wallpaper.WallpaperService;
import android.view.Choreographer;
import android.view.SurfaceHolder;

public final class ParallaxWallpaperService extends WallpaperService {
    @Override
    public Engine onCreateEngine() {
        return new ParallaxEngine();
    }

    private final class ParallaxEngine extends Engine
            implements SensorEventListener,
                    Choreographer.FrameCallback,
                    SharedPreferences.OnSharedPreferenceChangeListener {

        private ParallaxRenderer renderer;
        private SharedPreferences prefs;
        private SensorManager sensorManager;
        private Sensor activeSensor;
        private int activeSensorType = -1;

        private boolean visible = false;
        private boolean surfaceReady = false;
        private boolean frameScheduled = false;
        private boolean sensorRegistered = false;
        private int width = 0;
        private int height = 0;

        @Override
        public void onCreate(SurfaceHolder surfaceHolder) {
            super.onCreate(surfaceHolder);
            setOffsetNotificationsEnabled(true);

            renderer = new ParallaxRenderer(ParallaxWallpaperService.this);
            prefs = Prefs.getPrefs(ParallaxWallpaperService.this);
            prefs.registerOnSharedPreferenceChangeListener(this);
            renderer.reloadPrefs(prefs);

            sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
            if (sensorManager != null) {
                activeSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR);
                if (activeSensor != null) {
                    activeSensorType = Sensor.TYPE_GAME_ROTATION_VECTOR;
                } else {
                    activeSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
                    if (activeSensor != null) {
                        activeSensorType = Sensor.TYPE_ROTATION_VECTOR;
                    } else {
                        activeSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
                        if (activeSensor != null) {
                            activeSensorType = Sensor.TYPE_ACCELEROMETER;
                        }
                    }
                }
            }
        }

        @Override
        public void onSharedPreferenceChanged(SharedPreferences sharedPreferences, String key) {
            if (renderer != null) {
                renderer.reloadPrefs(sharedPreferences);
                if (Prefs.KEY_SCENE_VERSION.equals(key) || Prefs.KEY_USE_CUSTOM_SCENE.equals(key)) {
                    renderer.reloadSceneIfNeeded(ParallaxWallpaperService.this, sharedPreferences, false);
                }
            }
        }

        @Override
        public void onSurfaceCreated(SurfaceHolder holder) {
            super.onSurfaceCreated(holder);
            surfaceReady = true;
            if (visible) {
                startLoop();
            }
        }

        @Override
        public void onSurfaceChanged(SurfaceHolder holder, int format, int width, int height) {
            super.onSurfaceChanged(holder, format, width, height);
            this.width = width;
            this.height = height;
            this.surfaceReady = width > 0 && height > 0;
            drawOneFrame(System.nanoTime());
            if (visible && surfaceReady) {
                startLoop();
            }
        }

        @Override
        public void onSurfaceDestroyed(SurfaceHolder holder) {
            surfaceReady = false;
            stopLoop();
            super.onSurfaceDestroyed(holder);
        }

        @Override
        public void onVisibilityChanged(boolean visible) {
            this.visible = visible;
            if (visible) {
                if (renderer != null) {
                    renderer.reloadPrefs(prefs);
                    renderer.reloadSceneIfNeeded(ParallaxWallpaperService.this, prefs, false);
                    renderer.resetReference();
                }
                registerSensor();
                if (surfaceReady) {
                    startLoop();
                }
            } else {
                stopLoop();
                unregisterSensor();
            }
        }

        @Override
        public void onOffsetsChanged(
                float xOffset,
                float yOffset,
                float xOffsetStep,
                float yOffsetStep,
                int xPixelOffset,
                int yPixelOffset
        ) {
            if (renderer != null && !isPreview()) {
                renderer.setPageOffset(xOffset, xOffsetStep);
            }
        }

        @Override
        public void onDestroy() {
            stopLoop();
            unregisterSensor();
            if (prefs != null) {
                prefs.unregisterOnSharedPreferenceChangeListener(this);
            }
            if (renderer != null) {
                renderer.release();
                renderer = null;
            }
            super.onDestroy();
        }

        @Override
        public void doFrame(long frameTimeNanos) {
            frameScheduled = false;
            if (!visible || !surfaceReady || renderer == null) return;
            drawOneFrame(frameTimeNanos);
            if (visible && surfaceReady) {
                frameScheduled = true;
                Choreographer.getInstance().postFrameCallback(this);
            }
        }

        private void startLoop() {
            if (!frameScheduled && visible && surfaceReady) {
                frameScheduled = true;
                Choreographer.getInstance().postFrameCallback(this);
            }
        }

        private void stopLoop() {
            if (frameScheduled) {
                Choreographer.getInstance().removeFrameCallback(this);
                frameScheduled = false;
            }
        }

        private void registerSensor() {
            if (!sensorRegistered && sensorManager != null && activeSensor != null) {
                sensorRegistered = sensorManager.registerListener(
                        this, activeSensor, SensorManager.SENSOR_DELAY_GAME
                );
            }
        }

        private void unregisterSensor() {
            if (sensorRegistered && sensorManager != null) {
                sensorManager.unregisterListener(this);
                sensorRegistered = false;
            }
        }

        private void drawOneFrame(long frameTimeNanos) {
            if (renderer == null || width <= 0 || height <= 0) return;
            SurfaceHolder holder = getSurfaceHolder();
            if (holder == null || !holder.getSurface().isValid()) return;

            Canvas canvas = null;
            try {
                try {
                    canvas = holder.lockHardwareCanvas();
                } catch (Throwable ignored) {
                    canvas = holder.lockCanvas();
                }
                if (canvas != null) {
                    renderer.draw(canvas, width, height, frameTimeNanos);
                }
            } catch (Throwable ignored) {
                // Ignore transient surface teardown exceptions
            } finally {
                if (canvas != null) {
                    try {
                        holder.unlockCanvasAndPost(canvas);
                    } catch (Throwable ignored) {
                        // Surface already released
                    }
                }
            }
        }

        @Override
        public void onSensorChanged(SensorEvent event) {
            if (!visible || renderer == null) return;
            if (activeSensorType == Sensor.TYPE_GAME_ROTATION_VECTOR
                    || activeSensorType == Sensor.TYPE_ROTATION_VECTOR) {
                renderer.onRotationVector(event.values, event.timestamp);
            } else if (activeSensorType == Sensor.TYPE_ACCELEROMETER) {
                renderer.onAccelerometer(
                        event.values[0], event.values[1], event.values[2], event.timestamp
                );
            }
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {}
    }
}
