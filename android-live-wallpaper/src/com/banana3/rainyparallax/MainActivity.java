package com.banana3.rainyparallax;

import android.app.Activity;
import android.app.WallpaperManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Choreographer;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.Window;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;

public final class MainActivity extends Activity
        implements SurfaceHolder.Callback, Choreographer.FrameCallback, SensorEventListener {

    private static final int REQUEST_PICK_LAYERS = 1001;

    private SurfaceView surfaceView;
    private SurfaceHolder surfaceHolder;
    private ParallaxRenderer renderer;
    private SharedPreferences prefs;

    private SensorManager sensorManager;
    private Sensor activeSensor;
    private int activeSensorType = -1;
    private boolean sensorRegistered = false;

    private boolean surfaceReady = false;
    private boolean resumed = false;
    private boolean frameScheduled = false;
    private int viewWidth = 0;
    private int viewHeight = 0;

    private LinearLayout controlCard;
    private Button expandPillBtn;
    private TextView sceneStatusTv;
    private Button resetSceneBtn;
    private final List<Button> fxButtons = new ArrayList<>();

    private float dragDownX = 0f;
    private float dragDownY = 0f;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window w = getWindow();
        w.setStatusBarColor(Color.TRANSPARENT);
        w.setNavigationBarColor(Color.TRANSPARENT);
        w.getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
        );

        prefs = Prefs.getPrefs(this);
        renderer = new ParallaxRenderer(this);
        renderer.reloadPrefs(prefs);

        initSensor();
        setContentView(buildUi());
        refreshSceneUi();
    }

    private void initSensor() {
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

    private View buildUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF070A12);

        surfaceView = new SurfaceView(this);
        surfaceHolder = surfaceView.getHolder();
        surfaceHolder.addCallback(this);
        surfaceView.setOnTouchListener((v, event) -> handlePreviewTouch(event));
        root.addView(surfaceView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        controlCard = new LinearLayout(this);
        controlCard.setOrientation(LinearLayout.VERTICAL);
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(0xCC0D1320);
        cardBg.setCornerRadius(dp(22));
        cardBg.setStroke(dp(1), 0x33FFFFFF);
        controlCard.setBackground(cardBg);
        controlCard.setPadding(dp(16), dp(14), dp(16), dp(14));

        ScrollView scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(content);

        TextView title = new TextView(this);
        title.setText("2.5D 体感动态壁纸");
        title.setTextColor(0xFFF4F7FF);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        content.addView(title);

        sceneStatusTv = new TextView(this);
        sceneStatusTv.setTextColor(0xFFA6B4D0);
        sceneStatusTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        subLp.topMargin = dp(3);
        subLp.bottomMargin = dp(10);
        content.addView(sceneStatusTv, subLp);

        // Scene selector row (custom layer import + reset to built-in)
        LinearLayout sceneRow = new LinearLayout(this);
        sceneRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams srLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        srLp.bottomMargin = dp(10);
        content.addView(sceneRow, srLp);

        Button importBtn = new Button(this);
        importBtn.setText("＋ 自由导入图层 (2–6张)");
        importBtn.setAllCaps(false);
        importBtn.setTextColor(0xFFEAF1FF);
        importBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        GradientDrawable importBg = new GradientDrawable();
        importBg.setColor(0x2A5B8CFF);
        importBg.setCornerRadius(dp(11));
        importBg.setStroke(dp(1), 0x558FB2FF);
        importBtn.setBackground(importBg);
        importBtn.setOnClickListener(v -> openLayerPicker());
        LinearLayout.LayoutParams impLp = new LinearLayout.LayoutParams(0, dp(36), 1.5f);
        impLp.rightMargin = dp(8);
        sceneRow.addView(importBtn, impLp);

        resetSceneBtn = new Button(this);
        resetSceneBtn.setText("恢复雨夜黑伞");
        resetSceneBtn.setAllCaps(false);
        resetSceneBtn.setTextColor(0xFFD8E1F5);
        resetSceneBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        GradientDrawable resetBg = new GradientDrawable();
        resetBg.setColor(0x1EFFFFFF);
        resetBg.setCornerRadius(dp(11));
        resetBg.setStroke(dp(1), 0x33FFFFFF);
        resetSceneBtn.setBackground(resetBg);
        resetSceneBtn.setOnClickListener(v -> {
            CustomSceneStore.clearCustomScene(this);
            renderer.reloadSceneIfNeeded(this, prefs, true);
            refreshSceneUi();
            Toast.makeText(this, "已恢复内置「雨夜黑伞」3层景深", Toast.LENGTH_SHORT).show();
        });
        sceneRow.addView(resetSceneBtn, new LinearLayout.LayoutParams(0, dp(36), 1f));

        // FX chips row
        TextView fxLabel = new TextView(this);
        fxLabel.setText("氛围粒子特效");
        fxLabel.setTextColor(0xFFDCE4F7);
        fxLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        LinearLayout.LayoutParams flLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        flLp.bottomMargin = dp(5);
        content.addView(fxLabel, flLp);

        LinearLayout fxRow = new LinearLayout(this);
        fxRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams frLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        frLp.bottomMargin = dp(10);
        content.addView(fxRow, frLp);

        String[][] fxSpecs = {
                {"rain", "雨丝"},
                {"stars", "星尘"},
                {"embers", "余烬"},
                {"none", "关闭"},
        };
        for (int i = 0; i < fxSpecs.length; i++) {
            final String fxKey = fxSpecs[i][0];
            Button btn = new Button(this);
            btn.setText(fxSpecs[i][1]);
            btn.setTag(fxKey);
            btn.setAllCaps(false);
            btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            btn.setOnClickListener(v -> {
                Prefs.setFxType(prefs, fxKey);
                renderer.reloadPrefs(prefs);
                refreshFxButtons();
            });
            LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(0, dp(32), 1f);
            if (i < fxSpecs.length - 1) blp.rightMargin = dp(6);
            fxRow.addView(btn, blp);
            fxButtons.add(btn);
        }
        refreshFxButtons();

        // Sliders
        content.addView(buildSliderRow(
                "3D 视差强度",
                0,
                160,
                Math.round(Prefs.getParallaxStrength(prefs) * 100f),
                progress -> {
                    Prefs.setParallaxStrength(prefs, progress / 100f);
                    renderer.reloadPrefs(prefs);
                }
        ));

        content.addView(buildSliderRow(
                "体感灵敏度",
                40,
                180,
                Math.round(Prefs.getGyroSensitivity(prefs) * 100f),
                progress -> {
                    Prefs.setGyroSensitivity(prefs, progress / 100f);
                    renderer.reloadPrefs(prefs);
                }
        ));

        content.addView(buildSliderRow(
                "特效密度",
                0,
                160,
                Math.round(Prefs.getRainIntensity(prefs) * 100f),
                progress -> {
                    Prefs.setRainIntensity(prefs, progress / 100f);
                    renderer.reloadPrefs(prefs);
                }
        ));

        // Toggles row
        LinearLayout toggleRow = new LinearLayout(this);
        toggleRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams trLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        trLp.topMargin = dp(2);
        trLp.bottomMargin = dp(10);
        content.addView(toggleRow, trLp);

        toggleRow.addView(buildSwitchItem("陀螺仪体感", Prefs.isGyroEnabled(prefs), checked -> {
            Prefs.setGyroEnabled(prefs, checked);
            renderer.reloadPrefs(prefs);
            if (checked) renderer.resetReference();
        }), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        toggleRow.addView(buildSwitchItem("自动微动呼吸", Prefs.isIdleMotionEnabled(prefs), checked -> {
            Prefs.setIdleMotionEnabled(prefs, checked);
            renderer.reloadPrefs(prefs);
        }), new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        int maxScrollH = Math.round(getResources().getDisplayMetrics().heightPixels * 0.46f);
        controlCard.addView(scroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                Math.min(maxScrollH, dp(360))
        ));

        // Action buttons pinned at bottom of card
        LinearLayout btnRow = new LinearLayout(this);
        btnRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams brLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        brLp.topMargin = dp(8);
        controlCard.addView(btnRow, brLp);

        Button applyBtn = new Button(this);
        applyBtn.setText("设为系统动态壁纸");
        applyBtn.setAllCaps(false);
        applyBtn.setTextColor(Color.WHITE);
        applyBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        applyBtn.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable applyBg = new GradientDrawable();
        applyBg.setColor(0xFF4B7BFF);
        applyBg.setCornerRadius(dp(14));
        applyBtn.setBackground(applyBg);
        applyBtn.setOnClickListener(v -> openLiveWallpaperPicker());
        LinearLayout.LayoutParams applyLp = new LinearLayout.LayoutParams(0, dp(44), 1.6f);
        applyLp.rightMargin = dp(10);
        btnRow.addView(applyBtn, applyLp);

        Button collapseBtn = new Button(this);
        collapseBtn.setText("收起面板");
        collapseBtn.setAllCaps(false);
        collapseBtn.setTextColor(0xFFD8E1F5);
        collapseBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        GradientDrawable collapseBg = new GradientDrawable();
        collapseBg.setColor(0x22FFFFFF);
        collapseBg.setCornerRadius(dp(14));
        collapseBg.setStroke(dp(1), 0x33FFFFFF);
        collapseBtn.setBackground(collapseBg);
        collapseBtn.setOnClickListener(v -> setPanelCollapsed(true));
        btnRow.addView(collapseBtn, new LinearLayout.LayoutParams(0, dp(44), 0.9f));

        FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT,
                Gravity.BOTTOM
        );
        cardLp.leftMargin = dp(14);
        cardLp.rightMargin = dp(14);
        cardLp.bottomMargin = dp(18);
        root.addView(controlCard, cardLp);

        expandPillBtn = new Button(this);
        expandPillBtn.setText("⚙ 调参 / 换图");
        expandPillBtn.setAllCaps(false);
        expandPillBtn.setTextColor(0xFFF4F7FF);
        expandPillBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        GradientDrawable pillBg = new GradientDrawable();
        pillBg.setColor(0xCC0D1320);
        pillBg.setCornerRadius(dp(20));
        pillBg.setStroke(dp(1), 0x44FFFFFF);
        expandPillBtn.setBackground(pillBg);
        expandPillBtn.setPadding(dp(16), 0, dp(16), 0);
        expandPillBtn.setVisibility(View.GONE);
        expandPillBtn.setOnClickListener(v -> setPanelCollapsed(false));

        FrameLayout.LayoutParams pillLp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.WRAP_CONTENT,
                dp(40),
                Gravity.BOTTOM | Gravity.END
        );
        pillLp.rightMargin = dp(16);
        pillLp.bottomMargin = dp(24);
        root.addView(expandPillBtn, pillLp);

        root.setOnApplyWindowInsetsListener((v, insets) -> {
            int bottomInset = insets.getSystemWindowInsetBottom();
            FrameLayout.LayoutParams lpCard = (FrameLayout.LayoutParams) controlCard.getLayoutParams();
            lpCard.bottomMargin = dp(18) + bottomInset;
            controlCard.setLayoutParams(lpCard);

            FrameLayout.LayoutParams lpPill = (FrameLayout.LayoutParams) expandPillBtn.getLayoutParams();
            lpPill.bottomMargin = dp(24) + bottomInset;
            expandPillBtn.setLayoutParams(lpPill);
            return insets;
        });

        return root;
    }

    private void refreshFxButtons() {
        String current = Prefs.getFxType(prefs);
        for (Button btn : fxButtons) {
            boolean active = current.equals(btn.getTag());
            GradientDrawable bg = new GradientDrawable();
            bg.setCornerRadius(dp(9));
            if (active) {
                bg.setColor(0xFFFFB84D);
                btn.setTextColor(0xFF141210);
                btn.setTypeface(Typeface.DEFAULT_BOLD);
            } else {
                bg.setColor(0x18FFFFFF);
                bg.setStroke(dp(1), 0x26FFFFFF);
                btn.setTextColor(0xFFD0D8EC);
                btn.setTypeface(Typeface.DEFAULT);
            }
            btn.setBackground(bg);
        }
    }

    private void refreshSceneUi() {
        boolean custom = Prefs.isUseCustomScene(prefs);
        int count = Prefs.getCustomLayerCount(prefs);
        if (custom && count >= 2) {
            sceneStatusTv.setText("当前：自定义 " + count + " 层 2.5D 图景（倾斜手机体验视差）");
            resetSceneBtn.setEnabled(true);
            resetSceneBtn.setAlpha(1.0f);
        } else {
            sceneStatusTv.setText("当前：内置「雨夜黑伞」3层 · 一加 15T 高刷适配");
            resetSceneBtn.setEnabled(false);
            resetSceneBtn.setAlpha(0.45f);
        }
    }

    private void openLayerPicker() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try {
            startActivityForResult(intent, REQUEST_PICK_LAYERS);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "无法打开系统文件选择器", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_PICK_LAYERS || resultCode != RESULT_OK || data == null) return;

        final List<Uri> uris = new ArrayList<>();
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri u = clip.getItemAt(i).getUri();
                if (u != null) uris.add(u);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }

        if (uris.size() < 2) {
            Toast.makeText(this, "请一次多选 2–6 张按远→近排序的透明图层（如 L1、L2、L3）", Toast.LENGTH_LONG).show();
            return;
        }

        Toast.makeText(this, "正在导入 " + Math.min(6, uris.size()) + " 张图层...", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            try {
                final int count = CustomSceneStore.importFromUris(MainActivity.this, uris);
                runOnUiThread(() -> {
                    if (renderer != null) {
                        renderer.reloadSceneIfNeeded(MainActivity.this, prefs, true);
                    }
                    refreshSceneUi();
                    Toast.makeText(
                            MainActivity.this,
                            "已导入 " + count + " 层自定义壁纸，桌面壁纸将自动同步更新",
                            Toast.LENGTH_LONG
                    ).show();
                });
            } catch (final Exception e) {
                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "导入失败：" + (e.getMessage() != null ? e.getMessage() : "图片格式不支持"),
                        Toast.LENGTH_LONG
                ).show());
            }
        }).start();
    }

    private interface IntConsumer {
        void accept(int val);
    }

    private interface BoolConsumer {
        void accept(boolean val);
    }

    private View buildSliderRow(String label, int minVal, int maxVal, int initial, IntConsumer onChange) {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        lp.bottomMargin = dp(6);
        box.setLayoutParams(lp);

        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        TextView nameTv = new TextView(this);
        nameTv.setText(label);
        nameTv.setTextColor(0xFFDCE4F7);
        nameTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        head.addView(nameTv, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView valTv = new TextView(this);
        int clampedInit = Math.max(minVal, Math.min(maxVal, initial));
        valTv.setText(clampedInit + "%");
        valTv.setTextColor(0xFF8FB2FF);
        valTv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        head.addView(valTv);
        box.addView(head);

        SeekBar bar = new SeekBar(this);
        bar.setMax(maxVal - minVal);
        bar.setProgress(clampedInit - minVal);
        bar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                int realVal = minVal + progress;
                valTv.setText(realVal + "%");
                if (fromUser) {
                    onChange.accept(realVal);
                }
            }

            @Override
            public void onStartTrackingTouch(SeekBar seekBar) {}

            @Override
            public void onStopTrackingTouch(SeekBar seekBar) {}
        });
        box.addView(bar);
        return box;
    }

    private View buildSwitchItem(String label, boolean checked, BoolConsumer onChange) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        Switch sw = new Switch(this);
        sw.setChecked(checked);
        sw.setText(label + "  ");
        sw.setTextColor(0xFFDCE4F7);
        sw.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        sw.setOnCheckedChangeListener((btn, isChecked) -> onChange.accept(isChecked));
        row.addView(sw);
        return row;
    }

    private void setPanelCollapsed(boolean collapsed) {
        controlCard.setVisibility(collapsed ? View.GONE : View.VISIBLE);
        expandPillBtn.setVisibility(collapsed ? View.VISIBLE : View.GONE);
    }

    private boolean handlePreviewTouch(MotionEvent event) {
        if (renderer == null || viewWidth <= 0 || viewHeight <= 0) return false;
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                dragDownX = event.getX();
                dragDownY = event.getY();
                return true;
            case MotionEvent.ACTION_MOVE:
                float nx = (event.getX() - dragDownX) / (viewWidth * 0.28f);
                float ny = (event.getY() - dragDownY) / (viewHeight * 0.22f);
                renderer.setTouchTilt(nx, ny);
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                renderer.setTouchTilt(0f, 0f);
                return true;
            default:
                return false;
        }
    }

    private void openLiveWallpaperPicker() {
        ComponentName component = new ComponentName(this, ParallaxWallpaperService.class);
        try {
            Intent intent = new Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER);
            intent.putExtra(WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT, component);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            try {
                Intent chooser = new Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER);
                startActivity(chooser);
                Toast.makeText(this, "请在列表中选择「2.5D 全息视差 · 体感动态壁纸」", Toast.LENGTH_LONG).show();
            } catch (ActivityNotFoundException e2) {
                Toast.makeText(this, "请前往系统「壁纸与个性化 → 动态壁纸」选择本壁纸", Toast.LENGTH_LONG).show();
            }
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (renderer != null) {
            renderer.reloadPrefs(prefs);
            renderer.reloadSceneIfNeeded(this, prefs, false);
            renderer.resetReference();
        }
        refreshSceneUi();
        refreshFxButtons();
        registerSensor();
        if (surfaceReady) {
            startLoop();
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        stopLoop();
        unregisterSensor();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        stopLoop();
        unregisterSensor();
        if (renderer != null) {
            renderer.release();
            renderer = null;
        }
        super.onDestroy();
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        surfaceReady = true;
        if (resumed) {
            startLoop();
        }
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        viewWidth = width;
        viewHeight = height;
        surfaceReady = width > 0 && height > 0;
        drawOneFrame(System.nanoTime());
        if (resumed && surfaceReady) {
            startLoop();
        }
    }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        surfaceReady = false;
        stopLoop();
    }

    @Override
    public void doFrame(long frameTimeNanos) {
        frameScheduled = false;
        if (!resumed || !surfaceReady || renderer == null) return;
        drawOneFrame(frameTimeNanos);
        if (resumed && surfaceReady) {
            frameScheduled = true;
            Choreographer.getInstance().postFrameCallback(this);
        }
    }

    private void startLoop() {
        if (!frameScheduled && resumed && surfaceReady) {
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
        if (renderer == null || surfaceHolder == null || viewWidth <= 0 || viewHeight <= 0) return;
        if (!surfaceHolder.getSurface().isValid()) return;

        Canvas canvas = null;
        try {
            try {
                canvas = surfaceHolder.lockHardwareCanvas();
            } catch (Throwable ignored) {
                canvas = surfaceHolder.lockCanvas();
            }
            if (canvas != null) {
                renderer.draw(canvas, viewWidth, viewHeight, frameTimeNanos);
            }
        } catch (Throwable ignored) {
            // Ignore transient surface release
        } finally {
            if (canvas != null) {
                try {
                    surfaceHolder.unlockCanvasAndPost(canvas);
                } catch (Throwable ignored) {
                    // Surface already released
                }
            }
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (!resumed || renderer == null) return;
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

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
        ));
    }
}
