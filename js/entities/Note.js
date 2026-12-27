import { Entity } from './Entity.js';
import { CONFIG, projectTrack } from '../config.js';

export class Note extends Entity {
  constructor({ id, type, lane, endLane = lane, time, duration = 0, width = 1 }) {
    super(0, 0);
    this.id = id;
    this.type = type; // 'tap' | 'hold' | 'slide' | 'air'
    this.lane = lane;
    this.endLane = endLane;
    this.time = time;
    this.duration = duration;
    this.endTime = time + duration;
    this.width = width;

    this.judged = false;
    this.holding = false;
    this.completed = false;
    this.missed = false;
    this.nextTickTime = time + (type === 'slide' ? CONFIG.SLIDE_TICK_INTERVAL : CONFIG.HOLD_TICK_INTERVAL);
    this.t = -1;
    this.endT = -1;
  }

  update(_dt, { songTime, approachTime }) {
    this.t = 1 - (this.time - songTime) / approachTime;
    this.endT = 1 - (this.endTime - songTime) / approachTime;
  }

  getActiveLane(songTime) {
    if (this.type !== 'slide' || this.duration <= 0) return this.lane;
    const ratio = Math.max(0, Math.min(1, (songTime - this.time) / this.duration));
    return this.lane + (this.endLane - this.lane) * ratio;
  }

  render(ctx, { songTime, beatPulse }) {
    if (this.completed || this.missed) return;
    if (this.endT < 0 && this.t < 0) return;

    if (this.type === 'air') {
      this._renderAir(ctx, beatPulse);
      return;
    }

    if (this.type === 'hold' || this.type === 'slide') {
      this._renderRibbon(ctx, songTime);
    }

    if (!this.holding && this.t >= 0 && this.t <= 1.25) {
      this._renderHead(ctx, this.t, this.lane, this.type === 'slide' ? '#c86dff' : this.type === 'hold' ? '#ffe066' : '#35e4ff');
    } else if (this.holding && this.type === 'slide') {
      const activeLane = this.getActiveLane(songTime);
      this._renderHead(ctx, 1, activeLane, '#ff80f0');
    }
  }

  _renderHead(ctx, t, lanePos, color) {
    const proj = projectTrack(t, lanePos);
    const w = proj.laneW * this.width * 0.88;
    const h = Math.max(4, 15 * proj.scale);
    const cx = proj.x + (proj.laneW * this.width) / 2;

    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 12 * proj.scale;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2, proj.y - h / 2, w, h, Math.max(2, 4 * proj.scale));
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cx - w * 0.36, proj.y - h * 0.18, w * 0.72, Math.max(1.5, h * 0.36));
    ctx.restore();
  }

  _renderRibbon(ctx, songTime) {
    const startT = Math.max(0, this.holding ? 1 : this.t);
    const endT = Math.max(0, this.endT);
    if (endT <= 0 || startT >= 1.25) return;

    const clampedStart = Math.min(1.15, startT);
    const clampedEnd = Math.min(1.15, endT);
    if (clampedEnd >= clampedStart) return;

    const startRatio = this.duration > 0 && this.holding
      ? Math.max(0, Math.min(1, (songTime - this.time) / this.duration))
      : 0;
    const headLane = this.type === 'slide'
      ? this.lane + (this.endLane - this.lane) * startRatio
      : this.lane;

    const pHead = projectTrack(clampedStart, headLane);
    const pTail = projectTrack(clampedEnd, this.endLane);

    const padHead = pHead.laneW * 0.14;
    const padTail = pTail.laneW * 0.14;
    const wHead = pHead.laneW * this.width - padHead * 2;
    const wTail = pTail.laneW * this.width - padTail * 2;

    ctx.save();
    const grad = ctx.createLinearGradient(0, pTail.y, 0, pHead.y);
    if (this.type === 'slide') {
      grad.addColorStop(0, 'rgba(186, 85, 255, 0.35)');
      grad.addColorStop(1, this.holding ? 'rgba(255, 130, 245, 0.85)' : 'rgba(200, 105, 255, 0.65)');
    } else {
      grad.addColorStop(0, 'rgba(255, 215, 70, 0.32)');
      grad.addColorStop(1, this.holding ? 'rgba(255, 240, 130, 0.85)' : 'rgba(255, 215, 70, 0.65)');
    }

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(pTail.x + padTail, pTail.y);
    ctx.lineTo(pTail.x + padTail + wTail, pTail.y);
    ctx.lineTo(pHead.x + padHead + wHead, pHead.y);
    ctx.lineTo(pHead.x + padHead, pHead.y);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = this.type === 'slide' ? '#f0a6ff' : '#fff2a6';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  _renderAir(ctx, beatPulse) {
    if (this.t < 0 || this.t > 1.25) return;
    const proj = projectTrack(this.t, this.lane);
    const { TOP_Y, AIR_Y } = CONFIG.PERSPECTIVE;
    const airLift = (AIR_Y - TOP_Y) * proj.p;
    const ay = TOP_Y + airLift * 0.86 - 52 * proj.p;
    const cx = proj.x + (proj.laneW * this.width) / 2;
    const w = proj.laneW * this.width * 0.78;
    const h = 18 * proj.scale;

    ctx.save();
    ctx.strokeStyle = 'rgba(72, 255, 185, 0.38)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, proj.y);
    ctx.lineTo(cx, ay);
    ctx.stroke();
    ctx.setLineDash([]);

    const pulse = 1 + beatPulse * 0.08;
    ctx.translate(cx, ay);
    ctx.scale(pulse, pulse);
    ctx.shadowColor = '#3dffb5';
    ctx.shadowBlur = 16 * proj.scale;
    ctx.fillStyle = '#3dffb5';
    ctx.beginPath();
    ctx.moveTo(0, -h * 1.15);
    ctx.lineTo(w * 0.52, h * 0.35);
    ctx.lineTo(w * 0.24, h * 0.35);
    ctx.lineTo(0, -h * 0.22);
    ctx.lineTo(-w * 0.24, h * 0.35);
    ctx.lineTo(-w * 0.52, h * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
