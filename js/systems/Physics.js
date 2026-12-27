import { CONFIG } from '../config.js';

export class Physics {
  static evaluateTiming(deltaSec) {
    const absMs = Math.abs(deltaSec) * 1000;
    if (absMs <= CONFIG.JUDGE_MS.PERFECT) return 'PERFECT';
    if (absMs <= CONFIG.JUDGE_MS.GREAT) return 'GREAT';
    if (absMs <= CONFIG.JUDGE_MS.GOOD) return 'GOOD';
    return null;
  }

  static checkLaneMatch(noteLane, inputLane, noteType, mode) {
    if (noteType === 'air') return true;
    if (mode === 'CHUNITHM') {
      return Math.abs(noteLane - inputLane) <= 0.75;
    }
    return Math.round(noteLane) === Math.round(inputLane);
  }

  static judgeGroundInput(notes, lane, songTime, mode, isSlideEvent = false) {
    let bestNote = null;
    let bestAbs = Infinity;

    for (const note of notes) {
      if (note.completed || note.missed || note.judged || note.type === 'air') continue;
      if (isSlideEvent && note.type === 'tap') continue;
      if (!this.checkLaneMatch(note.lane, lane, note.type, mode)) continue;

      const delta = songTime - note.time;
      const absMs = Math.abs(delta) * 1000;
      if (absMs <= CONFIG.JUDGE_MS.GOOD && absMs < bestAbs) {
        bestAbs = absMs;
        bestNote = note;
      }
    }

    if (!bestNote) return null;
    const judgement = this.evaluateTiming(songTime - bestNote.time);
    if (!judgement) return null;

    bestNote.judged = true;
    if (bestNote.type === 'hold' || bestNote.type === 'slide') {
      bestNote.holding = true;
    } else {
      bestNote.completed = true;
    }
    return { note: bestNote, judgement };
  }

  static judgeAirInput(notes, songTime) {
    let bestNote = null;
    let bestAbs = Infinity;

    for (const note of notes) {
      if (note.completed || note.missed || note.judged || note.type !== 'air') continue;
      const absMs = Math.abs(songTime - note.time) * 1000;
      if (absMs <= CONFIG.JUDGE_MS.GOOD && absMs < bestAbs) {
        bestAbs = absMs;
        bestNote = note;
      }
    }

    if (!bestNote) return null;
    const judgement = this.evaluateTiming(songTime - bestNote.time);
    if (!judgement) return null;

    bestNote.judged = true;
    bestNote.completed = true;
    return { note: bestNote, judgement };
  }

  static updateContinuousNotes(notes, songTime, activeLanes, mode) {
    const events = [];
    const missSec = CONFIG.JUDGE_MS.MISS / 1000;

    for (const note of notes) {
      if (note.completed || note.missed) continue;

      // Unjudged head past miss window
      if (!note.judged && songTime - note.time > missSec) {
        note.missed = true;
        events.push({ note, judgement: 'MISS', kind: 'miss' });
        continue;
      }

      if (!note.holding) continue;

      const targetLane = note.getActiveLane(songTime);
      const isCovered = this._isLaneCovered(targetLane, activeLanes, mode);

      // Emit periodic hold/slide ticks
      while (songTime >= note.nextTickTime && note.nextTickTime < note.endTime - 0.03) {
        const tickInterval = note.type === 'slide' ? CONFIG.SLIDE_TICK_INTERVAL : CONFIG.HOLD_TICK_INTERVAL;
        note.nextTickTime += tickInterval;
        if (isCovered) {
          events.push({ note, judgement: 'PERFECT', kind: 'tick', lane: targetLane });
        } else {
          events.push({ note, judgement: 'MISS', kind: 'tickMiss', lane: targetLane });
        }
      }

      // Finish hold/slide at endTime
      if (songTime >= note.endTime) {
        note.holding = false;
        note.completed = true;
        events.push({
          note,
          judgement: isCovered ? 'PERFECT' : 'GOOD',
          kind: 'tail',
          lane: note.endLane,
        });
      }
    }

    return events;
  }

  static _isLaneCovered(targetLane, activeLanes, mode) {
    const idx = Math.max(0, Math.min(CONFIG.LANE_COUNT - 1, Math.round(targetLane)));
    if (activeLanes[idx]) return true;
    if (mode === 'CHUNITHM') {
      const floorIdx = Math.max(0, Math.min(CONFIG.LANE_COUNT - 1, Math.floor(targetLane)));
      const ceilIdx = Math.max(0, Math.min(CONFIG.LANE_COUNT - 1, Math.ceil(targetLane)));
      return Boolean(activeLanes[floorIdx] || activeLanes[ceilIdx]);
    }
    return false;
  }
}
