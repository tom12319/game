import { CONFIG } from '../config.js';
import { Note } from '../entities/Note.js';

export class BeatmapGenerator {
  static async decodeAudio(audioCtx, arrayBuffer) {
    return audioCtx.decodeAudioData(arrayBuffer);
  }

  static generateFromBuffer(audioBuffer, mode, difficulty) {
    const sampleRate = audioBuffer.sampleRate;
    const length = audioBuffer.length;
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

    const winSize = Math.max(1, Math.floor(sampleRate * 0.02)); // ~20ms window
    const winSec = winSize / sampleRate;
    const frameCount = Math.floor(length / winSize);

    const rms = new Float32Array(frameCount);
    const hfRms = new Float32Array(frameCount);

    for (let f = 0; f < frameCount; f++) {
      const start = f * winSize;
      let sumSq = 0;
      let hfSumSq = 0;
      let prev = 0;
      for (let i = 0; i < winSize; i++) {
        const idx = start + i;
        const s = ch1 ? (ch0[idx] + ch1[idx]) * 0.5 : ch0[idx];
        sumSq += s * s;
        const diff = s - prev;
        hfSumSq += diff * diff;
        prev = s;
      }
      rms[f] = Math.sqrt(sumSq / winSize);
      hfRms[f] = Math.sqrt(hfSumSq / winSize);
    }

    const halfWin = 12;
    const localAvg = new Float32Array(frameCount);
    const hfAvg = new Float32Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
      const lo = Math.max(0, f - halfWin);
      const hi = Math.min(frameCount - 1, f + halfWin);
      let s1 = 0;
      let s2 = 0;
      for (let k = lo; k <= hi; k++) {
        s1 += rms[k];
        s2 += hfRms[k];
      }
      const n = hi - lo + 1;
      localAvg[f] = s1 / n + 0.004;
      hfAvg[f] = s2 / n + 0.002;
    }

    const notes = [];
    const isHard = difficulty === 'HARD';
    const minIntervalSec = 0.15;
    let lastNoteTime = -1;
    let id = 1;
    let laneCursor = 0;

    const startFrame = Math.floor(0.4 / winSec);
    const endFrame = Math.max(startFrame, frameCount - Math.floor(0.4 / winSec));

    for (let f = startFrame; f < endFrame; f++) {
      const t = f * winSec;
      if (t - lastNoteTime < minIntervalSec) continue;

      const energy = rms[f];
      const avg = localAvg[f];
      const threshold = isHard ? avg * 1.28 : avg * 1.42;
      if (energy < threshold) continue;

      // Check sustained high-energy region (> 400ms)
      let sustainEnd = f;
      while (sustainEnd + 1 < endFrame && rms[sustainEnd + 1] > localAvg[sustainEnd + 1] * 1.18) {
        sustainEnd++;
      }
      const sustainDur = (sustainEnd - f) * winSec;

      const lane = laneCursor % CONFIG.LANE_COUNT;
      laneCursor++;

      if (sustainDur > 0.4) {
        const clampedDur = Math.min(2.4, sustainDur);
        const isSlide = mode === 'CHUNITHM';
        const endLane = isSlide ? (lane + (lane % 2 === 0 ? 2 : -1) + CONFIG.LANE_COUNT) % CONFIG.LANE_COUNT : lane;
        notes.push(
          new Note({
            id: id++,
            type: isSlide ? 'slide' : 'hold',
            lane,
            endLane,
            time: t,
            duration: clampedDur,
          })
        );
        lastNoteTime = t + clampedDur;
        f = sustainEnd + Math.floor(minIntervalSec / winSec);
        continue;
      }

      // Require local peak for discrete notes
      if (energy < rms[f - 1] || energy < rms[f + 1]) continue;

      const hfJump = hfRms[f] > hfAvg[f] * (isHard ? 1.6 : 1.78);
      if (hfJump) {
        notes.push(new Note({ id: id++, type: 'air', lane, time: t }));
        lastNoteTime = t;
        continue;
      }

      notes.push(new Note({ id: id++, type: 'tap', lane, time: t }));
      if (isHard && energy > avg * 1.78) {
        notes.push(new Note({ id: id++, type: 'tap', lane: (lane + 2) % CONFIG.LANE_COUNT, time: t }));
      }
      lastNoteTime = t;
    }

    return {
      notes,
      duration: audioBuffer.duration,
    };
  }
}
