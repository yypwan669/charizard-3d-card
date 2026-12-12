const DB_NAME = 'charizard-holo-binder';
const DB_VERSION = 1;
const STORE_CARDS = 'cards';
const STORE_OVERRIDES = 'overrides';

export const DEFAULT_BUILTIN_CARD = {
  id: 'builtin-charizard',
  kind: 'gbuffer',
  builtin: true,
  name: '喷火龙 GX',
  subtitle: 'CHARIZARD · 3D HOLO',
  grade: 'GEM MT 10',
  serial: '#004/151',
  accent: '#ff7a2f',
  accent2: '#3ea8ff',
  src: './assets/gbuffer_2x2.webp',
  autoSmooth: false,
  params: {
    depth: 0.076,
    normalScale: 1.35,
    lightPower: 1.48,
    lightColor: '#fff0d4',
    rimColor: '#ff8a3d',
    metallic: 0.94,
    shadowStr: 0.62,
    foil: 0.90,
    foilMode: 'prism',
    backStyle: 'astrolabe',
    spinMode: 'float',
    fxType: 'none',
    fxIntensity: 1.0,
  },
};

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CARDS)) {
        db.createObjectStore(STORE_CARDS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_OVERRIDES)) {
        db.createObjectStore(STORE_OVERRIDES, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
  });
}

function idbGetAll(db, storeName) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db, storeName, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db, storeName, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function fetchBuiltinManifest() {
  try {
    const res = await fetch('./cards.json', { cache: 'no-cache' });
    if (!res.ok) return [structuredClone(DEFAULT_BUILTIN_CARD)];
    const list = await res.json();
    if (!Array.isArray(list) || !list.length) return [structuredClone(DEFAULT_BUILTIN_CARD)];
    return list.map((item) => ({
      ...structuredClone(DEFAULT_BUILTIN_CARD),
      ...item,
      kind: item.kind || (Array.isArray(item.layers) && item.layers.length ? 'parallax25d' : 'gbuffer'),
      builtin: true,
      params: { ...DEFAULT_BUILTIN_CARD.params, ...(item.params || {}) },
    }));
  } catch {
    return [structuredClone(DEFAULT_BUILTIN_CARD)];
  }
}

export async function loadAllCards() {
  const builtins = await fetchBuiltinManifest();
  let userCards = [];
  let overrides = [];

  try {
    const db = await openDb();
    [userCards, overrides] = await Promise.all([
      idbGetAll(db, STORE_CARDS),
      idbGetAll(db, STORE_OVERRIDES),
    ]);
    db.close();
  } catch {
    return builtins;
  }

  const overrideMap = new Map(overrides.map((o) => [o.id, o]));
  const mergedBuiltins = builtins.map((card) => {
    const ov = overrideMap.get(card.id);
    if (!ov) return card;
    return {
      ...card,
      name: ov.name ?? card.name,
      subtitle: ov.subtitle ?? card.subtitle,
      grade: ov.grade ?? card.grade,
      serial: ov.serial ?? card.serial,
      accent: ov.accent ?? card.accent,
      accent2: ov.accent2 ?? card.accent2,
      backBlob: ov.backBlob !== undefined ? ov.backBlob : card.backBlob,
      params: { ...card.params, ...(ov.params || {}) },
      updatedAt: ov.updatedAt ?? card.updatedAt,
    };
  });

  const sortedUser = userCards
    .map((c) => ({
      ...c,
      kind: c.kind || (Array.isArray(c.layers) && c.layers.length ? 'parallax25d' : 'gbuffer'),
      builtin: false,
      params: { ...DEFAULT_BUILTIN_CARD.params, ...(c.params || {}) },
    }))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  return [...mergedBuiltins, ...sortedUser];
}

export async function saveUserCard(cardRecord) {
  const db = await openDb();
  try {
    await idbPut(db, STORE_CARDS, cardRecord);
  } finally {
    db.close();
  }
}

export async function deleteUserCard(id) {
  const db = await openDb();
  try {
    await idbDelete(db, STORE_CARDS, id);
  } finally {
    db.close();
  }
}

export async function saveCardOverrides(card) {
  const db = await openDb();
  try {
    if (card.builtin) {
      await idbPut(db, STORE_OVERRIDES, {
        id: card.id,
        name: card.name,
        subtitle: card.subtitle,
        grade: card.grade,
        serial: card.serial,
        accent: card.accent,
        accent2: card.accent2,
        backBlob: card.backBlob || null,
        params: { ...card.params },
        updatedAt: Date.now(),
      });
    } else {
      await idbPut(db, STORE_CARDS, {
        ...card,
        updatedAt: Date.now(),
      });
    }
  } finally {
    db.close();
  }
}

export function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('无法解析该图片文件'));
    };
    img.src = url;
  });
}

export function canvasToBlob(canvas, quality = 0.94) {
  return new Promise((resolve) => {
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.size > 0) {
          resolve(webpBlob);
          return;
        }
        canvas.toBlob((pngBlob) => resolve(pngBlob), 'image/png');
      },
      'image/webp',
      quality
    );
  });
}

function rgbToHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
}

export function extractPaletteFromQuadrant(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h).data;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumW = 0;
  let coolR = 0;
  let coolG = 0;
  let coolB = 0;
  let coolW = 0;

  for (let i = 0; i < data.length; i += 16) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (luma < 0.14 || luma > 0.92 || sat < 0.22) continue;

    const weight = sat * sat;
    sumR += r * weight;
    sumG += g * weight;
    sumB += b * weight;
    sumW += weight;

    if (b >= r) {
      coolR += r * weight;
      coolG += g * weight;
      coolB += b * weight;
      coolW += weight;
    }
  }

  const accent =
    sumW > 0 ? rgbToHex(sumR / sumW, sumG / sumW, sumB / sumW) : '#ff7a2f';
  const accent2 =
    coolW > 0 ? rgbToHex(coolR / coolW, coolG / coolW, coolB / coolW) : '#3ea8ff';
  return { accent, accent2 };
}

export function naturalSortFiles(files) {
  return [...files].sort((a, b) =>
    (a?.name || '').localeCompare(b?.name || '', undefined, {
      numeric: true,
      sensitivity: 'base',
    })
  );
}

export async function processUploadedParallaxLayers(files, { maxWidth = 1080 } = {}) {
  const list = [...(files || [])].slice(0, 8);
  if (list.length < 2) {
    throw new Error('请至少选择 2 张按远→近排列的图层（如 L1、L2、L3）');
  }

  const loadedImgs = await Promise.all(list.map((file) => loadImageFromFile(file)));
  const n = loadedImgs.length;
  const processedLayers = [];

  for (let i = 0; i < n; i++) {
    const img = loadedImgs[i];
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const scale = srcW > maxWidth ? maxWidth / srcW : 1;
    const targetW = Math.max(32, Math.round(srcW * scale));
    const targetH = Math.max(32, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const blob = await canvasToBlob(canvas, 0.95);
    const t = n <= 1 ? 0.5 : i / (n - 1);
    const isFront = i === n - 1;
    processedLayers.push({
      blob,
      name: list[i].name || `L${i + 1}.png`,
      depth: Number((-0.35 + t * 1.2).toFixed(3)),
      overscan: Number((1.1 + t * 0.04).toFixed(3)),
      bobY: isFront ? 3.5 : 0,
      rotDeg: isFront ? 0.55 : 0,
    });
  }

  // Composite back-to-front thumbnail (240x360 cover crop) & extract palette
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 240;
  thumbCanvas.height = 360;
  const tCtx = thumbCanvas.getContext('2d', { willReadFrequently: true });
  tCtx.fillStyle = '#070a12';
  tCtx.fillRect(0, 0, 240, 360);

  for (const img of loadedImgs) {
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    const scale = Math.max(240 / sw, 360 / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    tCtx.drawImage(img, (240 - dw) * 0.5, (360 - dh) * 0.5, dw, dh);
  }

  const { accent, accent2 } = extractPaletteFromQuadrant(tCtx, 240, 360);
  const thumbBlob = await canvasToBlob(thumbCanvas, 0.9);

  return { layers: processedLayers, thumbBlob, accent, accent2 };
}

export async function processUploadedSheet(file) {
  const img = await loadImageFromFile(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const maxW = 1360;
  const scale = srcW > maxW ? maxW / srcW : 1;
  const targetW = Math.max(64, Math.round((srcW * scale) / 2) * 2);
  const targetH = Math.max(96, Math.round((srcH * scale) / 2) * 2);

  const sheetCanvas = document.createElement('canvas');
  sheetCanvas.width = targetW;
  sheetCanvas.height = targetH;
  const sCtx = sheetCanvas.getContext('2d');
  sCtx.drawImage(img, 0, 0, targetW, targetH);

  // Crop Top-Left Q1 as card thumbnail & sample theme colors
  const qW = Math.floor(targetW / 2);
  const qH = Math.floor(targetH / 2);
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = 240;
  thumbCanvas.height = 360;
  const tCtx = thumbCanvas.getContext('2d', { willReadFrequently: true });
  tCtx.drawImage(sheetCanvas, 0, 0, qW, qH, 0, 0, 240, 360);

  const { accent, accent2 } = extractPaletteFromQuadrant(tCtx, 240, 360);
  const [sheetBlob, thumbBlob] = await Promise.all([
    canvasToBlob(sheetCanvas, 0.94),
    canvasToBlob(thumbCanvas, 0.88),
  ]);

  return { sheetBlob, thumbBlob, accent, accent2 };
}

export async function processUploadedBack(file) {
  const img = await loadImageFromFile(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const targetW = 680;
  const targetH = 1020;
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');

  // Cover crop 2:3
  const srcRatio = srcW / srcH;
  const dstRatio = targetW / targetH;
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
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
  return canvasToBlob(canvas, 0.9);
}

function blobToDataUrl(blob) {
  if (!blob) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function dataUrlToBlob(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const res = await fetch(dataUrl);
  return res.blob();
}

export async function exportBinderJson() {
  const db = await openDb();
  try {
    const [cards, overrides] = await Promise.all([
      idbGetAll(db, STORE_CARDS),
      idbGetAll(db, STORE_OVERRIDES),
    ]);

    const serCards = await Promise.all(
      cards.map(async (c) => ({
        ...c,
        sheetBlob: await blobToDataUrl(c.sheetBlob),
        thumbBlob: await blobToDataUrl(c.thumbBlob),
        backBlob: await blobToDataUrl(c.backBlob),
        layers: Array.isArray(c.layers)
          ? await Promise.all(
              c.layers.map(async (l) => ({
                ...l,
                blob: await blobToDataUrl(l.blob),
              }))
            )
          : undefined,
      }))
    );

    const serOverrides = await Promise.all(
      overrides.map(async (o) => ({
        ...o,
        backBlob: await blobToDataUrl(o.backBlob),
      }))
    );

    return JSON.stringify(
      {
        version: 2,
        exportedAt: new Date().toISOString(),
        cards: serCards,
        overrides: serOverrides,
      },
      null,
      2
    );
  } finally {
    db.close();
  }
}

export async function importBinderJson(file) {
  const text = await file.text();
  const payload = JSON.parse(text);
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.cards)) {
    throw new Error('备份文件格式不正确');
  }

  const db = await openDb();
  let importedCount = 0;
  try {
    for (const raw of payload.cards) {
      const hasLayers = Array.isArray(raw?.layers) && raw.layers.length > 0;
      if (!raw || !raw.id || (!raw.sheetBlob && !hasLayers)) continue;
      const record = {
        ...raw,
        kind: raw.kind || (hasLayers ? 'parallax25d' : 'gbuffer'),
        builtin: false,
        sheetBlob: await dataUrlToBlob(raw.sheetBlob),
        thumbBlob: await dataUrlToBlob(raw.thumbBlob),
        backBlob: await dataUrlToBlob(raw.backBlob),
        layers: hasLayers
          ? await Promise.all(
              raw.layers.map(async (l) => ({
                ...l,
                blob: await dataUrlToBlob(l.blob),
              }))
            )
          : undefined,
      };
      await idbPut(db, STORE_CARDS, record);
      importedCount++;
    }

    if (Array.isArray(payload.overrides)) {
      for (const ov of payload.overrides) {
        if (!ov || !ov.id) continue;
        await idbPut(db, STORE_OVERRIDES, {
          ...ov,
          backBlob: await dataUrlToBlob(ov.backBlob),
        });
      }
    }
  } finally {
    db.close();
  }

  return importedCount;
}
