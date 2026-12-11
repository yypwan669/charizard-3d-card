/**
 * Classic Web Worker for 2x2 G-Buffer calibration:
 *   - Edge-NCC quadrant alignment (Q2/Q3/Q4 -> Q1)
 *   - Edge-Anti-Tear height smoothing (percentile norm, cushion dilation, bilateral smooth, cliff bevel, mask lift)
 *   - Tangent-space Normal Map polarity calibration + albedo micro-relief fusion
 *   - Alignment QC verification overlay generation
 */

(() => {
  'use strict';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function rgbaToLuma(buf, w, h) {
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    out[i] = (0.299 * buf[p] + 0.587 * buf[p + 1] + 0.114 * buf[p + 2]) / 255;
  }
  return out;
}

function rgbaToNormalEdgeSignal(buf, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let gx2 = 0;
      let gy2 = 0;
      for (let c = 0; c < 3; c++) {
        const l = buf[(y * w + (x - 1)) * 4 + c];
        const r = buf[(y * w + (x + 1)) * 4 + c];
        const u = buf[((y - 1) * w + x) * 4 + c];
        const d = buf[((y + 1) * w + x) * 4 + c];
        gx2 += (r - l) * (r - l);
        gy2 += (d - u) * (d - u);
      }
      out[y * w + x] = Math.sqrt(gx2 + gy2) / 255;
    }
  }
  return out;
}

function sobelMagnitude(field, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const tl = field[(y - 1) * w + (x - 1)];
      const tc = field[(y - 1) * w + x];
      const tr = field[(y - 1) * w + (x + 1)];
      const ml = field[y * w + (x - 1)];
      const mr = field[y * w + (x + 1)];
      const bl = field[(y + 1) * w + (x - 1)];
      const bc = field[(y + 1) * w + x];
      const br = field[(y + 1) * w + (x + 1)];
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      out[y * w + x] = Math.hypot(gx, gy);
    }
  }
  return out;
}

function downsampleField(field, w, h, targetW) {
  const scale = targetW / w;
  const dw = Math.max(32, Math.round(w * scale));
  const dh = Math.max(32, Math.round(h * scale));
  const out = new Float32Array(dw * dh);
  const invX = w / dw;
  const invY = h / dh;
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(h - 1, Math.floor(y * invY));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(w - 1, Math.floor(x * invX));
      out[y * dw + x] = field[sy * w + sx];
    }
  }
  return { data: out, w: dw, h: dh, scaleX: w / dw, scaleY: h / dh };
}

function boxBlurFloat(src, w, h, radius, passes = 2) {
  if (radius < 1) return new Float32Array(src);
  let cur = new Float32Array(src);
  const tmp = new Float32Array(w * h);
  const win = radius * 2 + 1;

  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += cur[row + clamp(k, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / win;
        sum += cur[row + clamp(x + radius + 1, 0, w - 1)] - cur[row + clamp(x - radius, 0, w - 1)];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += tmp[clamp(k, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        cur[y * w + x] = sum / win;
        sum += tmp[clamp(y + radius + 1, 0, h - 1) * w + x] - tmp[clamp(y - radius, 0, h - 1) * w + x];
      }
    }
  }
  return cur;
}

function findOptimalShift(refEdge, movEdge, w, h, maxShiftPx) {
  const refS = downsampleField(refEdge, w, h, 200);
  const movS = downsampleField(movEdge, w, h, 200);
  const refB = boxBlurFloat(refS.data, refS.w, refS.h, 1, 1);
  const movB = boxBlurFloat(movS.data, movS.w, movS.h, 1, 1);

  const maxS = Math.max(2, Math.ceil(maxShiftPx / refS.scaleX));
  const marginX = maxS + 4;
  const marginY = maxS + 4;

  const evalNcc = (a, b, W, H, dx, dy, mx, my) => {
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let y = my; y < H - my; y++) {
      const by = y - dy;
      const rowA = y * W;
      const rowB = by * W;
      for (let x = mx; x < W - mx; x++) {
        const av = a[rowA + x];
        const bv = b[rowB + (x - dx)];
        dot += av * bv;
        na += av * av;
        nb += bv * bv;
      }
    }
    return dot / (Math.sqrt(na * nb) + 1e-8);
  };

  let bestScore = -1;
  let bestDx = 0;
  let bestDy = 0;
  const zeroScore = evalNcc(refB, movB, refS.w, refS.h, 0, 0, marginX, marginY);

  for (let dy = -maxS; dy <= maxS; dy++) {
    for (let dx = -maxS; dx <= maxS; dx++) {
      const s = evalNcc(refB, movB, refS.w, refS.h, dx, dy, marginX, marginY);
      if (s > bestScore) {
        bestScore = s;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  const cDx = Math.round(bestDx * refS.scaleX);
  const cDy = Math.round(bestDy * refS.scaleY);
  const fineR = Math.max(2, Math.ceil(refS.scaleX));
  const fMargin = maxShiftPx + fineR + 8;

  let fineBest = -1;
  let fDx = cDx;
  let fDy = cDy;

  for (let dy = cDy - fineR; dy <= cDy + fineR; dy++) {
    for (let dx = cDx - fineR; dx <= cDx + fineR; dx++) {
      if (Math.abs(dx) > maxShiftPx || Math.abs(dy) > maxShiftPx) continue;
      let dot = 0;
      let na = 0;
      let nb = 0;
      for (let y = fMargin; y < h - fMargin; y += 2) {
        const rowA = y * w;
        const rowB = (y - dy) * w;
        for (let x = fMargin; x < w - fMargin; x += 2) {
          const av = refEdge[rowA + x];
          const bv = movEdge[rowB + (x - dx)];
          dot += av * bv;
          na += av * av;
          nb += bv * bv;
        }
      }
      const s = dot / (Math.sqrt(na * nb) + 1e-8);
      if (s > fineBest) {
        fineBest = s;
        fDx = dx;
        fDy = dy;
      }
    }
  }

  const gain = bestScore - zeroScore;
  if (gain < 0.008) {
    return { dx: 0, dy: 0, score: zeroScore, gain: 0, applied: false };
  }
  return { dx: fDx, dy: fDy, score: fineBest, gain, applied: true };
}

function shiftRGBA(buf, w, h, dx, dy) {
  if (dx === 0 && dy === 0) return new Uint8ClampedArray(buf);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = clamp(y - dy, 0, h - 1);
    for (let x = 0; x < w; x++) {
      const sx = clamp(x - dx, 0, w - 1);
      const dst = (y * w + x) * 4;
      const src = (sy * w + sx) * 4;
      out[dst] = buf[src];
      out[dst + 1] = buf[src + 1];
      out[dst + 2] = buf[src + 2];
      out[dst + 3] = buf[src + 3];
    }
  }
  return out;
}

function dilateMaxFloat(src, w, h, radius) {
  if (radius < 1) return new Float32Array(src);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let k = x0; k <= x1; k++) {
        const v = src[row + k];
        if (v > m) m = v;
      }
      tmp[row + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = y0; k <= y1; k++) {
        const v = tmp[k * w + x];
        if (v > m) m = v;
      }
      out[y * w + x] = m;
    }
  }
  return out;
}

function bilateralSmooth(src, w, h, radius, sigmaRange = 0.14) {
  if (radius < 1) return new Float32Array(src);
  const out = new Float32Array(w * h);
  const inv2SigS = 1 / (2 * (radius * 0.6) * (radius * 0.6));
  const inv2SigR = 1 / (2 * sigmaRange * sigmaRange);
  const step = radius >= 5 ? 2 : 1;

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const center = src[y * w + x];
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let wSum = 0;
      let vSum = 0;
      for (let ky = y0; ky <= y1; ky += step) {
        const dy = ky - y;
        const row = ky * w;
        for (let kx = x0; kx <= x1; kx += step) {
          const dx = kx - x;
          const val = src[row + kx];
          const dr = val - center;
          const weight = Math.exp(-(dx * dx + dy * dy) * inv2SigS - dr * dr * inv2SigR);
          wSum += weight;
          vSum += val * weight;
        }
      }
      out[y * w + x] = wSum > 0 ? vSum / wSum : center;
    }
  }
  return out;
}

function percentileNormalize(arr, lowP = 0.015, highP = 0.985) {
  const sample = [];
  const stride = Math.max(1, Math.floor(arr.length / 40000));
  for (let i = 0; i < arr.length; i += stride) sample.push(arr[i]);
  sample.sort((a, b) => a - b);
  const lo = sample[Math.floor(sample.length * lowP)] ?? 0;
  const hi = sample[Math.floor(sample.length * highP)] ?? 1;
  const span = Math.max(0.05, hi - lo);
  const out = new Float32Array(arr.length);
  for (let i = 0; i < arr.length; i++) {
    out[i] = clamp((arr[i] - lo) / span, 0, 1);
  }
  return { data: out, lo, hi };
}

function edgeAntiTearSmooth(rawDepth, cleanMask, w, h, opts) {
  const { data: normDepth } = percentileNormalize(rawDepth, 0.01, 0.99);
  const grad = sobelMagnitude(normDepth, w, h);

  const dilated = dilateMaxFloat(normDepth, w, h, opts.dilate);
  const cushioned = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const cliffWeight = clamp((grad[i] - 0.18) * 1.8, 0, 0.65);
    cushioned[i] = normDepth[i] * (1 - cliffWeight) + dilated[i] * cliffWeight;
  }

  const bilat = bilateralSmooth(cushioned, w, h, opts.smooth, 0.13);
  const wideBevel = boxBlurFloat(bilat, w, h, opts.bevel, 3);
  const cliffMask = boxBlurFloat(
    Float32Array.from(grad, (g) => clamp((g - 0.22) * 2.2, 0, 1)),
    w,
    h,
    Math.max(2, Math.round(opts.bevel * 0.75)),
    2
  );

  const softMask = boxBlurFloat(cleanMask, w, h, Math.max(2, opts.dilate), 2);
  const combined = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const bevelBlend = cliffMask[i] * 0.78;
    const hBeveled = bilat[i] * (1 - bevelBlend) + wideBevel[i] * bevelBlend;
    const lifted = hBeveled * (1 - opts.maskBoost * 0.45) + softMask[i] * opts.maskBoost;
    combined[i] = clamp(lifted, 0, 1);
  }

  const finalH = boxBlurFloat(combined, w, h, 1, 1);
  return percentileNormalize(finalH, 0.005, 0.995).data;
}

function calibrateNormalMap(normalRGBA, smoothDepth, albedoLuma, w, h, detailWeight) {
  const n = w * h;
  const nxArr = new Float32Array(n);
  const nyArr = new Float32Array(n);
  const nzArr = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    nxArr[i] = (normalRGBA[p] / 255) * 2 - 1;
    nyArr[i] = (normalRGBA[p + 1] / 255) * 2 - 1;
    nzArr[i] = (normalRGBA[p + 2] / 255) * 2 - 1;
  }

  let corrX = 0;
  let corrY = 0;
  for (let y = 4; y < h - 4; y += 2) {
    for (let x = 4; x < w - 4; x += 2) {
      const dDx = smoothDepth[y * w + (x + 3)] - smoothDepth[y * w + (x - 3)];
      const dDy = smoothDepth[(y + 3) * w + x] - smoothDepth[(y - 3) * w + x];
      const idx = y * w + x;
      corrX += nxArr[idx] * -dDx;
      corrY += nyArr[idx] * dDy;
    }
  }

  const flipY = corrY < -0.5;
  const flipX = corrX < -0.5;
  const microLuma = boxBlurFloat(albedoLuma, w, h, 1, 1);

  const out = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < h; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      const i = y * w + x;

      let nx = flipX ? -nxArr[i] : nxArr[i];
      let ny = flipY ? -nyArr[i] : nyArr[i];
      let nz = Math.max(0.22, nzArr[i]);

      if (detailWeight > 0) {
        const lx = microLuma[y * w + xp] - microLuma[y * w + xm];
        const ly = microLuma[yp * w + x] - microLuma[ym * w + x];
        nx += -lx * detailWeight * 2.4;
        ny += ly * detailWeight * 2.4;
      }

      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const p = i * 4;
      out[p] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      out[p + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      out[p + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      out[p + 3] = 255;
    }
  }

  return { buffer: out, flipX, flipY, corrX, corrY };
}

function cleanMaskField(rawMask, w, h) {
  const { data: norm } = percentileNormalize(rawMask, 0.02, 0.98);
  const sm = boxBlurFloat(norm, w, h, 1, 1);
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const t = clamp((sm[i] - 0.12) / 0.76, 0, 1);
    out[i] = t * t * (3 - 2 * t);
  }
  return out;
}

function floatToGrayRGBA(field, w, h) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = clamp(Math.round(field[i] * 255), 0, 255);
    const p = i * 4;
    buf[p] = v;
    buf[p + 1] = v;
    buf[p + 2] = v;
    buf[p + 3] = 255;
  }
  return buf;
}

function buildVerifyOverlay(albedoRGBA, smoothDepth, cleanMask, w, h) {
  const dGrad = sobelMagnitude(smoothDepth, w, h);
  const mGrad = sobelMagnitude(cleanMask, w, h);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const dg = clamp(dGrad[i] * 2.2, 0, 1);
    const mg = clamp(mGrad[i] * 2.2, 0, 1);
    out[p] = clamp(Math.round(albedoRGBA[p] * 0.75 + mg * 255), 0, 255);
    out[p + 1] = clamp(Math.round(albedoRGBA[p + 1] * 0.75 + dg * 230), 0, 255);
    out[p + 2] = clamp(Math.round(albedoRGBA[p + 2] * 0.75 + (dg + mg) * 200), 0, 255);
    out[p + 3] = 255;
  }
  return out;
}

function bilinearUpsampleFloat(src, sw, sh, dw, dh) {
  if (sw === dw && sh === dh) return new Float32Array(src);
  const out = new Float32Array(dw * dh);
  const scaleX = sw > 1 && dw > 1 ? (sw - 1) / (dw - 1) : 0;
  const scaleY = sh > 1 && dh > 1 ? (sh - 1) / (dh - 1) : 0;
  for (let y = 0; y < dh; y++) {
    const fy = y * scaleY;
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    const row0 = y0 * sw;
    const row1 = y1 * sw;
    for (let x = 0; x < dw; x++) {
      const fx = x * scaleX;
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const v00 = src[row0 + x0];
      const v10 = src[row0 + x1];
      const v01 = src[row1 + x0];
      const v11 = src[row1 + x1];
      const top = v00 + (v10 - v00) * tx;
      const bot = v01 + (v11 - v01) * tx;
      out[y * dw + x] = top + (bot - top) * ty;
    }
  }
  return out;
}

function estimateHeuristicDepth(rgba, luma, w, h) {
  const insetX = Math.max(2, Math.floor(w * 0.04));
  const insetY = Math.max(2, Math.floor(h * 0.04));
  const rs = [];
  const gs = [];
  const bs = [];
  const step = Math.max(1, Math.floor(Math.min(w, h) / 64));

  for (let y = 0; y < insetY; y += step) {
    for (let x = 0; x < w; x += step) {
      const p = (y * w + x) * 4;
      rs.push(rgba[p]);
      gs.push(rgba[p + 1]);
      bs.push(rgba[p + 2]);
    }
  }
  for (let y = insetY; y < h - insetY; y += step) {
    for (let x = 0; x < insetX; x += step) {
      const pL = (y * w + x) * 4;
      const pR = (y * w + (w - 1 - x)) * 4;
      rs.push(rgba[pL], rgba[pR]);
      gs.push(rgba[pL + 1], rgba[pR + 1]);
      bs.push(rgba[pL + 2], rgba[pR + 2]);
    }
  }
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = Math.floor(rs.length / 2);
  const bgR = rs[mid] ?? 128;
  const bgG = gs[mid] ?? 128;
  const bgB = bs[mid] ?? 128;

  const edges = sobelMagnitude(luma, w, h);
  const edgeEnergy = boxBlurFloat(edges, w, h, Math.max(4, Math.round(w / 45)), 2);

  const raw = new Float32Array(w * h);
  const invW = w > 1 ? 2 / (w - 1) : 0;
  const invH = h > 1 ? 2 / (h - 1) : 0;
  for (let y = 0; y < h; y++) {
    const ny = y * invH - 1 - 0.04;
    const nyTerm = (ny * ny) / 0.85;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const p = i * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const colorDist = Math.hypot(r - bgR, g - bgG, b - bgB) / 441.7;
      const maxC = Math.max(r, g, b) / 255;
      const minC = Math.min(r, g, b) / 255;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const nx = x * invW - 1;
      const centerPrior = Math.exp(-((nx * nx) / 0.65 + nyTerm));
      const eVal = clamp(edgeEnergy[i] * 0.75, 0, 1);
      raw[i] = colorDist * 0.48 + eVal * 0.22 + sat * 0.12 + centerPrior * 0.3;
    }
  }

  const smooth = bilateralSmooth(raw, w, h, Math.max(4, Math.round(w / 90)), 0.18);
  return percentileNormalize(smooth, 0.02, 0.98).data;
}

function otsuThreshold(field) {
  const hist = new Uint32Array(256);
  const n = field.length;
  for (let i = 0; i < n; i++) {
    const bin = clamp(Math.round(field[i] * 255), 0, 255);
    hist[bin]++;
  }

  let totalSum = 0;
  for (let i = 0; i < 256; i++) totalSum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let bestBin = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (totalSum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      bestBin = t;
    }
  }

  return clamp(bestBin / 255, 0.3, 0.66);
}

function deriveSubjectMask(normDepth, albedoLuma, w, h) {
  const n = w * h;
  const t = otsuThreshold(normDepth);
  const init = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = clamp((normDepth[i] - (t - 0.14)) / 0.26, 0, 1);
    init[i] = p * p * (3 - 2 * p);
  }

  const radius = Math.max(3, Math.round(w / 140));
  const refined = new Float32Array(n);
  const inv2SigS = 1 / (2 * (radius * 0.6) * (radius * 0.6));
  const inv2SigD = 1 / (2 * 0.11 * 0.11);
  const inv2SigL = 1 / (2 * 0.16 * 0.16);
  const step = radius >= 5 ? 2 : 1;

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const cd = normDepth[idx];
      const cl = albedoLuma[idx];
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let wSum = 0;
      let vSum = 0;
      for (let ky = y0; ky <= y1; ky += step) {
        const dy = ky - y;
        const row = ky * w;
        for (let kx = x0; kx <= x1; kx += step) {
          const dx = kx - x;
          const kIdx = row + kx;
          const dd = normDepth[kIdx] - cd;
          const dl = albedoLuma[kIdx] - cl;
          const weight = Math.exp(
            -(dx * dx + dy * dy) * inv2SigS - dd * dd * inv2SigD - dl * dl * inv2SigL
          );
          wSum += weight;
          vSum += init[kIdx] * weight;
        }
      }
      refined[idx] = wSum > 0 ? vSum / wSum : init[idx];
    }
  }

  return cleanMaskField(refined, w, h);
}

function synthesizeNormalFromDepth(smoothDepth, albedoLuma, cleanMask, w, h, opts = {}) {
  const macroDepth = boxBlurFloat(smoothDepth, w, h, Math.max(3, Math.round(w / 110)), 2);
  const microLuma = boxBlurFloat(albedoLuma, w, h, 1, 1);
  const step = Math.max(2, Math.round(w / 180));
  const detailScale = opts.detailScale ?? 1.0;

  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(h - 1, y + 1);
    const yms = Math.max(0, y - step);
    const yps = Math.min(h - 1, y + step);
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      const xms = Math.max(0, x - step);
      const xps = Math.min(w - 1, x + step);
      const i = y * w + x;

      const gxM = macroDepth[y * w + xps] - macroDepth[y * w + xms];
      const gyM = macroDepth[yps * w + x] - macroDepth[yms * w + x];

      const tl = smoothDepth[ym * w + xm];
      const tc = smoothDepth[ym * w + x];
      const tr = smoothDepth[ym * w + xp];
      const ml = smoothDepth[y * w + xm];
      const mr = smoothDepth[y * w + xp];
      const bl = smoothDepth[yp * w + xm];
      const bc = smoothDepth[yp * w + x];
      const br = smoothDepth[yp * w + xp];
      const gxS = (-tl + tr - 2 * ml + 2 * mr - bl + br) / 8;
      const gyS = (-tl - 2 * tc - tr + bl + 2 * bc + br) / 8;

      const lx = microLuma[y * w + xp] - microLuma[y * w + xm];
      const ly = microLuma[yp * w + x] - microLuma[ym * w + x];
      const microW = (0.38 + 0.42 * cleanMask[i]) * detailScale;

      let nx = -(gxM * 3.8 + gxS * 2.4 + lx * microW);
      let ny = gyM * 3.8 + gyS * 2.4 + ly * microW;
      let nz = 0.85;

      let len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz = Math.max(0.28, nz / len);

      len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const p = i * 4;
      out[p] = clamp(Math.round((nx * 0.5 + 0.5) * 255), 0, 255);
      out[p + 1] = clamp(Math.round((ny * 0.5 + 0.5) * 255), 0, 255);
      out[p + 2] = clamp(Math.round((nz * 0.5 + 0.5) * 255), 0, 255);
      out[p + 3] = 255;
    }
  }
  return out;
}

function processGbufferRequest(data, emitProgress) {
  if (data && data.mode === 'synthesize') {
    const { q1, depthBuffer, depthW, depthH, qW, qH, engine, opts = {} } = data;
    const albedoBuf = new Uint8ClampedArray(q1);
    const albedoLuma = rgbaToLuma(albedoBuf, qW, qH);

    const rScale = Math.max(1, qW / 420);
    const scaledOpts = {
      dilate: Math.round((opts.dilate ?? 3) * rScale),
      smooth: Math.round((opts.smooth ?? 5) * rScale),
      bevel: Math.round((opts.bevel ?? 4) * rScale),
      maskBoost: opts.maskBoost ?? 0.14,
      detailScale: opts.detailScale ?? 1.0,
    };

    let normDepth;
    if (depthBuffer) {
      emitProgress?.(76, '正在融合 AI 景深与主体遮罩...');
      const rawFloat = new Float32Array(depthBuffer);
      const upsampled = bilinearUpsampleFloat(rawFloat, depthW, depthH, qW, qH);
      const normalized = percentileNormalize(upsampled, 0.015, 0.985).data;
      normDepth = new Float32Array(normalized.length);
      for (let i = 0; i < normalized.length; i++) {
        normDepth[i] = Math.pow(normalized[i], 0.92);
      }
    } else {
      emitProgress?.(32, '正在快速估算前景景深层次...');
      normDepth = estimateHeuristicDepth(albedoBuf, albedoLuma, qW, qH);
    }

    emitProgress?.(depthBuffer ? 82 : 52, '正在提取前景全息遮罩...');
    const cleanMask = deriveSubjectMask(normDepth, albedoLuma, qW, qH);

    emitProgress?.(depthBuffer ? 88 : 72, '正在防撕裂深度平滑与陡崖倒角...');
    const smoothDepth = edgeAntiTearSmooth(normDepth, cleanMask, qW, qH, scaledOpts);

    emitProgress?.(depthBuffer ? 93 : 86, '正在推导 3D 切线空间法线...');
    const normalBuf = synthesizeNormalFromDepth(smoothDepth, albedoLuma, cleanMask, qW, qH, scaledOpts);

    emitProgress?.(97, '正在合成 2×2 G-Buffer 成品...');
    const depthSmoothRGBA = floatToGrayRGBA(smoothDepth, qW, qH);
    const maskRGBA = floatToGrayRGBA(cleanMask, qW, qH);
    const verifyRGBA = buildVerifyOverlay(albedoBuf, smoothDepth, cleanMask, qW, qH);

    const calibrated2x2 = new Uint8ClampedArray(qW * 2 * qH * 2 * 4);
    const rowBytes = qW * 4;
    const fullRowBytes = qW * 2 * 4;
    const blit = (src, ox, oy) => {
      const oxBytes = ox * 4;
      for (let y = 0; y < qH; y++) {
        const dstOff = (oy + y) * fullRowBytes + oxBytes;
        const srcOff = y * rowBytes;
        calibrated2x2.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
      }
    };

    blit(albedoBuf, 0, 0);
    blit(depthSmoothRGBA, qW, 0);
    blit(normalBuf, 0, qH);
    blit(maskRGBA, qW, qH);

    return {
      payload: {
        type: 'done',
        calibratedBuffer: calibrated2x2.buffer,
        verifyBuffer: verifyRGBA.buffer,
        qW,
        qH,
        report: {
          quadrantSize: { width: qW, height: qH },
          mode: 'synthesize',
          engine: engine || (depthBuffer ? 'ai' : 'fast'),
        },
      },
      transfers: [calibrated2x2.buffer, verifyRGBA.buffer],
    };
  }

  const { q1, q2, q3, q4, qW, qH, opts } = data;
  const albedoBuf = new Uint8ClampedArray(q1);
  let depthBuf = new Uint8ClampedArray(q2);
  let normalBuf = new Uint8ClampedArray(q3);
  let maskBuf = new Uint8ClampedArray(q4);

  const rScale = Math.max(1, qW / 420);
  const scaledOpts = {
    ...opts,
    dilate: Math.round(opts.dilate * rScale),
    smooth: Math.round(opts.smooth * rScale),
    bevel: Math.round(opts.bevel * rScale),
  };

  emitProgress?.(15, '正在提取边缘特征...');
  const albedoLuma = rgbaToLuma(albedoBuf, qW, qH);
  const refEdge = sobelMagnitude(albedoLuma, qW, qH);

  const shifts = {
    depth: { dx: 0, dy: 0, applied: false },
    normal: { dx: 0, dy: 0, applied: false },
    mask: { dx: 0, dy: 0, applied: false },
  };

  if (opts.align) {
    emitProgress?.(35, '正在 Edge-NCC 对齐四象限...');
    const depthEdge = sobelMagnitude(rgbaToLuma(depthBuf, qW, qH), qW, qH);
    const normalEdge = rgbaToNormalEdgeSignal(normalBuf, qW, qH);
    const maskEdge = sobelMagnitude(rgbaToLuma(maskBuf, qW, qH), qW, qH);

    shifts.depth = findOptimalShift(refEdge, depthEdge, qW, qH, opts.maxShift);
    shifts.normal = findOptimalShift(refEdge, normalEdge, qW, qH, opts.maxShift);
    shifts.mask = findOptimalShift(refEdge, maskEdge, qW, qH, opts.maxShift);

    if (shifts.depth.applied) depthBuf = shiftRGBA(depthBuf, qW, qH, shifts.depth.dx, shifts.depth.dy);
    if (shifts.normal.applied) normalBuf = shiftRGBA(normalBuf, qW, qH, shifts.normal.dx, shifts.normal.dy);
    if (shifts.mask.applied) maskBuf = shiftRGBA(maskBuf, qW, qH, shifts.mask.dx, shifts.mask.dy);
  }

  emitProgress?.(62, '正在防撕裂深度平滑与陡崖倒角...');
  const rawDepth = rgbaToLuma(depthBuf, qW, qH);
  const rawMask = rgbaToLuma(maskBuf, qW, qH);
  const cleanMask = cleanMaskField(rawMask, qW, qH);
  const smoothDepth = edgeAntiTearSmooth(rawDepth, cleanMask, qW, qH, scaledOpts);

  emitProgress?.(84, '正在校准法线极性与微起伏...');
  const normalCal = calibrateNormalMap(normalBuf, smoothDepth, albedoLuma, qW, qH, scaledOpts.detail);

  emitProgress?.(96, '正在合成 2×2 成品与对齐校验图...');
  const depthSmoothRGBA = floatToGrayRGBA(smoothDepth, qW, qH);
  const maskRGBA = floatToGrayRGBA(cleanMask, qW, qH);
  const verifyRGBA = buildVerifyOverlay(albedoBuf, smoothDepth, cleanMask, qW, qH);

  const calibrated2x2 = new Uint8ClampedArray(qW * 2 * qH * 2 * 4);
  const rowBytes = qW * 4;
  const fullRowBytes = qW * 2 * 4;
  const blit = (src, ox, oy) => {
    const oxBytes = ox * 4;
    for (let y = 0; y < qH; y++) {
      const dstOff = (oy + y) * fullRowBytes + oxBytes;
      const srcOff = y * rowBytes;
      calibrated2x2.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
    }
  };

  blit(albedoBuf, 0, 0);
  blit(depthSmoothRGBA, qW, 0);
  blit(normalCal.buffer, 0, qH);
  blit(maskRGBA, qW, qH);

  const report = {
    quadrantSize: { width: qW, height: qH },
    alignment: {
      depth: { dx: shifts.depth.dx, dy: shifts.depth.dy, applied: !!shifts.depth.applied },
      normal: { dx: shifts.normal.dx, dy: shifts.normal.dy, applied: !!shifts.normal.applied },
      mask: { dx: shifts.mask.dx, dy: shifts.mask.dy, applied: !!shifts.mask.applied },
    },
    normalCalibration: {
      flippedX: normalCal.flipX,
      flippedY: normalCal.flipY,
      corrX: Number(normalCal.corrX.toFixed(2)),
      corrY: Number(normalCal.corrY.toFixed(2)),
    },
  };

  return {
    payload: {
      type: 'done',
      calibratedBuffer: calibrated2x2.buffer,
      verifyBuffer: verifyRGBA.buffer,
      qW,
      qH,
      report,
    },
    transfers: [calibrated2x2.buffer, verifyRGBA.buffer],
  };
}

const isWorkerEnv =
  typeof document === 'undefined' &&
  typeof self !== 'undefined' &&
  typeof self.postMessage === 'function';

if (isWorkerEnv) {
  self.onmessage = (e) => {
    try {
      const res = processGbufferRequest(e.data, (pct, label) => {
        self.postMessage({ type: 'progress', pct, label });
      });
      self.postMessage(res.payload, res.transfers);
    } catch (err) {
      self.postMessage({ type: 'error', message: err?.message || 'G-Buffer 处理失败' });
    }
  };
  self.postMessage({ type: 'ready' });
} else if (typeof globalThis !== 'undefined') {
  globalThis.__gbufferProcessRequest = processGbufferRequest;
}
})();
