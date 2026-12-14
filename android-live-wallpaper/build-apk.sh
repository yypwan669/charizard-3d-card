#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$SCRIPT_DIR"

SDK_DIR="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/opt/android-sdk}}"
if [[ ! -d "$SDK_DIR" ]]; then
  echo "ERROR: Android SDK not found (checked ANDROID_SDK_ROOT, ANDROID_HOME, /opt/android-sdk)" >&2
  exit 1
fi

if [[ -f "$SDK_DIR/platforms/android-35/android.jar" ]]; then
  ANDROID_JAR="$SDK_DIR/platforms/android-35/android.jar"
else
  ANDROID_JAR="$(find "$SDK_DIR/platforms" -maxdepth 2 -name android.jar | sort -V | tail -n 1)"
fi
if [[ -z "${ANDROID_JAR:-}" || ! -f "$ANDROID_JAR" ]]; then
  echo "ERROR: No android.jar found under $SDK_DIR/platforms" >&2
  exit 1
fi

if [[ -x "$SDK_DIR/build-tools/35.0.0/aapt2" ]]; then
  BT_DIR="$SDK_DIR/build-tools/35.0.0"
else
  BT_DIR="$(find "$SDK_DIR/build-tools" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)"
fi
if [[ -z "${BT_DIR:-}" || ! -x "$BT_DIR/aapt2" ]]; then
  echo "ERROR: Android build-tools not found under $SDK_DIR/build-tools" >&2
  exit 1
fi

echo "Using Android platform: $ANDROID_JAR"
echo "Using build-tools:      $BT_DIR"

BUILD_DIR="$SCRIPT_DIR/build"
DIST_DIR="$SCRIPT_DIR/dist"
OUT_APK="$DIST_DIR/charizard-25d-live-wallpaper.apk"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/assets" "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$DIST_DIR"

for layer in L1.webp L2.webp L3.webp; do
  src_layer="$REPO_ROOT/assets/rainy-umbrella/$layer"
  if [[ ! -f "$src_layer" ]]; then
    echo "ERROR: Missing built-in layer asset: $src_layer" >&2
    exit 1
  fi
  cp "$src_layer" "$BUILD_DIR/assets/$layer"
done

"$BT_DIR/aapt2" compile --dir "$SCRIPT_DIR/res" -o "$BUILD_DIR/res.zip"

"$BT_DIR/aapt2" link \
  -I "$ANDROID_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --min-sdk-version 26 \
  --target-sdk-version 35 \
  --version-code 2 \
  --version-name "2.0" \
  -A "$BUILD_DIR/assets" \
  --java "$BUILD_DIR/gen" \
  -o "$BUILD_DIR/unsigned.apk" \
  "$BUILD_DIR/res.zip"

mapfile -t JAVA_FILES < <(find "$BUILD_DIR/gen" "$SCRIPT_DIR/src" -name '*.java')
javac --release 11 -encoding UTF-8 \
  -cp "$ANDROID_JAR" \
  -d "$BUILD_DIR/classes" \
  "${JAVA_FILES[@]}"

mapfile -t CLASS_FILES < <(find "$BUILD_DIR/classes" -name '*.class')
"$BT_DIR/d8" \
  --min-api 26 \
  --lib "$ANDROID_JAR" \
  --output "$BUILD_DIR/dex" \
  "${CLASS_FILES[@]}"

python3 - "$BUILD_DIR/unsigned.apk" "$BUILD_DIR/dex/classes.dex" <<'EOF'
import sys, zipfile
apk_path, dex_path = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(apk_path, "a", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write(dex_path, arcname="classes.dex")
EOF

"$BT_DIR/zipalign" -p -f 4 "$BUILD_DIR/unsigned.apk" "$BUILD_DIR/aligned.apk"

KEYSTORE="${KEYSTORE_PATH:-$BUILD_DIR/wallpaper.keystore}"
KS_PASS="${KEYSTORE_PASS:-android123}"
KEY_ALIAS="${KEYSTORE_ALIAS:-wallpaper}"
KEY_PASS="${KEY_PASS:-$KS_PASS}"

if [[ ! -f "$KEYSTORE" ]]; then
  keytool -genkeypair \
    -keystore "$KEYSTORE" \
    -storetype PKCS12 \
    -storepass "$KS_PASS" \
    -keypass "$KEY_PASS" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=Banana3, OU=Parallax, O=Charizard3DCard, L=SH, ST=SH, C=CN" \
    -noprompt
fi

"$BT_DIR/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass "pass:$KS_PASS" \
  --ks-key-alias "$KEY_ALIAS" \
  --key-pass "pass:$KEY_PASS" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD_DIR/aligned.apk"

"$BT_DIR/apksigner" verify --verbose "$OUT_APK"
echo "Built signed APK: $OUT_APK"
