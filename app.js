import {
  DEFAULT_BUILTIN_CARD,
  loadAllCards,
  saveUserCard,
  deleteUserCard,
  saveCardOverrides,
  naturalSortFiles,
  processUploadedParallaxLayers,
  processUploadedSheet,
  processUploadedBack,
  exportBinderJson,
  importBinderJson,
} from './storage.js';
import {
  haptic,
  createSpotlightController,
  createPackOpener,
  createShowcaseRecorder,
} from './features.js';
import { calibrateGbufferInBrowser } from './gbuffer-processor.js';
import { generateCardFromSingleImage } from './single-card-generator.js';

const BACK_STYLE_NAMES = {
  gemini: 'Gemini 星芒',
  astrolabe: '鎏金星盘',
  cyber: '赛博棱镜',
  sakura: '绯金和纹',
};

const FOIL_MODE_NAMES = {
  prism: '彩虹棱镜',
  cosmos: '星尘闪膜',
  gold: '蚀刻流金',
  pbr: '纯物理棚拍',
};

const FX_MODE_NAMES = {
  rain: '雨丝',
  stars: '星尘',
  embers: '余烬',
  none: '关闭',
};

const LS_ACTIVE_CARD = 'charizard-h5-active-card';
const LS_SLAB_ENABLED = 'charizard-h5-slab-enabled';

await customElements.whenDefined('relight-card');

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

const card = document.getElementById('card');
const toastEl = document.getElementById('toast');
const gestureHint = document.getElementById('gestureHint');

// Views
const homeView = document.getElementById('homeView');
const detailView = document.getElementById('detailView');
const homeCountNum = document.getElementById('homeCountNum');
const galleryTabs = document.getElementById('galleryTabs');
const tabCountAll = document.getElementById('tabCountAll');
const tabCountBuiltin = document.getElementById('tabCountBuiltin');
const tabCountCustom = document.getElementById('tabCountCustom');
const galleryGrid = document.getElementById('galleryGrid');
const homeImportBtn = document.getElementById('homeImportBtn');
const homePackBtn = document.getElementById('homePackBtn');
const homeBackupBtn = document.getElementById('homeBackupBtn');

// Detail Top bar
const backToHomeBtn = document.getElementById('backToHomeBtn');
const detailCardTitleBtn = document.getElementById('detailCardTitleBtn');
const currentCardNameEl = document.getElementById('currentCardName');
const currentCardMetaEl = document.getElementById('currentCardMeta');
const gyroBtn = document.getElementById('gyroBtn');
const slabBtn = document.getElementById('slabBtn');
const recordBtn = document.getElementById('recordBtn');
const fullscreenBtn = document.getElementById('fullscreenBtn');
const exitFullscreenBtn = document.getElementById('exitFullscreenBtn');

// Slab
const slabCase = document.getElementById('slabCase');
const slabNameEl = document.getElementById('slabName');
const slabSerialEl = document.getElementById('slabSerial');
const slabGradeEl = document.getElementById('slabGrade');

// Bottom dock
const foilRow = document.getElementById('foilRow');
const spotlightBtn = document.getElementById('spotlightBtn');
const flipBtn = document.getElementById('flipBtn');
const backBtn = document.getElementById('backBtn');
const packBtn = document.getElementById('packBtn');
const drawerBtn = document.getElementById('drawerBtn');

// Parameter drawer
const drawer = document.getElementById('drawer');
const drawerScrim = document.getElementById('drawerScrim');
const closeDrawerBtn = document.getElementById('closeDrawerBtn');
const parallaxFxSection = document.getElementById('parallaxFxSection');
const fxChips = document.getElementById('fxChips');
const rangeFxIntensity = document.getElementById('rangeFxIntensity');
const valFxIntensity = document.getElementById('valFxIntensity');
const viewChips = document.getElementById('viewChips');
const viewClayBtn = viewChips.querySelector('[data-debug="clay"]');
const viewQuadBtn = viewChips.querySelector('[data-debug="quad"]');
const motionChips = document.getElementById('motionChips');
const colorLightInput = document.getElementById('colorLight');
const colorRimInput = document.getElementById('colorRim');
const awakenBtn = document.getElementById('awakenBtn');
const resetBtn = document.getElementById('resetBtn');
const savePresetBtn = document.getElementById('savePresetBtn');

// Backup modal
const backupModal = document.getElementById('backupModal');
const closeBackupBtn = document.getElementById('closeBackupBtn');
const exportBinderBtn = document.getElementById('exportBinderBtn');
const importBinderInput = document.getElementById('importBinderInput');

// Import / Edit modal
const importModal = document.getElementById('importModal');
const importModalTitle = document.getElementById('importModalTitle');
const closeImportBtn = document.getElementById('closeImportBtn');
const cancelImportBtn = document.getElementById('cancelImportBtn');
const importForm = document.getElementById('importForm');
const importModeTabs = document.getElementById('importModeTabs');
const sheetDrop = document.getElementById('sheetDrop');
const sheetFileInput = document.getElementById('sheetFileInput');
const sheetPreviewImg = document.getElementById('sheetPreviewImg');
const sheetPreviewEmpty = document.getElementById('sheetPreviewEmpty');
const sheetEmptyLabel = document.getElementById('sheetEmptyLabel');
const singleOptions = document.getElementById('singleOptions');
const singleEngineTabs = document.getElementById('singleEngineTabs');
const singleTip = document.getElementById('singleTip');
const sheetOptions = document.getElementById('sheetOptions');
const parallaxOptions = document.getElementById('parallaxOptions');
const importFxChips = document.getElementById('importFxChips');
const parallaxLayersBox = document.getElementById('parallaxLayersBox');
const parallaxLayersList = document.getElementById('parallaxLayersList');
const clearParallaxBtn = document.getElementById('clearParallaxBtn');
const calibrateCheck = document.getElementById('calibrateCheck');
const hiResRow = document.getElementById('hiResRow');
const hiResFileInput = document.getElementById('hiResFileInput');
const clearHiResBtn = document.getElementById('clearHiResBtn');
const hiResHint = document.getElementById('hiResHint');
const calibBox = document.getElementById('calibBox');
const calibProgressWrap = document.getElementById('calibProgressWrap');
const calibProgressBar = document.getElementById('calibProgressBar');
const calibProgressText = document.getElementById('calibProgressText');
const calibResultRow = document.getElementById('calibResultRow');
const calibReportText = document.getElementById('calibReportText');
const calibErrorRow = document.getElementById('calibErrorRow');
const calibErrorText = document.getElementById('calibErrorText');
const fallbackFastBtn = document.getElementById('fallbackFastBtn');
const toggleVerifyBtn = document.getElementById('toggleVerifyBtn');
const downloadCalibBtn = document.getElementById('downloadCalibBtn');
const submitImportBtn = document.getElementById('submitImportBtn');
const backFileInput = document.getElementById('backFileInput');
const backFileHint = document.getElementById('backFileHint');
const clearBackBtn = document.getElementById('clearBackBtn');
const cardNameInput = document.getElementById('cardNameInput');
const cardSerialInput = document.getElementById('cardSerialInput');
const cardGradeInput = document.getElementById('cardGradeInput');
const cardAccentInput = document.getElementById('cardAccentInput');

let deck = [];
let activeCard = null;
let currentView = 'detail';
let galleryFilter = 'all';
let suppressNextPopState = false;
let activeCardDirty = false;
let activeSheetUrl = '';
let activeLayerUrls = [];
let activeBackUrl = '';
let galleryThumbUrls = [];

let editingCardId = null;
let importMode = 'single';
let singleEngine = 'ai';
let importFxType = 'rain';
let pendingSheet = null;
let pendingParallax = null;
let pendingBackBlob = undefined;
let importPreviewUrl = '';
let rawSheetFile = null;
let rawParallaxFiles = [];
let rawHiResFile = null;
let pendingVerifyUrl = '';
let showingVerify = false;
let isCalibrating = false;
let calibRunId = 0;

let toastTimer = 0;
function showToast(msg, duration = 2300) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
  }, duration);
}

// Controllers
const spotlightCtrl = createSpotlightController({
  card,
  overlay: document.getElementById('spotlightOverlay'),
  reticle: document.getElementById('spotlightReticle'),
  onToggle: (on) => {
    spotlightBtn.classList.toggle('active', on);
    gestureHint.textContent = on
      ? '指尖滑过卡面移动聚光灯 · 再次点「打光」退出'
      : '单指拖动 360° 旋转 · 双击复原';
    if (on) showToast('指尖打光模式：滑动手指照射卡面');
  },
});

const packOpener = createPackOpener({
  overlay: document.getElementById('packOverlay'),
  tearTrack: document.getElementById('tearTrack'),
  tearHandle: document.getElementById('tearHandle'),
  tearFill: document.getElementById('tearFill'),
  packTop: document.getElementById('packTop'),
  flashEl: document.getElementById('packFlash'),
  quickOpenBtn: document.getElementById('quickOpenBtn'),
  closeBtn: document.getElementById('closePackBtn'),
  packCountEl: document.getElementById('packCountEl'),
  onDraw: async (drawn) => {
    await openDetailView(drawn, { playAwaken: true });
    showToast(`抽中：${drawn.name}`, 2400);
  },
});

const recorder = createShowcaseRecorder({
  card,
  recordBtn,
  recPill: document.getElementById('recPill'),
  recText: document.getElementById('recText'),
  shareModal: document.getElementById('shareModal'),
  sharePreview: document.getElementById('sharePreview'),
  shareBtn: document.getElementById('shareBtn'),
  downloadBtn: document.getElementById('downloadBtn'),
  closeShareBtn: document.getElementById('closeShareBtn'),
  showToast,
});

// UI sync helpers
function setActiveMotionChip(spinMode) {
  motionChips.querySelectorAll('.chip-btn').forEach((el) => {
    el.classList.toggle('active', el.dataset.spin === spinMode);
  });
}

function setActiveFoilPill(foilMode) {
  foilRow.querySelectorAll('.foil-pill').forEach((el) => {
    el.classList.toggle('active', el.dataset.foil === foilMode);
  });
}

function setActiveViewChip(debugMode) {
  viewChips.querySelectorAll('.chip-btn').forEach((el) => {
    el.classList.toggle('active', el.dataset.debug === debugMode);
  });
}

function setActiveFxChip(container, fxType) {
  container.querySelectorAll('.chip-btn').forEach((el) => {
    el.classList.toggle('active', el.dataset.fx === fxType);
  });
}

function syncControlsFromCard(cardObj) {
  const p = cardObj.params;
  document.getElementById('rangeDepth').value = p.depth;
  document.getElementById('valDepth').textContent = Number(p.depth).toFixed(3);
  document.getElementById('rangeLight').value = p.lightPower;
  document.getElementById('valLight').textContent = Number(p.lightPower).toFixed(2);
  document.getElementById('rangeMetallic').value = p.metallic;
  document.getElementById('valMetallic').textContent = Number(p.metallic).toFixed(2);
  document.getElementById('rangeFoil').value = p.foil;
  document.getElementById('valFoil').textContent = Number(p.foil).toFixed(2);

  const fxType = p.fxType || 'rain';
  const fxIntensity = Number(p.fxIntensity ?? 1.0);
  rangeFxIntensity.value = fxIntensity;
  valFxIntensity.textContent = fxIntensity.toFixed(2);
  setActiveFxChip(fxChips, fxType);

  colorLightInput.value = p.lightColor || '#fff0d4';
  colorRimInput.value = p.rimColor || '#ff8a3d';

  setActiveFoilPill(p.foilMode || 'prism');
  setActiveMotionChip(p.spinMode || 'float');
  setActiveViewChip('final');
}

async function selectCard(cardObj, { playAwaken = false } = {}) {
  if (!cardObj) return;
  if (spotlightCtrl.isActive()) spotlightCtrl.disable();

  activeCard = cardObj;
  activeCardDirty = false;
  localStorage.setItem(LS_ACTIVE_CARD, cardObj.id);

  // Ambient colors & header/slab metadata
  document.documentElement.style.setProperty('--accent-1', cardObj.accent || '#ff7a2f');
  document.documentElement.style.setProperty('--accent-2', cardObj.accent2 || '#3ea8ff');
  currentCardNameEl.textContent = cardObj.name;
  const serialPart = (cardObj.serial || '').trim();
  const gradePart = (cardObj.grade || 'GEM MT 10').trim();
  currentCardMetaEl.textContent = serialPart ? `${serialPart} · ${gradePart}` : gradePart;
  slabNameEl.textContent = cardObj.name;
  slabSerialEl.textContent = cardObj.serial || cardObj.subtitle || 'COLLECTOR · 3D HOLO';
  slabGradeEl.textContent = gradePart;

  const isParallax = cardObj.kind === 'parallax25d';
  parallaxFxSection.hidden = !isParallax;
  viewClayBtn.textContent = isParallax ? '景深分层' : '白模打光';
  viewQuadBtn.textContent = isParallax ? '分层展开' : '2×2 原表';

  syncControlsFromCard(cardObj);

  // Custom back or built-in back
  if (activeBackUrl) {
    URL.revokeObjectURL(activeBackUrl);
    activeBackUrl = '';
  }
  if (cardObj.backBlob) {
    activeBackUrl = URL.createObjectURL(cardObj.backBlob);
    card.setAttribute('back-src', activeBackUrl);
  } else {
    card.removeAttribute('back-src');
    card.setBackStyle(cardObj.params.backStyle || 'astrolabe');
  }

  // Revoke any previous sheet/layer URLs
  if (activeSheetUrl) {
    URL.revokeObjectURL(activeSheetUrl);
    activeSheetUrl = '';
  }
  activeLayerUrls.forEach((u) => URL.revokeObjectURL(u));
  activeLayerUrls = [];

  if (isParallax) {
    card.removeAttribute('auto-smooth');
    const layerDefs = (cardObj.layers || []).map((l, idx) => {
      let src = l.src;
      if (l.blob instanceof Blob) {
        src = URL.createObjectURL(l.blob);
        activeLayerUrls.push(src);
      }
      return {
        src,
        label: l.name || `L${idx + 1}`,
        depth: l.depth,
        overscan: l.overscan,
        bobY: l.bobY,
        rotDeg: l.rotDeg,
      };
    });
    try {
      await card.loadLayers(layerDefs, {
        fxType: cardObj.params.fxType || 'rain',
        fxIntensity: cardObj.params.fxIntensity ?? 1.0,
      });
    } catch {
      showToast('2.5D 图层加载失败');
    }
  } else {
    let sheetUrl = cardObj.src;
    if (cardObj.sheetBlob) {
      activeSheetUrl = URL.createObjectURL(cardObj.sheetBlob);
      sheetUrl = activeSheetUrl;
    }

    const autoSmooth = Boolean(cardObj.autoSmooth);
    if (autoSmooth) card.setAttribute('auto-smooth', '');
    else card.removeAttribute('auto-smooth');

    try {
      await card.loadSheet(sheetUrl, { autoSmooth });
    } catch {
      showToast('卡牌贴图加载失败');
    }
  }

  const idleSpin = currentView === 'home' ? 'none' : cardObj.params.spinMode || 'float';
  card.setParams({ ...cardObj.params, spinMode: idleSpin, debugMode: 'final' });
  spotlightCtrl.syncPriorSpin(cardObj.params.spinMode || 'float');

  if (playAwaken) {
    card.playAwakenReveal({ holdFlatMs: 650, sweepMs: 1100, showcaseTilt: true });
    setActiveMotionChip('none');
  }

  renderGalleryGrid();
}

function renderGalleryGrid() {
  galleryThumbUrls.forEach((u) => URL.revokeObjectURL(u));
  galleryThumbUrls = [];
  galleryGrid.innerHTML = '';

  const totalCount = deck.length;
  const builtinCount = deck.filter((c) => c.builtin).length;
  const customCount = totalCount - builtinCount;

  homeCountNum.textContent = String(totalCount);
  tabCountAll.textContent = String(totalCount);
  tabCountBuiltin.textContent = String(builtinCount);
  tabCountCustom.textContent = String(customCount);

  const filteredDeck = deck.filter((item) => {
    if (galleryFilter === 'builtin') return Boolean(item.builtin);
    if (galleryFilter === 'custom') return !item.builtin;
    return true;
  });

  if (!filteredDeck.length) {
    const empty = document.createElement('div');
    empty.className = 'gallery-empty';

    const emptyText = document.createElement('div');
    emptyText.textContent =
      galleryFilter === 'custom'
        ? '还没有自定义闪卡，导入图片或 2.5D 多层透明图开始制作'
        : '暂无符合条件的闪卡';
    empty.appendChild(emptyText);

    if (galleryFilter === 'custom') {
      const emptyBtn = document.createElement('button');
      emptyBtn.className = 'gallery-empty-btn';
      emptyBtn.type = 'button';
      emptyBtn.innerHTML =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>导入新闪卡</span>';
      emptyBtn.addEventListener('click', () => openImportModal(null));
      empty.appendChild(emptyBtn);
    }

    galleryGrid.appendChild(empty);
    return;
  }

  for (const item of filteredDeck) {
    const isParallax = item.kind === 'parallax25d';
    const tile = document.createElement('div');
    tile.className = 'gallery-card';
    tile.style.setProperty('--tile-accent', item.accent || '#ff7a2f');

    const thumb = document.createElement('div');
    const useCrop = !item.thumbBlob && !isParallax;
    thumb.className = `gallery-thumb${useCrop ? ' q1-crop' : ''}`;

    const img = document.createElement('img');
    img.alt = item.name;
    if (item.thumbBlob) {
      const url = URL.createObjectURL(item.thumbBlob);
      galleryThumbUrls.push(url);
      img.src = url;
    } else {
      img.src = item.src;
    }
    thumb.appendChild(img);

    const tag = document.createElement('span');
    tag.className = `gallery-tag${isParallax ? ' is-25d' : ''}`;
    if (isParallax) {
      tag.textContent = item.builtin ? '内置 · 2.5D' : `2.5D · ${item.layers?.length || 0}层`;
    } else {
      tag.textContent = item.builtin ? '内置' : '自定义';
    }
    thumb.appendChild(tag);

    const grade = document.createElement('span');
    grade.className = 'gallery-grade';
    grade.textContent = item.grade || 'GEM MT 10';
    thumb.appendChild(grade);

    const info = document.createElement('div');
    info.className = 'gallery-info';

    const titleRow = document.createElement('div');
    titleRow.className = 'gallery-title-row';

    const title = document.createElement('div');
    title.className = 'gallery-name';
    title.textContent = item.name;

    const serial = document.createElement('div');
    serial.className = 'gallery-serial';
    serial.textContent = item.serial || (item.builtin ? '' : '#CUSTOM');

    titleRow.appendChild(title);
    if (serial.textContent) titleRow.appendChild(serial);

    const actions = document.createElement('div');
    actions.className = 'gallery-actions';

    const editBtn = document.createElement('button');
    editBtn.className = 'gallery-btn';
    editBtn.type = 'button';
    editBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg><span>编辑</span>';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openImportModal(item);
    });
    actions.appendChild(editBtn);

    if (!item.builtin) {
      const delBtn = document.createElement('button');
      delBtn.className = 'gallery-btn danger';
      delBtn.type = 'button';
      delBtn.setAttribute('aria-label', '删除');
      delBtn.title = '删除';
      delBtn.innerHTML =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm(`确定从藏馆移除「${item.name}」吗？`)) return;
        await deleteUserCard(item.id);
        deck = deck.filter((c) => c.id !== item.id);
        if (activeCard && activeCard.id === item.id) {
          activeCard = deck[0] || null;
          activeCardDirty = true;
        }
        renderGalleryGrid();
        showToast('已从本地藏馆移除');
      });
      actions.appendChild(delBtn);
    }

    info.appendChild(titleRow);
    info.appendChild(actions);
    tile.appendChild(thumb);
    tile.appendChild(info);

    tile.addEventListener('click', () => {
      haptic(10);
      openDetailView(item);
    });

    galleryGrid.appendChild(tile);
  }
}

galleryTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('.gallery-tab');
  if (!btn) return;
  const nextFilter = btn.dataset.filter || 'all';
  if (nextFilter === galleryFilter) return;
  galleryFilter = nextFilter;
  galleryTabs.querySelectorAll('.gallery-tab').forEach((el) => {
    const active = el === btn;
    el.classList.toggle('active', active);
    el.setAttribute('aria-selected', String(active));
  });
  haptic(6);
  renderGalleryGrid();
});

// View Navigation (Main = detail 3D view, Secondary = home gallery view)
function setBackupOpen(open) {
  backupModal.classList.toggle('open', open);
  backupModal.setAttribute('aria-hidden', String(!open));
}

function openHomeView({ fromPopState = false } = {}) {
  if (document.body.classList.contains('immersive')) {
    exitImmersive();
  }
  if (spotlightCtrl.isActive()) spotlightCtrl.disable();
  setDrawerOpen(false);
  setBackupOpen(false);

  currentView = 'home';
  document.body.dataset.view = 'home';
  homeView.classList.add('active');
  detailView.classList.remove('active');

  card.stopAwakenReveal?.();
  card.setParams({ spinMode: 'none' });
  renderGalleryGrid();

  if (!fromPopState && history.state?.view !== 'home') {
    history.pushState({ view: 'home' }, '');
  }
}

async function openDetailView(cardObj, { playAwaken = false, fromPopState = false } = {}) {
  const target = cardObj || activeCard || deck[0];
  if (!target) return;
  setBackupOpen(false);

  currentView = 'detail';
  document.body.dataset.view = 'detail';
  homeView.classList.remove('active');
  detailView.classList.add('active');

  if (target.id !== activeCard?.id || activeCardDirty || playAwaken) {
    card.resetView();
    await selectCard(target, { playAwaken });
  } else {
    card.setParams({ spinMode: activeCard.params.spinMode || 'float' });
  }

  if (!fromPopState && history.state?.view === 'home') {
    suppressNextPopState = true;
    history.back();
  }
}

window.addEventListener('popstate', () => {
  if (suppressNextPopState) {
    suppressNextPopState = false;
    return;
  }
  if (currentView === 'home' && history.state?.view !== 'home') {
    openDetailView(activeCard || deck[0], { fromPopState: true });
  } else if (currentView === 'detail' && history.state?.view === 'home') {
    openHomeView({ fromPopState: true });
  }
});

// Drawer & Home Toolbar helpers
function setDrawerOpen(open) {
  drawer.classList.toggle('open', open);
  drawerScrim.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  drawerScrim.setAttribute('aria-hidden', String(!open));
  drawerBtn.classList.toggle('active', open);
}

drawerBtn.addEventListener('click', () => setDrawerOpen(!drawer.classList.contains('open')));
closeDrawerBtn.addEventListener('click', () => setDrawerOpen(false));
drawerScrim.addEventListener('click', () => setDrawerOpen(false));

backToHomeBtn.addEventListener('click', () => {
  haptic(8);
  openHomeView();
});
detailCardTitleBtn.addEventListener('click', () => {
  if (activeCard) openImportModal(activeCard);
});
homeImportBtn.addEventListener('click', () => openImportModal(null));
homePackBtn.addEventListener('click', () => packOpener.open(deck, activeCard?.id));
homeBackupBtn.addEventListener('click', () => setBackupOpen(true));
closeBackupBtn.addEventListener('click', () => setBackupOpen(false));

// Import / Edit Modal
function setImportMode(mode, { rerun = false } = {}) {
  importMode =
    mode === 'sheet' || mode === 'parallax25d' ? mode : 'single';
  importModeTabs.querySelectorAll('.import-mode-tab').forEach((btn) => {
    const active = btn.dataset.mode === importMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  singleOptions.hidden = importMode !== 'single';
  sheetOptions.hidden = importMode !== 'sheet';
  parallaxOptions.hidden = importMode !== 'parallax25d';
  sheetFileInput.multiple = importMode === 'parallax25d';

  if (importMode === 'parallax25d') {
    sheetEmptyLabel.textContent = '多选 2–6 张图层';
    calibBox.hidden = true;
    parallaxLayersBox.hidden = rawParallaxFiles.length === 0;
  } else {
    sheetEmptyLabel.textContent =
      importMode === 'single' ? '选择任意 2D 图片' : '选择 2×2 G-Buffer 图';
    parallaxLayersBox.hidden = true;
    if (!showingVerify) {
      toggleVerifyBtn.textContent =
        importMode === 'single' ? '查看深度校验' : '查看对齐校验';
    }
    if (rerun && rawSheetFile && !sheetFileInput.disabled) {
      runModalSheetPipeline();
    }
  }
}

function setSingleEngine(engine, { rerun = false } = {}) {
  singleEngine = engine === 'fast' ? 'fast' : 'ai';
  singleEngineTabs.querySelectorAll('.engine-pill').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.engine === singleEngine);
  });
  singleTip.textContent =
    singleEngine === 'ai'
      ? '浏览器本地运行 Depth Anything V2（首次下载约 27MB 并缓存），自动生成 3D 景深、法线与全息遮罩。'
      : '无需下载模型，离线瞬时提取轮廓景深与法线，适合网络受限或快速预览。';
  if (rerun && importMode === 'single' && rawSheetFile && !sheetFileInput.disabled) {
    runModalSheetPipeline();
  }
}

function setImportFxType(fxType) {
  importFxType = fxType || 'rain';
  setActiveFxChip(importFxChips, importFxType);
}

function renderParallaxLayersList() {
  parallaxLayersList.innerHTML = '';
  const n = rawParallaxFiles.length;
  parallaxLayersBox.hidden = n === 0;
  if (!n) return;

  rawParallaxFiles.forEach((file, idx) => {
    const row = document.createElement('div');
    row.className = 'parallax-layer-row';

    const meta = document.createElement('div');
    meta.className = 'parallax-layer-meta';

    const badge = document.createElement('span');
    badge.className = 'parallax-layer-badge';
    if (idx === 0) badge.textContent = `L1 远景`;
    else if (idx === n - 1) badge.textContent = `L${idx + 1} 前景`;
    else badge.textContent = `L${idx + 1} 中景`;

    const name = document.createElement('span');
    name.className = 'parallax-layer-name';
    name.textContent = file.name;

    meta.appendChild(badge);
    meta.appendChild(name);

    const btns = document.createElement('div');
    btns.className = 'parallax-layer-btns';

    const upBtn = document.createElement('button');
    upBtn.type = 'button';
    upBtn.className = 'parallax-layer-btn';
    upBtn.textContent = '↑';
    upBtn.title = '上移（更远景）';
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', () => {
      if (idx === 0) return;
      [rawParallaxFiles[idx - 1], rawParallaxFiles[idx]] = [
        rawParallaxFiles[idx],
        rawParallaxFiles[idx - 1],
      ];
      renderParallaxLayersList();
      runParallaxLayersPipeline();
    });

    const downBtn = document.createElement('button');
    downBtn.type = 'button';
    downBtn.className = 'parallax-layer-btn';
    downBtn.textContent = '↓';
    downBtn.title = '下移（更前景）';
    downBtn.disabled = idx === n - 1;
    downBtn.addEventListener('click', () => {
      if (idx >= n - 1) return;
      [rawParallaxFiles[idx + 1], rawParallaxFiles[idx]] = [
        rawParallaxFiles[idx],
        rawParallaxFiles[idx + 1],
      ];
      renderParallaxLayersList();
      runParallaxLayersPipeline();
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'parallax-layer-btn danger';
    delBtn.textContent = '✕';
    delBtn.title = '移除该层';
    delBtn.addEventListener('click', () => {
      rawParallaxFiles.splice(idx, 1);
      renderParallaxLayersList();
      runParallaxLayersPipeline();
    });

    btns.appendChild(upBtn);
    btns.appendChild(downBtn);
    btns.appendChild(delBtn);
    row.appendChild(meta);
    row.appendChild(btns);
    parallaxLayersList.appendChild(row);
  });
}

async function runParallaxLayersPipeline() {
  const runId = ++calibRunId;
  pendingParallax = null;

  if (rawParallaxFiles.length === 0) {
    if (!editingCardId) {
      if (importPreviewUrl) {
        URL.revokeObjectURL(importPreviewUrl);
        importPreviewUrl = '';
      }
      sheetPreviewImg.hidden = true;
      sheetPreviewImg.src = '';
      sheetPreviewEmpty.style.display = 'flex';
    }
    return;
  }

  if (rawParallaxFiles.length < 2) {
    if (importPreviewUrl) URL.revokeObjectURL(importPreviewUrl);
    importPreviewUrl = URL.createObjectURL(rawParallaxFiles[0]);
    sheetPreviewImg.src = importPreviewUrl;
    sheetPreviewImg.hidden = false;
    sheetPreviewEmpty.style.display = 'none';
    showToast('已选 1 张，请继续添加至少 1 张透明图层（共 2–6 张）', 2400);
    return;
  }

  isCalibrating = true;
  submitImportBtn.disabled = true;
  submitImportBtn.textContent = '合成多层预览中...';

  try {
    const res = await processUploadedParallaxLayers(rawParallaxFiles);
    if (runId !== calibRunId) return;

    pendingParallax = res;
    if (importPreviewUrl) URL.revokeObjectURL(importPreviewUrl);
    importPreviewUrl = URL.createObjectURL(res.thumbBlob);
    sheetPreviewImg.src = importPreviewUrl;
    sheetPreviewImg.hidden = false;
    sheetPreviewEmpty.style.display = 'none';
    cardAccentInput.value = res.accent;
    if (!cardNameInput.value.trim()) {
      cardNameInput.value = `2.5D 视差卡 (${res.layers.length}层)`;
    }
    haptic(10);
  } catch (err) {
    if (runId !== calibRunId) return;
    showToast(err?.message || '多层图片合成失败');
  } finally {
    if (runId === calibRunId) {
      isCalibrating = false;
      submitImportBtn.disabled = false;
      submitImportBtn.textContent = '保存到卡册';
    }
  }
}

function handleParallaxFiles(files) {
  const imageFiles = [...(files || [])].filter((f) => f && f.type.startsWith('image/'));
  if (!imageFiles.length) return;

  if (rawParallaxFiles.length === 0) {
    rawParallaxFiles = naturalSortFiles(imageFiles).slice(0, 6);
  } else {
    rawParallaxFiles = [...rawParallaxFiles, ...naturalSortFiles(imageFiles)].slice(0, 6);
  }
  renderParallaxLayersList();
  runParallaxLayersPipeline();
}

function resetImportForm() {
  calibRunId++;
  isCalibrating = false;
  editingCardId = null;
  pendingSheet = null;
  pendingParallax = null;
  pendingBackBlob = undefined;
  rawSheetFile = null;
  rawParallaxFiles = [];
  rawHiResFile = null;
  showingVerify = false;
  if (importPreviewUrl) {
    URL.revokeObjectURL(importPreviewUrl);
    importPreviewUrl = '';
  }
  if (pendingVerifyUrl) {
    URL.revokeObjectURL(pendingVerifyUrl);
    pendingVerifyUrl = '';
  }
  sheetDrop.classList.remove('dragover');
  sheetFileInput.disabled = false;
  sheetFileInput.multiple = false;
  sheetFileInput.value = '';
  hiResFileInput.value = '';
  backFileInput.value = '';
  sheetPreviewImg.hidden = true;
  sheetPreviewImg.src = '';
  sheetPreviewEmpty.style.display = 'flex';
  calibrateCheck.checked = true;
  calibrateCheck.disabled = false;
  hiResRow.hidden = false;
  clearHiResBtn.hidden = true;
  hiResHint.textContent = '可选：叠加高清原图提升清晰度';
  calibBox.hidden = true;
  calibProgressWrap.hidden = false;
  calibProgressBar.style.width = '0%';
  calibProgressText.textContent = '准备处理...';
  calibResultRow.hidden = true;
  calibErrorRow.hidden = true;
  calibErrorText.textContent = '';
  parallaxLayersList.innerHTML = '';
  parallaxLayersBox.hidden = true;
  toggleVerifyBtn.hidden = false;
  toggleVerifyBtn.classList.remove('active');
  importModeTabs.hidden = false;
  setImportMode('single');
  setSingleEngine('ai');
  setImportFxType('rain');
  submitImportBtn.disabled = false;
  submitImportBtn.textContent = '保存到卡册';
  cardNameInput.value = '';
  cardSerialInput.value = '';
  cardGradeInput.value = 'GEM MT 10';
  cardAccentInput.value = '#ff7a2f';
  backFileHint.textContent = '未选择自定义卡背（使用内置款）';
  clearBackBtn.hidden = true;
}

function openImportModal(existingCard = null) {
  resetImportForm();
  if (existingCard) {
    editingCardId = existingCard.id;
    importModalTitle.textContent = `编辑：${existingCard.name}`;
    cardNameInput.value = existingCard.name || '';
    cardSerialInput.value = existingCard.serial || '';
    cardGradeInput.value = existingCard.grade || 'GEM MT 10';
    cardAccentInput.value = existingCard.accent || '#ff7a2f';
    calibrateCheck.checked = !existingCard.builtin;
    calibrateCheck.disabled = Boolean(existingCard.builtin);
    hiResRow.hidden = Boolean(existingCard.builtin);

    if (existingCard.builtin) {
      importModeTabs.hidden = true;
      singleOptions.hidden = true;
      sheetOptions.hidden = true;
      parallaxOptions.hidden = true;
      sheetFileInput.disabled = true;
    } else if (existingCard.kind === 'parallax25d') {
      importModeTabs.hidden = true;
      sheetFileInput.disabled = false;
      setImportMode('parallax25d');
      setImportFxType(existingCard.params?.fxType || 'rain');
    } else {
      importModeTabs.hidden = false;
      sheetFileInput.disabled = false;
      setImportMode('single');
    }

    if (existingCard.thumbBlob) {
      importPreviewUrl = URL.createObjectURL(existingCard.thumbBlob);
      sheetPreviewImg.src = importPreviewUrl;
      sheetPreviewImg.hidden = false;
      sheetPreviewEmpty.style.display = 'none';
    } else if (existingCard.src) {
      sheetPreviewImg.src = existingCard.src;
      sheetPreviewImg.hidden = false;
      sheetPreviewEmpty.style.display = 'none';
    }

    if (existingCard.backBlob) {
      backFileHint.textContent = '已设置自定义卡背图';
      clearBackBtn.hidden = false;
    }
  } else {
    calibrateCheck.disabled = false;
    importModeTabs.hidden = false;
    sheetFileInput.disabled = false;
    setImportMode('single');
    importModalTitle.textContent = '导入新 3D 闪卡';
  }
  importModal.classList.add('open');
  importModal.setAttribute('aria-hidden', 'false');
}

function closeImportModal() {
  importModal.classList.remove('open');
  importModal.setAttribute('aria-hidden', 'true');
  resetImportForm();
}

closeImportBtn.addEventListener('click', closeImportModal);
cancelImportBtn.addEventListener('click', closeImportModal);

importModeTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('.import-mode-tab');
  if (!btn) return;
  const nextMode = btn.dataset.mode;
  if (nextMode === importMode) return;
  haptic(6);
  setImportMode(nextMode, { rerun: true });
});

singleEngineTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('.engine-pill');
  if (!btn) return;
  const nextEngine = btn.dataset.engine;
  if (nextEngine === singleEngine) return;
  haptic(6);
  setSingleEngine(nextEngine, { rerun: true });
});

importFxChips.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip-btn');
  if (!btn) return;
  haptic(6);
  setImportFxType(btn.dataset.fx);
});

clearParallaxBtn.addEventListener('click', () => {
  rawParallaxFiles = [];
  pendingParallax = null;
  sheetFileInput.value = '';
  renderParallaxLayersList();
  runParallaxLayersPipeline();
});

fallbackFastBtn.addEventListener('click', () => {
  haptic(8);
  setSingleEngine('fast', { rerun: true });
});

sheetDrop.addEventListener('dragover', (e) => {
  if (sheetFileInput.disabled) return;
  e.preventDefault();
  sheetDrop.classList.add('dragover');
});

sheetDrop.addEventListener('dragleave', () => {
  sheetDrop.classList.remove('dragover');
});

sheetDrop.addEventListener('drop', (e) => {
  e.preventDefault();
  sheetDrop.classList.remove('dragover');
  if (sheetFileInput.disabled) return;
  const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  if (importMode === 'parallax25d') {
    handleParallaxFiles(files);
    return;
  }
  rawSheetFile = files[0];
  runModalSheetPipeline();
});

async function runModalSheetPipeline() {
  if (!rawSheetFile) return;
  const runId = ++calibRunId;
  isCalibrating = true;
  showingVerify = false;
  toggleVerifyBtn.classList.remove('active');
  toggleVerifyBtn.textContent = importMode === 'single' ? '查看深度校验' : '查看对齐校验';

  submitImportBtn.disabled = true;
  submitImportBtn.textContent = importMode === 'single' ? '生成 3D 闪卡中...' : '校准处理中...';
  calibBox.hidden = false;
  calibProgressWrap.hidden = false;
  calibResultRow.hidden = true;
  calibErrorRow.hidden = true;
  calibErrorText.textContent = '';
  calibProgressBar.style.width = '6%';
  calibProgressText.textContent = '正在准备图像...';

  if (pendingVerifyUrl) {
    URL.revokeObjectURL(pendingVerifyUrl);
    pendingVerifyUrl = '';
  }

  try {
    if (importMode === 'single') {
      const res = await generateCardFromSingleImage(rawSheetFile, {
        engine: singleEngine,
        targetWidth: 680,
        onProgress: (pct, label) => {
          if (runId !== calibRunId) return;
          calibProgressBar.style.width = `${pct}%`;
          calibProgressText.textContent = label;
        },
      });
      if (runId !== calibRunId) return;

      pendingSheet = {
        sheetBlob: res.sheetBlob,
        thumbBlob: res.thumbBlob,
        accent: res.accent,
        accent2: res.accent2,
        calibrated: true,
      };
      pendingVerifyUrl = URL.createObjectURL(res.verifyBlob);

      const { quadrantSize, elapsedMs, engine } = res.report;
      calibReportText.textContent =
        engine === 'ai'
          ? `✓ AI 深度生成完成 (${(elapsedMs / 1000).toFixed(1)}s · ${quadrantSize.width}×${quadrantSize.height} · Depth Anything V2)`
          : `✓ 极速本地合成完成 (${(elapsedMs / 1000).toFixed(1)}s · ${quadrantSize.width}×${quadrantSize.height})`;
      toggleVerifyBtn.hidden = false;
    } else if (calibrateCheck.checked) {
      const res = await calibrateGbufferInBrowser(rawSheetFile, {
        hiResAlbedoFile: rawHiResFile,
        targetWidth: 680,
        onProgress: (pct, label) => {
          if (runId !== calibRunId) return;
          calibProgressBar.style.width = `${pct}%`;
          calibProgressText.textContent = label;
        },
      });
      if (runId !== calibRunId) return;

      pendingSheet = {
        sheetBlob: res.sheetBlob,
        thumbBlob: res.thumbBlob,
        accent: res.accent,
        accent2: res.accent2,
        calibrated: true,
      };
      pendingVerifyUrl = URL.createObjectURL(res.verifyBlob);

      const { alignment, normalCalibration, quadrantSize, elapsedMs, usedHiResAlbedo } = res.report;
      const shiftSum =
        Math.abs(alignment.depth.dx) +
        Math.abs(alignment.depth.dy) +
        Math.abs(alignment.normal.dx) +
        Math.abs(alignment.normal.dy);
      const alignStr = shiftSum > 0 ? '已自动对齐' : '像素对齐';
      const normStr = normalCalibration.flippedY ? '法线Y已自动反转' : '法线正常';
      const hiStr = usedHiResAlbedo ? ' · 已回贴高清原画' : '';

      calibReportText.textContent = `✓ 校准完成 (${(elapsedMs / 1000).toFixed(1)}s · ${quadrantSize.width}×${quadrantSize.height} · ${alignStr} · ${normStr}${hiStr})`;
      toggleVerifyBtn.hidden = false;
    } else {
      calibProgressBar.style.width = '60%';
      calibProgressText.textContent = '正在直接读取 2×2 成品图...';
      const res = await processUploadedSheet(rawSheetFile);
      if (runId !== calibRunId) return;

      pendingSheet = { ...res, calibrated: false };
      calibReportText.textContent = '✓ 已直接加载 2×2 成品图（跳过校准）';
      toggleVerifyBtn.hidden = true;
    }

    if (importPreviewUrl) URL.revokeObjectURL(importPreviewUrl);
    importPreviewUrl = URL.createObjectURL(pendingSheet.thumbBlob);
    sheetPreviewImg.src = importPreviewUrl;
    sheetPreviewImg.hidden = false;
    sheetPreviewEmpty.style.display = 'none';
    cardAccentInput.value = pendingSheet.accent;
    if (!cardNameInput.value.trim()) {
      cardNameInput.value = rawSheetFile.name.replace(/\.[^.]+$/, '').slice(0, 20) || '新闪卡';
    }

    calibProgressWrap.hidden = true;
    calibResultRow.hidden = false;
    haptic(10);
  } catch (err) {
    if (runId !== calibRunId) return;
    if (importMode === 'single' && singleEngine === 'ai') {
      calibBox.hidden = false;
      calibProgressWrap.hidden = true;
      calibResultRow.hidden = true;
      calibErrorRow.hidden = false;
      calibErrorText.textContent = `AI 深度模型下载或推理失败：${err?.message || '网络不可达'}。可点击下方改用极速本地模式立即生成。`;
    } else {
      calibBox.hidden = true;
      showToast(err?.message || '图片处理失败');
    }
  } finally {
    if (runId === calibRunId) {
      isCalibrating = false;
      submitImportBtn.disabled = false;
      submitImportBtn.textContent = '保存到卡册';
    }
  }
}

sheetFileInput.addEventListener('change', () => {
  const files = [...(sheetFileInput.files || [])];
  if (!files.length) return;
  if (importMode === 'parallax25d') {
    handleParallaxFiles(files);
    sheetFileInput.value = '';
    return;
  }
  rawSheetFile = files[0];
  runModalSheetPipeline();
});

hiResFileInput.addEventListener('change', () => {
  const file = hiResFileInput.files?.[0];
  if (!file) return;
  rawHiResFile = file;
  hiResHint.textContent = `已选原画：${file.name}`;
  clearHiResBtn.hidden = false;
  if (importMode === 'sheet' && rawSheetFile && calibrateCheck.checked) runModalSheetPipeline();
});

clearHiResBtn.addEventListener('click', () => {
  rawHiResFile = null;
  hiResFileInput.value = '';
  hiResHint.textContent = '可选：叠加高清原图提升清晰度';
  clearHiResBtn.hidden = true;
  if (importMode === 'sheet' && rawSheetFile && calibrateCheck.checked) runModalSheetPipeline();
});

calibrateCheck.addEventListener('change', () => {
  hiResRow.hidden = !calibrateCheck.checked;
  if (importMode === 'sheet' && rawSheetFile) runModalSheetPipeline();
});

toggleVerifyBtn.addEventListener('click', () => {
  if (!pendingVerifyUrl || !importPreviewUrl) return;
  showingVerify = !showingVerify;
  sheetPreviewImg.src = showingVerify ? pendingVerifyUrl : importPreviewUrl;
  toggleVerifyBtn.classList.toggle('active', showingVerify);
  const verifyLabel = importMode === 'single' ? '查看深度校验' : '查看对齐校验';
  toggleVerifyBtn.textContent = showingVerify ? '看 Q1 原画' : verifyLabel;
});

downloadCalibBtn.addEventListener('click', () => {
  if (!pendingSheet?.sheetBlob) return;
  const safeName = (cardNameInput.value.trim() || 'gbuffer').replace(/[\\/:*?"<>|]/g, '_');
  const url = URL.createObjectURL(pendingSheet.sheetBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}-gbuffer-2x2.webp`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  showToast('已导出校准后的 2×2 G-Buffer 图');
});

backFileInput.addEventListener('change', async () => {
  const file = backFileInput.files?.[0];
  if (!file) return;
  try {
    pendingBackBlob = await processUploadedBack(file);
    backFileHint.textContent = `已选卡背：${file.name}`;
    clearBackBtn.hidden = false;
  } catch {
    showToast('卡背图片读取失败');
  }
});

clearBackBtn.addEventListener('click', () => {
  pendingBackBlob = null;
  backFileInput.value = '';
  backFileHint.textContent = '已清除自定义卡背（使用内置款）';
  clearBackBtn.hidden = true;
});

importForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (isCalibrating) {
    showToast(
      importMode === 'parallax25d'
        ? '正在处理多层透明图，请稍候...'
        : importMode === 'single'
          ? '正在生成 3D 闪卡，请稍候...'
          : '正在校准 G-Buffer，请稍候...'
    );
    return;
  }
  const name = cardNameInput.value.trim();
  if (!name) {
    showToast('请填写卡牌名称');
    return;
  }

  if (!editingCardId) {
    if (importMode === 'parallax25d' && !pendingParallax) {
      showToast('请至少选择 2 张按远→近排列的透明图层');
      return;
    }
    if (importMode !== 'parallax25d' && !pendingSheet) {
      showToast(importMode === 'single' ? '请先选择一张 2D 图片' : '请先选择一张 2×2 G-Buffer 图');
      return;
    }
  }

  if (editingCardId) {
    const idx = deck.findIndex((c) => c.id === editingCardId);
    if (idx === -1) return;
    const target = {
      ...deck[idx],
      name,
      serial: cardSerialInput.value.trim() || deck[idx].serial,
      grade: cardGradeInput.value.trim() || 'GEM MT 10',
      accent: cardAccentInput.value || deck[idx].accent,
      autoSmooth: false,
      params: { ...deck[idx].params },
      updatedAt: Date.now(),
    };
    if (target.kind === 'parallax25d') {
      if (pendingParallax) {
        target.layers = pendingParallax.layers;
        target.thumbBlob = pendingParallax.thumbBlob;
        target.accent2 = pendingParallax.accent2;
      }
      target.params.fxType = importFxType;
    } else if (pendingSheet && !target.builtin) {
      target.sheetBlob = pendingSheet.sheetBlob;
      target.thumbBlob = pendingSheet.thumbBlob;
      target.accent2 = pendingSheet.accent2;
    }
    if (pendingBackBlob !== undefined) {
      target.backBlob = pendingBackBlob;
    }
    await saveCardOverrides(target);
    deck[idx] = target;
    closeImportModal();
    renderGalleryGrid();
    if (currentView === 'detail' && activeCard && activeCard.id === target.id) {
      await selectCard(target);
    } else if (activeCard && activeCard.id === target.id) {
      activeCard = target;
      activeCardDirty = true;
    }
    showToast('卡牌信息已更新');
    return;
  }

  let newCard;
  if (importMode === 'parallax25d') {
    const accent = cardAccentInput.value || pendingParallax.accent;
    newCard = {
      id: `card-25d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'parallax25d',
      builtin: false,
      name,
      subtitle: 'CUSTOM · 2.5D RGBA',
      serial: cardSerialInput.value.trim() || `#${pendingParallax.layers.length} LAYERS`,
      grade: cardGradeInput.value.trim() || '2.5D PRO',
      accent,
      accent2: pendingParallax.accent2,
      layers: pendingParallax.layers,
      thumbBlob: pendingParallax.thumbBlob,
      backBlob: pendingBackBlob || null,
      autoSmooth: false,
      params: {
        ...DEFAULT_BUILTIN_CARD.params,
        depth: 0.088,
        normalScale: 1.0,
        lightPower: 1.15,
        lightColor: '#d9e8ff',
        rimColor: accent,
        metallic: 0.65,
        shadowStr: 0.35,
        foil: 0.45,
        foilMode: 'pbr',
        backStyle: 'cyber',
        spinMode: 'float',
        fxType: importFxType,
        fxIntensity: 1.0,
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  } else {
    newCard = {
      id: `card-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'gbuffer',
      builtin: false,
      name,
      subtitle: 'CUSTOM · 3D HOLO',
      serial: cardSerialInput.value.trim() || '#CUSTOM',
      grade: cardGradeInput.value.trim() || 'GEM MT 10',
      accent: cardAccentInput.value || pendingSheet.accent,
      accent2: pendingSheet.accent2,
      sheetBlob: pendingSheet.sheetBlob,
      thumbBlob: pendingSheet.thumbBlob,
      backBlob: pendingBackBlob || null,
      autoSmooth: false,
      params: {
        ...DEFAULT_BUILTIN_CARD.params,
        rimColor: cardAccentInput.value || pendingSheet.accent,
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  }

  await saveUserCard(newCard);
  const customInsertIdx = deck.findIndex((c) => !c.builtin);
  deck.splice(customInsertIdx === -1 ? deck.length : customInsertIdx, 0, newCard);
  closeImportModal();
  renderGalleryGrid();
  await openDetailView(newCard, { playAwaken: true });
  haptic([15, 25]);
  showToast(`已保存「${newCard.name}」并进入 3D 预览`);
});

// Backup export / import
exportBinderBtn.addEventListener('click', async () => {
  try {
    const json = await exportBinderJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `holo-binder-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast('卡册备份已导出');
  } catch {
    showToast('导出备份失败');
  }
});

importBinderInput.addEventListener('change', async () => {
  const file = importBinderInput.files?.[0];
  if (!file) return;
  try {
    const count = await importBinderJson(file);
    deck = await loadAllCards();
    renderGalleryGrid();
    setBackupOpen(false);
    showToast(`已恢复 ${count} 张自定义卡牌`);
  } catch (err) {
    showToast(err?.message || '恢复备份失败');
  } finally {
    importBinderInput.value = '';
  }
});

// Main interactive controls
foilRow.addEventListener('click', (e) => {
  const btn = e.target.closest('.foil-pill');
  if (!btn || !activeCard) return;
  const mode = btn.dataset.foil;
  activeCard.params.foilMode = mode;
  card.setParams({ foilMode: mode });
  setActiveFoilPill(mode);
  haptic(8);
  showToast(`已切换：${FOIL_MODE_NAMES[mode] || mode}`, 1500);
});

fxChips.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip-btn');
  if (!btn || !activeCard) return;
  const fxType = btn.dataset.fx || 'none';
  activeCard.params.fxType = fxType;
  card.setParams({ fxType });
  setActiveFxChip(fxChips, fxType);
  haptic(8);
  showToast(`已切换特效：${FX_MODE_NAMES[fxType] || fxType}`, 1500);
});

rangeFxIntensity.addEventListener('input', () => {
  const v = Number(rangeFxIntensity.value);
  valFxIntensity.textContent = v.toFixed(2);
  card.setParams({ fxIntensity: v });
  if (activeCard) activeCard.params.fxIntensity = v;
});

let gyroActive = false;
gyroBtn.addEventListener('click', async () => {
  if (gyroActive) {
    gyroActive = false;
    card.removeAttribute('gyro');
    gyroBtn.classList.remove('active');
    showToast('已关闭体感陀螺仪');
    return;
  }
  if (!window.isSecureContext) {
    showToast('体感陀螺仪需要 HTTPS 环境，当前请单指拖拽 360° 把玩', 3200);
    return;
  }
  if (typeof DeviceOrientationEvent === 'undefined') {
    showToast('当前设备或浏览器不支持陀螺仪', 2600);
    return;
  }
  try {
    const granted = await card.requestGyro();
    if (!granted) {
      showToast('未获得体感权限，可在浏览器设置中开启', 2800);
      return;
    }
    gyroActive = true;
    card.setAttribute('gyro', '');
    gyroBtn.classList.add('active');
    haptic(12);
    showToast('体感陀螺仪已开启，晃动手机试试');
  } catch {
    showToast('未获得体感权限，可在浏览器设置中开启', 2800);
  }
});

function setSlabEnabled(enabled) {
  slabCase.classList.toggle('enabled', enabled);
  slabBtn.classList.toggle('active', enabled);
  localStorage.setItem(LS_SLAB_ENABLED, enabled ? '1' : '0');
}

slabBtn.addEventListener('click', () => {
  const next = !slabCase.classList.contains('enabled');
  setSlabEnabled(next);
  haptic(10);
  showToast(next ? '已装入 PSA 亚克力评级砖壳' : '已取下保护砖壳', 1600);
});

recordBtn.addEventListener('click', () => {
  if (spotlightCtrl.isActive()) spotlightCtrl.disable();
  setDrawerOpen(false);
  recorder.start();
});

// Immersive Fullscreen Mode (CSS full-bleed + progressive native Fullscreen API)
let enteredNativeFs = false;

async function enterImmersive() {
  setDrawerOpen(false);
  document.body.classList.add('immersive');
  haptic(10);
  showToast('已进入沉浸全屏（右上角退出）', 1800);

  const root = document.documentElement;
  const reqFs = root.requestFullscreen || root.webkitRequestFullscreen;
  if (typeof reqFs === 'function') {
    try {
      await reqFs.call(root);
      enteredNativeFs = Boolean(
        document.fullscreenElement || document.webkitFullscreenElement
      );
    } catch {
      enteredNativeFs = false;
    }
  }
}

async function exitImmersive() {
  document.body.classList.remove('immersive');
  enteredNativeFs = false;
  haptic(8);
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  const exitFs = document.exitFullscreen || document.webkitExitFullscreen;
  if (fsEl && typeof exitFs === 'function') {
    try {
      await exitFs.call(document);
    } catch {
      // Ignore exit errors
    }
  }
}

fullscreenBtn.addEventListener('click', enterImmersive);
exitFullscreenBtn.addEventListener('click', exitImmersive);

const handleNativeFsChange = () => {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (!fsEl && enteredNativeFs) {
    enteredNativeFs = false;
    document.body.classList.remove('immersive');
  }
};
document.addEventListener('fullscreenchange', handleNativeFsChange);
document.addEventListener('webkitfullscreenchange', handleNativeFsChange);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('immersive')) {
    exitImmersive();
  }
});

spotlightBtn.addEventListener('click', () => {
  setDrawerOpen(false);
  spotlightCtrl.toggle();
});

flipBtn.addEventListener('click', () => {
  if (spotlightCtrl.isActive()) spotlightCtrl.disable();
  const toBack = card.flip();
  haptic(10);
  showToast(toBack ? '已翻至收藏卡背' : '已翻回正面', 1300);
});

backBtn.addEventListener('click', () => {
  if (spotlightCtrl.isActive()) spotlightCtrl.disable();
  card.removeAttribute('back-src');
  const styleKey = card.cycleBackStyle();
  if (activeCard) {
    activeCard.backBlob = null;
    activeCard.params.backStyle = styleKey;
  }
  if (!card.isShowingBack()) card.showBack();
  haptic(10);
  showToast(`卡背款式：${BACK_STYLE_NAMES[styleKey] || styleKey}`, 1700);
});

packBtn.addEventListener('click', () => {
  if (spotlightCtrl.isActive()) spotlightCtrl.disable();
  setDrawerOpen(false);
  packOpener.open(deck, activeCard?.id);
});

awakenBtn.addEventListener('click', () => {
  if (spotlightCtrl.isActive()) spotlightCtrl.disable();
  setDrawerOpen(false);
  card.playAwakenReveal({ holdFlatMs: 900, sweepMs: 1100, showcaseTilt: true });
  setActiveMotionChip('none');
  showToast('正在播放 2D → 3D 觉醒光波', 1600);
});

resetBtn.addEventListener('click', () => {
  card.resetView();
  showToast('已重置视角', 1200);
});

savePresetBtn.addEventListener('click', async () => {
  if (!activeCard) return;
  try {
    await saveCardOverrides(activeCard);
    haptic([12, 20]);
    showToast(`已保存「${activeCard.name}」的打光与卡背配置`);
  } catch {
    showToast('保存配置失败');
  }
});

// Parameter sliders & color pickers
function bindSlider(inputId, valId, paramKey, decimals = 2) {
  const input = document.getElementById(inputId);
  const valEl = document.getElementById(valId);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    valEl.textContent = v.toFixed(decimals);
    card.setParams({ [paramKey]: v });
    if (activeCard) activeCard.params[paramKey] = v;
  });
}

bindSlider('rangeDepth', 'valDepth', 'depth', 3);
bindSlider('rangeLight', 'valLight', 'lightPower', 2);
bindSlider('rangeMetallic', 'valMetallic', 'metallic', 2);
bindSlider('rangeFoil', 'valFoil', 'foil', 2);

colorLightInput.addEventListener('input', () => {
  const hex = colorLightInput.value;
  card.setParams({ lightColor: hex });
  if (activeCard) activeCard.params.lightColor = hex;
});

colorRimInput.addEventListener('input', () => {
  const hex = colorRimInput.value;
  card.setParams({ rimColor: hex });
  if (activeCard) activeCard.params.rimColor = hex;
});

viewChips.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip-btn');
  if (!btn) return;
  const mode = btn.dataset.debug;
  card.setParams({ debugMode: mode });
  setActiveViewChip(mode);
});

motionChips.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip-btn');
  if (!btn) return;
  const spin = btn.dataset.spin;
  card.stopAwakenReveal();
  card.setParams({ spinMode: spin });
  if (activeCard) activeCard.params.spinMode = spin;
  spotlightCtrl.syncPriorSpin(spin);
  setActiveMotionChip(spin);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    card.dispatchEvent(new PointerEvent('pointercancel', { bubbles: false }));
  }
});

// Bootstrap: start on Main 3D relight stage
(async () => {
  document.body.dataset.view = 'detail';
  if (localStorage.getItem(LS_SLAB_ENABLED) === '1') {
    setSlabEnabled(true);
  }
  deck = await loadAllCards();
  const savedId = localStorage.getItem(LS_ACTIVE_CARD);
  const initial = deck.find((c) => c.id === savedId) || deck[0];
  await selectCard(initial);
})();
