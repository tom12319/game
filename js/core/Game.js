import { CONFIG } from '../config.js';
import { InputHandler } from './InputHandler.js';
import { RemoteSync } from '../systems/RemoteSync.js';
import { Note } from '../entities/Note.js';
import { LaneManager } from '../entities/LaneManager.js';
import { Physics } from '../systems/Physics.js';
import { ParticleSystem } from '../systems/ParticleSystem.js';
import { BeatmapGenerator } from '../systems/BeatmapGenerator.js';
import { HUD } from '../ui/HUD.js';

export class Game {
  constructor(canvas, modeButtons) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.topControlsEl = document.getElementById('top-controls');
    this.difficultyBtn = document.getElementById('difficulty-btn');
    this.trackNameEl = document.getElementById('track-name');
    this.sourceTabs = Array.from(document.querySelectorAll('.source-tab'));
    this.audioUploadBtn = document.getElementById('audio-upload-btn');
    this.officialSelectEl = document.getElementById('official-song-select');
    this.officialEmptyEl = document.getElementById('official-empty-hint');
    this.modeButtons = modeButtons;

    this.mode = 'IN_FALSUS';
    this.difficulty = 'NORMAL';
    this.songSource = CONFIG.SONG_SOURCES.BUILTIN;
    this.audioOffsetMs = CONFIG.AUDIO_OFFSET_MS;
    this.state = 'MENU'; // 'MENU' | 'PLAYING' | 'RESULT'

    this.customAudioBuffer = null;
    this.customTrackName = '內建合成示範曲';
    this.officialPlaylist = [];
    this.officialLoaded = false;
    this.officialAudioBuffer = null;
    this.officialChart = null;
    this.officialBpm = CONFIG.BPM;
    this.officialTrackName = '';
    this.activeBpm = CONFIG.BPM;
    this.activeUsesBuffer = false;
    this.activeSourceNode = null;
    this.synthGain = null;

    this.laneManager = new LaneManager();
    this.particles = new ParticleSystem();
    this.hud = new HUD();
    this.input = new InputHandler(canvas, {
      onGroundInput: (lane, isSlide) => this._handleGroundInput(lane, isSlide),
      onSliderInput: (idx) => this.laneManager.triggerSlider(idx),
      onAirInput: () => this._handleAirInput(),
      onMenuAction: () => this._handleMenuAction(),
      onReturnToMenu: () => this.returnToMenu(),
      onRestart: () => this.startGame(),
      onToggleDifficulty: () => this.toggleDifficulty(),
      onAdjustOffset: (delta) => this.adjustAudioOffset(delta),
    });
    this.remoteInput = new RemoteSync(this.input, {
      onAction: (msg) => this._handleRemoteAction(msg),
    });

    this.audioCtx = null;
    this.songStartTime = 0;
    this.rawSongTime = 0;
    this.songTime = 0;
    this.songDuration = 36;
    this.nextBeatIndex = 0;

    this.notes = [];
    this.totalWeight = 1;
    this.earnedWeight = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.stats = this._emptyStats();
    this.beatPulse = 0;

    this._bindModeButtons();
    this._syncRemoteState();
  }

  _syncRemoteState() {
    this.remoteInput?.sendState({
      mode: this.mode,
      difficulty: this.difficulty,
      gameState: this.state,
      audioOffsetMs: this.audioOffsetMs,
    });
  }

  _handleRemoteAction(msg) {
    switch (msg.action) {
      case 'start':
        this.remoteInput?.hidePanel();
        this._handleMenuAction();
        break;
      case 'restart':
        this.remoteInput?.hidePanel();
        this.startGame();
        break;
      case 'toggleDifficulty':
        this.toggleDifficulty();
        break;
      case 'setMode':
        if (this.state !== 'PLAYING' && msg.mode) {
          this.setMode(msg.mode);
        }
        break;
      case 'offset':
        if (typeof msg.delta === 'number') {
          this.adjustAudioOffset(msg.delta);
        }
        break;
      default:
        break;
    }
  }

  _emptyStats() {
    return { PERFECT: 0, GREAT: 0, GOOD: 0, MISS: 0 };
  }

  _bindModeButtons() {
    this.modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.blur();
        if (this.state === 'PLAYING') return;
        this.setMode(btn.dataset.mode);
      });
    });
    this.difficultyBtn?.addEventListener('click', () => {
      this.difficultyBtn.blur();
      if (this.state === 'PLAYING') return;
      this.toggleDifficulty();
    });
  }

  toggleDifficulty() {
    if (this.state === 'PLAYING') return;
    const idx = CONFIG.DIFFICULTIES.indexOf(this.difficulty);
    this.difficulty = CONFIG.DIFFICULTIES[(idx + 1) % CONFIG.DIFFICULTIES.length];
    if (this.difficultyBtn) {
      this.difficultyBtn.textContent = `難度：${this.difficulty}`;
      this.difficultyBtn.classList.toggle('hard', this.difficulty === 'HARD');
    }
    this._syncRemoteState();
  }

  adjustAudioOffset(deltaMs) {
    if (this.state !== 'MENU') return;
    this.audioOffsetMs = Math.max(-150, Math.min(150, this.audioOffsetMs + deltaMs));
    this._syncRemoteState();
  }

  setMode(mode) {
    if (!CONFIG.MODES[mode]) return;
    this.mode = mode;
    this.input.setMode(mode);
    this.modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    this._syncRemoteState();
  }

  _initAudio() {
    if (!this.audioCtx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioCtor) this.audioCtx = new AudioCtor();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
  }

  async loadAudioFile(file) {
    if (!file) return;
    this._initAudio();
    try {
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await BeatmapGenerator.decodeAudio(this.audioCtx, arrayBuffer);
      this.customAudioBuffer = decoded;
      this.customTrackName = file.name;
      this.setSongSource(CONFIG.SONG_SOURCES.CUSTOM);
      if (this.trackNameEl) {
        this.trackNameEl.textContent = file.name;
      }
    } catch (err) {
      console.error('音檔解碼失敗:', err);
      if (this.trackNameEl) {
        this.trackNameEl.textContent = '音檔解碼失敗，請換檔重試';
      }
    }
  }

  _stopCustomAudio() {
    if (this.activeSourceNode) {
      try {
        this.activeSourceNode.stop();
        this.activeSourceNode.disconnect();
      } catch {
        // Ignore if already stopped
      }
      this.activeSourceNode = null;
    }
    if (this.synthGain) {
      try {
        this.synthGain.disconnect();
      } catch {
        // Ignore if already disconnected
      }
      this.synthGain = null;
    }
  }

  returnToMenu() {
    if (this.state !== 'PLAYING' && this.state !== 'RESULT') return;
    this._stopCustomAudio();
    this.notes = [];
    this.particles = new ParticleSystem();
    this.earnedWeight = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.stats = this._emptyStats();
    this.input.resetState();
    this.state = 'MENU';
    this.topControlsEl?.classList.remove('hidden');
    this._syncRemoteState();
  }

  async setSongSource(source) {
    if (!Object.values(CONFIG.SONG_SOURCES).includes(source)) return;
    if (this.state === 'PLAYING') return;
    this.songSource = source;

    this.sourceTabs.forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.source === source);
    });

    const isCustom = source === CONFIG.SONG_SOURCES.CUSTOM;
    const isOfficial = source === CONFIG.SONG_SOURCES.OFFICIAL;

    this.audioUploadBtn?.classList.toggle('hidden', !isCustom);
    this.officialSelectEl?.classList.add('hidden');
    this.officialEmptyEl?.classList.add('hidden');
    this.trackNameEl?.classList.remove('hidden');

    if (source === CONFIG.SONG_SOURCES.BUILTIN) {
      if (this.trackNameEl) this.trackNameEl.textContent = '內建合成示範曲';
      return;
    }

    if (isCustom) {
      if (this.trackNameEl) {
        this.trackNameEl.textContent = this.customAudioBuffer ? this.customTrackName : '請選擇 MP3 / WAV 音檔';
      }
      return;
    }

    if (isOfficial) {
      await this._loadOfficialIndex();
    }
  }

  async _loadOfficialIndex() {
    let indexError = '';
    if (!this.officialLoaded) {
      const indexPath = './assets/charts/index.json';
      const fullIndexUrl = new URL(indexPath, window.location.href).href;
      try {
        const res = await fetch(indexPath, { cache: 'no-store' });
        if (!res.ok) {
          throw new Error(`無法讀取 index.json (${res.status})`);
        }
        let list;
        try {
          list = await res.json();
        } catch {
          throw new Error('index.json 格式錯誤');
        }
        if (!Array.isArray(list)) {
          throw new Error('index.json 格式錯誤（應為陣列）');
        }
        this.officialPlaylist = list;
        this.officialLoaded = true;
      } catch (err) {
        indexError = err?.message || '無法讀取 index.json';
        console.error(`官方歌單載入失敗 [${fullIndexUrl}]:`, err);
        this.officialPlaylist = [];
      }
    }

    if (this.songSource !== CONFIG.SONG_SOURCES.OFFICIAL) return;

    if (indexError) {
      this.officialSelectEl?.classList.add('hidden');
      this.officialEmptyEl?.classList.add('hidden');
      this.trackNameEl?.classList.remove('hidden');
      if (this.trackNameEl) this.trackNameEl.textContent = indexError;
      return;
    }

    if (this.officialPlaylist.length === 0) {
      this.officialSelectEl?.classList.add('hidden');
      this.trackNameEl?.classList.add('hidden');
      this.officialEmptyEl?.classList.remove('hidden');
      return;
    }

    this.officialEmptyEl?.classList.add('hidden');
    this.trackNameEl?.classList.remove('hidden');
    if (this.officialSelectEl) {
      this.officialSelectEl.innerHTML = '';
      for (const song of this.officialPlaylist) {
        const opt = document.createElement('option');
        opt.value = song.id;
        opt.textContent = song.artist ? `${song.title} - ${song.artist}` : song.title;
        this.officialSelectEl.appendChild(opt);
      }
      this.officialSelectEl.classList.remove('hidden');
      await this.selectOfficialSong(this.officialSelectEl.value);
    }
  }

  async selectOfficialSong(songId) {
    const song = this.officialPlaylist.find((s) => String(s.id) === String(songId));
    if (!song) return;
    this._initAudio();

    const audioPath = song.audio.startsWith('./')
      ? song.audio
      : `./assets/audio/${song.audio.includes('.') ? song.audio : `${song.audio}.mp3`}`;
    const chartPath = song.chart.startsWith('./')
      ? song.chart
      : `./assets/charts/${song.chart.includes('.') ? song.chart : `${song.chart}.json`}`;

    const fullAudioUrl = new URL(audioPath, window.location.href).href;
    const fullChartUrl = new URL(chartPath, window.location.href).href;

    if (this.trackNameEl) {
      this.trackNameEl.textContent = `載入中：${song.title}...`;
    }

    try {
      const [audioRes, chartRes] = await Promise.all([
        fetch(audioPath),
        fetch(chartPath),
      ]);

      if (!chartRes.ok) {
        console.error(`譜面讀取失敗 [${fullChartUrl}]: HTTP ${chartRes.status}`);
        throw new Error(`無法讀取譜面 (${chartRes.status})`);
      }
      if (!audioRes.ok) {
        console.error(`音檔讀取失敗 [${fullAudioUrl}]: HTTP ${audioRes.status}`);
        throw new Error(`無法讀取音檔 (${audioRes.status})`);
      }

      let chartJson;
      try {
        chartJson = await chartRes.json();
      } catch (err) {
        console.error(`譜面 JSON 解析失敗 [${fullChartUrl}]:`, err);
        throw new Error('譜面 JSON 格式錯誤');
      }

      const rawNotes = Array.isArray(chartJson) ? chartJson : (Array.isArray(chartJson?.notes) ? chartJson.notes : null);
      if (!rawNotes) {
        console.error(`譜面結構無效 [${fullChartUrl}]`);
        throw new Error('譜面 JSON 格式錯誤');
      }

      let decoded;
      try {
        const arrayBuffer = await audioRes.arrayBuffer();
        decoded = await BeatmapGenerator.decodeAudio(this.audioCtx, arrayBuffer);
      } catch (err) {
        console.error(`音檔解碼失敗 [${fullAudioUrl}]:`, err);
        throw new Error('音檔解碼失敗');
      }

      this.officialAudioBuffer = decoded;
      this.officialChart = rawNotes;
      this.officialBpm = Number(song.bpm) || CONFIG.BPM;
      this.officialTrackName = song.title;

      if (this.trackNameEl) {
        this.trackNameEl.textContent = `${song.title} (${this.officialBpm} BPM)`;
      }
    } catch (err) {
      console.error(`官方樂曲載入失敗 [audio: ${fullAudioUrl}, chart: ${fullChartUrl}]:`, err);
      this.officialAudioBuffer = null;
      this.officialChart = null;
      if (this.trackNameEl) {
        this.trackNameEl.textContent = err?.message || '官方樂曲載入失敗';
      }
    }
  }

  startGame() {
    this._initAudio();
    this._stopCustomAudio();
    this.state = 'PLAYING';
    this.topControlsEl?.classList.add('hidden');
    this.remoteInput?.hidePanel();
    this.input.resetState();
    this._syncRemoteState();

    let activeBuffer = null;
    this.activeBpm = CONFIG.BPM;

    if (this.songSource === CONFIG.SONG_SOURCES.OFFICIAL && this.officialAudioBuffer && this.officialChart) {
      activeBuffer = this.officialAudioBuffer;
      this.activeBpm = this.officialBpm;
      this.notes = this.officialChart.map((n, idx) => new Note({
        id: n.id ?? idx + 1,
        type: n.type || 'tap',
        lane: n.lane ?? 0,
        endLane: n.endLane ?? n.lane ?? 0,
        time: Number(n.time) || 0,
        duration: Number(n.duration) || 0,
      }));
      this.songDuration = activeBuffer.duration;
    } else if (this.songSource === CONFIG.SONG_SOURCES.CUSTOM && this.customAudioBuffer) {
      activeBuffer = this.customAudioBuffer;
      const generated = BeatmapGenerator.generateFromBuffer(activeBuffer, this.mode, this.difficulty);
      this.notes = generated.notes;
      this.songDuration = generated.duration;
    } else {
      this.notes = this._generateDemoChart(this.mode, this.difficulty);
    }

    this.activeUsesBuffer = Boolean(activeBuffer);
    if (!this.activeUsesBuffer && this.audioCtx) {
      this.synthGain = this.audioCtx.createGain();
      this.synthGain.gain.value = 1;
      this.synthGain.connect(this.audioCtx.destination);
    }

    this.totalWeight = this._computeTotalWeight(this.notes);
    this.earnedWeight = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.stats = this._emptyStats();
    this.particles = new ParticleSystem();

    const now = this.audioCtx ? this.audioCtx.currentTime : performance.now() / 1000;
    this.songStartTime = now + 1.5;
    this.rawSongTime = -1.5;
    this.songTime = -1.5 - this.audioOffsetMs / 1000;
    this.nextBeatIndex = 0;

    if (activeBuffer && this.audioCtx) {
      const source = this.audioCtx.createBufferSource();
      source.buffer = activeBuffer;
      source.connect(this.audioCtx.destination);
      source.start(this.songStartTime);
      this.activeSourceNode = source;
    }
  }

  _computeTotalWeight(notes) {
    let total = 0;
    for (const n of notes) {
      total += 1;
      if (n.type === 'hold' || n.type === 'slide') {
        const interval = n.type === 'slide' ? CONFIG.SLIDE_TICK_INTERVAL : CONFIG.HOLD_TICK_INTERVAL;
        const ticks = Math.max(0, Math.floor((n.duration - 0.03) / interval));
        total += ticks + 1;
      }
    }
    return Math.max(1, total);
  }

  _generateDemoChart(mode, difficulty) {
    const beat = 60 / CONFIG.BPM;
    const notes = [];
    let id = 1;
    const isHard = difficulty === 'HARD';
    const add = (type, lane, beatIdx, durationBeats = 0, endLane = lane) => {
      notes.push(
        new Note({
          id: id++,
          type,
          lane,
          endLane,
          time: beatIdx * beat,
          duration: durationBeats * beat,
        })
      );
    };
    const addChord = (l1, l2, beatIdx) => {
      add('tap', l1, beatIdx);
      add('tap', l2, beatIdx);
    };

    // Section 1: Groove intro (beats 4..19)
    for (let b = 4; b < 20; b++) {
      const lane = [0, 1, 2, 3, 2, 1, 0, 3][b % 8];
      if (isHard && b % 4 === 0) {
        addChord(lane, (lane + 2) % 4, b);
      } else {
        add('tap', lane, b);
      }
      if (isHard) {
        add('tap', (lane + 1) % 4, b + 0.5);
      }
      if (b % 4 === 3) add('air', lane, b + 0.5);
    }

    // Section 2: Holds & Air-Slides (beats 20..43)
    add('hold', 0, 20, 2);
    add('tap', 3, 21);
    add('air', 2, 22.5);
    add('hold', 3, 24, 2);
    if (isHard) add('tap', 0, 24.5);
    add('tap', 1, 25);
    add('air', 1, 26.5);

    if (mode === 'CHUNITHM') {
      add('slide', 0, 28, 3, 3);
      if (isHard) {
        add('air', 1, 29.5);
        add('air', 3, 31.5);
        add('slide', 3, 32, 3, 0);
        add('air', 2, 33.5);
        add('air', 0, 35.5);
        add('slide', 1, 36, 2, 3);
        add('air', 3, 38);
        add('slide', 3, 39, 2, 0);
        addChord(0, 3, 41.5);
        add('air', 1, 42);
      } else {
        add('air', 3, 31.5);
        add('slide', 3, 32, 3, 0);
        add('air', 0, 35.5);
        add('slide', 1, 36, 2, 2);
        add('slide', 2, 39, 2, 0);
        add('air', 1, 42);
      }
    } else {
      const step = isHard ? 0.25 : 0.5;
      for (let b = 28; b < 42; b += step) {
        const l = Math.floor((b * 4) % 4);
        if (b % 4 === 3.5) add('air', l, b);
        else if (isHard && b % 2 === 0) addChord(l, (l + 2) % 4, b);
        else add('tap', l, b);
      }
    }

    // Section 3: Climax stream & Air finale (beats 44..72)
    for (let b = 44; b < 72; b++) {
      const l1 = (b * 3) % 4;
      if (isHard && b % 4 === 0) {
        addChord(l1, (l1 + 3) % 4, b);
      } else {
        add('tap', l1, b);
      }
      if (b % 2 === 0 || isHard) add('tap', (l1 + 2) % 4, b + 0.5);
      if (isHard && b % 2 === 1) {
        add('tap', (l1 + 1) % 4, b + 0.25);
        add('tap', (l1 + 3) % 4, b + 0.75);
      }
      if (b % 4 === 2) add('air', (l1 + 1) % 4, b + 0.5);
    }
    add('hold', 1, 72, 3);
    add('hold', 2, 72, 3);
    add('air', 1, 76);

    this.songDuration = 78 * beat;
    return notes;
  }

  _handleMenuAction() {
    if (this.state === 'MENU' || this.state === 'RESULT') {
      this.startGame();
      return true;
    }
    return false;
  }

  _handleGroundInput(lane, isSlideEvent) {
    if (this.state !== 'PLAYING') return;
    this.laneManager.triggerLane(Math.round(lane));
    const res = Physics.judgeGroundInput(this.notes, lane, this.songTime, this.mode, isSlideEvent);
    if (!res) return;

    this._registerJudgement(res.judgement, res.note.lane, false);
    this._playHitSfx(res.note.type === 'slide' ? 'slide' : 'tap');
  }

  _handleAirInput() {
    if (this.state !== 'PLAYING') return;
    this.laneManager.triggerAir();
    const res = Physics.judgeAirInput(this.notes, this.songTime);
    if (!res) return;

    this._registerJudgement(res.judgement, res.note.lane, true);
    this._playHitSfx('air');
  }

  _registerJudgement(judgement, lane, isAir) {
    this.stats[judgement] += 1;
    this.earnedWeight += CONFIG.JUDGE_WEIGHTS[judgement];

    if (judgement === 'MISS') {
      this.combo = 0;
    } else {
      this.combo += 1;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      this.hud.bumpCombo();
    }

    this.particles.emitHit(lane, judgement, isAir);
  }

  _scheduleMusic() {
    if (!this.audioCtx || this.activeUsesBuffer || !this.synthGain) return;
    const beatDur = 60 / CONFIG.BPM;
    const lookahead = 0.14;
    const scale = [220, 261.63, 293.66, 329.63, 392.0, 440, 523.25, 587.33];

    while (this.nextBeatIndex * beatDur <= this.rawSongTime + lookahead && this.nextBeatIndex * beatDur < this.songDuration) {
      const targetSongTime = this.nextBeatIndex * beatDur;
      const playAt = this.songStartTime + targetSongTime;
      if (playAt >= this.audioCtx.currentTime - 0.02) {
        const safeAt = Math.max(this.audioCtx.currentTime, playAt);
        // Kick
        this._synthKick(safeAt);
        // Bass / Arp
        const freq = scale[(this.nextBeatIndex * 3) % scale.length];
        this._synthNote(safeAt, freq * 0.5, 0.16, 'sawtooth', 0.045);
        this._synthNote(safeAt + beatDur * 0.5, freq, 0.11, 'triangle', 0.035);
      }
      this.nextBeatIndex++;
    }
  }

  _synthKick(at) {
    const osc = this.audioCtx.createOscillator();
    const gain = this.audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, at);
    osc.frequency.exponentialRampToValueAtTime(42, at + 0.11);
    gain.gain.setValueAtTime(0.16, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.12);
    osc.connect(gain).connect(this.synthGain || this.audioCtx.destination);
    osc.start(at);
    osc.stop(at + 0.13);
  }

  _synthNote(at, freq, dur, type, vol) {
    const osc = this.audioCtx.createOscillator();
    const gain = this.audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    gain.gain.setValueAtTime(vol, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
    osc.connect(gain).connect(this.synthGain || this.audioCtx.destination);
    osc.start(at);
    osc.stop(at + dur + 0.01);
  }

  _playHitSfx(kind) {
    if (!this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    const osc = this.audioCtx.createOscillator();
    const gain = this.audioCtx.createGain();

    if (kind === 'air') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.12);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain).connect(this.synthGain || this.audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
      return;
    }

    if (kind === 'slide') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.05);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(gain).connect(this.synthGain || this.audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.07);
      return;
    }

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.045);
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(gain).connect(this.synthGain || this.audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  update(dt) {
    this.laneManager.update(dt);
    this.particles.update(dt);
    this.hud.update(dt);

    if (this.state !== 'PLAYING') {
      this.beatPulse = 0.25 + 0.15 * Math.sin(performance.now() * 0.004);
      return;
    }

    const now = this.audioCtx ? this.audioCtx.currentTime : performance.now() / 1000;
    this.rawSongTime = now - this.songStartTime;
    this.songTime = this.rawSongTime - this.audioOffsetMs / 1000;

    const beatPhase = ((this.rawSongTime * (this.activeBpm || CONFIG.BPM)) / 60) % 1;
    this.beatPulse = Math.max(0, 1 - (beatPhase < 0 ? beatPhase + 1 : beatPhase) * 2.2);

    this._scheduleMusic();

    for (const note of this.notes) {
      note.update(dt, { songTime: this.songTime, approachTime: CONFIG.APPROACH_TIME });
    }

    const events = Physics.updateContinuousNotes(this.notes, this.songTime, this.input.activeLanes, this.mode);
    for (const ev of events) {
      this._registerJudgement(ev.judgement, ev.lane ?? ev.note.lane, ev.note.type === 'air');
      if (ev.kind === 'tick' && ev.note.type === 'slide') {
        this._playHitSfx('slide');
      }
    }

    if (this.rawSongTime >= this.songDuration + 0.4) {
      this._stopCustomAudio();
      this.state = 'RESULT';
      this.topControlsEl?.classList.remove('hidden');
      this._syncRemoteState();
    }
  }

  render() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);

    // Dynamic beat-synced background
    const bgGrad = ctx.createRadialGradient(
      CONFIG.CANVAS_WIDTH / 2,
      CONFIG.PERSPECTIVE.TOP_Y + 40,
      30,
      CONFIG.CANVAS_WIDTH / 2,
      CONFIG.CANVAS_HEIGHT / 2,
      580
    );
    const pulseAlpha = (0.14 + this.beatPulse * 0.18).toFixed(3);
    bgGrad.addColorStop(0, `rgba(40, 145, 255, ${pulseAlpha})`);
    bgGrad.addColorStop(0.55, 'rgba(16, 22, 48, 0.96)');
    bgGrad.addColorStop(1, '#050710');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);

    this.laneManager.render(ctx, {
      mode: this.mode,
      activeLanes: this.input.activeLanes,
      activeSliderKeys: this.input.activeSliderKeys,
      beatPulse: this.beatPulse,
    });

    if (this.state === 'PLAYING') {
      for (const note of this.notes) {
        note.render(ctx, { songTime: this.songTime, beatPulse: this.beatPulse });
      }
      this.particles.render(ctx);
      this.hud.renderPlaying(ctx, {
        score: (this.earnedWeight / this.totalWeight) * 1000000,
        combo: this.combo,
        stats: this.stats,
        mode: this.mode,
        difficulty: this.difficulty,
        progress: this.rawSongTime / this.songDuration,
      });
    } else if (this.state === 'MENU') {
      this.hud.renderMenu(ctx, this.mode, this.difficulty, this.audioOffsetMs);
    } else if (this.state === 'RESULT') {
      this.hud.renderResult(ctx, {
        score: (this.earnedWeight / this.totalWeight) * 1000000,
        maxCombo: this.maxCombo,
        stats: this.stats,
        mode: this.mode,
        difficulty: this.difficulty,
      });
    }
  }
}
