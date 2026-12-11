const MODEL_ID = 'onnx-community/depth-anything-v2-small';
const TRANSFORMERS_CDNS = [
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.0/dist/transformers.min.js',
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.0',
  'https://unpkg.com/@huggingface/transformers@3.8.0/dist/transformers.min.js',
];

let libPromise = null;
let pipelinePromise = null;
let activeHost = 'https://huggingface.co/';
let activeReqId = 0;

function importWithTimeout(url, timeoutMs = 8000) {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(`加载超时 (${timeoutMs}ms): ${url}`));
    }, timeoutMs);
  });
  return Promise.race([import(url), timeoutPromise]).finally(() => {
    if (timerId !== null) clearTimeout(timerId);
  });
}

async function loadTransformersLib() {
  if (libPromise) return libPromise;
  libPromise = (async () => {
    let lastErr = null;
    for (const url of TRANSFORMERS_CDNS) {
      try {
        const mod = await importWithTimeout(url, 8000);
        if (mod && typeof mod.pipeline === 'function' && mod.RawImage) {
          return mod;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    libPromise = null;
    throw lastErr || new Error('无法加载 AI 深度推理引擎 (@huggingface/transformers)');
  })();
  return libPromise;
}

async function pickFastestHubHost() {
  try {
    if (typeof caches !== 'undefined') {
      const cache = await caches.open('transformers-cache');
      const keys = await cache.keys();
      const hit = keys.find(
        (req) =>
          req.url.includes('depth-anything-v2-small') &&
          req.url.includes('model_quantized.onnx')
      );
      if (hit) {
        return `${new URL(hit.url).origin}/`;
      }
    }
  } catch {
    // Ignore cache probe failures and fall back to network race
  }

  const hosts = ['https://huggingface.co/', 'https://hf-mirror.com/'];
  const controllers = hosts.map(() => new AbortController());
  const timeoutIds = controllers.map((ctrl) =>
    setTimeout(() => ctrl.abort(), 4500)
  );

  try {
    const winner = await Promise.any(
      hosts.map(async (host, idx) => {
        const probeUrl = `${host}${MODEL_ID}/resolve/main/config.json`;
        const res = await fetch(probeUrl, {
          method: 'GET',
          signal: controllers[idx].signal,
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return host;
      })
    );
    controllers.forEach((ctrl) => ctrl.abort());
    return winner;
  } catch {
    return 'https://hf-mirror.com/';
  } finally {
    timeoutIds.forEach((id) => clearTimeout(id));
  }
}

async function getEstimator(reqId) {
  activeReqId = reqId;
  if (pipelinePromise) return pipelinePromise;

  pipelinePromise = (async () => {
    self.postMessage({
      type: 'progress',
      reqId: activeReqId,
      pct: 8,
      label: '正在加载浏览器端 AI 推理引擎...',
    });

    const { pipeline, env, RawImage } = await loadTransformersLib();

    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    env.useBrowserCache = true;
    if (env.backends?.onnx?.wasm) {
      env.backends.onnx.wasm.numThreads = 1;
    }

    self.postMessage({
      type: 'progress',
      reqId: activeReqId,
      pct: 11,
      label: '正在选择最快模型下载节点...',
    });

    activeHost = await pickFastestHubHost();
    env.remoteHost = activeHost;

    const estimator = await pipeline('depth-estimation', MODEL_ID, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (info) => {
        if (!info) return;
        const file = String(info.file || '');
        const isWeights = file.endsWith('.onnx') || (info.total && info.total > 1_000_000);
        if (info.status === 'progress' && isWeights) {
          const pctVal = typeof info.progress === 'number' ? info.progress : 0;
          const mapped = Math.min(64, Math.max(12, Math.round(12 + pctVal * 0.52)));
          let label = `正在下载 AI 深度模型 (${Math.round(pctVal)}%)...`;
          if (info.total > 0 && typeof info.loaded === 'number') {
            const loadedMb = (info.loaded / (1024 * 1024)).toFixed(1);
            const totalMb = (info.total / (1024 * 1024)).toFixed(1);
            label = `正在下载 AI 深度模型 (${loadedMb} / ${totalMb} MB)...`;
          }
          self.postMessage({ type: 'progress', reqId: activeReqId, pct: mapped, label });
        } else if (info.status === 'initiate' || info.status === 'download') {
          if (isWeights) {
            self.postMessage({
              type: 'progress',
              reqId: activeReqId,
              pct: 12,
              label: '正在拉取 AI 深度模型 (约 27 MB，下载后本地缓存)...',
            });
          }
        } else if (info.status === 'ready') {
          self.postMessage({
            type: 'progress',
            reqId: activeReqId,
            pct: 65,
            label: 'AI 模型已就绪，准备推理...',
          });
        }
      },
    });

    return { estimator, RawImage };
  })().catch((err) => {
    pipelinePromise = null;
    throw err;
  });

  return pipelinePromise;
}

self.onmessage = async (e) => {
  const msg = e.data;
  if (!msg || msg.type !== 'estimate') return;
  const { reqId, rgbaBuffer, width, height } = msg;

  try {
    const { estimator, RawImage } = await getEstimator(reqId);

    self.postMessage({
      type: 'progress',
      reqId,
      pct: 68,
      label: '正在 AI 推理 3D 景深图...',
    });

    const rawImg = new RawImage(new Uint8ClampedArray(rgbaBuffer), width, height, 4);
    const out = await estimator(rawImg);

    let floatArr;
    let dW;
    let dH;

    if (out?.predicted_depth?.data && out.predicted_depth.dims?.length >= 2) {
      const dims = out.predicted_depth.dims;
      dH = dims[dims.length - 2];
      dW = dims[dims.length - 1];
      floatArr = new Float32Array(out.predicted_depth.data);
    } else if (out?.depth?.data && out.depth.width && out.depth.height) {
      dW = out.depth.width;
      dH = out.depth.height;
      const ch = out.depth.channels || 1;
      const src = out.depth.data;
      floatArr = new Float32Array(dW * dH);
      for (let i = 0; i < floatArr.length; i++) {
        floatArr[i] = src[i * ch] / 255;
      }
    } else {
      throw new Error('AI 深度图输出格式异常');
    }

    self.postMessage(
      {
        type: 'result',
        reqId,
        depthBuffer: floatArr.buffer,
        depthW: dW,
        depthH: dH,
        host: activeHost,
      },
      [floatArr.buffer]
    );
  } catch (err) {
    self.postMessage({
      type: 'error',
      reqId,
      message: err?.message || 'AI 深度模型加载失败',
    });
  }
};

self.postMessage({ type: 'ready' });
