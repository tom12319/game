import { CONFIG } from '../config.js';

export class InputHandler {
  constructor(canvas, callbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.mode = 'IN_FALSUS';
    this.activeLanes = new Array(CONFIG.LANE_COUNT).fill(false);
    this.activeSliderKeys = new Array(9).fill(false);
    this.remoteLanes = new Array(CONFIG.LANE_COUNT).fill(false);
    this.remoteSliderKeys = new Array(9).fill(false);
    this.heldKeys = new Set();

    this.lastPointerY = null;
    this.lastAirTriggerTime = 0;
    this.pointerDown = false;
    this.lastPointerSlider = -1;

    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onMouseDown = this._onMouseDown.bind(this);
    this._onMouseMove = this._onMouseMove.bind(this);
    this._onMouseUp = this._onMouseUp.bind(this);
    this._onTouchStart = this._onTouchStart.bind(this);
    this._onTouchMove = this._onTouchMove.bind(this);
    this._onTouchEnd = this._onTouchEnd.bind(this);

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    canvas.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mouseup', this._onMouseUp);
    canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
    window.addEventListener('touchend', this._onTouchEnd);
    window.addEventListener('touchcancel', this._onTouchEnd);
  }

  setMode(mode) {
    this.mode = mode;
    this.resetState();
  }

  resetState() {
    this.activeLanes.fill(false);
    this.activeSliderKeys.fill(false);
    this.remoteLanes.fill(false);
    this.remoteSliderKeys.fill(false);
    this.heldKeys.clear();
    this.pointerDown = false;
    this.lastPointerSlider = -1;
  }

  setRemoteLane(laneIdx, pressed) {
    if (this.mode !== 'IN_FALSUS') return;
    if (laneIdx < 0 || laneIdx >= CONFIG.LANE_COUNT) return;
    const wasPressed = this.remoteLanes[laneIdx];
    this.remoteLanes[laneIdx] = Boolean(pressed);
    this._recomputeLanes();
    if (pressed && !wasPressed) {
      this.callbacks.onGroundInput?.(laneIdx, false);
    }
  }

  setRemoteSlider(sliderIdx, action) {
    if (this.mode !== 'CHUNITHM') return;
    if (sliderIdx < 0 || sliderIdx >= 9) return;
    const lanePos = (sliderIdx / 8) * (CONFIG.LANE_COUNT - 1);

    if (action === 'up') {
      this.remoteSliderKeys[sliderIdx] = false;
      this._recomputeLanes();
      return;
    }

    if (action === 'pass' || action === 'slide') {
      this.callbacks.onSliderInput?.(sliderIdx);
      this.callbacks.onGroundInput?.(lanePos, true);
      return;
    }

    const isEnter = action === 'enter';
    const wasPressed = this.remoteSliderKeys[sliderIdx];
    this.remoteSliderKeys[sliderIdx] = true;
    this._recomputeLanes();
    if (isEnter || !wasPressed) {
      this.callbacks.onSliderInput?.(sliderIdx);
      this.callbacks.onGroundInput?.(lanePos, isEnter);
    }
  }

  triggerRemoteAir() {
    this.callbacks.onAirInput?.();
  }

  clearRemoteInputs() {
    this.remoteLanes.fill(false);
    this.remoteSliderKeys.fill(false);
    this._recomputeLanes();
  }

  _recomputeLanes() {
    this.activeLanes.fill(false);
    if (this.mode === 'IN_FALSUS') {
      const keys = CONFIG.MODES.IN_FALSUS.groundKeys;
      for (let i = 0; i < keys.length; i++) {
        if (this.heldKeys.has(keys[i]) || this.remoteLanes[i]) this.activeLanes[i] = true;
      }
      if (this.pointerDown && this.lastPointerSlider >= 0 && this.lastPointerSlider < 4) {
        this.activeLanes[this.lastPointerSlider] = true;
      }
      return;
    }

    const sliderKeys = CONFIG.MODES.CHUNITHM.sliderKeys;
    for (let i = 0; i < sliderKeys.length; i++) {
      const pressed =
        this.heldKeys.has(sliderKeys[i]) ||
        this.remoteSliderKeys[i] ||
        (this.pointerDown && this.lastPointerSlider === i);
      this.activeSliderKeys[i] = pressed;
      if (pressed) {
        const lane = Math.min(CONFIG.LANE_COUNT - 1, Math.floor((i * CONFIG.LANE_COUNT) / sliderKeys.length));
        this.activeLanes[lane] = true;
      }
    }
  }

  _onKeyDown(e) {
    if (e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) this.callbacks.onReturnToMenu?.();
      return;
    }
    if (e.code === 'Space') e.preventDefault();
    if (e.code === 'Tab') {
      e.preventDefault();
      if (!e.repeat) this.callbacks.onToggleDifficulty?.();
      return;
    }
    if (e.code === 'ArrowLeft') {
      e.preventDefault();
      this.callbacks.onAdjustOffset?.(-CONFIG.AUDIO_OFFSET_STEP_MS);
      return;
    }
    if (e.code === 'ArrowRight') {
      e.preventDefault();
      this.callbacks.onAdjustOffset?.(CONFIG.AUDIO_OFFSET_STEP_MS);
      return;
    }
    if (e.repeat) return;

    if (e.code === 'KeyR') {
      this.callbacks.onRestart?.();
      return;
    }

    if (e.code === 'Enter' || e.code === 'Space') {
      if (this.callbacks.onMenuAction?.()) return;
    }

    this.heldKeys.add(e.code);

    if (this.mode === 'IN_FALSUS') {
      const laneIdx = CONFIG.MODES.IN_FALSUS.groundKeys.indexOf(e.code);
      if (laneIdx !== -1) {
        this._recomputeLanes();
        this.callbacks.onGroundInput?.(laneIdx, false);
        return;
      }
      if (CONFIG.MODES.IN_FALSUS.airKeys.includes(e.code)) {
        this.callbacks.onAirInput?.();
      }
      return;
    }

    const sliderIdx = CONFIG.MODES.CHUNITHM.sliderKeys.indexOf(e.code);
    if (sliderIdx !== -1) {
      this._recomputeLanes();
      const lanePos = (sliderIdx / 8) * (CONFIG.LANE_COUNT - 1);
      this.callbacks.onSliderInput?.(sliderIdx);
      this.callbacks.onGroundInput?.(lanePos, false);
      return;
    }
    if (CONFIG.MODES.CHUNITHM.airKeys.includes(e.code)) {
      this.callbacks.onAirInput?.();
    }
  }

  _onKeyUp(e) {
    this.heldKeys.delete(e.code);
    this._recomputeLanes();
  }

  _toCanvasCoords(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * CONFIG.CANVAS_WIDTH,
      y: ((clientY - rect.top) / rect.height) * CONFIG.CANVAS_HEIGHT,
    };
  }

  _coordToIndex(x) {
    const halfW = CONFIG.PERSPECTIVE.BOTTOM_WIDTH / 2;
    const left = CONFIG.CANVAS_WIDTH / 2 - halfW;
    const norm = Math.max(0, Math.min(0.999, (x - left) / CONFIG.PERSPECTIVE.BOTTOM_WIDTH));
    if (this.mode === 'CHUNITHM') {
      return Math.floor(norm * 9);
    }
    return Math.floor(norm * CONFIG.LANE_COUNT);
  }

  _checkAirVelocity(y) {
    if (this.lastPointerY !== null) {
      const dy = y - this.lastPointerY;
      const now = performance.now();
      if (dy <= CONFIG.AIR_Y_VELOCITY_THRESHOLD && now - this.lastAirTriggerTime > 120) {
        this.lastAirTriggerTime = now;
        this.callbacks.onAirInput?.();
      }
    }
    this.lastPointerY = y;
  }

  _onMouseDown(e) {
    if (this.callbacks.onMenuAction?.()) return;
    const { x, y } = this._toCanvasCoords(e.clientX, e.clientY);
    this.pointerDown = true;
    this.lastPointerY = y;
    const idx = this._coordToIndex(x);
    this.lastPointerSlider = idx;
    this._recomputeLanes();

    if (this.mode === 'CHUNITHM') {
      this.callbacks.onSliderInput?.(idx);
      this.callbacks.onGroundInput?.((idx / 8) * (CONFIG.LANE_COUNT - 1), false);
    } else {
      this.callbacks.onGroundInput?.(idx, false);
    }
  }

  _onMouseMove(e) {
    const { x, y } = this._toCanvasCoords(e.clientX, e.clientY);
    this._checkAirVelocity(y);
    if (!this.pointerDown || this.mode !== 'CHUNITHM') return;

    const idx = this._coordToIndex(x);
    if (idx !== this.lastPointerSlider) {
      this.lastPointerSlider = idx;
      this._recomputeLanes();
      this.callbacks.onSliderInput?.(idx);
      this.callbacks.onGroundInput?.((idx / 8) * (CONFIG.LANE_COUNT - 1), true);
    }
  }

  _onMouseUp() {
    this.pointerDown = false;
    this.lastPointerSlider = -1;
    this._recomputeLanes();
  }

  _onTouchStart(e) {
    e.preventDefault();
    if (this.callbacks.onMenuAction?.()) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const { x, y } = this._toCanvasCoords(touch.clientX, touch.clientY);
    this.pointerDown = true;
    this.lastPointerY = y;
    const idx = this._coordToIndex(x);
    this.lastPointerSlider = idx;
    this._recomputeLanes();
    if (this.mode === 'CHUNITHM') {
      this.callbacks.onSliderInput?.(idx);
      this.callbacks.onGroundInput?.((idx / 8) * (CONFIG.LANE_COUNT - 1), false);
    } else {
      this.callbacks.onGroundInput?.(idx, false);
    }
  }

  _onTouchMove(e) {
    e.preventDefault();
    const touch = e.changedTouches[0];
    if (!touch) return;
    const { x, y } = this._toCanvasCoords(touch.clientX, touch.clientY);
    this._checkAirVelocity(y);
    if (!this.pointerDown || this.mode !== 'CHUNITHM') return;

    const idx = this._coordToIndex(x);
    if (idx !== this.lastPointerSlider) {
      this.lastPointerSlider = idx;
      this._recomputeLanes();
      this.callbacks.onSliderInput?.(idx);
      this.callbacks.onGroundInput?.((idx / 8) * (CONFIG.LANE_COUNT - 1), true);
    }
  }

  _onTouchEnd() {
    this.pointerDown = false;
    this.lastPointerSlider = -1;
    this.lastPointerY = null;
    this._recomputeLanes();
  }
}
