/**
 * ParallaxLayerRenderer — Zero-dependency 2D Canvas 2.5D multi-layer RGBA parallax + 3D FX renderer
 *
 * Renders an arbitrary stack of far-to-near RGBA layers with edge-safe overscan clamping,
 * two-pass depth-ordered atmospheric particles (rain / stars / embers), dynamic spotlight glow,
 * subtle holographic foil sheen, awakening sweep wave, and debug inspection views.
 */

const MAX_PARTICLES = 150;
const BASE_PARTICLES = 90;
const RAIN_SLANT = -0.14;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function wrap(v, max) {
  const m = v % max;
  return m < 0 ? m + max : m;
}

export class ParallaxLayerRenderer {
  constructor(canvas) {
    this._canvas = canvas;
    this._ctx = canvas.getContext('2d');
    this._layers = [];
    this._fxType = 'rain';
    this._fxIntensity = 1.0;

    this._vigW = 0;
    this._vigH = 0;
    this._vigGrad = null;

    this._px = new Float32Array(MAX_PARTICLES);
    this._py = new Float32Array(MAX_PARTICLES);
    this._pDepth = new Float32Array(MAX_PARTICLES);
    this._pSpeed = new Float32Array(MAX_PARTICLES);
    this._pLen = new Float32Array(MAX_PARTICLES);
    this._pAlpha = new Float32Array(MAX_PARTICLES);
    this._pWidth = new Float32Array(MAX_PARTICLES);
    this._pPhase = new Float32Array(MAX_PARTICLES);
    this._pAlt = new Uint8Array(MAX_PARTICLES);

    this._initParticles();
  }

  _initParticles() {
    const rnd = mulberry32(42);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this._px[i] = rnd();
      this._py[i] = rnd();
      this._pPhase[i] = rnd() * Math.PI * 2;
      this._pAlt[i] = rnd() > 0.5 ? 1 : 0;

      if (i % 3 === 0) {
        this._pDepth[i] = 1.02 + rnd() * 0.53;
        this._pAlpha[i] = 0.30 + rnd() * 0.34;
        this._pWidth[i] = 1.7 + rnd() * 1.3;
        this._pLen[i] = 44 + rnd() * 50;
        this._pSpeed[i] = 0.62 + rnd() * 0.34;
      } else {
        this._pDepth[i] = 0.45 + rnd() * 0.53;
        this._pAlpha[i] = 0.16 + rnd() * 0.24;
        this._pWidth[i] = 1.0 + rnd() * 0.9;
        this._pLen[i] = 26 + rnd() * 32;
        this._pSpeed[i] = 0.42 + rnd() * 0.28;
      }
    }
  }

  setLayers(layerItems = []) {
    const n = layerItems.length;
    this._layers = layerItems.map((item, idx) => {
      const t = n <= 1 ? 0.5 : idx / (n - 1);
      const defaultDepth = n <= 1 ? 0.45 : -0.35 + t * 1.2;
      const defaultOverscan = n <= 1 ? 1.12 : 1.1 + t * 0.04;
      return {
        img: item.img,
        label: item.label || `L${idx + 1}`,
        depth: Number.isFinite(Number(item.depth)) ? Number(item.depth) : defaultDepth,
        overscan: Number.isFinite(Number(item.overscan)) ? Number(item.overscan) : defaultOverscan,
        bobY: Number.isFinite(Number(item.bobY)) ? Number(item.bobY) : 0,
        rotDeg: Number.isFinite(Number(item.rotDeg)) ? Number(item.rotDeg) : 0,
      };
    });
  }

  setFx(type, intensity) {
    if (typeof type === 'string') {
      this._fxType = type || 'none';
    }
    if (intensity !== undefined && !Number.isNaN(Number(intensity))) {
      this._fxIntensity = clamp(Number(intensity), 0, 1.6);
    }
  }

  render({ elapsed = 0, dt = 0.016, tiltX = 0, tiltY = 0, state, light }) {
    const ctx = this._ctx;
    const w = this._canvas.width;
    const h = this._canvas.height;
    if (!ctx || w <= 0 || h <= 0) return;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#070a12';
    ctx.fillRect(0, 0, w, h);

    const layers = this._layers;
    if (!layers.length) return;

    const dMode = state?.debugMode ?? 0;
    if (dMode === 5) {
      this._renderLayerGrid(ctx, w, h, layers);
      return;
    }

    const rev = clamp(state?.reveal ?? 1.0, 0, 1);
    const stepDt = clamp(dt || 0.016, 0.001, 0.05);

    if (dMode === 1) {
      for (const layer of layers) {
        this._drawCoverLayer(ctx, layer.img, w, h, 1.0, 0, 0, 0);
      }
      return;
    }

    const amp = ((state?.depth ?? 0.076) / 0.076) * rev;
    const px = clamp(tiltX / 1.45, -1.15, 1.15);
    const py = clamp(-tiltY / 1.45, -1.15, 1.15);

    const activeCount = Math.min(
      MAX_PARTICLES,
      Math.max(0, Math.round(BASE_PARTICLES * this._fxIntensity))
    );
    const fxEnabled = dMode === 0 && activeCount > 0 && this._fxType !== 'none';
    if (fxEnabled) {
      this._updateParticles(activeCount, stepDt);
    }

    const lastIdx = layers.length - 1;
    for (let i = 0; i < layers.length; i++) {
      if (fxEnabled && i === lastIdx && layers.length > 1) {
        this._drawFxPass(ctx, w, h, activeCount, px, py, amp, elapsed, false);
      }

      const layer = layers[i];
      const img = layer.img;
      if (!img) continue;
      const bw = img.naturalWidth || img.width;
      const bh = img.naturalHeight || img.height;
      if (!bw || !bh) continue;

      const sCover = Math.max(w / bw, h / bh);
      const scale = sCover * layer.overscan;
      const dw = bw * scale;
      const dh = bh * scale;

      const edgeMargin = layer.rotDeg ? Math.max(12, w * 0.022) : 4;
      const availX = Math.max(0, (dw - w) * 0.5 - edgeMargin);
      const availY = Math.max(0, (dh - h) * 0.5 - edgeMargin);

      const bob = layer.bobY ? Math.sin(elapsed * 1.48) * layer.bobY * (w / 1080) * rev : 0;
      const rot = layer.rotDeg ? Math.sin(elapsed * 0.74) * layer.rotDeg * rev : 0;

      const shiftX = clamp(px * w * 0.055 * amp * layer.depth, -availX, availX);
      const shiftY = clamp(py * h * 0.025 * amp * layer.depth + bob, -availY, availY);

      ctx.save();
      if (rot !== 0) {
        ctx.translate(w * 0.5, h * 0.85);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.translate(-w * 0.5, -h * 0.85);
      }
      ctx.drawImage(img, (w - dw) * 0.5 + shiftX, (h - dh) * 0.5 + shiftY, dw, dh);

      if (dMode === 6) {
        const t = layers.length <= 1 ? 0.5 : i / (layers.length - 1);
        ctx.fillStyle = `rgba(${Math.round(80 + 175 * t)}, ${Math.round(135 + 65 * t)}, ${Math.round(255 - 120 * t)}, 0.14)`;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    }

    if (fxEnabled) {
      this._drawFxPass(ctx, w, h, activeCount, px, py, amp, elapsed, true);
    }

    if (dMode === 6) {
      this._drawDepthLegend(ctx, w, h, layers);
      return;
    }

    // Dynamic spotlight glow
    const lightPower = state?.lightPower ?? 1.15;
    if (lightPower > 0.25 && rev > 0.02) {
      const lx = (0.5 + (light?.x ?? 0.45) * 0.28) * w;
      const ly = (0.5 - (light?.y ?? 0.55) * 0.28) * h;
      const lc = state?.lightColor || [0.85, 0.91, 1.0];
      const r = Math.round(clamp(lc[0], 0, 1) * 255);
      const g = Math.round(clamp(lc[1], 0, 1) * 255);
      const b = Math.round(clamp(lc[2], 0, 1) * 255);
      const alpha = clamp((lightPower - 0.35) * 0.16 * rev, 0, 0.34);
      if (alpha > 0.005) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const grad = ctx.createRadialGradient(lx, ly, w * 0.04, lx, ly, Math.max(w, h) * 0.65);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`);
        grad.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${(alpha * 0.35).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    }

    // Subtle holographic foil sheen (prism / cosmos / gold)
    const foil = state?.foil ?? 0.45;
    const foilMode = state?.foilMode ?? 3;
    if (foil > 0.03 && foilMode !== 3 && rev > 0.05) {
      this._drawFoilOverlay(ctx, w, h, foil, foilMode, px, py, elapsed, rev);
    }

    // Awakening light sweep wave
    const wavePos = state?.wavePos ?? 2.0;
    if (wavePos > -0.3 && wavePos < 1.45) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const wx = wavePos * w;
      const wy = (1 - wavePos * 0.4) * h * 0.5;
      const band = ctx.createLinearGradient(wx - w * 0.25, wy - h * 0.18, wx + w * 0.25, wy + h * 0.18);
      band.addColorStop(0, 'rgba(110, 185, 255, 0)');
      band.addColorStop(0.45, 'rgba(130, 200, 255, 0.22)');
      band.addColorStop(0.5, 'rgba(255, 244, 215, 0.52)');
      band.addColorStop(0.55, 'rgba(130, 200, 255, 0.22)');
      band.addColorStop(1, 'rgba(110, 185, 255, 0)');
      ctx.fillStyle = band;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Soft radial vignette
    this._ensureVignette(ctx, w, h);
    ctx.fillStyle = this._vigGrad;
    ctx.fillRect(0, 0, w, h);
  }

  _drawCoverLayer(ctx, img, w, h, overscan, shiftX, shiftY, rotDeg) {
    if (!img) return;
    const bw = img.naturalWidth || img.width;
    const bh = img.naturalHeight || img.height;
    if (!bw || !bh) return;
    const scale = Math.max(w / bw, h / bh) * overscan;
    const dw = bw * scale;
    const dh = bh * scale;
    ctx.save();
    if (rotDeg) {
      ctx.translate(w * 0.5, h * 0.85);
      ctx.rotate((rotDeg * Math.PI) / 180);
      ctx.translate(-w * 0.5, -h * 0.85);
    }
    ctx.drawImage(img, (w - dw) * 0.5 + shiftX, (h - dh) * 0.5 + shiftY, dw, dh);
    ctx.restore();
  }

  _updateParticles(count, dt) {
    const type = this._fxType;
    for (let i = 0; i < count; i++) {
      if (type === 'rain') {
        const dy = this._pSpeed[i] * dt;
        this._py[i] = wrap(this._py[i] + dy, 1);
        this._px[i] = wrap(this._px[i] + dy * RAIN_SLANT, 1);
      } else if (type === 'embers') {
        const dy = this._pSpeed[i] * 0.16 * dt;
        this._py[i] = wrap(this._py[i] - dy, 1);
      }
    }
  }

  _drawFxPass(ctx, w, h, count, px, py, amp, elapsed, foregroundPass) {
    const type = this._fxType;
    const scaleX = px * w * 0.045 * amp;
    const scaleY = py * h * 0.025 * amp;
    const density = w / 1080;

    ctx.save();
    if (type === 'rain') {
      ctx.lineCap = 'round';
      for (let i = 0; i < count; i++) {
        const d = this._pDepth[i];
        if ((d >= 1.0) !== foregroundPass) continue;
        const x = wrap(this._px[i] * w + scaleX * d, w);
        const y = wrap(this._py[i] * h + scaleY * d, h);
        const len = this._pLen[i] * density;
        ctx.lineWidth = Math.max(0.8, this._pWidth[i] * density);
        ctx.strokeStyle = foregroundPass
          ? `rgba(208, 228, 255, ${this._pAlpha[i].toFixed(2)})`
          : `rgba(182, 212, 245, ${this._pAlpha[i].toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + len * RAIN_SLANT, y + len);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < count; i++) {
      const d = this._pDepth[i];
      if ((d >= 1.0) !== foregroundPass) continue;

      const sway =
        type === 'embers'
          ? Math.sin(elapsed * 1.4 + this._pPhase[i]) * 24 * density
          : Math.sin(elapsed * 0.7 + this._pPhase[i]) * 10 * density;
      const x = wrap(this._px[i] * w + sway + scaleX * d, w);
      const y = wrap(this._py[i] * h + scaleY * d, h);
      const twinkle = 0.45 + 0.55 * Math.sin(elapsed * (1.8 + (i % 3)) + this._pPhase[i]);
      const a = clamp(this._pAlpha[i] * twinkle * (type === 'embers' ? 1.2 : 1.0), 0.05, 0.95);
      const r = (1.6 + (this._pWidth[i] - 1.0) * 1.8) * Math.max(0.7, density);

      let rgb;
      if (type === 'embers') {
        rgb = this._pAlt[i] ? '255, 168, 72' : '255, 210, 118';
      } else {
        rgb = this._pAlt[i] ? '168, 220, 255' : '255, 228, 152';
      }

      const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 3.4);
      glow.addColorStop(0, `rgba(${rgb}, ${a.toFixed(2)})`);
      glow.addColorStop(0.35, `rgba(${rgb}, ${(a * 0.48).toFixed(2)})`);
      glow.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, r * 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawFoilOverlay(ctx, w, h, foil, foilMode, px, py, elapsed, rev) {
    const strength = clamp(foil * 0.24 * rev, 0, 0.36);
    if (strength <= 0.005) return;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const shift = px * 0.45 + py * 0.25;
    const grad = ctx.createLinearGradient(
      (0.1 + shift) * w,
      0,
      (0.9 + shift) * w,
      h
    );

    if (foilMode === 0) {
      grad.addColorStop(0.0, 'rgba(255, 255, 255, 0)');
      grad.addColorStop(0.28, `rgba(92, 198, 255, ${(strength * 0.65).toFixed(3)})`);
      grad.addColorStop(0.48, `rgba(218, 128, 255, ${(strength * 0.8).toFixed(3)})`);
      grad.addColorStop(0.68, `rgba(255, 214, 112, ${(strength * 0.65).toFixed(3)})`);
      grad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
    } else if (foilMode === 2) {
      grad.addColorStop(0.0, 'rgba(255, 210, 120, 0)');
      grad.addColorStop(0.45, `rgba(255, 212, 112, ${(strength * 0.85).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(255, 245, 200, ${strength.toFixed(3)})`);
      grad.addColorStop(1.0, 'rgba(255, 180, 90, 0)');
    } else {
      grad.addColorStop(0.0, 'rgba(140, 190, 255, 0)');
      grad.addColorStop(0.5, `rgba(170, 210, 255, ${(strength * 0.55).toFixed(3)})`);
      grad.addColorStop(1.0, 'rgba(140, 190, 255, 0)');
    }

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    if (foilMode === 1) {
      const shimmer = 0.5 + 0.5 * Math.sin(elapsed * 1.6 + px * 4);
      ctx.fillStyle = `rgba(195, 228, 255, ${(strength * 0.25 * shimmer).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }

  _renderLayerGrid(ctx, w, h, layers) {
    ctx.fillStyle = '#0c101b';
    ctx.fillRect(0, 0, w, h);

    const n = layers.length;
    const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
    const rows = Math.ceil(n / cols);
    const pad = Math.max(10, Math.round(w * 0.022));
    const cellW = (w - pad * (cols + 1)) / cols;
    const cellH = (h - pad * (rows + 1)) / rows;
    const chk = Math.max(8, Math.round(w * 0.018));

    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = pad + col * (cellW + pad);
      const y = pad + row * (cellH + pad);

      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, cellW, cellH);
      ctx.clip();

      // Checkerboard backdrop for RGBA verification
      ctx.fillStyle = '#151926';
      ctx.fillRect(x, y, cellW, cellH);
      ctx.fillStyle = '#202638';
      for (let cy = y; cy < y + cellH; cy += chk) {
        const rIdx = Math.floor((cy - y) / chk);
        for (let cx = x + (rIdx % 2) * chk; cx < x + cellW; cx += chk * 2) {
          ctx.fillRect(cx, cy, chk, chk);
        }
      }

      const img = layers[i].img;
      if (img) {
        const bw = img.naturalWidth || img.width;
        const bh = img.naturalHeight || img.height;
        if (bw && bh) {
          const s = Math.min(cellW / bw, cellH / bh);
          const dw = bw * s;
          const dh = bh * s;
          ctx.drawImage(img, x + (cellW - dw) * 0.5, y + (cellH - dh) * 0.5, dw, dh);
        }
      }
      ctx.restore();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = Math.max(1, w * 0.002);
      ctx.strokeRect(x, y, cellW, cellH);

      const fontSize = Math.max(11, Math.round(w * 0.026));
      ctx.font = `700 ${fontSize}px sans-serif`;
      const tagText = `${layers[i].label} (Z:${layers[i].depth.toFixed(2)})`;
      const tw = ctx.measureText(tagText).width + 14;
      ctx.fillStyle = 'rgba(10, 12, 18, 0.8)';
      ctx.fillRect(x + 6, y + 6, tw, fontSize + 10);
      ctx.fillStyle = '#f3ede2';
      ctx.fillText(tagText, x + 13, y + fontSize + 9);
    }
  }

  _drawDepthLegend(ctx, w, h, layers) {
    const fontSize = Math.max(11, Math.round(w * 0.024));
    ctx.save();
    ctx.font = `600 ${fontSize}px sans-serif`;
    ctx.fillStyle = 'rgba(10, 13, 20, 0.78)';
    ctx.fillRect(14, 14, Math.min(w - 28, fontSize * 16), fontSize + 16);
    ctx.fillStyle = '#d9e8ff';
    ctx.fillText(`2.5D 景深分层视差 (${layers.length} 层)`, 24, 14 + fontSize + 4);
    ctx.restore();
  }

  _ensureVignette(ctx, w, h) {
    if (this._vigW === w && this._vigH === h && this._vigGrad) return;
    this._vigW = w;
    this._vigH = h;
    const radius = Math.hypot(w * 0.5, h * 0.5);
    const g = ctx.createRadialGradient(w * 0.5, h * 0.48, radius * 0.35, w * 0.5, h * 0.5, radius);
    g.addColorStop(0, 'rgba(4, 6, 12, 0)');
    g.addColorStop(0.62, 'rgba(4, 6, 12, 0)');
    g.addColorStop(1, 'rgba(4, 6, 12, 0.28)');
    this._vigGrad = g;
  }
}
