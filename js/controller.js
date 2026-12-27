const PEER_PREFIX = 'fc-rhythm-';
const FALSUS_KEYS = ['D', 'F', 'J', 'K'];
const textDecoder = new TextDecoder();

const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const rttBadge = document.getElementById('rtt-badge');
const btnMode = document.getElementById('btn-mode');
const btnDiff = document.getElementById('btn-diff');
const btnStart = document.getElementById('btn-start');
const btnSettings = document.getElementById('btn-settings');
const settingsDrawer = document.getElementById('settings-drawer');
const toggleVibrate = document.getElementById('toggle-vibrate');
const toggleWakeLock = document.getElementById('toggle-wakelock');
const toggleSfx = document.getElementById('toggle-sfx');
const btnFullscreen = document.getElementById('btn-fullscreen');
const btnOffsetMinus = document.getElementById('btn-offset-minus');
const btnOffsetPlus = document.getElementById('btn-offset-plus');
const offsetVal = document.getElementById('offset-val');
const wakelockHint = document.getElementById('wakelock-hint');

const roomPrompt = document.getElementById('room-prompt');
const roomInput = document.getElementById('room-input');
const roomJoinBtn = document.getElementById('room-join-btn');

const playfield = document.getElementById('playfield');
const falsusAirRow = document.getElementById('falsus-air-row');
const falsusLaneRow = document.getElementById('falsus-lane-row');
const chuniAirRow = document.getElementById('chuni-air-row');
const chuniSliderRow = document.getElementById('chuni-slider-row');

const lanePads = Array.from(document.querySelectorAll('.lane-pad'));
const sliderPads = Array.from(document.querySelectorAll('.slider-pad'));
const falsusAirPads = Array.from(falsusAirRow.querySelectorAll('.air-pad'));
const chuniAirPad = chuniAirRow.querySelector('.air-pad');

let peer = null;
let conn = null;
let connOpen = false;
let roomId = '';
let reconnectTimer = null;
let reconnectDelay = 600;
let pingTimer = null;

let currentMode = 'IN_FALSUS';
let currentDifficulty = 'NORMAL';
let currentGameState = 'MENU';
let currentOffsetMs = 0;

let vibrateEnabled = true;
let wakeLockEnabled = true;
let sfxEnabled = false;
let wakeLockSentinel = null;
let audioCtx = null;

// Reference counts so multi-finger touches on the same pad never prematurely release
const laneCounts = [0, 0, 0, 0];
const sliderCounts = new Array(9).fill(0);
const airCounts = { W: 0, I: 0, SPACE: 0 };
const sliderTrailTimers = new Array(9).fill(null);

// Active pointer tracking: pointerId -> { kind: 'lane'|'slider'|'air', index: number|string }
const activePointers = new Map();

// Cached layout rects for fast arithmetic hit testing (no DOM thrashing in pointermove)
const rects = {
  falsusAir: null,
  falsusLane: null,
  chuniAir: null,
  chuniSlider: null,
};

function updateRects() {
  if (currentMode === 'IN_FALSUS') {
    rects.falsusAir = falsusAirRow.getBoundingClientRect();
    rects.falsusLane = falsusLaneRow.getBoundingClientRect();
  } else {
    rects.chuniAir = chuniAirRow.getBoundingClientRect();
    rects.chuniSlider = chuniSliderRow.getBoundingClientRect();
  }
}

function sendPacket(str) {
  if (conn && connOpen && conn.open) {
    conn.send(str);
  }
}

function updateConnectionUI(stateText) {
  statusDot.classList.remove('waiting', 'connected');
  if (connOpen) {
    statusDot.classList.add('connected');
    statusText.textContent = `已連線 (${roomId})`;
    return;
  }
  if (roomId) {
    statusDot.classList.add('waiting');
  }
  statusText.textContent = stateText || (roomId ? `連線 ${roomId} 中...` : '未指定房間');
  rttBadge.textContent = '-- ms';
}

function applyStatePacket(payload) {
  const parts = payload.split('|');
  const mode = parts[0];
  const diff = parts[1];
  const gameState = parts[2];
  const offset = Number(parts[3]);

  if (mode === 'IN_FALSUS' || mode === 'CHUNITHM') {
    if (currentMode !== mode) {
      releaseAllTouches();
      currentMode = mode;
      document.body.classList.toggle('mode-falsus', currentMode === 'IN_FALSUS');
      document.body.classList.toggle('mode-chuni', currentMode === 'CHUNITHM');
      btnMode.textContent = currentMode === 'IN_FALSUS' ? 'In Falsus' : 'CHUNITHM';
      requestAnimationFrame(updateRects);
    }
  }
  if (diff) {
    currentDifficulty = diff;
    btnDiff.textContent = currentDifficulty;
    btnDiff.classList.toggle('hard', currentDifficulty === 'HARD');
  }
  if (gameState) {
    currentGameState = gameState;
    btnStart.textContent = currentGameState === 'PLAYING' ? '重來' : '開始';
  }
  if (!Number.isNaN(offset)) {
    currentOffsetMs = offset;
    const sign = currentOffsetMs > 0 ? '+' : '';
    offsetVal.textContent = `${sign}${currentOffsetMs} ms`;
  }
}

function connectToRoom(targetRoom) {
  roomId = targetRoom.trim().toUpperCase();
  if (!roomId) {
    roomPrompt?.classList.remove('hidden');
    updateConnectionUI('請輸入房間代碼');
    return;
  }
  roomPrompt?.classList.add('hidden');
  updateConnectionUI(`連線 ${roomId} 中...`);

  if (typeof window.Peer !== 'function') {
    updateConnectionUI('PeerJS 載入失敗');
    return;
  }

  if (peer && !peer.destroyed) {
    connectDataChannel();
    return;
  }

  peer = new window.Peer(undefined, { debug: 0 });
  peer.on('open', () => {
    connectDataChannel();
  });
  peer.on('error', (err) => {
    connOpen = false;
    updateConnectionUI(err?.type === 'peer-unavailable' ? `找不到房間 ${roomId}` : '連線失敗');
    scheduleReconnect();
  });
}

function connectDataChannel() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (!peer || peer.destroyed || !roomId) return;

  if (conn) {
    try {
      conn.close();
    } catch {
      // Ignore
    }
  }

  // Force WebRTC UDP mode: raw serialization + unordered, zero-retransmit DataChannel
  conn = peer.connect(PEER_PREFIX + roomId, {
    serialization: 'raw',
    reliable: false,
    ordered: false,
    maxRetransmits: 0,
  });

  conn.on('open', () => {
    connOpen = true;
    reconnectDelay = 600;
    updateConnectionUI();
    sendPing();
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(sendPing, 2000);
  });

  conn.on('data', (raw) => {
    const str = typeof raw === 'string'
      ? raw
      : raw instanceof ArrayBuffer
        ? textDecoder.decode(raw)
        : String(raw);

    if (str.startsWith('Q:')) {
      const sentAt = Number(str.slice(2));
      if (!Number.isNaN(sentAt)) {
        const rtt = Math.max(0, Math.round(performance.now() - sentAt));
        rttBadge.textContent = `${rtt} ms`;
      }
      return;
    }
    if (str.startsWith('M:')) {
      applyStatePacket(str.slice(2));
    }
  });

  const onDrop = () => {
    connOpen = false;
    releaseAllTouches();
    updateConnectionUI('已斷線，重連中...');
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    scheduleReconnect();
  };

  conn.on('close', onDrop);
  conn.on('error', onDrop);
}

function sendPing() {
  if (!connOpen) return;
  sendPacket(`P:${Math.round(performance.now())}`);
}

function scheduleReconnect() {
  if (reconnectTimer || !roomId) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (peer && !peer.destroyed) {
      connectDataChannel();
    } else {
      connectToRoom(roomId);
    }
  }, reconnectDelay);
  reconnectDelay = Math.min(3000, Math.round(reconnectDelay * 1.4));
}

function haptic(ms = 10) {
  if (!vibrateEnabled) return;
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {
    // Ignore unsupported vibration API
  }
}

function playClickSfx(kind = 'tap') {
  if (!sfxEnabled) return;
  try {
    if (!audioCtx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioCtor) audioCtx = new AudioCtor();
    }
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = kind === 'air' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(kind === 'air' ? 660 : 480, now);
    osc.frequency.exponentialRampToValueAtTime(kind === 'air' ? 1120 : 210, now + 0.035);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  } catch {
    // Ignore audio errors
  }
}

async function requestWakeLock() {
  if (!wakeLockEnabled) {
    releaseWakeLock();
    return;
  }
  if (!('wakeLock' in navigator)) {
    wakelockHint.textContent = '瀏覽器不支援防休眠，請調長螢幕逾時';
    return;
  }
  try {
    if (wakeLockSentinel) return;
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    wakelockHint.textContent = '螢幕防休眠已啟用';
    wakeLockSentinel.addEventListener('release', () => {
      wakeLockSentinel = null;
      if (wakeLockEnabled && document.visibilityState === 'visible') {
        wakelockHint.textContent = '防休眠待命中';
      }
    });
  } catch {
    wakelockHint.textContent = '防休眠未獲許可，可點擊畫面重試';
  }
}

async function releaseWakeLock() {
  if (wakeLockSentinel) {
    try {
      await wakeLockSentinel.release();
    } catch {
      // Ignore
    }
    wakeLockSentinel = null;
  }
  wakelockHint.textContent = '防休眠已關閉';
}

function hitTest(x, y) {
  if (currentMode === 'IN_FALSUS') {
    const airR = rects.falsusAir;
    if (airR && y <= airR.bottom + 4) {
      const mid = airR.left + airR.width / 2;
      return { kind: 'air', index: x < mid ? 'W' : 'I' };
    }
    const laneR = rects.falsusLane;
    if (laneR) {
      const norm = Math.max(0, Math.min(0.9999, (x - laneR.left) / Math.max(1, laneR.width)));
      return { kind: 'lane', index: Math.floor(norm * 4) };
    }
    return null;
  }

  const airR = rects.chuniAir;
  if (airR && y <= airR.bottom + 4) {
    return { kind: 'air', index: 'SPACE' };
  }
  const sliderR = rects.chuniSlider;
  if (sliderR) {
    const norm = Math.max(0, Math.min(0.9999, (x - sliderR.left) / Math.max(1, sliderR.width)));
    return { kind: 'slider', index: Math.floor(norm * 9) };
  }
  return null;
}

function flashSliderTrail(idx) {
  const pad = sliderPads[idx];
  if (!pad) return;
  pad.classList.add('trail');
  if (sliderTrailTimers[idx]) clearTimeout(sliderTrailTimers[idx]);
  sliderTrailTimers[idx] = setTimeout(() => {
    pad.classList.remove('trail');
    sliderTrailTimers[idx] = null;
  }, 150);
}

function pressTarget(target, isSlide = false) {
  if (!target) return;
  if (target.kind === 'lane') {
    const idx = target.index;
    laneCounts[idx] += 1;
    if (laneCounts[idx] === 1) {
      lanePads[idx]?.classList.add('active');
      sendPacket(`${FALSUS_KEYS[idx]}:1`);
      haptic(8);
      playClickSfx('tap');
    }
    return;
  }

  if (target.kind === 'slider') {
    const idx = target.index;
    sliderCounts[idx] += 1;
    if (isSlide) {
      flashSliderTrail(idx);
      if (sliderCounts[idx] === 1) {
        sliderPads[idx]?.classList.add('active');
      }
      sendPacket(`S${idx}:2`);
      haptic(5);
      playClickSfx('tap');
    } else if (sliderCounts[idx] === 1) {
      sliderPads[idx]?.classList.add('active');
      sendPacket(`S${idx}:1`);
      haptic(6);
      playClickSfx('tap');
    }
    return;
  }

  if (target.kind === 'air') {
    const key = target.index;
    airCounts[key] = (airCounts[key] || 0) + 1;
    if (airCounts[key] === 1) {
      setAirVisual(key, true);
      sendPacket('A:1');
      haptic(14);
      playClickSfx('air');
    }
  }
}

function releaseTarget(target) {
  if (!target) return;
  if (target.kind === 'lane') {
    const idx = target.index;
    if (laneCounts[idx] > 0) {
      laneCounts[idx] -= 1;
      if (laneCounts[idx] === 0) {
        lanePads[idx]?.classList.remove('active');
        sendPacket(`${FALSUS_KEYS[idx]}:0`);
      }
    }
    return;
  }

  if (target.kind === 'slider') {
    const idx = target.index;
    if (sliderCounts[idx] > 0) {
      sliderCounts[idx] -= 1;
      if (sliderCounts[idx] === 0) {
        sliderPads[idx]?.classList.remove('active');
        sendPacket(`S${idx}:0`);
      }
    }
    return;
  }

  if (target.kind === 'air') {
    const key = target.index;
    if (airCounts[key] > 0) {
      airCounts[key] -= 1;
      if (airCounts[key] === 0) {
        setAirVisual(key, false);
      }
    }
  }
}

function setAirVisual(key, active) {
  if (key === 'SPACE') {
    chuniAirPad?.classList.toggle('active', active);
  } else {
    const el = falsusAirPads.find((p) => p.dataset.air === key);
    el?.classList.toggle('active', active);
  }
}

function releaseAllTouches() {
  activePointers.clear();
  laneCounts.fill(0);
  sliderCounts.fill(0);
  airCounts.W = 0;
  airCounts.I = 0;
  airCounts.SPACE = 0;
  lanePads.forEach((p) => p.classList.remove('active'));
  sliderPads.forEach((p) => p.classList.remove('active'));
  falsusAirPads.forEach((p) => p.classList.remove('active'));
  chuniAirPad?.classList.remove('active');
  sendPacket('R:0');
}

function handlePointerDown(id, x, y) {
  requestWakeLock();
  if (!rects.falsusLane && !rects.chuniSlider) updateRects();
  const target = hitTest(x, y);
  if (!target) return;
  activePointers.set(id, target);
  pressTarget(target, false);
}

function handlePointerMove(id, x, y) {
  const prev = activePointers.get(id);
  const next = hitTest(x, y);
  if (!prev && !next) return;
  if (prev && next && prev.kind === next.kind && prev.index === next.index) return;

  if (prev && next && prev.kind === 'slider' && next.kind === 'slider') {
    // Interpolate fast swipes across intermediate slider segments without latching them
    const step = next.index > prev.index ? 1 : -1;
    for (let i = prev.index + step; i !== next.index; i += step) {
      flashSliderTrail(i);
      sendPacket(`S${i}:3`);
    }
    activePointers.set(id, next);
    pressTarget(next, true);
    releaseTarget(prev);
    return;
  }

  releaseTarget(prev);
  if (next) {
    activePointers.set(id, next);
    pressTarget(next, false);
  } else {
    activePointers.delete(id);
  }
}

function handlePointerUp(id) {
  const prev = activePointers.get(id);
  if (!prev) return;
  activePointers.delete(id);
  releaseTarget(prev);
}

// Unified Pointer Events (zero-delay multi-touch, no click)
playfield.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  updateRects();
  handlePointerDown(e.pointerId, e.clientX, e.clientY);
}, { passive: false });

playfield.addEventListener('pointermove', (e) => {
  e.preventDefault();
  if (e.pointerType === 'mouse' && e.buttons === 0) return;
  if (!activePointers.has(e.pointerId)) return;
  handlePointerMove(e.pointerId, e.clientX, e.clientY);
}, { passive: false });

function onPointerEnd(e) {
  if (!activePointers.has(e.pointerId)) return;
  e.preventDefault();
  handlePointerUp(e.pointerId);
}
window.addEventListener('pointerup', onPointerEnd, { passive: false });
window.addEventListener('pointercancel', onPointerEnd, { passive: false });

function bindInstantBtn(el, handler) {
  if (!el) return;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handler(e);
  }, { passive: false });
}

// Top bar & drawer controls (pointerdown only, strictly no click)
bindInstantBtn(btnMode, () => {
  const nextMode = currentMode === 'IN_FALSUS' ? 'CHUNITHM' : 'IN_FALSUS';
  sendPacket(`C:mode:${nextMode}`);
  haptic(10);
});

bindInstantBtn(btnDiff, () => {
  sendPacket('C:diff');
  haptic(10);
});

bindInstantBtn(btnStart, () => {
  requestWakeLock();
  sendPacket(currentGameState === 'PLAYING' ? 'C:restart' : 'C:start');
  haptic(15);
});

bindInstantBtn(btnSettings, () => {
  settingsDrawer.classList.toggle('hidden');
  requestAnimationFrame(updateRects);
});

toggleVibrate.addEventListener('change', () => {
  vibrateEnabled = toggleVibrate.checked;
  if (vibrateEnabled) haptic(12);
});

toggleWakeLock.addEventListener('change', () => {
  wakeLockEnabled = toggleWakeLock.checked;
  requestWakeLock();
});

toggleSfx.addEventListener('change', () => {
  sfxEnabled = toggleSfx.checked;
  if (sfxEnabled) playClickSfx('tap');
});

bindInstantBtn(btnOffsetMinus, () => {
  sendPacket('C:off:-5');
});

bindInstantBtn(btnOffsetPlus, () => {
  sendPacket('C:off:5');
});

if (!document.documentElement.requestFullscreen) {
  btnFullscreen.style.display = 'none';
} else {
  bindInstantBtn(btnFullscreen, async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        btnFullscreen.textContent = '退出全螢幕';
      } else {
        await document.exitFullscreen();
        btnFullscreen.textContent = '全螢幕';
      }
      requestAnimationFrame(updateRects);
    } catch {
      // Ignore fullscreen denial
    }
  });
}

bindInstantBtn(roomJoinBtn, () => {
  connectToRoom(roomInput?.value || '');
});

roomInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    connectToRoom(roomInput.value);
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    releaseAllTouches();
  } else if (wakeLockEnabled) {
    requestWakeLock();
  }
});

window.addEventListener('blur', releaseAllTouches);
window.addEventListener('pagehide', releaseAllTouches);
window.addEventListener('resize', () => requestAnimationFrame(updateRects));
window.addEventListener('orientationchange', () => setTimeout(updateRects, 120));

updateRects();

const urlRoom = new URLSearchParams(window.location.search).get('room') || '';
if (urlRoom) {
  connectToRoom(urlRoom);
} else {
  roomPrompt?.classList.remove('hidden');
  updateConnectionUI('請輸入房間代碼');
}
