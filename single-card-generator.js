import {
  loadImageFromFile,
  canvasToBlob,
  extractPaletteFromQuadrant,
} from './storage.js';

const WORKER_BOOT_TIMEOUT_MS = 2500;
const DEFAULT_SYNTH_OPTS = {
  dilate: 3,
  smooth: 5,
  bevel: 4,
  maskBoost: 0.14,
  detailScale: 1.0,
};

let depthWorker = null;
let depthWorkerReady = false;
let depthBootTimer = null;
let readyWaiters = [];
let nextReqId = 1;
const pendingDepthRequests = new Map();
let mainThreadRunnerPromise = null;

function resetDepthWorker(reasonMsg) {
  if (depthBootTimer !== null) {
    clearTimeout(depthBootTimer);
    depthBootTimer = null;
  }
  depthWorkerReady = false;
  if (depthWorker) {
    try {
      depthWorker.terminate();
    } catch {
      // Ignore terminate errors
    }
    depthWorker = null;
  }
  const err = new Error(reasonMsg || 'AI 深度推理线程加载失败（当前浏览器限制 Web Worker）');
  const waiters = readyWaiters;
  readyWaiters = [];
  for (const w of waiters) {
    w.reject(err);
  }
  for (const [, pending] of pendingDepthRequests) {
    pending.reject(err);
  }
  pendingDepthRequests.clear();
}

function ensureDepthWorkerReady() {
  if (depthWorker && depthWorkerReady) {
    return Promise.resolve(depthWorker);
  }
  if (typeof Worker === 'undefined') {
    return Promise.reject(new Error('AI 深度推理线程加载失败（当前浏览器不支持 Web Worker）'));
  }

  if (!depthWorker) {
    try {
      depthWorker = new Worker(new URL('./depth-worker.js', import.meta.url), {
        type: 'module',
      });
    } catch {
      return Promise.reject(new Error('AI 深度推理线程加载失败（当前浏览器限制 Web Worker）'));
    }

    depthWorkerReady = false;
    depthBootTimer = setTimeout(() => {
      if (!depthWorkerReady) {
        resetDepthWorker('AI 深度推理线程加载失败（当前浏览器限制 Web Worker）');
      }
    }, WORKER_BOOT_TIMEOUT_MS);

    depthWorker.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg) return;
      if (msg.type === 'ready') {
        depthWorkerReady = true;
        if (depthBootTimer !== null) {
          clearTimeout(depthBootTimer);
          depthBootTimer = null;
        }
        const waiters = readyWaiters;
        readyWaiters = [];
        for (const w of waiters) {
          w.resolve(depthWorker);
        }
        return;
      }

      if (!msg.reqId) return;
      const entry = pendingDepthRequests.get(msg.reqId);
      if (!entry) return;

      if (msg.type === 'progress') {
        entry.onProgress?.(msg.pct, msg.label);
      } else if (msg.type === 'result') {
        pendingDepthRequests.delete(msg.reqId);
        entry.resolve({
          depthBuffer: msg.depthBuffer,
          depthW: msg.depthW,
          depthH: msg.depthH,
          host: msg.host,
        });
      } else if (msg.type === 'error') {
        pendingDepthRequests.delete(msg.reqId);
        entry.reject(new Error(msg.message || 'AI 深度推理失败'));
      }
    };

    depthWorker.onerror = (err) => {
      resetDepthWorker(
        err?.message || 'AI 深度推理线程加载失败（当前浏览器限制 Web Worker）'
      );
    };
  }

  return new Promise((resolve, reject) => {
    readyWaiters.push({ resolve, reject });
  });
}

async function runAiDepthInference(inferRGBA, width, height, onProgress) {
  const worker = await ensureDepthWorkerReady();
  const reqId = nextReqId++;

  return new Promise((resolve, reject) => {
    pendingDepthRequests.set(reqId, { resolve, reject, onProgress });
    worker.postMessage(
      {
        type: 'estimate',
        reqId,
        rgbaBuffer: inferRGBA.buffer,
        width,
        height,
      },
      [inferRGBA.buffer]
    );
  });
}

function loadGbufferMainThreadRunner() {
  if (typeof globalThis !== 'undefined' && typeof globalThis.__gbufferProcessRequest === 'function') {
    return Promise.resolve(globalThis.__gbufferProcessRequest);
  }
  if (mainThreadRunnerPromise) return mainThreadRunnerPromise;

  mainThreadRunnerPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('./gbuffer-worker.js', import.meta.url).href;
    script.onload = () => {
      if (typeof globalThis.__gbufferProcessRequest === 'function') {
        resolve(globalThis.__gbufferProcessRequest);
      } else {
        mainThreadRunnerPromise = null;
        reject(new Error('未能初始化主线程 G-Buffer 合成模块'));
      }
    };
    script.onerror = () => {
      mainThreadRunnerPromise = null;
      reject(new Error('无法加载 G-Buffer 合成脚本'));
    };
    document.head.appendChild(script);
  });

  return mainThreadRunnerPromise;
}

async function runSynthesisMainThread({
  q1Buffer,
  depthBuffer,
  depthW,
  depthH,
  qW,
  qH,
  engine,
  onProgress,
}) {
  const processReq = await loadGbufferMainThreadRunner();
  onProgress?.(20, '正在本地合成 3D 法线与景深...');
  await new Promise((r) => setTimeout(r, 20));
  const res = processReq(
    {
      mode: 'synthesize',
      q1: q1Buffer,
      depthBuffer: depthBuffer || null,
      depthW: depthW || 0,
      depthH: depthH || 0,
      qW,
      qH,
      engine,
      opts: DEFAULT_SYNTH_OPTS,
    },
    onProgress
  );
  return res.payload;
}

function runSynthesisWorker({ q1Buffer, depthBuffer, depthW, depthH, qW, qH, engine, onProgress }) {
  if (typeof Worker === 'undefined') {
    return runSynthesisMainThread({ q1Buffer, depthBuffer, depthW, depthH, qW, qH, engine, onProgress });
  }

  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL('./gbuffer-worker.js', import.meta.url));
    } catch {
      runSynthesisMainThread({ q1Buffer, depthBuffer, depthW, depthH, qW, qH, engine, onProgress })
        .then(resolve, reject);
      return;
    }

    let isReady = false;
    let settled = false;

    const fallbackToMain = () => {
      if (settled) return;
      settled = true;
      clearTimeout(bootTimer);
      try {
        worker.terminate();
      } catch {
        // Ignore terminate errors
      }
      runSynthesisMainThread({ q1Buffer, depthBuffer, depthW, depthH, qW, qH, engine, onProgress })
        .then(resolve, reject);
    };

    const bootTimer = setTimeout(() => {
      if (!isReady) fallbackToMain();
    }, WORKER_BOOT_TIMEOUT_MS);

    worker.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg) return;
      if (msg.type === 'ready') {
        if (settled || isReady) return;
        isReady = true;
        clearTimeout(bootTimer);
        const transfers = [q1Buffer];
        if (depthBuffer) transfers.push(depthBuffer);
        worker.postMessage(
          {
            mode: 'synthesize',
            q1: q1Buffer,
            depthBuffer: depthBuffer || null,
            depthW: depthW || 0,
            depthH: depthH || 0,
            qW,
            qH,
            engine,
            opts: DEFAULT_SYNTH_OPTS,
          },
          transfers
        );
      } else if (msg.type === 'progress') {
        onProgress?.(msg.pct, msg.label);
      } else if (msg.type === 'done') {
        settled = true;
        clearTimeout(bootTimer);
        worker.terminate();
        resolve(msg);
      } else if (msg.type === 'error') {
        settled = true;
        clearTimeout(bootTimer);
        worker.terminate();
        reject(new Error(msg.message || 'G-Buffer 合成失败'));
      }
    };

    worker.onerror = (err) => {
      if (!isReady) {
        fallbackToMain();
        return;
      }
      if (settled) return;
      settled = true;
      clearTimeout(bootTimer);
      worker.terminate();
      reject(new Error(err?.message || 'G-Buffer 合成线程运行出错'));
    };
  });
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

export async function generateCardFromSingleImage(imageFile, options = {}) {
  const t0 = performance.now();
  const {
    engine = 'ai',
    targetWidth = 680,
    onProgress = null,
  } = options;

  onProgress?.(4, '正在读取图片并按 2:3 卡面比例裁切...');
  const img = await loadImageFromFile(imageFile);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error('无法读取该图片的尺寸');
  }

  // Center cover-crop to 2:3 card aspect ratio
  const srcRatio = srcW / srcH;
  const dstRatio = 2 / 3;
  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;
  if (srcRatio > dstRatio) {
    sw = srcH * dstRatio;
    sx = (srcW - sw) / 2;
  } else {
    sh = srcW / dstRatio;
    sy = (srcH - sh) / 2;
  }

  let qW = Math.max(360, Math.min(targetWidth, Math.round(sw)));
  qW -= qW % 2;
  let qH = Math.round(qW * 1.5);
  qH -= qH % 2;

  const q1Canvas = document.createElement('canvas');
  q1Canvas.width = qW;
  q1Canvas.height = qH;
  const q1Ctx = q1Canvas.getContext('2d', { willReadFrequently: true });
  q1Ctx.imageSmoothingEnabled = true;
  q1Ctx.imageSmoothingQuality = 'high';
  q1Ctx.drawImage(img, sx, sy, sw, sh, 0, 0, qW, qH);
  const q1RGBA = q1Ctx.getImageData(0, 0, qW, qH).data;

  let depthBuffer = null;
  let depthW = 0;
  let depthH = 0;
  let host = null;

  if (engine === 'ai') {
    const inferW = 336;
    const inferH = 504;
    const inferCanvas = document.createElement('canvas');
    inferCanvas.width = inferW;
    inferCanvas.height = inferH;
    const inferCtx = inferCanvas.getContext('2d', { willReadFrequently: true });
    inferCtx.imageSmoothingEnabled = true;
    inferCtx.imageSmoothingQuality = 'high';
    inferCtx.drawImage(q1Canvas, 0, 0, inferW, inferH);
    const inferRGBA = inferCtx.getImageData(0, 0, inferW, inferH).data;

    const depthRes = await runAiDepthInference(inferRGBA, inferW, inferH, (pct, label) => {
      const clamped = Math.max(6, Math.min(72, Math.round(pct)));
      onProgress?.(clamped, label);
    });
    depthBuffer = depthRes.depthBuffer;
    depthW = depthRes.depthW;
    depthH = depthRes.depthH;
    host = depthRes.host;
  }

  const synthResult = await runSynthesisWorker({
    q1Buffer: q1RGBA.buffer,
    depthBuffer,
    depthW,
    depthH,
    qW,
    qH,
    engine,
    onProgress: (pct, label) => {
      if (engine === 'ai') {
        const mapped = Math.max(74, Math.min(96, Math.round(pct)));
        onProgress?.(mapped, label);
      } else {
        const mapped = Math.max(15, Math.min(95, Math.round(pct)));
        onProgress?.(mapped, label);
      }
    },
  });

  onProgress?.(98, '正在编码高清 WebP 闪卡贴图...');
  const sheetCanvas = rgbaBufferToCanvas(synthResult.calibratedBuffer, qW * 2, qH * 2);
  const verifyCanvas = rgbaBufferToCanvas(synthResult.verifyBuffer, qW, qH);

  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 240;
  thumbCanvas.height = 360;
  const tCtx = thumbCanvas.getContext('2d', { willReadFrequently: true });
  tCtx.drawImage(q1Canvas, 0, 0, 240, 360);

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
      quadrantSize: { width: qW, height: qH },
      engine,
      host,
      elapsedMs,
    },
  };
}
