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

await customElements.whenDefined('relight-card');

const card = document.getElementById('card');
const toastEl = document.getElementById('toast');
const resetBtn = document.getElementById('resetBtn');
const gyroBtn = document.getElementById('gyroBtn');
const flipBtn = document.getElementById('flipBtn');
const backBtn = document.getElementById('backBtn');
const awakenBtn = document.getElementById('awakenBtn');
const drawerBtn = document.getElementById('drawerBtn');
const drawer = document.getElementById('drawer');
const drawerScrim = document.getElementById('drawerScrim');
const closeDrawerBtn = document.getElementById('closeDrawerBtn');

const foilRow = document.getElementById('foilRow');
const viewChips = document.getElementById('viewChips');
const motionChips = document.getElementById('motionChips');

let toastTimer = 0;
function showToast(msg, duration = 2400) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('show');
  }, duration);
}

// Foil mode pills
foilRow.addEventListener('click', (e) => {
  const btn = e.target.closest('.foil-pill');
  if (!btn) return;
  const mode = btn.dataset.foil;
  card.setParams({ foilMode: mode });
  foilRow.querySelectorAll('.foil-pill').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
  showToast(`已切换：${FOIL_MODE_NAMES[mode] || mode}`, 1600);
});

// Gyro toggle with HTTPS & iOS permission handling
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
    showToast('体感陀螺仪已开启，晃动手机试试');
  } catch {
    showToast('未获得体感权限，可在浏览器设置中开启', 2800);
  }
});

// Flip & cycle card backs
flipBtn.addEventListener('click', () => {
  const toBack = card.flip();
  showToast(toBack ? '已翻至收藏卡背' : '已翻回喷火龙正面', 1400);
});

backBtn.addEventListener('click', () => {
  const styleKey = card.cycleBackStyle();
  if (!card.isShowingBack()) {
    card.showBack();
  }
  showToast(`卡背款式：${BACK_STYLE_NAMES[styleKey] || styleKey}`, 1800);
});

// 2D -> 3D Awaken reveal
awakenBtn.addEventListener('click', () => {
  card.playAwakenReveal({ holdFlatMs: 1200, sweepMs: 1100, showcaseTilt: true });
  setActiveMotionChip('none');
  showToast('正在播放 2D → 3D 觉醒光波', 1800);
});

// Reset view
resetBtn.addEventListener('click', () => {
  card.resetView();
  showToast('已重置视角', 1200);
});

// Drawer open/close
function setDrawerOpen(open) {
  drawer.classList.toggle('open', open);
  drawerScrim.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  drawerScrim.setAttribute('aria-hidden', String(!open));
  drawerBtn.classList.toggle('active', open);
}

drawerBtn.addEventListener('click', () => {
  setDrawerOpen(!drawer.classList.contains('open'));
});
closeDrawerBtn.addEventListener('click', () => setDrawerOpen(false));
drawerScrim.addEventListener('click', () => setDrawerOpen(false));

// Parameter sliders
function bindSlider(inputId, valId, paramKey, decimals = 2) {
  const input = document.getElementById(inputId);
  const valEl = document.getElementById(valId);
  input.addEventListener('input', () => {
    const v = Number(input.value);
    valEl.textContent = v.toFixed(decimals);
    card.setParams({ [paramKey]: v });
  });
}

bindSlider('rangeDepth', 'valDepth', 'depth', 3);
bindSlider('rangeLight', 'valLight', 'lightPower', 2);
bindSlider('rangeMetallic', 'valMetallic', 'metallic', 2);
bindSlider('rangeFoil', 'valFoil', 'foil', 2);

// View mode chips
viewChips.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip-btn');
  if (!btn) return;
  const mode = btn.dataset.debug;
  card.setParams({ debugMode: mode });
  viewChips.querySelectorAll('.chip-btn').forEach((el) => {
    el.classList.toggle('active', el === btn);
  });
});

// Motion mode chips
function setActiveMotionChip(spinMode) {
  motionChips.querySelectorAll('.chip-btn').forEach((el) => {
    el.classList.toggle('active', el.dataset.spin === spinMode);
  });
}

motionChips.addEventListener('click', (e) => {
  const btn = e.target.closest('.chip-btn');
  if (!btn) return;
  const spin = btn.dataset.spin;
  card.stopAwakenReveal();
  card.setParams({ spinMode: spin });
  setActiveMotionChip(spin);
});

// Reset active drag cleanly when returning from background
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    card.dispatchEvent(new PointerEvent('pointercancel', { bubbles: false }));
  }
});
