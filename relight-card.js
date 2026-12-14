/**
 * <relight-card> — Zero-Dependency Single-File WebGL G-Buffer 3D Parallax & Holographic Relighting Web Component
 *
 * Consumes a single 2x2 Gemini Nano Banana 3 G-Buffer image:
 *   Top-Left     (Q1): RGB Albedo
 *   Top-Right    (Q2): Metric Depth (near = white, far = black)
 *   Bottom-Left  (Q3): OpenGL Tangent-Space 3D Normal Map
 *   Bottom-Right (Q4): Subject / Foil Mask
 *
 * Features:
 *   - Parallax Occlusion Mapping (POM) with 32-step raymarch + 6-step binary refinement + edge anti-tear guard
 *   - Real-time Cook-Torrance GGX PBR spotlight relighting + 8-step heightfield soft self-shadowing
 *   - Mask-aware metallic armor specular + Fresnel rim + 4 collector Holographic Foil finishes
 *   - Full 360° drag-to-orbit rotation, wide-angle tilt (up to 45° hover / ±58° pitch / 360° yaw),
 *     metallic layered slab edge thickness, and embossed holographic collector card back
 *   - Smooth 2D Flat <-> 3D Relit awakening morph + glowing sweep wave (`reveal` 0..1)
 *   - Live G-Buffer X-Ray & Clay Sculpt debug views
 *   - Mouse, touch, drag inertia, and mobile gyroscope linkage with damped spring physics
 *   - Optional browser-side edge-anti-tear height smoothing (`auto-smooth`) for raw 2x2 sheets
 *
 * Zero external dependencies. Drop into any HTML page via <script type="module" src="relight-card.js"></script>.
 */

import { ParallaxLayerRenderer } from './parallax-renderer.js';

const VERT_SRC = `#version 100
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// ~200-line zero-dependency WebGL 1.0 Fragment Shader: POM + GGX Relight + Relief Shadows + Holographic Foil
const FRAG_SRC = `#version 100
precision highp float;

varying vec2 vUv;

uniform sampler2D uTex;
uniform vec2  uTexSize;       // Full 2x2 texture size in pixels
uniform vec2  uTilt;          // Normalized tangent view tilt (-1.45..1.45)
uniform vec3  uLightPos;      // Dynamic spotlight position in card tangent space
uniform vec3  uLightColor;    // Key spotlight RGB tint
uniform vec3  uRimColor;      // Secondary rim light RGB tint
uniform float uDepth;         // POM depth amplitude (0.0 .. 0.14, default 0.068)
uniform float uNormalScale;   // Normal relief strength (0.0 .. 2.2, default 1.28)
uniform float uLightPower;    // Spotlight intensity (0.0 .. 2.5, default 1.38)
uniform float uAmbient;       // Base ambient fill (0.15 .. 1.0, default 0.36)
uniform float uMetallic;      // Armor specular/metallic boost (0.0 .. 1.5, default 0.92)
uniform float uShadowStr;     // Heightfield self-shadow strength (0.0 .. 1.0, default 0.58)
uniform float uFoil;          // Holographic foil intensity (0.0 .. 1.6, default 0.88)
uniform int   uFoilMode;      // 0: Prism Rainbow, 1: Cosmos Starlight, 2: Gilded Etch, 3: Pure PBR
uniform float uReveal;        // 0.0 = dead flat 2D card, 1.0 = full 3D relit holo card
uniform float uWavePos;       // Awakening light sweep progress (-0.4 .. 1.5)
uniform float uTime;          // Elapsed seconds for micro-shimmer
uniform int   uDebugMode;     // 0: Final, 1: Albedo, 2: Depth, 3: Normal, 4: Mask, 5: 2x2 Quad, 6: Clay Relight

// Half-texel guarded 2x2 quadrant sampler (prevents cross-quadrant bilinear bleeding)
vec2 qUv(vec2 uv, vec2 q) {
  vec2 pad = 2.0 / max(uTexSize * 0.5, vec2(64.0));
  vec2 c = clamp(uv, pad, 1.0 - pad);
  return (q + c) * 0.5;
}

vec3 sampleAlbedo(vec2 uv) { return texture2D(uTex, qUv(uv, vec2(0.0, 1.0))).rgb; }
float sampleDepth(vec2 uv) { return texture2D(uTex, qUv(uv, vec2(1.0, 1.0))).r; }
vec3 sampleNormalRaw(vec2 uv) { return texture2D(uTex, qUv(uv, vec2(0.0, 0.0))).rgb; }
float sampleMask(vec2 uv)  { return texture2D(uTex, qUv(uv, vec2(1.0, 0.0))).r; }

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 holoSpectrum(float t) {
  return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
}

// Parallax Occlusion Mapping (centered depth pivot + 32 linear steps + 6 binary refinement steps)
vec2 parallaxOcclusion(vec2 uv, vec3 viewDir, float depthAmp, out float hitDepth) {
  float edgeDist = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
  float borderGuard = smoothstep(0.0, 0.048, edgeDist);
  float amp = depthAmp * borderGuard;
  if (amp < 0.0005) {
    hitDepth = sampleDepth(uv);
    return uv;
  }

  vec2 maxShift = (viewDir.xy / max(viewDir.z, 0.52)) * amp;
  // Center pivot at mid-depth (0.45): foreground pops OUT, background sinks DEEP
  vec2 startUv = uv + maxShift * 0.55;
  vec2 endUv   = uv - maxShift * 0.45;
  vec2 deltaUv = (endUv - startUv) / 32.0;

  float curLayer = 1.0;
  float layerStep = 1.0 / 32.0;
  vec2 curUv = startUv;
  float curH = sampleDepth(curUv);

  for (int i = 0; i < 32; i++) {
    if (curLayer <= curH) break;
    curUv += deltaUv;
    curLayer -= layerStep;
    curH = sampleDepth(curUv);
  }

  // 6-step binary search refinement for razor-sharp, stair-step-free silhouettes
  vec2 loUv = curUv - deltaUv;
  vec2 hiUv = curUv;
  float loL = curLayer + layerStep;
  float hiL = curLayer;
  for (int j = 0; j < 6; j++) {
    vec2 midUv = 0.5 * (loUv + hiUv);
    float midL = 0.5 * (loL + hiL);
    float midH = sampleDepth(midUv);
    if (midL > midH) { loUv = midUv; loL = midL; }
    else             { hiUv = midUv; hiL = midL; }
  }

  vec2 finalUv = 0.5 * (loUv + hiUv);
  hitDepth = sampleDepth(finalUv);
  return clamp(finalUv, vec2(0.002), vec2(0.998));
}

// Fast 8-step heightfield soft relief shadow toward dynamic key light
float reliefShadow(vec2 uv, float baseH, vec3 lightDir, float depthAmp) {
  if (uShadowStr <= 0.001 || depthAmp <= 0.001) return 1.0;
  vec2 stepUv = (lightDir.xy / max(lightDir.z, 0.35)) * depthAmp * 0.14;
  float occ = 0.0;
  for (int i = 1; i <= 8; i++) {
    float fi = float(i);
    vec2 sUv = uv + stepUv * fi;
    float sH = sampleDepth(sUv);
    float rayH = baseH + lightDir.z * (fi * 0.055);
    float diff = sH - rayH;
    if (diff > 0.0) {
      occ = max(occ, diff * (1.0 - fi / 9.5) * 4.8);
    }
  }
  return clamp(1.0 - occ * uShadowStr, 0.28, 1.0);
}

// Cook-Torrance GGX Microfacet Specular BRDF
float ggxSpecular(vec3 N, vec3 V, vec3 L, float roughness) {
  vec3 H = normalize(V + L);
  float NdotH = max(dot(N, H), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotL = max(dot(N, L), 0.001);
  float a = roughness * roughness;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159 * denom * denom + 1e-5);
  float k = (roughness + 1.0) * (roughness + 1.0) * 0.125;
  float Gv = NdotV / (NdotV * (1.0 - k) + k);
  float Gl = NdotL / (NdotL * (1.0 - k) + k);
  return (D * Gv * Gl) / (4.0 * NdotV * NdotL + 0.001);
}

// Multi-layer Cosmos Starlight Glitter (shifts at separate parallax planes)
float cosmosSparkle(vec2 uv, vec2 tilt, float mask) {
  float stars = 0.0;
  for (int layer = 0; layer < 2; layer++) {
    float fl = float(layer);
    vec2 grid = (uv + tilt * (0.045 + fl * 0.035)) * (34.0 + fl * 26.0);
    vec2 id = floor(grid);
    vec2 f = fract(grid) - 0.5;
    float rnd = hash21(id + fl * 17.3);
    vec2 off = vec2(hash21(id * 1.7 + 3.1), hash21(id * 2.3 + 9.7)) - 0.5;
    vec2 p = f - off * 0.55;
    float d = length(p);
    float crossFlare = exp(-abs(p.x) * 28.0) * exp(-abs(p.y) * 5.5)
                     + exp(-abs(p.y) * 28.0) * exp(-abs(p.x) * 5.5);
    float core = smoothstep(0.16, 0.0, d);
    float twinkle = pow(0.5 + 0.5 * sin(rnd * 25.0 + tilt.x * 11.0 - tilt.y * 9.0 + uTime * 1.4), 5.0);
    stars += step(0.72, rnd) * (core + crossFlare * 0.65) * twinkle;
  }
  return stars * mix(1.0, 0.48, mask);
}

void main() {
  if (uDebugMode == 5) {
    vec3 col = texture2D(uTex, vUv).rgb;
    float gx = smoothstep(0.003, 0.0, abs(vUv.x - 0.5));
    float gy = smoothstep(0.003, 0.0, abs(vUv.y - 0.5));
    col = mix(col, vec3(0.45, 0.85, 1.0), max(gx, gy) * 0.85);
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  float rev = clamp(uReveal, 0.0, 1.0);

  // Off-axis perspective view vector locked to physical 3D rotation
  vec2 centered = vUv - 0.5;
  vec3 camPos = vec3(-uTilt.x * 1.05, uTilt.y * 1.05, 1.25);
  vec3 V = normalize(camPos - vec3(centered * 0.42, 0.0));

  float hitDepth = 0.0;
  vec2 pomUv = parallaxOcclusion(vUv, V, uDepth * rev, hitDepth);

  vec3 albedo = sampleAlbedo(pomUv);
  vec3 rawN   = sampleNormalRaw(pomUv);
  float mask  = sampleMask(pomUv);

  if (uDebugMode == 1) { gl_FragColor = vec4(sampleAlbedo(vUv), 1.0); return; }
  if (uDebugMode == 2) {
    float d = sampleDepth(vUv);
    vec3 heat = mix(vec3(0.05, 0.08, 0.22), vec3(0.18, 0.78, 0.98), smoothstep(0.0, 0.65, d));
    heat = mix(heat, vec3(1.0, 0.96, 0.82), smoothstep(0.65, 1.0, d));
    gl_FragColor = vec4(mix(vec3(d), heat, 0.35), 1.0);
    return;
  }
  if (uDebugMode == 3) { gl_FragColor = vec4(sampleNormalRaw(vUv), 1.0); return; }
  if (uDebugMode == 4) { gl_FragColor = vec4(vec3(sampleMask(vUv)), 1.0); return; }

  vec3 N = normalize(vec3((rawN.xy * 2.0 - 1.0) * uNormalScale, max(rawN.z * 2.0 - 1.0, 0.15)));

  vec3 surfPos = vec3(centered.x * 2.0, centered.y * 2.0, (hitDepth - 0.45) * 0.42);
  vec3 toLight = uLightPos - surfPos;
  float dist = length(toLight);
  vec3 L = toLight / max(dist, 0.001);

  float atten = 1.0 / (1.0 + 0.22 * dist * dist);
  float spotBeam = smoothstep(2.45, 0.15, dist) * 0.65 + 0.35;

  float NdotL = max(dot(N, L), 0.0);
  float wrapDiff = clamp((dot(N, L) + 0.28) / 1.28, 0.0, 1.0);
  float shadow = reliefShadow(pomUv, hitDepth, L, uDepth * rev);

  float luma = dot(albedo, vec3(0.299, 0.587, 0.114));
  float maxC = max(albedo.r, max(albedo.g, albedo.b));
  float minC = min(albedo.r, min(albedo.g, albedo.b));
  float sat  = (maxC - minC) / (maxC + 0.001);
  float armorMetal = clamp(mask * (0.48 + 0.52 * smoothstep(0.18, 0.78, luma)) * uMetallic, 0.0, 1.0);
  float roughness  = mix(0.46, 0.17, armorMetal);

  float specBroad = ggxSpecular(N, V, L, roughness);
  float specSharp = ggxSpecular(N, V, L, 0.09) * 0.45;
  vec3 specTint   = mix(vec3(1.0), albedo * 1.45 + 0.25, armorMetal * 0.62);
  vec3 specular   = (specBroad * 0.65 + specSharp * (0.35 + 0.65 * armorMetal)) * specTint * uLightColor * NdotL * shadow;

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.1);
  vec3 rimDir = normalize(vec3(-uLightPos.x, -uLightPos.y * 0.6, 0.65));
  float rimAlign = clamp(dot(N, rimDir) * 0.5 + 0.5, 0.0, 1.0);
  vec3 rimLight = uRimColor * fresnel * (0.28 + 0.72 * rimAlign) * (0.35 + 0.65 * mask) * uLightPower * 0.55;

  if (uDebugMode == 6) {
    vec3 clayBase = mix(vec3(0.42, 0.44, 0.48), vec3(0.76, 0.78, 0.84), mask);
    vec3 clay = clayBase * (0.22 + wrapDiff * shadow * uLightPower * atten * 0.95)
              + vec3(1.0, 0.96, 0.90) * (specBroad * 0.55 + specSharp * 0.4) * NdotL * shadow * atten
              + rimLight * 0.8;
    clay = clay / (clay + vec3(0.65));
    gl_FragColor = vec4(pow(clay, vec3(0.95)), 1.0);
    return;
  }

  vec3 keyDiff = uLightColor * wrapDiff * shadow * atten * spotBeam * uLightPower;
  vec3 litColor = albedo * (uAmbient + keyDiff * 0.86) + specular * atten * uLightPower * 0.72 + rimLight;

  vec3 foilGlow = vec3(0.0);
  if (uFoil > 0.001 && uFoilMode != 3) {
    vec3 H = normalize(V + L);
    float ndh = max(dot(N, H), 0.0);
    float inkGuard = 0.24 + 0.76 * smoothstep(0.06, 0.48, luma);
    float diag = dot(pomUv, vec2(0.72, 0.69));
    float normalWarp = dot(N.xy, vec2(0.85, -0.70));
    float phase = diag * 1.65 + normalWarp * 0.95 + uTilt.x * 1.55 - uTilt.y * 1.25;

    if (uFoilMode == 0) {
      vec3 rainbow = holoSpectrum(phase);
      rainbow = mix(vec3(dot(rainbow, vec3(0.333))), rainbow, 1.25);
      float beam1 = exp(-pow((diag - 0.52 + uTilt.x * 0.36 - uTilt.y * 0.28), 2.0) * 26.0);
      float beam2 = exp(-pow((diag - 0.18 + uTilt.x * 0.28 - uTilt.y * 0.20), 2.0) * 38.0) * 0.55;
      float bgRibbon = (1.0 - mask * 0.78) * (0.08 + 0.92 * (beam1 + beam2));
      float ridgeCatch = pow(ndh, 11.0) * 1.15 + fresnel * 0.62 + smoothstep(0.55, 0.95, sat) * beam1 * 0.28;
      float armorFoil = mask * ridgeCatch * (0.45 + 0.55 * armorMetal);
      float sparkle = cosmosSparkle(pomUv, uTilt, mask * 0.65) * (0.45 + 0.55 * beam1);
      vec3 prism = rainbow * (bgRibbon * 0.62 + armorFoil * 0.95) * mix(vec3(1.0), albedo * 1.5 + 0.25, 0.38);
      foilGlow = prism * inkGuard + mix(vec3(1.0), rainbow, 0.5) * sparkle * 0.75;
    } else if (uFoilMode == 1) {
      vec3 opal = holoSpectrum(phase * 0.85 + 0.18);
      float stars = cosmosSparkle(pomUv, uTilt, mask * 0.55);
      float sweep = exp(-pow((diag - 0.5 + uTilt.x * 0.34 - uTilt.y * 0.26), 2.0) * 20.0);
      foilGlow = mix(vec3(1.0, 0.98, 0.92), opal, 0.45) * stars * 1.45
               + opal * (sweep * (1.0 - mask * 0.65) * 0.34 + fresnel * 0.42) * inkGuard;
    } else if (uFoilMode == 2) {
      float fineBrushed = 0.86 + 0.14 * sin((pomUv.x * 520.0 - pomUv.y * 260.0) + N.x * 18.0);
      vec3 gold = mix(vec3(1.0, 0.76, 0.28), vec3(1.0, 0.95, 0.72), pow(ndh, 5.0));
      float sheen = exp(-pow((diag - 0.5 + uTilt.x * 0.38 - uTilt.y * 0.28), 2.0) * 22.0);
      foilGlow = gold * ((sheen * 0.75 + pow(ndh, 10.0) * 1.05) * fineBrushed + fresnel * 0.45) * (0.42 + 0.58 * mask) * inkGuard;
    }

    float angleWake = clamp(0.18 + length(uTilt) * 1.0 + pow(ndh, 4.0) * 0.5, 0.0, 1.3);
    litColor += foilGlow * uFoil * angleWake * 0.62;
  }

  vec3 cardN = normalize(vec3(uTilt.x * 0.08, -uTilt.y * 0.08, 1.0));
  float glaze = pow(max(dot(cardN, normalize(V + L)), 0.0), 54.0) * 0.22 * uLightPower;
  litColor += mix(vec3(1.0), holoSpectrum(uTilt.x + vUv.y), uFoil * 0.28) * glaze;

  litColor = max(vec3(0.0), litColor);
  litColor = (litColor * (2.51 * litColor + 0.03)) / (litColor * (2.43 * litColor + 0.59) + 0.14);
  litColor = mix(albedo * 0.25 + litColor * 0.75, litColor, 0.82);

  float frameRim = smoothstep(0.022, 0.004, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
  litColor += mix(vec3(0.95, 0.86, 0.66), uRimColor, 0.45) * frameRim * (0.22 + 0.35 * min(length(uTilt), 1.2)) * rev;

  vec3 flat2D = sampleAlbedo(vUv);
  float diagCoord = vUv.x * 0.55 + (1.0 - vUv.y) * 0.45;
  float waveEdge = smoothstep(uWavePos - 0.14, uWavePos + 0.02, diagCoord);
  float localReveal = (uWavePos > -0.35 && uWavePos < 1.45) ? (1.0 - waveEdge) * rev : rev;
  float scanGlow = (uWavePos > -0.35 && uWavePos < 1.45)
    ? exp(-pow((diagCoord - uWavePos) * 26.0, 2.0)) * rev
    : 0.0;

  vec3 finalColor = mix(flat2D, litColor, localReveal);
  finalColor += mix(vec3(0.45, 0.92, 1.0), vec3(1.0, 0.88, 0.55), 0.45) * scanGlow * 0.95;

  gl_FragColor = vec4(clamp(finalColor, 0.0, 1.0), 1.0);
}
`;

// 4 Built-In Collector Card Backs (Zero-Dependency Procedural SVG + Dynamic Holo Glare)
const CARD_BACKS = {
  gemini: `
<svg class="back-art" viewBox="0 0 400 600" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
  <defs>
    <radialGradient id="gmBg" cx="50%" cy="47%" r="68%">
      <stop offset="0%" stop-color="#172b5e"/>
      <stop offset="46%" stop-color="#0b132b"/>
      <stop offset="100%" stop-color="#040712"/>
    </radialGradient>
    <radialGradient id="gmGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#60a5fa" stop-opacity="0.52"/>
      <stop offset="42%" stop-color="#9b72cb" stop-opacity="0.24"/>
      <stop offset="75%" stop-color="#d96570" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="gmStar" x1="10%" y1="8%" x2="92%" y2="92%">
      <stop offset="0%" stop-color="#a8e6ff"/>
      <stop offset="22%" stop-color="#4796e3"/>
      <stop offset="52%" stop-color="#9177c7"/>
      <stop offset="78%" stop-color="#da6678"/>
      <stop offset="100%" stop-color="#ffd599"/>
    </linearGradient>
    <linearGradient id="gmFrame" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#7cd4ff"/>
      <stop offset="35%" stop-color="#6d83f2"/>
      <stop offset="70%" stop-color="#c37ae0"/>
      <stop offset="100%" stop-color="#ffd696"/>
    </linearGradient>
    <linearGradient id="gmOrbit" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#5ec8ff" stop-opacity="0.1"/>
      <stop offset="50%" stop-color="#b794ff" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#ff9ea8" stop-opacity="0.15"/>
    </linearGradient>
    <pattern id="gmDots" width="20" height="20" patternUnits="userSpaceOnUse">
      <circle cx="10" cy="10" r="0.85" fill="rgba(148,197,255,0.16)"/>
      <path d="M0 10 H20 M10 0 V20" stroke="rgba(116,158,255,0.045)" stroke-width="0.6"/>
    </pattern>
  </defs>

  <rect width="400" height="600" fill="url(#gmBg)"/>
  <rect width="400" height="600" fill="url(#gmDots)"/>

  <!-- Subtle Radial Starburst Beams -->
  <g transform="translate(200, 290)" stroke="url(#gmFrame)" opacity="0.16" stroke-width="1">
    <line x1="0" y1="-210" x2="0" y2="210"/>
    <line x1="-165" y1="0" x2="165" y2="0"/>
    <line x1="-130" y1="-130" x2="130" y2="130"/>
    <line x1="130" y1="-130" x2="-130" y2="130"/>
  </g>

  <!-- Double Sapphire-Prism Collector Frame -->
  <rect x="16" y="16" width="368" height="568" rx="18" fill="none" stroke="url(#gmFrame)" stroke-width="2.2" opacity="0.92"/>
  <rect x="26" y="26" width="348" height="548" rx="13" fill="none" stroke="url(#gmFrame)" stroke-width="0.9" opacity="0.48"/>

  <!-- Four Corner Micro Gemini Sparkles -->
  <g fill="url(#gmFrame)" opacity="0.9">
    <path d="M44,34 C44.5,41 47,43.5 54,44 C47,44.5 44.5,47 44,54 C43.5,47 41,44.5 34,44 C41,43.5 43.5,41 44,34 Z"/>
    <path d="M356,34 C356.5,41 359,43.5 366,44 C359,44.5 356.5,47 356,54 C355.5,47 353,44.5 346,44 C353,43.5 355.5,41 356,34 Z"/>
    <path d="M44,546 C44.5,553 47,555.5 54,556 C47,556.5 44.5,559 44,566 C43.5,559 41,556.5 34,556 C41,555.5 43.5,553 44,546 Z"/>
    <path d="M356,546 C356.5,553 359,555.5 366,556 C359,556.5 356.5,559 356,566 C355.5,559 353,556.5 346,556 C353,555.5 355.5,553 356,546 Z"/>
  </g>

  <!-- Central Gemini Medallion Crest -->
  <g transform="translate(200, 290)">
    <circle r="158" fill="url(#gmGlow)"/>

    <!-- Precision Celestial Orbit Rings -->
    <circle r="136" fill="none" stroke="url(#gmFrame)" stroke-width="1.0" opacity="0.34"/>
    <circle r="122" fill="none" stroke="url(#gmFrame)" stroke-width="1.7" opacity="0.72"/>
    <circle r="112" fill="none" stroke="#9acdff" stroke-width="0.8" stroke-dasharray="2 6" opacity="0.58"/>
    <ellipse rx="146" ry="54" transform="rotate(-28)" fill="none" stroke="url(#gmOrbit)" stroke-width="1.35"/>
    <ellipse rx="146" ry="54" transform="rotate(28)" fill="none" stroke="url(#gmOrbit)" stroke-width="1.1" opacity="0.75"/>

    <!-- Orbiting Constellation Nodes -->
    <circle cx="-116" cy="-54" r="3.2" fill="#8ae2ff"/>
    <circle cx="118" cy="52" r="2.8" fill="#ffb899"/>
    <circle cx="0" cy="-122" r="3.5" fill="#e5f4ff"/>
    <circle cx="0" cy="122" r="3.5" fill="#ffd99e"/>

    <!-- Outer Halo Silhouette of Gemini Sparkle -->
    <path d="M0,-106 C5,-36 36,-5 106,0 C36,5 5,36 0,106 C-5,36 -36,5 -106,0 C-36,-5 -5,-36 0,-106 Z"
          fill="rgba(116,166,255,0.14)" stroke="url(#gmFrame)" stroke-width="1.2" opacity="0.78"/>

    <!-- Signature Sculpted Gemini 4-Point Sparkle -->
    <path d="M0,-90 C3,-29 29,-3 90,0 C29,3 3,29 0,90 C-3,29 -29,3 -90,0 C-29,-3 -3,-29 0,-90 Z"
          fill="url(#gmStar)" stroke="rgba(255,255,255,0.72)" stroke-width="1.6"/>

    <!-- Faceted Crystal Bevel Highlights inside the Gemini Star -->
    <path d="M0,-90 C3,-29 29,-3 90,0 L0,0 Z" fill="rgba(255,255,255,0.22)"/>
    <path d="M0,90 C-3,29 -29,3 -90,0 L0,0 Z" fill="rgba(8,14,38,0.24)"/>
    <path d="M0,-50 C2,-16 16,-2 50,0 C16,2 2,16 0,50 C-2,16 -16,2 -50,0 C-16,-2 -2,-16 0,-50 Z"
          fill="rgba(255,255,255,0.24)" stroke="rgba(255,255,255,0.55)" stroke-width="0.9"/>
    <circle r="7" fill="#ffffff" opacity="0.95"/>

    <!-- Companion Mini Gemini Sparkles (Duo Accent) -->
    <g transform="translate(76, -74) scale(0.28)">
      <path d="M0,-90 C3,-29 29,-3 90,0 C29,3 3,29 0,90 C-3,29 -29,3 -90,0 C-29,-3 -3,-29 0,-90 Z"
            fill="#b8ecff" stroke="#ffffff" stroke-width="3"/>
    </g>
    <g transform="translate(-80, 72) scale(0.2)">
      <path d="M0,-90 C3,-29 29,-3 90,0 C29,3 3,29 0,90 C-3,29 -29,3 -90,0 C-29,-3 -3,-29 0,-90 Z"
            fill="#ffcaa8" stroke="#ffffff" stroke-width="3"/>
    </g>
  </g>

  <!-- Collector Stamps -->
  <g text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, Inter, sans-serif">
    <text x="200" y="76" font-size="11.5" font-weight="800" letter-spacing="4.4" fill="#dcedff">GEMINI NANO BANANA 3</text>
    <text x="200" y="96" font-size="8.5" font-weight="600" letter-spacing="3.6" fill="#89b8ff" opacity="0.86">SINGLE-IMAGE 2×2 G-BUFFER</text>

    <text x="200" y="494" font-size="11" font-weight="700" letter-spacing="5.2" fill="#f7deb0">BANANA RELIGHT CARD</text>
    <text x="200" y="514" font-size="8.5" font-weight="600" letter-spacing="3.2" fill="#a8c2f0" opacity="0.78">POM 3D · GGX PBR · ZERO-DEP WEBGL</text>
  </g>
</svg>`,

  astrolabe: `
<svg class="back-art" viewBox="0 0 400 600" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
  <defs>
    <radialGradient id="asBg" cx="50%" cy="46%" r="65%">
      <stop offset="0%" stop-color="#192440"/>
      <stop offset="55%" stop-color="#0b1122"/>
      <stop offset="100%" stop-color="#050710"/>
    </radialGradient>
    <linearGradient id="asGold" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fff0c2"/>
      <stop offset="30%" stop-color="#e3b659"/>
      <stop offset="65%" stop-color="#a87928"/>
      <stop offset="100%" stop-color="#ffe7a3"/>
    </linearGradient>
    <linearGradient id="asPrism" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#7cebff"/>
      <stop offset="50%" stop-color="#ffe39e"/>
      <stop offset="100%" stop-color="#c38bff"/>
    </linearGradient>
    <pattern id="asGuilloche" width="24" height="24" patternUnits="userSpaceOnUse">
      <path d="M0 12 Q6 0 12 12 T24 12 M0 24 Q6 12 12 24 T24 24" fill="none" stroke="rgba(227,182,89,0.1)" stroke-width="0.9"/>
      <path d="M12 0 Q0 6 12 12 T12 24" fill="none" stroke="rgba(124,235,255,0.06)" stroke-width="0.7"/>
    </pattern>
  </defs>
  <rect width="400" height="600" fill="url(#asBg)"/>
  <rect width="400" height="600" fill="url(#asGuilloche)"/>
  <rect x="16" y="16" width="368" height="568" rx="18" fill="none" stroke="url(#asGold)" stroke-width="2.2" opacity="0.9"/>
  <rect x="26" y="26" width="348" height="548" rx="13" fill="none" stroke="url(#asGold)" stroke-width="0.9" stroke-dasharray="4 3" opacity="0.65"/>
  <g stroke="url(#asGold)" fill="none" stroke-width="1.5" opacity="0.88">
    <path d="M26 70 L26 36 Q26 26 36 26 L70 26 M34 56 L34 34 L56 34"/>
    <path d="M374 70 L374 36 Q374 26 364 26 L330 26 M366 56 L366 34 L344 34"/>
    <path d="M26 530 L26 564 Q26 574 36 574 L70 574 M34 544 L34 566 L56 566"/>
    <path d="M374 530 L374 564 Q374 574 364 574 L330 574 M366 544 L366 566 L344 566"/>
  </g>
  <g transform="translate(200, 290)">
    <circle r="134" fill="none" stroke="url(#asGold)" stroke-width="1.2" opacity="0.4"/>
    <circle r="122" fill="none" stroke="url(#asGold)" stroke-width="2.2" opacity="0.85"/>
    <circle r="108" fill="none" stroke="url(#asPrism)" stroke-width="0.9" stroke-dasharray="2 5" opacity="0.72"/>
    <circle r="86" fill="rgba(10,16,32,0.55)" stroke="url(#asGold)" stroke-width="1.6" opacity="0.9"/>
    <g stroke="url(#asGold)" stroke-width="1.1" opacity="0.55">
      <line x1="0" y1="-134" x2="0" y2="134"/>
      <line x1="-134" y1="0" x2="134" y2="0"/>
      <line x1="-94" y1="-94" x2="94" y2="94"/>
      <line x1="94" y1="-94" x2="-94" y2="94"/>
    </g>
    <polygon points="0,-102 18,-22 102,0 18,22 0,102 -18,22 -102,0 -18,-22" fill="rgba(227,182,89,0.14)" stroke="url(#asGold)" stroke-width="1.8"/>
    <polygon points="0,-68 48,0 0,68 -48,0" fill="rgba(124,235,255,0.10)" stroke="url(#asPrism)" stroke-width="1.6"/>
    <polygon points="0,-38 26,0 0,38 -26,0" fill="url(#asPrism)" opacity="0.88"/>
    <polygon points="0,-24 16,0 0,24 -16,0" fill="#091022"/>
    <circle r="6" fill="#fff4cf"/>
  </g>
  <g fill="#f7d78a" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, Inter, sans-serif">
    <text x="200" y="76" font-size="11" font-weight="700" letter-spacing="5.5" opacity="0.95">G-BUFFER RELIGHT</text>
    <text x="200" y="96" font-size="8.5" font-weight="600" letter-spacing="3.5" opacity="0.74">POM 3D · GGX PBR · HOLO FOIL</text>
    <text x="200" y="492" font-size="11.5" font-weight="700" letter-spacing="4.2" opacity="0.98">GEMINI NANO BANANA 3</text>
    <text x="200" y="514" font-size="8.5" font-weight="600" letter-spacing="3.2" opacity="0.76">COLLECTOR EDITION · ZERO-DEP WEBGL</text>
  </g>
</svg>`,

  cyber: `
<svg class="back-art" viewBox="0 0 400 600" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
  <defs>
    <radialGradient id="cyBg" cx="50%" cy="48%" r="70%">
      <stop offset="0%" stop-color="#0d2938"/>
      <stop offset="52%" stop-color="#07111c"/>
      <stop offset="100%" stop-color="#03060c"/>
    </radialGradient>
    <linearGradient id="cyNeon" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#4ef2e8"/>
      <stop offset="50%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#c084fc"/>
    </linearGradient>
    <pattern id="cyHex" width="28" height="48.5" patternUnits="userSpaceOnUse">
      <path d="M14 0 L28 8.08 L28 24.25 L14 32.33 L0 24.25 L0 8.08 Z M14 32.33 L14 48.5" fill="none" stroke="rgba(78,242,232,0.085)" stroke-width="0.8"/>
    </pattern>
  </defs>
  <rect width="400" height="600" fill="url(#cyBg)"/>
  <rect width="400" height="600" fill="url(#cyHex)"/>

  <!-- Precision Tech Chamfer Border -->
  <path d="M36 16 H364 L384 36 V564 L364 584 H36 L16 564 V36 Z" fill="none" stroke="url(#cyNeon)" stroke-width="2" opacity="0.88"/>
  <path d="M44 26 H356 L374 44 V556 L356 574 H44 L26 556 V44 Z" fill="none" stroke="rgba(78,242,232,0.35)" stroke-width="1"/>

  <!-- Corner HUD Reticles -->
  <g stroke="#4ef2e8" stroke-width="2" fill="none" opacity="0.9">
    <path d="M34 62 V38 L44 34 H68"/>
    <path d="M366 62 V38 L356 34 H332"/>
    <path d="M34 538 V562 L44 566 H68"/>
    <path d="M366 538 V562 L356 566 H332"/>
  </g>

  <!-- Circuit Traces -->
  <g stroke="url(#cyNeon)" stroke-width="1.1" fill="none" opacity="0.45">
    <path d="M200 108 V162 M200 418 V474"/>
    <path d="M126 130 H156 L172 150 M274 130 H244 L228 150"/>
    <path d="M126 452 H156 L172 432 M274 452 H244 L228 432"/>
    <circle cx="126" cy="130" r="2.5" fill="#4ef2e8"/>
    <circle cx="274" cy="130" r="2.5" fill="#c084fc"/>
    <circle cx="126" cy="452" r="2.5" fill="#4ef2e8"/>
    <circle cx="274" cy="452" r="2.5" fill="#c084fc"/>
  </g>

  <!-- Central Isometric 3D Prism Cube Emblem -->
  <g transform="translate(200, 290)">
    <polygon points="0,-124 107,-62 107,62 0,124 -107,62 -107,-62" fill="rgba(8,22,36,0.65)" stroke="url(#cyNeon)" stroke-width="1.8"/>
    <polygon points="0,-104 90,-52 90,52 0,104 -90,52 -90,-52" fill="none" stroke="rgba(78,242,232,0.4)" stroke-width="1" stroke-dasharray="5 4"/>

    <!-- Outer Isometric Cube -->
    <polygon points="0,-78 68,-39 0,0 -68,-39" fill="rgba(78,242,232,0.18)" stroke="#67f5ec" stroke-width="1.6"/>
    <polygon points="-68,-39 0,0 0,78 -68,39" fill="rgba(56,189,248,0.12)" stroke="#38bdf8" stroke-width="1.6"/>
    <polygon points="68,-39 0,0 0,78 68,39" fill="rgba(192,132,252,0.18)" stroke="#c084fc" stroke-width="1.6"/>

    <!-- Inner Glowing Core Cube -->
    <polygon points="0,-36 31,-18 0,0 -31,-18" fill="rgba(255,255,255,0.42)"/>
    <polygon points="-31,-18 0,0 0,36 -31,18" fill="rgba(78,242,232,0.34)"/>
    <polygon points="31,-18 0,0 0,36 31,18" fill="rgba(192,132,252,0.38)"/>
    <circle r="4.5" fill="#ffffff"/>
  </g>

  <!-- Technical Telemetry Stamps -->
  <g text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">
    <text x="200" y="72" font-size="11" font-weight="700" letter-spacing="4" fill="#6ff7ef">G-BUFFER // PRISM MATRIX</text>
    <text x="200" y="92" font-size="8.5" letter-spacing="2.6" fill="#7ec8f8" opacity="0.8">POM-32+6 · GGX-BRDF · 2×2 ATLAS</text>
    <text x="200" y="502" font-size="11.5" font-weight="700" letter-spacing="3.5" fill="#e2f8ff">GEMINI NANO BANANA 3</text>
    <text x="200" y="522" font-size="8.5" letter-spacing="2.8" fill="#c79dff" opacity="0.85">WEBGL SHADER · ZERO DEPENDENCIES</text>
  </g>
</svg>`,

  sakura: `
<svg class="back-art" viewBox="0 0 400 600" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid slice">
  <defs>
    <radialGradient id="skBg" cx="50%" cy="46%" r="68%">
      <stop offset="0%" stop-color="#4e1022"/>
      <stop offset="52%" stop-color="#220710"/>
      <stop offset="100%" stop-color="#0d0307"/>
    </radialGradient>
    <linearGradient id="skGold" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fff3cc"/>
      <stop offset="35%" stop-color="#f0be63"/>
      <stop offset="70%" stop-color="#b87d2a"/>
      <stop offset="100%" stop-color="#ffe7a8"/>
    </linearGradient>
    <linearGradient id="skPetal" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffe2ea"/>
      <stop offset="55%" stop-color="#ff9eb8"/>
      <stop offset="100%" stop-color="#e35b7c"/>
    </linearGradient>
    <!-- Traditional Japanese Seigaiha (青海波) Gold Wave Pattern -->
    <pattern id="skWaves" width="40" height="20" patternUnits="userSpaceOnUse">
      <path d="M0 20 A20 20 0 0 1 40 20 M6 20 A14 14 0 0 1 34 20 M12 20 A8 8 0 0 1 28 20" fill="none" stroke="rgba(240,190,99,0.14)" stroke-width="0.9"/>
      <path d="M-20 10 A20 20 0 0 1 20 10 M20 10 A20 20 0 0 1 60 10" fill="none" stroke="rgba(240,190,99,0.10)" stroke-width="0.9"/>
    </pattern>
  </defs>
  <rect width="400" height="600" fill="url(#skBg)"/>
  <rect width="400" height="600" fill="url(#skWaves)"/>

  <!-- Double Imperial Gold Lacquer Frame -->
  <rect x="16" y="16" width="368" height="568" rx="18" fill="none" stroke="url(#skGold)" stroke-width="2.4" opacity="0.92"/>
  <rect x="26" y="26" width="348" height="548" rx="13" fill="none" stroke="url(#skGold)" stroke-width="1" opacity="0.65"/>

  <!-- Traditional Cloud/Corner Brackets -->
  <g stroke="url(#skGold)" fill="none" stroke-width="1.6" opacity="0.9">
    <path d="M32 68 V36 Q32 32 36 32 H68 M40 54 V40 H54"/>
    <path d="M368 68 V36 Q368 32 364 32 H332 M360 54 V40 H346"/>
    <path d="M32 532 V564 Q32 568 36 568 H68 M40 546 V560 H54"/>
    <path d="M368 532 V564 Q368 568 364 568 H332 M360 546 V560 H346"/>
  </g>

  <!-- Central Imperial Sunburst & Sakura Crest -->
  <g transform="translate(200, 290)">
    <circle r="130" fill="none" stroke="url(#skGold)" stroke-width="1.1" opacity="0.45"/>
    <circle r="118" fill="rgba(24,4,10,0.52)" stroke="url(#skGold)" stroke-width="2.2" opacity="0.92"/>
    <circle r="106" fill="none" stroke="url(#skGold)" stroke-width="0.9" stroke-dasharray="3 4" opacity="0.72"/>

    <!-- 5-Petal Sculpted Sakura Emblem -->
    <g fill="url(#skPetal)" stroke="url(#skGold)" stroke-width="1.5" opacity="0.92">
      <path d="M0,-12 C-18,-28 -26,-62 -8,-84 L0,-72 L8,-84 C26,-62 18,-28 0,-12 Z"/>
      <path d="M0,-12 C-18,-28 -26,-62 -8,-84 L0,-72 L8,-84 C26,-62 18,-28 0,-12 Z" transform="rotate(72)"/>
      <path d="M0,-12 C-18,-28 -26,-62 -8,-84 L0,-72 L8,-84 C26,-62 18,-28 0,-12 Z" transform="rotate(144)"/>
      <path d="M0,-12 C-18,-28 -26,-62 -8,-84 L0,-72 L8,-84 C26,-62 18,-28 0,-12 Z" transform="rotate(216)"/>
      <path d="M0,-12 C-18,-28 -26,-62 -8,-84 L0,-72 L8,-84 C26,-62 18,-28 0,-12 Z" transform="rotate(288)"/>
    </g>

    <!-- Golden Stamen Core -->
    <circle r="20" fill="#230710" stroke="url(#skGold)" stroke-width="2"/>
    <circle r="8" fill="url(#skGold)"/>
    <g fill="#ffe8b0">
      <circle cx="0" cy="-28" r="2.2"/><circle cx="27" cy="-9" r="2.2"/>
      <circle cx="16" cy="23" r="2.2"/><circle cx="-16" cy="23" r="2.2"/>
      <circle cx="-27" cy="-9" r="2.2"/>
    </g>
  </g>

  <!-- Floating Gold-Edged Petals -->
  <g fill="url(#skPetal)" opacity="0.62">
    <ellipse cx="96" cy="148" rx="9" ry="4.5" transform="rotate(-32 96 148)"/>
    <ellipse cx="312" cy="176" rx="8" ry="4" transform="rotate(28 312 176)"/>
    <ellipse cx="88" cy="418" rx="8.5" ry="4" transform="rotate(42 88 418)"/>
    <ellipse cx="308" cy="436" rx="9" ry="4.5" transform="rotate(-24 308 436)"/>
  </g>

  <!-- Imperial Gold Stamps -->
  <g fill="#fce2a6" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, Inter, sans-serif">
    <text x="200" y="76" font-size="11" font-weight="700" letter-spacing="5.5" opacity="0.95">IMPERIAL FOIL EDITION</text>
    <text x="200" y="96" font-size="8.5" font-weight="600" letter-spacing="3.5" fill="#ffb8c8" opacity="0.82">SEIGAIHA GOLD · HOLO RELIGHT</text>
    <text x="200" y="494" font-size="11.5" font-weight="700" letter-spacing="4.2" opacity="0.98">GEMINI NANO BANANA 3</text>
    <text x="200" y="514" font-size="8.5" font-weight="600" letter-spacing="3.2" fill="#f2c48d" opacity="0.78">COLLECTOR SERIES · ZERO-DEP WEBGL</text>
  </g>
</svg>`,
};

const BACK_STYLE_KEYS = Object.keys(CARD_BACKS);

const FOIL_MAP = { prism: 0, cosmos: 1, gold: 2, pbr: 3 };
const DEBUG_MAP = { final: 0, albedo: 1, depth: 2, normal: 3, mask: 4, quad: 5, clay: 6 };

function parseHexColor(hex, fallback) {
  if (!hex || typeof hex !== 'string') return fallback;
  const h = hex.replace('#', '').trim();
  if (h.length !== 6) return fallback;
  const n = parseInt(h, 16);
  if (Number.isNaN(n)) return fallback;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function browserAntiTearProcess(img) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const qW = Math.floor(w / 2);
  const qH = Math.floor(h / 2);

  const canvas = document.createElement('canvas');
  canvas.width = qW * 2;
  canvas.height = qH * 2;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, qW * 2, qH * 2);

  const dImg = ctx.getImageData(qW, 0, qW, qH);
  const mImg = ctx.getImageData(qW, qH, qW, qH);
  const n = qW * qH;
  const depth = new Float32Array(n);
  const mask = new Float32Array(n);
  let lo = 1, hi = 0;

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const d = (0.299 * dImg.data[p] + 0.587 * dImg.data[p + 1] + 0.114 * dImg.data[p + 2]) / 255;
    const m = (0.299 * mImg.data[p] + 0.587 * mImg.data[p + 1] + 0.114 * mImg.data[p + 2]) / 255;
    depth[i] = d;
    mask[i] = m;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }

  const span = Math.max(0.08, hi - lo);
  for (let i = 0; i < n; i++) depth[i] = Math.min(1, Math.max(0, (depth[i] - lo) / span));

  const r = Math.max(2, Math.round(qW / 180));
  const tmp = new Float32Array(n);
  const out = new Float32Array(n);

  for (let y = 0; y < qH; y++) {
    const row = y * qW;
    for (let x = 0; x < qW; x++) {
      let sum = 0, cnt = 0, mx = 0;
      const x0 = Math.max(0, x - r), x1 = Math.min(qW - 1, x + r);
      for (let k = x0; k <= x1; k++) {
        const v = depth[row + k];
        sum += v; cnt++;
        if (v > mx) mx = v;
      }
      tmp[row + x] = (sum / cnt) * 0.72 + mx * 0.28;
    }
  }
  for (let y = 0; y < qH; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(qH - 1, y + r);
    for (let x = 0; x < qW; x++) {
      let sum = 0, cnt = 0;
      for (let k = y0; k <= y1; k++) { sum += tmp[k * qW + x]; cnt++; }
      const idx = y * qW + x;
      out[idx] = Math.min(1, Math.max(0, (sum / cnt) * 0.9 + mask[idx] * 0.1));
    }
  }

  for (let i = 0; i < n; i++) {
    const v = Math.round(out[i] * 255);
    const p = i * 4;
    dImg.data[p] = dImg.data[p + 1] = dImg.data[p + 2] = v;
    dImg.data[p + 3] = 255;
  }
  ctx.putImageData(dImg, qW, 0);
  return canvas;
}

export class RelightCardElement extends HTMLElement {
  static observedAttributes = [
    'src', 'back-src', 'back-style', 'depth', 'normal-scale', 'light-intensity', 'light-color', 'rim-color',
    'ambient', 'metallic', 'shadow', 'foil', 'foil-mode', 'tilt-max', 'spin-mode',
    'reveal', 'debug-mode', 'auto-smooth', 'auto-float', 'gyro', 'interactive'
  ];

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          position: relative;
          width: 100%;
          aspect-ratio: 2 / 3;
          perspective: 1200px;
          touch-action: none;
          user-select: none;
          -webkit-user-select: none;
          cursor: grab;
        }
        :host(.dragging) {
          cursor: grabbing;
        }
        .slab {
          position: relative;
          width: 100%;
          height: 100%;
          transform-style: preserve-3d;
          -webkit-transform-style: preserve-3d;
          will-change: transform;
        }
        /* Layered metallic gold-titanium core plates give true physical thickness during 360° spins */
        .edge-slice {
          position: absolute;
          inset: 0;
          border-radius: var(--relight-radius, 20px);
          background: linear-gradient(135deg, #252019 0%, #e5be6a 24%, #574b36 48%, #f8df9c 74%, #1e2436 100%);
          border: 1px solid rgba(255, 224, 150, 0.45);
          pointer-events: none;
        }
        .edge-s1 { transform: translateZ(-2.6px); }
        .edge-s2 { transform: translateZ(-1.3px); }
        .edge-s3 { transform: translateZ(0px); box-shadow: 0 28px 66px rgba(0, 0, 0, 0.65); }
        .edge-s4 { transform: translateZ(1.3px); }
        .edge-s5 { transform: translateZ(2.6px); }

        .face {
          position: absolute;
          inset: 0;
          border-radius: var(--relight-radius, 20px);
          overflow: hidden;
          backface-visibility: hidden;
          -webkit-backface-visibility: hidden;
          background: #080b14;
        }
        .face-front {
          transform: translateZ(3.6px);
          box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.16) inset;
        }
        .face-back {
          transform: rotateY(180deg) translateZ(3.6px);
          box-shadow: 0 0 0 1px rgba(240, 200, 120, 0.32) inset;
          --bx: 50%;
          --by: 40%;
          --bangle: 125deg;
          --bholo: 0.72;
        }
        canvas {
          display: block;
          width: 100%;
          height: 100%;
          border-radius: inherit;
        }
        canvas[hidden] {
          display: none;
        }
        .rim-sheen {
          pointer-events: none;
          position: absolute;
          inset: 0;
          border-radius: inherit;
          border: 1.5px solid rgba(255, 255, 255, 0.22);
          box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.35);
          mix-blend-mode: screen;
          opacity: 0.78;
        }
        .back-art-slot {
          position: absolute;
          inset: 0;
        }
        .back-art, .back-custom-img {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }
        .back-custom-img[hidden] {
          display: none;
        }
        .back-holo {
          position: absolute;
          inset: 0;
          pointer-events: none;
          mix-blend-mode: color-dodge;
          opacity: var(--bholo);
          background:
            linear-gradient(
              var(--bangle),
              transparent 10%,
              rgba(86, 178, 255, 0.28) 28%,
              rgba(164, 122, 255, 0.34) 46%,
              rgba(255, 148, 168, 0.26) 62%,
              rgba(255, 222, 134, 0.22) 76%,
              transparent 88%
            );
        }
        .face-back[data-back="astrolabe"] .back-holo {
          background: linear-gradient(var(--bangle), transparent 12%, rgba(105, 232, 255, 0.22) 30%, rgba(255, 214, 118, 0.36) 48%, rgba(202, 132, 255, 0.24) 64%, transparent 84%);
        }
        .face-back[data-back="cyber"] .back-holo {
          background: linear-gradient(var(--bangle), transparent 10%, rgba(78, 242, 232, 0.34) 32%, rgba(56, 189, 248, 0.32) 50%, rgba(192, 132, 252, 0.32) 68%, transparent 86%);
        }
        .face-back[data-back="sakura"] .back-holo {
          background: linear-gradient(var(--bangle), transparent 12%, rgba(255, 166, 194, 0.28) 32%, rgba(255, 216, 128, 0.38) 50%, rgba(255, 118, 146, 0.24) 68%, transparent 86%);
        }
        .back-glare {
          position: absolute;
          inset: 0;
          pointer-events: none;
          mix-blend-mode: screen;
          background: radial-gradient(
            circle at var(--bx) var(--by),
            rgba(240, 248, 255, 0.44) 0%,
            rgba(116, 192, 255, 0.18) 28%,
            transparent 62%
          );
        }
        .face-back[data-back="sakura"] .back-glare {
          background: radial-gradient(circle at var(--bx) var(--by), rgba(255, 236, 196, 0.44) 0%, rgba(255, 140, 174, 0.18) 28%, transparent 62%);
        }
      </style>
      <div class="slab" part="slab">
        <div class="edge-slice edge-s1"></div>
        <div class="edge-slice edge-s2"></div>
        <div class="edge-slice edge-s3"></div>
        <div class="edge-slice edge-s4"></div>
        <div class="edge-slice edge-s5"></div>

        <div class="face face-front" part="front">
          <canvas class="gl-canvas" part="canvas"></canvas>
          <canvas class="parallax-canvas" part="parallax-canvas" hidden></canvas>
          <div class="rim-sheen"></div>
        </div>

        <div class="face face-back" part="back" data-back="gemini">
          <div class="back-art-slot">${CARD_BACKS.gemini}</div>
          <img class="back-custom-img" alt="Card Back" hidden />
          <div class="back-holo"></div>
          <div class="back-glare"></div>
          <div class="rim-sheen"></div>
        </div>
      </div>
    `;

    this._slab = this.shadowRoot.querySelector('.slab');
    this._edgeMid = this.shadowRoot.querySelector('.edge-s3');
    this._faceBack = this.shadowRoot.querySelector('.face-back');
    this._backArtSlot = this.shadowRoot.querySelector('.back-art-slot');
    this._backCustomImg = this.shadowRoot.querySelector('.back-custom-img');
    this._canvas = this.shadowRoot.querySelector('.gl-canvas');
    this._parallaxCanvas = this.shadowRoot.querySelector('.parallax-canvas');
    this._renderMode = 'gbuffer';
    this._parallaxRenderer = new ParallaxLayerRenderer(this._parallaxCanvas);

    this._state = {
      backStyle: 'gemini',
      depth: 0.068,
      normalScale: 1.28,
      lightPower: 1.38,
      lightColor: [1.0, 0.96, 0.88],
      rimColor: [0.38, 0.86, 1.0],
      ambient: 0.36,
      metallic: 0.92,
      shadowStr: 0.58,
      foil: 0.88,
      foilMode: 0,
      tiltMax: 28,          // Generous wide-angle hover tilt (deg)
      reveal: 1.0,
      targetReveal: 1.0,
      wavePos: 2.0,
      debugMode: 0,
      autoSmooth: false,
      spinMode: 'none',     // 'none' | 'float' | 'turntable'
      gyroEnabled: false,
      interactive: true,
      fxType: 'rain',
      fxIntensity: 1.0,
    };

    // Full 360° yaw + ±58° pitch orbit state (in degrees) + responsive hover tilt overlay
    this._orbit = {
      baseYaw: 0,
      basePitch: 0,
      hoverYaw: 0,
      hoverPitch: 0,
      curYaw: 0,
      curPitch: 0,
      velYaw: 0,
      velPitch: 0,
    };
    this._drag = { active: false, pointerId: null, lastX: 0, lastY: 0, moved: false };
    this._light = { x: 0.45, y: 0.55, z: 1.25, tx: 0.45, ty: 0.55, manual: false };
    this._pointerHover = false;
    this._texSize = [832, 1248];
    this._ready = false;
    this._raf = 0;
    this._startTime = performance.now();
    this._lastTime = this._startTime;
    this._awakeningAnim = null;

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onPointerLeave = this._onPointerLeave.bind(this);
    this._onDblClick = this._onDblClick.bind(this);
    this._onDeviceOrientation = this._onDeviceOrientation.bind(this);
    this._tick = this._tick.bind(this);
  }

  connectedCallback() {
    this._syncAllAttributes();
    this._initWebGL();
    this._bindEvents();
    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(this);
    this._resize();
    if (this.getAttribute('src')) this.loadSheet(this.getAttribute('src'));
    this._raf = requestAnimationFrame(this._tick);
  }

  disconnectedCallback() {
    cancelAnimationFrame(this._raf);
    this._resizeObserver?.disconnect();
    this._unbindEvents();
  }

  attributeChangedCallback(name, oldVal, newVal) {
    if (oldVal === newVal) return;
    this._applyAttribute(name, newVal);
    if (name === 'src' && this._gl && newVal) {
      this.loadSheet(newVal);
    }
  }

  _syncAllAttributes() {
    for (const attr of RelightCardElement.observedAttributes) {
      if (this.hasAttribute(attr)) this._applyAttribute(attr, this.getAttribute(attr));
    }
  }

  _applyAttribute(name, val) {
    const s = this._state;
    const num = (fallback) => (val === null || val === '' || Number.isNaN(Number(val)) ? fallback : Number(val));
    switch (name) {
      case 'back-src':
        if (val) {
          this._backCustomImg.src = val;
          this._backCustomImg.hidden = false;
          this._backArtSlot.style.display = 'none';
        } else {
          this._backCustomImg.hidden = true;
          this._backArtSlot.style.display = '';
        }
        break;
      case 'back-style':
        this.setBackStyle(val || 'gemini');
        break;
      case 'depth': s.depth = num(0.068); break;
      case 'normal-scale': s.normalScale = num(1.28); break;
      case 'light-intensity': s.lightPower = num(1.38); break;
      case 'light-color': s.lightColor = parseHexColor(val, [1.0, 0.96, 0.88]); break;
      case 'rim-color': s.rimColor = parseHexColor(val, [0.38, 0.86, 1.0]); break;
      case 'ambient': s.ambient = num(0.36); break;
      case 'metallic': s.metallic = num(0.92); break;
      case 'shadow': s.shadowStr = num(0.58); break;
      case 'foil': s.foil = num(0.88); break;
      case 'foil-mode':
        s.foilMode = typeof val === 'string' && val in FOIL_MAP ? FOIL_MAP[val] : num(0);
        break;
      case 'tilt-max': s.tiltMax = num(28); break;
      case 'spin-mode': s.spinMode = val || 'none'; break;
      case 'reveal':
        s.reveal = s.targetReveal = Math.max(0, Math.min(1, num(1.0)));
        s.wavePos = 2.0;
        break;
      case 'debug-mode':
        s.debugMode = typeof val === 'string' && val in DEBUG_MAP ? DEBUG_MAP[val] : num(0);
        break;
      case 'auto-smooth': s.autoSmooth = val !== null && val !== 'false'; break;
      case 'auto-float':
        if (val !== null && val !== 'false') s.spinMode = 'float';
        else if (s.spinMode === 'float') s.spinMode = 'none';
        break;
      case 'gyro': s.gyroEnabled = val !== null && val !== 'false'; break;
      case 'interactive': s.interactive = val !== 'false'; break;
    }
  }

  // Public imperative API
  setParams(patch) {
    const s = this._state;
    if ('backStyle' in patch) this.setBackStyle(patch.backStyle);
    if ('depth' in patch) s.depth = Number(patch.depth);
    if ('normalScale' in patch) s.normalScale = Number(patch.normalScale);
    if ('lightPower' in patch) s.lightPower = Number(patch.lightPower);
    if ('lightColor' in patch) s.lightColor = Array.isArray(patch.lightColor) ? patch.lightColor : parseHexColor(patch.lightColor, s.lightColor);
    if ('rimColor' in patch) s.rimColor = Array.isArray(patch.rimColor) ? patch.rimColor : parseHexColor(patch.rimColor, s.rimColor);
    if ('ambient' in patch) s.ambient = Number(patch.ambient);
    if ('metallic' in patch) s.metallic = Number(patch.metallic);
    if ('shadowStr' in patch) s.shadowStr = Number(patch.shadowStr);
    if ('foil' in patch) s.foil = Number(patch.foil);
    if ('foilMode' in patch) s.foilMode = typeof patch.foilMode === 'string' ? (FOIL_MAP[patch.foilMode] ?? 0) : Number(patch.foilMode);
    if ('tiltMax' in patch) s.tiltMax = Number(patch.tiltMax);
    if ('reveal' in patch) { s.reveal = s.targetReveal = Number(patch.reveal); s.wavePos = 2.0; }
    if ('debugMode' in patch) s.debugMode = typeof patch.debugMode === 'string' ? (DEBUG_MAP[patch.debugMode] ?? 0) : Number(patch.debugMode);
    if ('spinMode' in patch) s.spinMode = patch.spinMode || 'none';
    if ('autoFloat' in patch) s.spinMode = patch.autoFloat ? 'float' : (s.spinMode === 'float' ? 'none' : s.spinMode);
    if ('autoSmooth' in patch) s.autoSmooth = Boolean(patch.autoSmooth);
    if ('fxType' in patch) s.fxType = patch.fxType || 'none';
    if ('fxIntensity' in patch) s.fxIntensity = Number(patch.fxIntensity);
    if (('fxType' in patch || 'fxIntensity' in patch) && this._parallaxRenderer) {
      this._parallaxRenderer.setFx(s.fxType, s.fxIntensity);
    }
  }

  /** Set absolute orbit angle in degrees (yaw: unlimited 360°, pitch: -58°..58°). */
  setOrbit(yawDeg, pitchDeg = 0) {
    this._orbit.baseYaw = yawDeg;
    this._orbit.basePitch = Math.max(-58, Math.min(58, pitchDeg));
    this._orbit.velYaw = 0;
    this._orbit.velPitch = 0;
  }

  /** Switch between built-in collector card back presets: 'gemini' | 'astrolabe' | 'cyber' | 'sakura'. */
  setBackStyle(style) {
    const key = style && style in CARD_BACKS ? style : 'gemini';
    this._state.backStyle = key;
    this._faceBack.dataset.back = key;
    this._backArtSlot.innerHTML = CARD_BACKS[key];
    if (!this.getAttribute('back-src')) {
      this._backCustomImg.hidden = true;
      this._backArtSlot.style.display = '';
    }
    return key;
  }

  /** Cycle to the next built-in collector card back style. */
  cycleBackStyle() {
    const idx = BACK_STYLE_KEYS.indexOf(this._state.backStyle);
    return this.setBackStyle(BACK_STYLE_KEYS[(idx + 1) % BACK_STYLE_KEYS.length]);
  }

  /** Flip smoothly to show the collector card back (180°). */
  showBack() {
    const mod = (((this._orbit.baseYaw % 360) + 540) % 360) - 180;
    if (Math.abs(mod) <= 90) {
      const baseTurn = Math.round(this._orbit.baseYaw / 360) * 360;
      this._orbit.baseYaw = baseTurn + 180;
      this._orbit.basePitch = 0;
      this._orbit.velYaw = 0;
    }
  }

  /** Flip smoothly back to show the front face (0°). */
  showFront() {
    const baseTurn = Math.round(this._orbit.baseYaw / 360) * 360;
    this._orbit.baseYaw = baseTurn;
    this._orbit.basePitch = 0;
    this._orbit.velYaw = 0;
  }

  /** Flip smoothly between front face (0°) and collector card back (180°). */
  flip() {
    const mod = (((this._orbit.baseYaw % 360) + 540) % 360) - 180;
    const isBack = Math.abs(mod) > 90;
    const baseTurn = Math.round(this._orbit.baseYaw / 360) * 360;
    this._orbit.baseYaw = isBack ? baseTurn : baseTurn + 180;
    this._orbit.basePitch = 0;
    this._orbit.velYaw = 0;
    return !isBack;
  }

  /** Smoothly reset camera orientation back to front center (0°, 0°). */
  resetView() {
    const nearestFront = Math.round(this._orbit.baseYaw / 360) * 360;
    this._orbit.baseYaw = nearestFront;
    this._orbit.basePitch = 0;
    this._orbit.hoverYaw = 0;
    this._orbit.hoverPitch = 0;
    this._orbit.velYaw = 0;
    this._orbit.velPitch = 0;
  }

  isShowingBack() {
    const mod = (((this._orbit.curYaw % 360) + 540) % 360) - 180;
    return Math.abs(mod) > 90;
  }

  setTilt(nx, ny) {
    const cx = Math.max(-1, Math.min(1, nx));
    const cy = Math.max(-1, Math.min(1, ny));
    this._orbit.hoverYaw = cx * this._state.tiltMax;
    this._orbit.hoverPitch = -cy * (this._state.tiltMax * 0.8);
    if (!this._light.manual) {
      this._light.tx = cx * 1.45;
      this._light.ty = -cy * 1.45;
    }
  }

  setLightPosition(x, y, z = 1.25, manual = true) {
    this._light.manual = manual;
    this._light.tx = x;
    this._light.ty = y;
    this._light.z = z;
  }

  playAwakenReveal({ holdFlatMs = 1500, sweepMs = 1150, showcaseTilt = true } = {}) {
    this.resetView();
    this._state.spinMode = 'none';
    this._awakeningAnim = { start: performance.now(), holdFlatMs, sweepMs, showcaseTilt };
    this._state.reveal = 0;
    this._state.wavePos = -0.35;
    this._orbit.curYaw = this._orbit.baseYaw;
    this._orbit.curPitch = 0;
  }

  stopAwakenReveal() {
    this._awakeningAnim = null;
    this._state.reveal = 1.0;
    this._state.wavePos = 2.0;
  }

  async requestGyro() {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const res = await DeviceOrientationEvent.requestPermission();
      if (res !== 'granted') return false;
    }
    this._state.gyroEnabled = true;
    return true;
  }

  getCaptureCanvas() {
    return this._renderMode === 'parallax' ? this._parallaxCanvas : this._canvas;
  }

  async loadSheet(srcOrSource, { autoSmooth } = {}) {
    this._renderMode = 'gbuffer';
    if (this._canvas) this._canvas.hidden = false;
    if (this._parallaxCanvas) this._parallaxCanvas.hidden = true;
    const doSmooth = autoSmooth ?? this._state.autoSmooth;
    let source = srcOrSource;
    if (typeof srcOrSource === 'string') {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`Failed to load G-Buffer sheet: ${srcOrSource}`));
        img.src = srcOrSource;
      });
    }
    const uploadSource = doSmooth ? browserAntiTearProcess(source) : source;
    this._uploadTexture(uploadSource);
    this._resize();
    this.dispatchEvent(new CustomEvent('load', { detail: { mode: 'gbuffer', width: this._texSize[0], height: this._texSize[1] } }));
  }

  async loadLayers(layerDefs, { fxType, fxIntensity } = {}) {
    const list = Array.isArray(layerDefs) ? layerDefs : [];
    if (!list.length) {
      throw new Error('No parallax layers provided');
    }

    const loaded = await Promise.all(
      list.map(
        (item, idx) =>
          new Promise((resolve, reject) => {
            const img = new Image();
            let objUrl = '';
            img.crossOrigin = 'anonymous';
            img.onload = () => {
              if (objUrl) URL.revokeObjectURL(objUrl);
              resolve({
                img,
                label: item.label || item.name || `L${idx + 1}`,
                depth: item.depth,
                overscan: item.overscan,
                bobY: item.bobY,
                rotDeg: item.rotDeg,
              });
            };
            img.onerror = () => {
              if (objUrl) URL.revokeObjectURL(objUrl);
              reject(new Error(`Failed to load layer ${idx + 1}`));
            };
            if (item.blob instanceof Blob) {
              objUrl = URL.createObjectURL(item.blob);
              img.src = objUrl;
            } else {
              img.src = item.src;
            }
          })
      )
    );

    this._renderMode = 'parallax';
    if (this._canvas) this._canvas.hidden = true;
    if (this._parallaxCanvas) this._parallaxCanvas.hidden = false;

    this._parallaxRenderer.setLayers(loaded);
    if (fxType !== undefined) this._state.fxType = fxType;
    if (fxIntensity !== undefined) this._state.fxIntensity = Number(fxIntensity);
    this._parallaxRenderer.setFx(this._state.fxType, this._state.fxIntensity);

    this._ready = true;
    this._resize();
    this.dispatchEvent(new CustomEvent('load', { detail: { mode: 'parallax', count: loaded.length } }));
  }

  _initWebGL() {
    const gl = this._canvas.getContext('webgl', {
      alpha: false,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      console.error('<relight-card> WebGL context unavailable');
      return;
    }
    this._gl = gl;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile error');
      }
      return sh;
    };

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
    }
    gl.useProgram(prog);
    this._prog = prog;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const uNames = [
      'uTex', 'uTexSize', 'uTilt', 'uLightPos', 'uLightColor', 'uRimColor',
      'uDepth', 'uNormalScale', 'uLightPower', 'uAmbient', 'uMetallic',
      'uShadowStr', 'uFoil', 'uFoilMode', 'uReveal', 'uWavePos', 'uTime', 'uDebugMode'
    ];
    this._u = {};
    for (const name of uNames) this._u[name] = gl.getUniformLocation(prog, name);

    this._tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this._tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  _uploadTexture(source) {
    const gl = this._gl;
    if (!gl) return;
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    this._texSize = [w, h];
    gl.bindTexture(gl.TEXTURE_2D, this._tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this._ready = true;
  }

  _resize() {
    const rect = this.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this._canvas.width !== w || this._canvas.height !== h) {
      this._canvas.width = w;
      this._canvas.height = h;
      this._gl?.viewport(0, 0, w, h);
    }
    if (this._parallaxCanvas && (this._parallaxCanvas.width !== w || this._parallaxCanvas.height !== h)) {
      this._parallaxCanvas.width = w;
      this._parallaxCanvas.height = h;
    }
  }

  _bindEvents() {
    this.addEventListener('pointerdown', this._onPointerDown);
    this.addEventListener('pointermove', this._onPointerMove);
    this.addEventListener('pointerup', this._onPointerUp);
    this.addEventListener('pointercancel', this._onPointerUp);
    this.addEventListener('pointerleave', this._onPointerLeave);
    this.addEventListener('dblclick', this._onDblClick);
    window.addEventListener('deviceorientation', this._onDeviceOrientation);
  }

  _unbindEvents() {
    this.removeEventListener('pointerdown', this._onPointerDown);
    this.removeEventListener('pointermove', this._onPointerMove);
    this.removeEventListener('pointerup', this._onPointerUp);
    this.removeEventListener('pointercancel', this._onPointerUp);
    this.removeEventListener('pointerleave', this._onPointerLeave);
    this.removeEventListener('dblclick', this._onDblClick);
    window.removeEventListener('deviceorientation', this._onDeviceOrientation);
  }

  _onPointerDown(e) {
    if (!this._state.interactive || e.button !== 0) return;
    this._drag.active = true;
    this._drag.pointerId = e.pointerId;
    this._drag.lastX = e.clientX;
    this._drag.lastY = e.clientY;
    this._drag.moved = false;
    this._orbit.velYaw = 0;
    this._orbit.velPitch = 0;
    this.classList.add('dragging');
    try { this.setPointerCapture(e.pointerId); } catch {}
  }

  _onPointerMove(e) {
    if (!this._state.interactive) return;
    if (this._drag.active) {
      const dx = e.clientX - this._drag.lastX;
      const dy = e.clientY - this._drag.lastY;
      this._drag.lastX = e.clientX;
      this._drag.lastY = e.clientY;
      if (Math.abs(dx) + Math.abs(dy) > 1.5) this._drag.moved = true;

      // Full 360° free horizontal yaw + steep ±58° vertical pitch orbit
      const dYaw = dx * 0.58;
      const dPitch = -dy * 0.42;
      this._orbit.baseYaw += dYaw;
      this._orbit.basePitch = Math.max(-58, Math.min(58, this._orbit.basePitch + dPitch));
      this._orbit.hoverYaw = 0;
      this._orbit.hoverPitch = 0;
      this._orbit.velYaw = dYaw * 16;
      this._orbit.velPitch = dPitch * 10;
      if (this._state.spinMode === 'turntable') this._state.spinMode = 'none';
      return;
    }

    const rect = this.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    this._pointerHover = true;
    this.setTilt(nx, ny);
  }

  _onPointerUp(e) {
    if (!this._drag.active) return;
    this._drag.active = false;
    this.classList.remove('dragging');
    try { this.releasePointerCapture(e.pointerId); } catch {}
  }

  _onPointerLeave() {
    this._pointerHover = false;
    if (!this._drag.active) {
      this._orbit.hoverYaw = 0;
      this._orbit.hoverPitch = 0;
      if (!this._light.manual) {
        this._light.tx = 0.45;
        this._light.ty = 0.55;
      }
    }
  }

  _onDblClick() {
    if (!this._state.interactive) return;
    this.resetView();
    this.dispatchEvent(new CustomEvent('viewreset'));
  }

  _onDeviceOrientation(e) {
    if (!this._state.gyroEnabled || e.gamma === null || e.beta === null) return;
    const nx = Math.max(-1, Math.min(1, e.gamma / 26));
    const ny = Math.max(-1, Math.min(1, (e.beta - 45) / 26));
    this.setTilt(nx, ny);
  }

  _tick(now) {
    const dt = Math.min(0.05, (now - this._lastTime) / 1000);
    this._lastTime = now;
    const elapsed = (now - this._startTime) / 1000;
    const s = this._state;
    const o = this._orbit;

    // Scripted 2D -> 3D Awakening Reveal
    if (this._awakeningAnim) {
      const a = this._awakeningAnim;
      const ms = now - a.start;
      if (ms < a.holdFlatMs) {
        s.reveal = 0.0;
        s.wavePos = -0.35;
        o.hoverYaw = 0;
        o.hoverPitch = 0;
      } else if (ms < a.holdFlatMs + a.sweepMs) {
        const p = (ms - a.holdFlatMs) / a.sweepMs;
        const ease = p * p * (3 - 2 * p);
        s.reveal = Math.min(1.0, ease * 1.35);
        s.wavePos = -0.25 + ease * 1.6;
        if (a.showcaseTilt) {
          o.hoverYaw = Math.sin(ease * Math.PI * 1.15) * 34;
          o.hoverPitch = Math.sin(ease * Math.PI * 0.75) * 14;
        }
      } else {
        s.reveal = 1.0;
        s.wavePos = 2.0;
        const post = (ms - a.holdFlatMs - a.sweepMs) / 1000;
        if (a.showcaseTilt && !this._pointerHover && !this._drag.active && post < 4.5) {
          o.hoverYaw = Math.sin(post * 1.6) * 32;
          o.hoverPitch = Math.cos(post * 1.1) * 14;
        } else if (post >= 4.5) {
          this._awakeningAnim = null;
        }
      }
    } else if (!this._drag.active) {
      // Apply smooth flick inertia after releasing drag
      if (Math.abs(o.velYaw) > 0.2 || Math.abs(o.velPitch) > 0.2) {
        o.baseYaw += o.velYaw * dt;
        o.basePitch = Math.max(-58, Math.min(58, o.basePitch + o.velPitch * dt));
        const decay = Math.exp(-5.2 * dt);
        o.velYaw *= decay;
        o.velPitch *= decay;
      }
      if (s.spinMode === 'turntable') {
        o.baseYaw += 46 * dt;
        o.hoverPitch = Math.sin(elapsed * 0.9) * 10;
      } else if (s.spinMode === 'float' && !this._pointerHover) {
        o.hoverYaw = Math.sin(elapsed * 1.15) * (s.tiltMax * 0.95);
        o.hoverPitch = Math.cos(elapsed * 0.85) * (s.tiltMax * 0.55);
      }
    }

    // Spring smooth current rotation angles
    const targetYaw = o.baseYaw + o.hoverYaw;
    const targetPitch = Math.max(-62, Math.min(62, o.basePitch + o.hoverPitch));
    const smooth = 1 - Math.exp(-10.5 * dt);
    o.curYaw += (targetYaw - o.curYaw) * smooth;
    o.curPitch += (targetPitch - o.curPitch) * smooth;

    // Derive normalized front-face tangent tilt (-1.45..1.45) from true trigonometric 3D orientation
    const relYaw = (((o.curYaw % 360) + 540) % 360) - 180;
    const clampedYaw = Math.max(-72, Math.min(72, relYaw));
    const clampedPitch = Math.max(-58, Math.min(58, o.curPitch));
    const effReveal = s.debugMode === 1 || s.debugMode === 5 ? 0 : s.reveal;

    const shaderTiltX = Math.sin((clampedYaw * Math.PI) / 180) * 1.48;
    const shaderTiltY = -Math.sin((clampedPitch * Math.PI) / 180) * 1.38;

    // Follow card yaw/pitch with dynamic spotlight when in auto-follow mode
    if (!this._light.manual && (this._drag.active || s.spinMode !== 'none' || Math.abs(o.baseYaw) > 1)) {
      this._light.tx = shaderTiltX * 1.25;
      this._light.ty = -shaderTiltY * 1.25;
    }
    this._light.x += (this._light.tx - this._light.x) * smooth;
    this._light.y += (this._light.ty - this._light.y) * smooth;

    // Apply full 3D CSS slab rotation (0..360° yaw + ±62° pitch)
    const rx = o.curPitch * effReveal;
    const ry = o.curYaw * effReveal;
    this._slab.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;

    const sx = (-Math.sin((o.curYaw * Math.PI) / 180) * 28 * effReveal).toFixed(1);
    const sy = (24 + Math.sin((o.curPitch * Math.PI) / 180) * 18 * effReveal).toFixed(1);
    this._edgeMid.style.boxShadow =
      `${sx}px ${sy}px 64px rgba(0,0,0,0.68), 0 0 ${Math.round(34 * effReveal)}px rgba(90,195,255,${(0.15 * effReveal).toFixed(2)})`;

    // Drive dynamic holographic sheen on collector card back when turned around
    const backRelYaw = ((((o.curYaw - 180) % 360) + 540) % 360) - 180;
    const bx = 50 + Math.sin((backRelYaw * Math.PI) / 180) * 44;
    const by = 45 - Math.sin((clampedPitch * Math.PI) / 180) * 38;
    const bangle = 122 + backRelYaw * 0.9 - clampedPitch * 0.6;
    const bholo = Math.min(1, 0.35 + (Math.abs(Math.sin((backRelYaw * Math.PI) / 180)) + Math.abs(Math.sin((clampedPitch * Math.PI) / 180))) * 0.85) * Math.min(1.2, s.foil);
    this._faceBack.style.setProperty('--bx', `${bx.toFixed(1)}%`);
    this._faceBack.style.setProperty('--by', `${by.toFixed(1)}%`);
    this._faceBack.style.setProperty('--bangle', `${bangle.toFixed(1)}deg`);
    this._faceBack.style.setProperty('--bholo', bholo.toFixed(2));

    this._render(elapsed, dt, shaderTiltX, shaderTiltY);
    this._raf = requestAnimationFrame(this._tick);
  }

  _render(elapsed, dt, tiltX, tiltY) {
    if (!this._ready) return;
    if (this._renderMode === 'parallax') {
      this._parallaxRenderer.render({
        elapsed,
        dt,
        tiltX,
        tiltY,
        state: this._state,
        light: this._light,
      });
      return;
    }

    const gl = this._gl;
    if (!gl) return;
    const u = this._u;
    const s = this._state;

    gl.useProgram(this._prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this._tex);
    gl.uniform1i(u.uTex, 0);
    gl.uniform2f(u.uTexSize, this._texSize[0], this._texSize[1]);
    gl.uniform2f(u.uTilt, tiltX, tiltY);
    gl.uniform3f(u.uLightPos, this._light.x, this._light.y, this._light.z);
    gl.uniform3fv(u.uLightColor, s.lightColor);
    gl.uniform3fv(u.uRimColor, s.rimColor);
    gl.uniform1f(u.uDepth, s.depth);
    gl.uniform1f(u.uNormalScale, s.normalScale);
    gl.uniform1f(u.uLightPower, s.lightPower);
    gl.uniform1f(u.uAmbient, s.ambient);
    gl.uniform1f(u.uMetallic, s.metallic);
    gl.uniform1f(u.uShadowStr, s.shadowStr);
    gl.uniform1f(u.uFoil, s.foil);
    gl.uniform1i(u.uFoilMode, s.foilMode);
    gl.uniform1f(u.uReveal, s.reveal);
    gl.uniform1f(u.uWavePos, s.wavePos);
    gl.uniform1f(u.uTime, elapsed);
    gl.uniform1i(u.uDebugMode, s.debugMode);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('relight-card')) {
  customElements.define('relight-card', RelightCardElement);
}
