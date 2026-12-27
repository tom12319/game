import { Entity } from './Entity.js';
import { CONFIG, projectTrack } from '../config.js';

export class LaneManager extends Entity {
  constructor() {
    super(0, 0);
    this.laneFlashes = new Array(CONFIG.LANE_COUNT).fill(0);
    this.sliderFlashes = new Array(9).fill(0);
    this.airFlash = 0;
  }

  triggerLane(lane) {
    if (lane >= 0 && lane < this.laneFlashes.length) {
      this.laneFlashes[lane] = 1;
    }
  }

  triggerSlider(idx) {
    if (idx >= 0 && idx < this.sliderFlashes.length) {
      this.sliderFlashes[idx] = 1;
    }
  }

  triggerAir() {
    this.airFlash = 1;
  }

  update(dt) {
    const decay = dt * 5.2;
    for (let i = 0; i < this.laneFlashes.length; i++) {
      this.laneFlashes[i] = Math.max(0, this.laneFlashes[i] - decay);
    }
    for (let i = 0; i < this.sliderFlashes.length; i++) {
      this.sliderFlashes[i] = Math.max(0, this.sliderFlashes[i] - decay);
    }
    this.airFlash = Math.max(0, this.airFlash - dt * 3.8);
  }

  render(ctx, { mode, activeLanes, activeSliderKeys, beatPulse }) {
    const topLeft = projectTrack(0, 0);
    const topRight = projectTrack(0, CONFIG.LANE_COUNT);
    const botLeft = projectTrack(1, 0);
    const botRight = projectTrack(1, CONFIG.LANE_COUNT);

    ctx.save();
    // Track surface
    const trackGrad = ctx.createLinearGradient(0, topLeft.y, 0, CONFIG.CANVAS_HEIGHT);
    trackGrad.addColorStop(0, 'rgba(14, 22, 46, 0.76)');
    trackGrad.addColorStop(0.85, 'rgba(18, 30, 62, 0.92)');
    trackGrad.addColorStop(1, 'rgba(8, 12, 26, 0.98)');
    ctx.fillStyle = trackGrad;
    ctx.beginPath();
    ctx.moveTo(topLeft.x, topLeft.y);
    ctx.lineTo(topRight.x, topRight.y);
    ctx.lineTo(botRight.x + 62, CONFIG.CANVAS_HEIGHT);
    ctx.lineTo(botLeft.x - 62, CONFIG.CANVAS_HEIGHT);
    ctx.closePath();
    ctx.fill();

    // Beat grid lines
    ctx.strokeStyle = `rgba(90, 180, 255, ${0.12 + beatPulse * 0.14})`;
    ctx.lineWidth = 1;
    for (let s = 0.2; s < 1; s += 0.2) {
      const pL = projectTrack(s, 0);
      const pR = projectTrack(s, CONFIG.LANE_COUNT);
      ctx.beginPath();
      ctx.moveTo(pL.x, pL.y);
      ctx.lineTo(pR.x, pR.y);
      ctx.stroke();
    }

    // Lane highlights
    for (let i = 0; i < CONFIG.LANE_COUNT; i++) {
      const isActive = activeLanes[i];
      const flash = Math.max(this.laneFlashes[i], isActive ? 0.55 : 0);
      if (flash > 0.01) {
        const tl = projectTrack(0, i);
        const tr = projectTrack(0, i + 1);
        const bl = projectTrack(1, i);
        const br = projectTrack(1, i + 1);
        const grad = ctx.createLinearGradient(0, tl.y, 0, bl.y);
        grad.addColorStop(0, `rgba(77, 243, 255, 0)`);
        grad.addColorStop(1, `rgba(77, 243, 255, ${0.32 * flash})`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(tl.x, tl.y);
        ctx.lineTo(tr.x, tr.y);
        ctx.lineTo(br.x, br.y);
        ctx.lineTo(bl.x, bl.y);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Lane dividers & outer rails
    for (let i = 0; i <= CONFIG.LANE_COUNT; i++) {
      const tP = projectTrack(0, i);
      const bP = projectTrack(1.18, i);
      const isEdge = i === 0 || i === CONFIG.LANE_COUNT;
      ctx.strokeStyle = isEdge
        ? `rgba(110, 220, 255, ${0.58 + beatPulse * 0.25})`
        : 'rgba(130, 175, 235, 0.25)';
      ctx.lineWidth = isEdge ? 2.5 : 1;
      ctx.beginPath();
      ctx.moveTo(tP.x, tP.y);
      ctx.lineTo(bP.x, bP.y);
      ctx.stroke();
    }

    // Ground judgement line
    const jL = projectTrack(1, 0);
    const jR = projectTrack(1, CONFIG.LANE_COUNT);
    ctx.shadowColor = '#4df3ff';
    ctx.shadowBlur = 14 + beatPulse * 10;
    ctx.strokeStyle = '#92f7ff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(jL.x, jL.y);
    ctx.lineTo(jR.x, jR.y);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Air judgement zone
    const airY = CONFIG.PERSPECTIVE.AIR_Y;
    const airHalfW = 290;
    ctx.strokeStyle = `rgba(61, 255, 181, ${0.28 + this.airFlash * 0.65})`;
    ctx.lineWidth = 2 + this.airFlash * 2;
    ctx.setLineDash([10, 8]);
    ctx.beginPath();
    ctx.moveTo(CONFIG.CANVAS_WIDTH / 2 - airHalfW, airY);
    ctx.lineTo(CONFIG.CANVAS_WIDTH / 2 + airHalfW, airY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = `rgba(61, 255, 181, ${0.5 + this.airFlash * 0.5})`;
    ctx.font = 'bold 11px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`空中判定區 (${CONFIG.MODES[mode].airHint})`, CONFIG.CANVAS_WIDTH / 2 - airHalfW, airY - 8);

    // Bottom key / slider bar
    this._renderKeyBar(ctx, mode, activeLanes, activeSliderKeys, jL, jR);
    ctx.restore();
  }

  _renderKeyBar(ctx, mode, activeLanes, activeSliderKeys, jL, jR) {
    const barY = jL.y + 18;
    const barW = jR.x - jL.x;
    if (mode === 'IN_FALSUS') {
      const labels = CONFIG.MODES.IN_FALSUS.groundLabels;
      const cellW = barW / labels.length;
      for (let i = 0; i < labels.length; i++) {
        const pressed = activeLanes[i];
        const x = jL.x + i * cellW;
        ctx.fillStyle = pressed ? 'rgba(77, 243, 255, 0.35)' : 'rgba(20, 32, 64, 0.72)';
        ctx.strokeStyle = pressed ? '#7cf7ff' : 'rgba(110, 175, 255, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(x + 6, barY, cellW - 12, 34, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = pressed ? '#ffffff' : '#9ec3ea';
        ctx.font = 'bold 15px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(labels[i], x + cellW / 2, barY + 22);
      }
      return;
    }

    const labels = CONFIG.MODES.CHUNITHM.sliderLabels;
    const cellW = barW / labels.length;
    for (let i = 0; i < labels.length; i++) {
      const pressed = activeSliderKeys[i] || this.sliderFlashes[i] > 0.15;
      const x = jL.x + i * cellW;
      ctx.fillStyle = pressed ? 'rgba(205, 110, 255, 0.44)' : 'rgba(24, 24, 58, 0.76)';
      ctx.strokeStyle = pressed ? '#f0a6ff' : 'rgba(155, 130, 255, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(x + 2, barY, cellW - 4, 34, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = pressed ? '#ffffff' : '#cbbef5';
      ctx.font = 'bold 13px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(labels[i], x + cellW / 2, barY + 22);
    }
  }
}
