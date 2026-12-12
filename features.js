export function haptic(pattern = 12) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported or blocked vibration
  }
}

export function createSpotlightController({ card, overlay, reticle, onToggle }) {
  let active = false;
  let dragging = false;
  let priorSpinMode = 'float';

  function updateSpot(clientX, clientY) {
    const rect = overlay.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((clientY - rect.top) / rect.height) * 2 - 1));

    card.setLightPosition(nx * 1.9, -ny * 1.9, 1.05, true);
    card.setTilt(nx * 0.22, ny * 0.22);

    const px = ((nx + 1) * 50).toFixed(1);
    const py = ((ny + 1) * 50).toFixed(1);
    reticle.style.left = `${px}%`;
    reticle.style.top = `${py}%`;
    reticle.classList.add('visible');
  }

  function setActive(next) {
    if (active === next) return;
    active = next;

    if (active) {
      priorSpinMode = card.getAttribute('spin-mode') || card._state?.spinMode || 'float';
      card.stopAwakenReveal?.();
      card.showFront();
      card.setParams({ spinMode: 'none' });
      card.setAttribute('interactive', 'false');
      overlay.classList.add('active');
      overlay.setAttribute('aria-hidden', 'false');
      reticle.style.left = '50%';
      reticle.style.top = '38%';
      reticle.classList.add('visible');
      card.setLightPosition(0, 0.35, 1.05, true);
      haptic(10);
    } else {
      dragging = false;
      overlay.classList.remove('active');
      overlay.setAttribute('aria-hidden', 'true');
      reticle.classList.remove('visible');
      card.setAttribute('interactive', 'true');
      card.setLightPosition(0.45, 0.55, 1.25, false);
      card.setTilt(0, 0);
      card.setParams({ spinMode: priorSpinMode });
    }
    onToggle?.(active);
  }

  overlay.addEventListener('pointerdown', (e) => {
    if (!active) return;
    dragging = true;
    try { overlay.setPointerCapture(e.pointerId); } catch {}
    updateSpot(e.clientX, e.clientY);
    haptic(8);
  });

  overlay.addEventListener('pointermove', (e) => {
    if (!active || !dragging) return;
    updateSpot(e.clientX, e.clientY);
  });

  const endDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    try { overlay.releasePointerCapture(e.pointerId); } catch {}
  };
  overlay.addEventListener('pointerup', endDrag);
  overlay.addEventListener('pointercancel', endDrag);

  return {
    isActive: () => active,
    toggle: () => setActive(!active),
    disable: () => setActive(false),
    syncPriorSpin: (spinMode) => {
      priorSpinMode = spinMode || 'none';
    },
  };
}

export function createPackOpener({
  overlay,
  tearTrack,
  tearHandle,
  tearFill,
  packTop,
  flashEl,
  quickOpenBtn,
  closeBtn,
  packCountEl,
  onDraw,
}) {
  let pendingCards = [];
  let currentId = null;
  let dragging = false;
  let completed = false;
  let tick35 = false;
  let tick70 = false;

  function setProgress(pct) {
    const p = Math.max(0, Math.min(1, pct));
    const maxOffset = Math.max(1, tearTrack.clientWidth - tearHandle.offsetWidth - 8);
    tearHandle.style.transform = `translateX(${(p * maxOffset).toFixed(1)}px)`;
    tearFill.style.width = `${(p * 100).toFixed(1)}%`;
    packTop.style.transform = `translateX(${(p * 18).toFixed(1)}px) rotate(${(p * 2.5).toFixed(1)}deg)`;

    if (p > 0.35 && !tick35) {
      tick35 = true;
      haptic(10);
    }
    if (p > 0.7 && !tick70) {
      tick70 = true;
      haptic(14);
    }
  }

  function resetVisual() {
    completed = false;
    dragging = false;
    tick35 = false;
    tick70 = false;
    packTop.classList.remove('ripped');
    packTop.style.transform = '';
    tearHandle.style.transform = 'translateX(0px)';
    tearFill.style.width = '0%';
    flashEl.classList.remove('burst');
  }

  function pickCard() {
    if (!pendingCards.length) return null;
    if (pendingCards.length === 1) return pendingCards[0];
    const others = pendingCards.filter((c) => c.id !== currentId);
    const pool = others.length ? others : pendingCards;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  async function triggerOpen() {
    if (completed) return;
    completed = true;
    dragging = false;
    setProgress(1);
    haptic([18, 30, 35]);
    packTop.classList.add('ripped');

    const drawn = pickCard();
    setTimeout(() => {
      flashEl.classList.add('burst');
    }, 180);

    setTimeout(async () => {
      overlay.classList.remove('open');
      overlay.setAttribute('aria-hidden', 'true');
      if (drawn) await onDraw(drawn);
      setTimeout(resetVisual, 300);
    }, 520);
  }

  function progressFromEvent(e) {
    const rect = tearTrack.getBoundingClientRect();
    const usable = Math.max(40, rect.width - tearHandle.offsetWidth - 8);
    return (e.clientX - rect.left - tearHandle.offsetWidth * 0.5) / usable;
  }

  tearTrack.addEventListener('pointerdown', (e) => {
    if (completed) return;
    dragging = true;
    try { tearTrack.setPointerCapture(e.pointerId); } catch {}
    const p = progressFromEvent(e);
    setProgress(p);
  });

  tearTrack.addEventListener('pointermove', (e) => {
    if (!dragging || completed) return;
    const p = progressFromEvent(e);
    setProgress(p);
    if (p >= 0.75) {
      triggerOpen();
    }
  });

  const endTear = (e) => {
    if (!dragging || completed) return;
    dragging = false;
    try { tearTrack.releasePointerCapture(e.pointerId); } catch {}
    setProgress(0);
    tick35 = false;
    tick70 = false;
  };
  tearTrack.addEventListener('pointerup', endTear);
  tearTrack.addEventListener('pointercancel', endTear);

  quickOpenBtn.addEventListener('click', () => triggerOpen());
  closeBtn.addEventListener('click', () => {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    resetVisual();
  });

  return {
    open(cards, activeCardId) {
      pendingCards = cards;
      currentId = activeCardId;
      packCountEl.textContent = `卡池共 ${cards.length} 张闪卡`;
      resetVisual();
      overlay.classList.add('open');
      overlay.setAttribute('aria-hidden', 'false');
    },
  };
}

export function createShowcaseRecorder({
  card,
  recordBtn,
  recPill,
  recText,
  shareModal,
  sharePreview,
  shareBtn,
  downloadBtn,
  closeShareBtn,
  showToast,
}) {
  let recording = false;
  let lastVideoUrl = '';
  let lastVideoFile = null;
  let lastExt = 'webm';

  function pickMimeType() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return '';
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function closeShare() {
    shareModal.classList.remove('open');
    shareModal.setAttribute('aria-hidden', 'true');
    sharePreview.pause();
  }

  closeShareBtn.addEventListener('click', closeShare);

  downloadBtn.addEventListener('click', () => {
    if (!lastVideoFile) return;
    downloadBlob(lastVideoFile, lastVideoFile.name);
    showToast('已触发视频下载');
  });

  shareBtn.addEventListener('click', async () => {
    if (!lastVideoFile) return;
    if (navigator.canShare && navigator.canShare({ files: [lastVideoFile] })) {
      try {
        await navigator.share({
          files: [lastVideoFile],
          title: '3D 物理全息闪卡',
        });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    downloadBlob(lastVideoFile, lastVideoFile.name);
    showToast('当前浏览器不支持直接分享，已为你下载视频');
  });

  async function start() {
    if (recording) return;
    const canvas = card.getCaptureCanvas?.() || card.shadowRoot?.querySelector('canvas');
    if (!canvas) {
      showToast('卡牌尚未加载完成');
      return;
    }

    const canCapture =
      typeof canvas.captureStream === 'function' && typeof MediaRecorder !== 'undefined';

    if (!canCapture) {
      try {
        const dataUrl = canvas.toDataURL('image/png');
        const res = await fetch(dataUrl);
        const pngBlob = await res.blob();
        downloadBlob(pngBlob, `holo-card-${Date.now()}.png`);
        showToast('当前手机浏览器不支持录制视频，已为你保存高清截屏', 3000);
      } catch {
        showToast('当前浏览器不支持录屏导出');
      }
      return;
    }

    const mimeType = pickMimeType();
    const chunks = [];
    let stream;
    let recorder;
    try {
      stream = canvas.captureStream(30);
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_500_000 })
        : new MediaRecorder(stream);
    } catch {
      showToast('无法初始化视频录制器，请尝试其他浏览器');
      return;
    }

    recording = true;
    recordBtn.classList.add('recording');
    recPill.classList.add('show');
    haptic(15);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = () => {
      recording = false;
      recordBtn.classList.remove('recording');
      recPill.classList.remove('show');
      stream.getTracks().forEach((t) => t.stop());

      const outMime = recorder.mimeType || mimeType || 'video/webm';
      lastExt = outMime.includes('mp4') ? 'mp4' : 'webm';
      const videoBlob = new Blob(chunks, { type: outMime });
      if (!videoBlob.size) {
        showToast('录制结果为空，请重试');
        return;
      }

      if (lastVideoUrl) URL.revokeObjectURL(lastVideoUrl);
      lastVideoUrl = URL.createObjectURL(videoBlob);
      lastVideoFile = new File([videoBlob], `charizard-3d-${Date.now()}.${lastExt}`, {
        type: outMime,
      });

      sharePreview.src = lastVideoUrl;
      shareBtn.hidden = !(
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [lastVideoFile] })
      );
      shareModal.classList.add('open');
      shareModal.setAttribute('aria-hidden', 'false');
    };

    card.showFront();
    card.playAwakenReveal({ holdFlatMs: 600, sweepMs: 1100, showcaseTilt: true });
    recorder.start(200);

    const totalMs = 4800;
    const startMs = performance.now();
    const timer = setInterval(() => {
      const left = Math.max(0, (totalMs - (performance.now() - startMs)) / 1000);
      recText.textContent = `录制中 ${left.toFixed(1)}s`;
      if (left <= 0) {
        clearInterval(timer);
        if (recorder.state !== 'inactive') recorder.stop();
      }
    }, 100);
  }

  return {
    start,
    isRecording: () => recording,
  };
}
