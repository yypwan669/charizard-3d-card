import {
  loadImageFromFile,
  canvasToBlob,
  extractPaletteFromQuadrant,
} from './storage.js';

/**
 * Detect accidental solid outer border or center gutter lines in an AI-generated 2x2 sheet.
 */
export function detectGridBounds(rgba, W, H) {
  const rowVariance = (y, x0, x1) => {
    let mean = 0;
    const count = Math.max(1, x1 - x0);
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      mean += (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
    }
    mean /= count;
    let v = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      const l = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
      const d = l - mean;
      v += d * d;
    }
    return Math.sqrt(v / count);
  };

  const colVariance = (x, y0, y1) => {
    let mean = 0;
    const count = Math.max(1, y1 - y0);
    for (let y = y0; y < y1; y++) {
      const i = (y * W + x) * 4;
      mean += (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
    }
    mean /= count;
    let v = 0;
    for (let y = y0; y < y1; y++) {
      const i = (y * W + x) * 4;
      const l = (rgba[i] + rgba[i + 1] + rgba[i + 2]) / 3;
      const d = l - mean;
      v += d * d;
    }
    return Math.sqrt(v / count);
  };

  const maxOuterX = Math.floor(W * 0.03);
  const maxOuterY = Math.floor(H * 0.03);
  const flatThresh = 6.5;

  let left = 0;
  while (left < maxOuterX && colVariance(left, 0, H) < flatThresh) left++;
  let right = W - 1;
  while (right > W - 1 - maxOuterX && colVariance(right, 0, H) < flatThresh) right--;
  let top = 0;
  while (top < maxOuterY && rowVariance(top, 0, W) < flatThresh) top++;
  let bottom = H - 1;
  while (bottom > H - 1 - maxOuterY && rowVariance(bottom, 0, W) < flatThresh) bottom--;

  const midX = Math.round((left + right) / 2);
  const midY = Math.round((top + bottom) / 2);
  const searchX = Math.max(4, Math.floor(W * 0.012));
  const searchY = Math.max(4, Math.floor(H * 0.012));

  let gutX0 = midX;
  let gutX1 = midX;
  for (let x = midX; x >= midX - searchX; x--) {
    if (colVariance(x, top, bottom) < flatThresh) gutX0 = x;
    else break;
  }
  for (let x = midX; x <= midX + searchX; x++) {
    if (colVariance(x, top, bottom) < flatThresh) gutX1 = x + 1;
    else break;
  }

  let gutY0 = midY;
  let gutY1 = midY;
  for (let y = midY; y >= midY - searchY; y--) {
    if (rowVariance(y, left, right) < flatThresh) gutY0 = y;
    else break;
  }
  for (let y = midY; y <= midY + searchY; y++) {
    if (rowVariance(y, left, right) < flatThresh) gutY1 = y + 1;
    else break;
  }

  const trimX = gutX1 - gutX0 <= Math.floor(W * 0.018) ? { x0: gutX0, x1: gutX1 } : { x0: midX, x1: midX };
  const trimY = gutY1 - gutY0 <= Math.floor(H * 0.018) ? { y0: gutY0, y1: gutY1 } : { y0: midY, y1: midY };

  const qW = Math.min(trimX.x0 - left, right + 1 - trimX.x1);
  const qH = Math.min(trimY.y0 - top, bottom + 1 - trimY.y1);

  return {
    qW,
    qH,
    rects: {
      q1: { left, top, width: qW, height: qH },
      q2: { left: trimX.x1, top, width: qW, height: qH },
      q3: { left, top: trimY.y1, width: qW, height: qH },
      q4: { left: trimX.x1, top: trimY.y1, width: qW, height: qH },
    },
    trimmed: {
      outer: { left, top, right: W - 1 - right, bottom: H - 1 - bottom },
      gutter: { x: trimX.x1 - trimX.x0, y: trimY.y1 - trimY.y0 },
    },
  };
}

function extractRegionRGBA(img, sx, sy, sw, sh, dstW, dstH) {
  const c = document.createElement('canvas');
  c.width = dstW;
  c.height = dstH;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dstW, dstH);
  return ctx.getImageData(0, 0, dstW, dstH).data;
}

function rgbaBufferToCanvas(buf, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  const imgData = new ImageData(new Uint8ClampedArray(buf), w, h);
  ctx.putImageData(imgData, 0, 0);
  return c;
}

export async function calibrateGbufferInBrowser(sheetFile, options = {}) {
  const t0 = performance.now();
  const {
    hiResAlbedoFile = null,
    targetWidth = 680,
    align = true,
    dilate = 3,
    smooth = 5,
    bevel = 4,
    maskBoost = 0.14,
    detail = 0.12,
    maxShift = 24,
    onProgress = null,
  } = options;

  onProgress?.(6, '正在读取图片并检测网格黑边...');

  const [sheetImg, hiResImg] = await Promise.all([
    loadImageFromFile(sheetFile),
    hiResAlbedoFile ? loadImageFromFile(hiResAlbedoFile) : Promise.resolve(null),
  ]);

  const srcW = sheetImg.naturalWidth || sheetImg.width;
  const srcH = sheetImg.naturalHeight || sheetImg.height;
  const inspectScale = srcW > 1200 ? 1200 / srcW : 1;
  const inspW = Math.max(64, Math.round(srcW * inspectScale));
  const inspH = Math.max(96, Math.round(srcH * inspectScale));

  const inspRGBA = extractRegionRGBA(sheetImg, 0, 0, srcW, srcH, inspW, inspH);
  const grid = detectGridBounds(inspRGBA, inspW, inspH);

  const scaleBackX = srcW / inspW;
  const scaleBackY = srcH / inspH;
  const mapRect = (r) => ({
    left: Math.round(r.left * scaleBackX),
    top: Math.round(r.top * scaleBackY),
    width: Math.max(16, Math.round(r.width * scaleBackX)),
    height: Math.max(16, Math.round(r.height * scaleBackY)),
  });

  const srcRects = {
    q1: mapRect(grid.rects.q1),
    q2: mapRect(grid.rects.q2),
    q3: mapRect(grid.rects.q3),
    q4: mapRect(grid.rects.q4),
  };

  let qW;
  let qH;
  if (hiResImg) {
    const hw = hiResImg.naturalWidth || hiResImg.width;
    const hh = hiResImg.naturalHeight || hiResImg.height;
    qW = Math.min(targetWidth, hw);
    qH = Math.round((hh * qW) / hw);
  } else {
    qW = Math.min(targetWidth, Math.max(360, srcRects.q1.width));
    qH = Math.round((srcRects.q1.height * qW) / srcRects.q1.width);
  }
  qW = Math.max(64, qW - (qW % 2));
  qH = Math.max(96, qH - (qH % 2));

  const q1Data = hiResImg
    ? extractRegionRGBA(
        hiResImg,
        0,
        0,
        hiResImg.naturalWidth || hiResImg.width,
        hiResImg.naturalHeight || hiResImg.height,
        qW,
        qH
      )
    : extractRegionRGBA(sheetImg, srcRects.q1.left, srcRects.q1.top, srcRects.q1.width, srcRects.q1.height, qW, qH);

  const q2Data = extractRegionRGBA(sheetImg, srcRects.q2.left, srcRects.q2.top, srcRects.q2.width, srcRects.q2.height, qW, qH);
  const q3Data = extractRegionRGBA(sheetImg, srcRects.q3.left, srcRects.q3.top, srcRects.q3.width, srcRects.q3.height, qW, qH);
  const q4Data = extractRegionRGBA(sheetImg, srcRects.q4.left, srcRects.q4.top, srcRects.q4.width, srcRects.q4.height, qW, qH);

  const workerResult = await new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./gbuffer-worker.js', import.meta.url));
    worker.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.pct, msg.label);
      } else if (msg.type === 'done') {
        worker.terminate();
        resolve(msg);
      } else if (msg.type === 'error') {
        worker.terminate();
        reject(new Error(msg.message || 'G-Buffer 处理失败'));
      }
    };
    worker.onerror = (err) => {
      worker.terminate();
      reject(new Error(err?.message || 'Worker 运行出错'));
    };

    worker.postMessage(
      {
        q1: q1Data.buffer,
        q2: q2Data.buffer,
        q3: q3Data.buffer,
        q4: q4Data.buffer,
        qW,
        qH,
        opts: { align, dilate, smooth, bevel, maskBoost, detail, maxShift },
      },
      [q1Data.buffer, q2Data.buffer, q3Data.buffer, q4Data.buffer]
    );
  });

  onProgress?.(99, '正在编码高清 WebP 成品...');
  const sheetCanvas = rgbaBufferToCanvas(workerResult.calibratedBuffer, qW * 2, qH * 2);
  const verifyCanvas = rgbaBufferToCanvas(workerResult.verifyBuffer, qW, qH);

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 240;
  thumbCanvas.height = 360;
  const tCtx = thumbCanvas.getContext('2d', { willReadFrequently: true });
  tCtx.drawImage(sheetCanvas, 0, 0, qW, qH, 0, 0, 240, 360);

  const { accent, accent2 } = extractPaletteFromQuadrant(tCtx, 240, 360);
  const [sheetBlob, thumbBlob, verifyBlob] = await Promise.all([
    canvasToBlob(sheetCanvas, 0.94),
    canvasToBlob(thumbCanvas, 0.88),
    canvasToBlob(verifyCanvas, 0.88),
  ]);

  const elapsedMs = Math.round(performance.now() - t0);
  return {
    sheetBlob,
    thumbBlob,
    verifyBlob,
    accent,
    accent2,
    report: {
      ...workerResult.report,
      trimmed: {
        outer: {
          left: Math.round(grid.trimmed.outer.left * scaleBackX),
          top: Math.round(grid.trimmed.outer.top * scaleBackY),
          right: Math.round(grid.trimmed.outer.right * scaleBackX),
          bottom: Math.round(grid.trimmed.outer.bottom * scaleBackY),
        },
        gutter: {
          x: Math.round(grid.trimmed.gutter.x * scaleBackX),
          y: Math.round(grid.trimmed.gutter.y * scaleBackY),
        },
      },
      elapsedMs,
      usedHiResAlbedo: Boolean(hiResImg),
    },
  };
}
