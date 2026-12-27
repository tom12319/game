import { renderQrToCanvas } from '../utils/qrcode.js';

export class RemoteInput {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.ws = null;
    this.wsOpen = false;
    this.serverAvailable = false;
    this.connectedPhones = 0;
    this.reconnectTimer = null;
    this.reconnectDelay = 1200;
    this.urls = [];
    this.selectedUrl = '';
    this.lastState = null;

    this.remoteBtn = document.getElementById('remote-btn');
    this.panelEl = document.getElementById('remote-panel');
    this.closeBtn = document.getElementById('remote-close-btn');
    this.statusEl = document.getElementById('remote-status');
    this.qrCanvas = document.getElementById('remote-qr-canvas');
    this.qrWrap = document.getElementById('remote-qr-wrap');
    this.ipSelect = document.getElementById('remote-ip-select');
    this.ipRow = document.getElementById('remote-ip-row');
    this.urlText = document.getElementById('remote-url-text');
    this.copyBtn = document.getElementById('remote-copy-btn');
    this.offlineHint = document.getElementById('remote-offline-hint');

    this._bindUI();
    this._init();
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

    this.ipSelect?.addEventListener('change', () => {
      this.selectedUrl = this.ipSelect.value;
      this._renderSelectedUrl();
    });

    this.copyBtn?.addEventListener('click', async () => {
      if (!this.selectedUrl) return;
      try {
        await navigator.clipboard.writeText(this.selectedUrl);
        this.copyBtn.textContent = '已複製！';
      } catch {
        // Fallback selection copy
        const input = document.createElement('input');
        input.value = this.selectedUrl;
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
    this._refreshInfo(true);
  }

  hidePanel() {
    this.panelEl?.classList.add('hidden');
  }

  async _init() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      this.serverAvailable = false;
      this._updateUI();
      return;
    }
    const ok = await this._refreshInfo(false);
    if (ok) {
      this._connectWs();
    }
  }

  async _refreshInfo(shouldConnectIfNeeded) {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') {
      this.serverAvailable = false;
      this._updateUI();
      return false;
    }

    try {
      const res = await fetch('/api/info', { cache: 'no-store' });
      if (!res.ok) throw new Error('no api');
      const info = await res.json();
      if (!info || !Array.isArray(info.urls)) throw new Error('invalid api');

      this.serverAvailable = true;
      this.urls = info.urls;
      if (!this.wsOpen) {
        this.connectedPhones = info.connectedPhones || 0;
      }

      if (this.urls.length > 0) {
        const stillExists = this.urls.some((u) => u.url === this.selectedUrl);
        if (!stillExists) this.selectedUrl = this.urls[0].url;
      } else {
        this.selectedUrl = `${location.origin}/controller.html`;
      }

      this._populateIpSelect();
      this._renderSelectedUrl();
      this._updateUI();

      if (shouldConnectIfNeeded && !this.wsOpen && !this.ws) {
        this._connectWs();
      }
      return true;
    } catch {
      this.serverAvailable = false;
      this._updateUI();
      return false;
    }
  }

  _populateIpSelect() {
    if (!this.ipSelect || !this.ipRow) return;
    this.ipSelect.innerHTML = '';
    if (this.urls.length <= 1) {
      this.ipRow.classList.add('hidden');
      return;
    }
    this.ipRow.classList.remove('hidden');
    for (const item of this.urls) {
      const opt = document.createElement('option');
      opt.value = item.url;
      opt.textContent = `${item.ip} (${item.name})`;
      if (item.url === this.selectedUrl) opt.selected = true;
      this.ipSelect.appendChild(opt);
    }
  }

  _renderSelectedUrl() {
    if (this.urlText) {
      this.urlText.textContent = this.selectedUrl || '無法取得區網位址';
    }
    if (this.qrCanvas && this.selectedUrl) {
      try {
        renderQrToCanvas(this.qrCanvas, this.selectedUrl, {
          pixelSize: 210,
          margin: 4,
          darkColor: '#070b18',
          lightColor: '#ffffff',
        });
      } catch (err) {
        console.error('QR Code 產生失敗:', err);
      }
    }
  }

  _updateUI() {
    if (this.remoteBtn) {
      this.remoteBtn.classList.toggle('connected', this.connectedPhones > 0);
      this.remoteBtn.classList.toggle('offline', !this.serverAvailable);
      if (!this.serverAvailable) {
        this.remoteBtn.textContent = '📱 手機連線 (未啟動伺服器)';
      } else if (this.connectedPhones > 0) {
        this.remoteBtn.textContent = `📱 手機已連線 (${this.connectedPhones})`;
      } else {
        this.remoteBtn.textContent = '📱 手機連線';
      }
    }

    if (this.qrWrap && this.offlineHint) {
      this.qrWrap.classList.toggle('hidden', !this.serverAvailable);
      this.offlineHint.classList.toggle('hidden', this.serverAvailable);
    }

    if (this.statusEl) {
      this.statusEl.classList.remove('connected', 'waiting', 'offline');
      if (!this.serverAvailable) {
        this.statusEl.classList.add('offline');
        this.statusEl.textContent = '尚未透過內建伺服器啟動';
      } else if (this.connectedPhones > 0) {
        this.statusEl.classList.add('connected');
        this.statusEl.textContent = `已有 ${this.connectedPhones} 台手機連線`;
      } else if (this.wsOpen) {
        this.statusEl.classList.add('waiting');
        this.statusEl.textContent = '等待手機掃描 QR Code 連線...';
      } else {
        this.statusEl.classList.add('offline');
        this.statusEl.textContent = '正在連線至本地伺服器...';
      }
    }
  }

  _connectWs() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${location.host}/ws?role=game`;

    try {
      this.ws = new WebSocket(wsUrl);
    } catch {
      this._scheduleReconnect();
      return;
    }

    this.ws.addEventListener('open', () => {
      this.wsOpen = true;
      this.reconnectDelay = 1200;
      this._updateUI();
      if (this.lastState) this._sendRaw(this.lastState);
    });

    this.ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      this._handleMessage(msg);
    });

    this.ws.addEventListener('close', () => {
      this.ws = null;
      this.wsOpen = false;
      this.connectedPhones = 0;
      this.callbacks.onReleaseAll?.();
      this._updateUI();
      if (this.serverAvailable) {
        this._scheduleReconnect();
      }
    });

    this.ws.addEventListener('error', () => {
      // close handler handles retry
    });
  }

  _scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connectWs();
    }, this.reconnectDelay);
    this.reconnectDelay = Math.min(5000, Math.round(this.reconnectDelay * 1.4));
  }

  _handleMessage(msg) {
    switch (msg.type) {
      case 'clients':
        this.connectedPhones = msg.phones || 0;
        this._updateUI();
        if (this.connectedPhones > 0 && this.lastState) {
          this._sendRaw(this.lastState);
        }
        break;
      case 'lane':
        this.callbacks.onLane?.(msg.lane, Boolean(msg.down));
        break;
      case 'slider':
        this.callbacks.onSlider?.(msg.idx, msg.action || 'down');
        break;
      case 'air':
        this.callbacks.onAir?.(msg.key);
        break;
      case 'releaseAll':
        this.callbacks.onReleaseAll?.();
        break;
      case 'action':
        this.callbacks.onAction?.(msg);
        break;
      default:
        break;
    }
  }

  _sendRaw(obj) {
    if (this.ws && this.wsOpen && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  sendState(state) {
    const payload = {
      type: 'state',
      mode: state.mode,
      difficulty: state.difficulty,
      gameState: state.gameState,
      audioOffsetMs: state.audioOffsetMs,
    };
    this.lastState = payload;
    this._sendRaw(payload);
  }
}
