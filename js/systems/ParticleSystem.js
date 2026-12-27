import { CONFIG, projectTrack } from '../config.js';

export class ParticleSystem {
  constructor() {
    this.sparks = [];
    this.pillars = [];
    this.popups = [];
  }

  emitHit(lane, judgement, isAir = false) {
    const color = CONFIG.JUDGE_COLORS[judgement] || '#ffffff';
    const proj = projectTrack(1, lane);
    const cx = proj.x + proj.laneW / 2;
    const cy = isAir ? CONFIG.PERSPECTIVE.AIR_Y : proj.y;

    const count = judgement === 'PERFECT' ? 14 : 9;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 90 + Math.random() * 190;
      this.sparks.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (isAir ? 60 : 30),
        life: 0.42,
        maxLife: 0.42,
        size: 2.5 + Math.random() * 3.5,
        color,
      });
    }

    if (isAir) {
      this.pillars.push({
        x: cx,
        width: proj.laneW * 0.85,
        life: 0.45,
        maxLife: 0.45,
        color: '#3dffb5',
      });
    }

    this.emitPopup(cx, cy - 28, judgement);
  }

  emitPopup(x, y, judgement) {
    const labelMap = {
      PERFECT: 'PERFECT',
      GREAT: 'GREAT',
      GOOD: 'GOOD',
      MISS: 'MISS',
    };
    this.popups.push({
      x,
      y,
      text: labelMap[judgement] || judgement,
      color: CONFIG.JUDGE_COLORS[judgement] || '#ffffff',
      life: 0.55,
      maxLife: 0.55,
    });
  }

  update(dt) {
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 320 * dt;
      s.life -= dt;
      if (s.life <= 0) this.sparks.splice(i, 1);
    }

    for (let i = this.pillars.length - 1; i >= 0; i--) {
      this.pillars[i].life -= dt;
      if (this.pillars[i].life <= 0) this.pillars.splice(i, 1);
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.y -= 36 * dt;
      p.life -= dt;
      if (p.life <= 0) this.popups.splice(i, 1);
    }
  }

  render(ctx) {
    ctx.save();
    for (const pl of this.pillars) {
      const alpha = pl.life / pl.maxLife;
      const grad = ctx.createLinearGradient(0, 40, 0, CONFIG.PERSPECTIVE.JUDGE_Y);
      grad.addColorStop(0, `rgba(61, 255, 181, 0)`);
      grad.addColorStop(0.5, `rgba(61, 255, 181, ${0.42 * alpha})`);
      grad.addColorStop(1, `rgba(61, 255, 181, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(pl.x - pl.width / 2, 40, pl.width, CONFIG.PERSPECTIVE.JUDGE_Y - 40);
    }

    for (const s of this.sparks) {
      const alpha = Math.max(0, s.life / s.maxLife);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      ctx.shadowColor = s.color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * alpha, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.shadowBlur = 0;
    for (const p of this.popups) {
      const alpha = Math.min(1, (p.life / p.maxLife) * 1.4);
      const scale = 1 + (1 - p.life / p.maxLife) * 0.14;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.scale(scale, scale);
      ctx.font = '900 16px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = 10;
      ctx.fillText(p.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }
}
