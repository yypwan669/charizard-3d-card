# charizard-3d-card

裸眼 3D 物理全息闪卡册（H5 PWA）+ Android 原生 2.5D 体感动态壁纸。

## H5 网页端能力

- **2×2 G-Buffer 物理打光闪卡**：支持 WebGL POM 视差遮挡映射、GGX PBR 高光、4 种全息镀膜、自定义卡背、本地单图生 3D（Depth Anything V2 / 极速模式）、2×2 校准导出、虚拟拆包与录屏。
- **2.5D 多层原生 RGBA 视差卡**（内置「雨夜黑伞」）：
  - 支持加载任意 2–6 层远→近原生透明 PNG/WebP 图层（`parallax-renderer.js`），实现边缘零裁切视差与双通道景深粒子特效（雨丝 / 星尘 / 余烬 / 关闭）。
  - 导入弹窗新增「**2.5D 多层**」标签，支持多图导入、远→近顺序调整与持久化保存到浏览器 IndexedDB，并兼容 JSON 备份导出/恢复与 PWA 离线缓存。

## 本地预览 H5

```bash
python3 -m http.server 8000
```

## Android 原生 2.5D 体感动态壁纸（`android-live-wallpaper/`）

基于 `WallpaperService` + `Choreographer` + 硬件加速 `Canvas` 开发，适配一加 15T（`1216×2640` / `165Hz` / ColorOS 16）等高刷 Android 机型：

- **内置「雨夜黑伞」3 层原生 RGBA + 自适应四元数陀螺仪**（无磁漂 `TYPE_GAME_ROTATION_VECTOR`，4 秒姿势自适应归中）。
- **自由换图（零存储权限）**：在 App 内点击「`＋ 自由导入图层 (2–6张)`」通过系统文件选择器多选透明图层（按文件名自动排序），已应用到桌面/锁屏的壁纸会热更新同步。
- **实时调参 & 后台零耗电**：可调节 3D 视差强度、体感灵敏度、特效密度与粒子类型；熄屏或被遮挡时自动注销传感器并暂停帧循环。

### 编译 APK

```bash
bash android-live-wallpaper/build-apk.sh
# 输出：android-live-wallpaper/dist/charizard-25d-live-wallpaper.apk
```
