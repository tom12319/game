const PEER_PREFIX = 'fc-rhythm-';
const ROOM_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const FALSUS_KEY_TO_LANE = { D: 0, F: 1, J: 2, K: 3 };
const SLIDER_ACTION_MAP = { '0': 'up', '1': 'down', '2': 'enter', '3': 'pass' };
const textDecoder = new TextDecoder();

function generateRoomId(length = 4) {
  let id = '';
  for (let i = 0; i < length; i++) {
    id += ROOM_CHARS[Math.floor(Math.random() * ROOM_CHARS.length)];
  }
  return id;
}

export class RemoteSync {
  constructor(inputHandler, callbacks = {}) {
    this.inputHandler = inputHandler;
    this.callbacks = callbacks;
    this.peer = null;
    this.peerReady = false;
    this.roomId = '';
    this.controllerUrl = '';
    this.connections = new Set();
    this.lastState = null;
    this.idRetries = 0;

    this.remoteBtn = document.getElementById('remote-btn');
    this.panelEl = document.getElementById('remote-panel');
    this.closeBtn = document.getElementById('remote-close-btn');
    this.statusEl = document.getElementById('remote-status');
    this.roomCodeEl = document.getElementById('remote-room-code');
    this.qrImg = document.getElementById('remote-qr-img');
    this.urlLink = document.getElementById('remote-url-link');
    this.copyBtn = document.getElementById('remote-copy-btn');

    this._bindUI();
    this._updateUI();
  }

  _bindUI() {
    this.remoteBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.remoteBtn.blur();
      this.togglePanel();
    });

    this.closeBtn?.addEventListener('click', () => this.hidePanel());

    this.panelEl?.addEventListener('click', (e) => {
      if (e.target === this.panelEl) this.hidePanel();
    });

    this.copyBtn?.addEventListener('click', async () => {
      if (!this.controllerUrl) return;
      try {
        await navigator.clipboard.writeText(this.controllerUrl);
        this.copyBtn.textContent = '已複製！';
      } catch {
        const input = document.createElement('input');
        input.value = this.controllerUrl;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        this.copyBtn.textContent = '已複製！';
      }
      setTimeout(() => {
        if (this.copyBtn) this.copyBtn.textContent = '複製網址';
      }, 1500);
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.panelEl && !this.panelEl.classList.contains('hidden')) {
        this.hidePanel();
      }
    });
  }

  togglePanel() {
    if (!this.panelEl) return;
    if (this.panelEl.classList.contains('hidden')) {
      this.showPanel();
    } else {
      this.hidePanel();
    }
  }

  showPanel() {
    if (!this.panelEl) return;
    this.panelEl.classList.remove('hidden');
    if (!this.peer) {
      this._initPeer();
    }
  }

  hidePanel() {
    this.panelEl?.classList.add('hidden');
  }

  _initPeer() {
    if (typeof window.Peer !== 'function') {
      this._setStatus('offline', 'PeerJS 載入失敗，請檢查網路連線');
      return;
    }

    this.roomId = generateRoomId(4);
    this._updateRoomLink();
    this._setStatus('waiting', '正在建立 WebRTC P2P 房間...');

    try {
      this.peer = new window.Peer(PEER_PREFIX + this.roomId, { debug: 0 });
    } catch {
      this._setStatus('offline', '無法初始化 WebRTC Peer');
      return;
    }

    this.peer.on('open', () => {
      this.peerReady = true;
      this.idRetries = 0;
      this._updateUI();
    });

    this.peer.on('connection', (conn) => {
      this._attachConnection(conn);
    });

    this.peer.on('error', (err) => {
      if (err?.type === 'unavailable-id' && this.idRetries < 5) {
        this.idRetries += 1;
        this.peer.destroy();
        this.peer = null;
        this._initPeer();
        return;
      }
      this._setStatus('offline', `連線錯誤: ${err?.type || 'unknown'}`);
    });

    this.peer.on('disconnected', () => {
      this.peerReady = false;
      this._updateUI();
      if (this.peer && !this.peer.destroyed) {
        try {
          this.peer.reconnect();
        } catch {
          // Ignore reconnect error
        }
      }
    });
  }

  _attachConnection(conn) {
    conn.on('open', () => {
      this.connections.add(conn);
      this._updateUI();
      if (this.lastState) {
        this._sendTo(conn, this.lastState);
      }
    });

    conn.on('data', (raw) => {
      const str = typeof raw === 'string'
        ? raw
        : raw instanceof ArrayBuffer
          ? textDecoder.decode(raw)
          : String(raw);
      this._handlePacket(conn, str);
    });

    const onDrop = () => {
      this.connections.delete(conn);
      if (this.connections.size === 0) {
        this.inputHandler?.clearRemoteInputs();
      }
      this._updateUI();
    };

    conn.on('close', onDrop);
    conn.on('error', onDrop);
  }

  _handlePacket(conn, pkt) {
    if (!pkt) return;
    const colon = pkt.indexOf(':');
    if (colon === -1) return;

    const head = pkt.slice(0, colon);
    const val = pkt.slice(colon + 1);

    // 4-lane In Falsus: "D:1" / "D:0" / "F:1" / "J:1" / "K:1"
    if (head.length === 1) {
      const lane = FALSUS_KEY_TO_LANE[head];
      if (lane !== undefined) {
        this.inputHandler?.setRemoteLane(lane, val === '1');
        return;
      }
      if (head === 'A') {
        if (val === '1') this.inputHandler?.triggerRemoteAir();
        return;
      }
      if (head === 'R') {
        this.inputHandler?.clearRemoteInputs();
        return;
      }
      if (head === 'P') {
        this._sendTo(conn, `Q:${val}`);
        return;
      }
      if (head === 'C') {
        this._handleCommand(val);
        return;
      }
    }

    // 9-key CHUNITHM slider: "S0:1" .. "S8:3"
    if (head[0] === 'S' && head.length === 2) {
      const idx = head.charCodeAt(1) - 48;
      if (idx >= 0 && idx < 9) {
        this.inputHandler?.setRemoteSlider(idx, SLIDER_ACTION_MAP[val] || 'down');
      }
    }
  }

  _handleCommand(cmd) {
    if (cmd === 'start' || cmd === 'restart' || cmd === 'toggleDifficulty') {
      this.callbacks.onAction?.({ action: cmd });
      return;
    }
    if (cmd === 'diff') {
      this.callbacks.onAction?.({ action: 'toggleDifficulty' });
      return;
    }
    if (cmd.startsWith('mode:')) {
      this.callbacks.onAction?.({ action: 'setMode', mode: cmd.slice(5) });
      return;
    }
    if (cmd.startsWith('off:')) {
      const delta = Number(cmd.slice(4));
      if (!Number.isNaN(delta)) {
        this.callbacks.onAction?.({ action: 'offset', delta });
      }
    }
  }

  _updateRoomLink() {
    this.controllerUrl = new URL(`./controller.html?room=${this.roomId}`, window.location.href).href;
    if (this.roomCodeEl) {
      this.roomCodeEl.textContent = `房間代碼：${this.roomId}`;
    }
    if (this.urlLink) {
      this.urlLink.textContent = this.controllerUrl;
      this.urlLink.href = this.controllerUrl;
    }
    if (this.qrImg) {
      this.qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(this.controllerUrl)}`;
    }
  }

  _setStatus(cls, text) {
    if (!this.statusEl) return;
    this.statusEl.classList.remove('connected', 'waiting', 'offline');
    this.statusEl.classList.add(cls);
    this.statusEl.textContent = text;
  }

  _updateUI() {
    const count = this.connections.size;
    if (this.remoteBtn) {
      this.remoteBtn.classList.toggle('connected', count > 0);
      this.remoteBtn.textContent = count > 0
        ? `📱 手機已連線 (${count})`
        : '📱 連接手機';
    }

    if (!this.peer) {
      this._setStatus('waiting', '點擊「連接手機」以建立房間...');
    } else if (count > 0) {
      this._setStatus('connected', `已透過 WebRTC UDP 連線 ${count} 台手機`);
    } else if (this.peerReady) {
      this._setStatus('waiting', `房間 ${this.roomId} 待命中，等待手機掃碼連線...`);
    }
  }

  _sendTo(conn, str) {
    if (conn && conn.open) {
      try {
        conn.send(str);
      } catch {
        // Ignore send failure
      }
    }
  }

  sendState(state) {
    const payload = `M:${state.mode}|${state.difficulty}|${state.gameState}|${state.audioOffsetMs}`;
    this.lastState = payload;
    for (const conn of this.connections) {
      this._sendTo(conn, payload);
    }
  }
}
