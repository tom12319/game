import { CONFIG, getRank } from '../config.js';

export class HUD {
  constructor() {
    this.comboScale = 1;
  }

  bumpCombo() {
    this.comboScale = 1.24;
  }

  update(dt) {
    this.comboScale += (1 - this.comboScale) * Math.min(1, dt * 14);
  }

  renderPlaying(ctx, state) {
    const { score, combo, stats, mode, difficulty, progress } = state;

    ctx.save();
    // Top HUD bar
    ctx.fillStyle = 'rgba(8, 13, 28, 0.72)';
    ctx.fillRect(0, 0, CONFIG.CANVAS_WIDTH, 56);
    ctx.strokeStyle = 'rgba(110, 200, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 56);
    ctx.lineTo(CONFIG.CANVAS_WIDTH, 56);
    ctx.stroke();

    // Progress bar
    ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.fillRect(0, 53, CONFIG.CANVAS_WIDTH, 3);
    ctx.fillStyle = '#4df3ff';
    ctx.fillRect(0, 53, CONFIG.CANVAS_WIDTH * Math.max(0, Math.min(1, progress)), 3);

    // Mode label
    ctx.fillStyle = '#9ec6f0';
    ctx.font = 'bold 13px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${CONFIG.MODES[mode].label} [${difficulty}]`, 20, 25);
    ctx.fillStyle = '#6f8ab0';
    ctx.font = '11px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText('R 重來  |  ESC 返回主畫面', 20, 42);

    // Score
    ctx.fillStyle = '#a8c7ea';
    ctx.font = 'bold 11px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('分數', CONFIG.CANVAS_WIDTH - 152, 32);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px "Consolas", "Segoe UI", monospace';
    ctx.fillText(String(Math.round(score)).padStart(7, '0'), CONFIG.CANVAS_WIDTH - 22, 36);

    // Live Judgement breakdown
    ctx.font = 'bold 12px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    const cx = CONFIG.CANVAS_WIDTH / 2;
    ctx.fillStyle = CONFIG.JUDGE_COLORS.PERFECT;
    ctx.fillText(`PERFECT ${stats.PERFECT}`, cx - 135, 34);
    ctx.fillStyle = CONFIG.JUDGE_COLORS.GREAT;
    ctx.fillText(`GREAT ${stats.GREAT}`, cx - 35, 34);
    ctx.fillStyle = CONFIG.JUDGE_COLORS.GOOD;
    ctx.fillText(`GOOD ${stats.GOOD}`, cx + 55, 34);
    ctx.fillStyle = CONFIG.JUDGE_COLORS.MISS;
    ctx.fillText(`MISS ${stats.MISS}`, cx + 135, 34);

    // Combo特寫
    if (combo > 0) {
      ctx.save();
      ctx.translate(CONFIG.CANVAS_WIDTH / 2, 185);
      ctx.scale(this.comboScale, this.comboScale);
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.shadowColor = 'rgba(77, 243, 255, 0.6)';
      ctx.shadowBlur = 18;
      ctx.font = '900 54px "Segoe UI", sans-serif';
      ctx.fillText(String(combo), 0, 0);
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(155, 225, 255, 0.85)';
      ctx.font = 'bold 13px "Segoe UI", "Noto Sans TC", sans-serif';
      ctx.fillText('連擊', 0, 20);
      ctx.restore();
    }

    ctx.restore();
  }

  renderMenu(ctx, mode, difficulty, audioOffsetMs) {
    ctx.save();
    ctx.fillStyle = 'rgba(5, 8, 18, 0.72)';
    ctx.fillRect(0, 0, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);

    const cx = CONFIG.CANVAS_WIDTH / 2;
    ctx.textAlign = 'center';

    ctx.fillStyle = '#4df3ff';
    ctx.font = 'bold 13px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText('偽 3D 雙模式節奏引擎', cx, 155);

    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(77, 243, 255, 0.65)';
    ctx.shadowBlur = 22;
    ctx.font = '900 46px "Segoe UI", sans-serif';
    ctx.fillText('FALSUS // CHUNI', cx, 210);
    ctx.shadowBlur = 0;

    // Mode card
    ctx.fillStyle = 'rgba(18, 28, 56, 0.88)';
    ctx.strokeStyle = 'rgba(100, 210, 255, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - 250, 245, 500, 165, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffe86b';
    ctx.font = 'bold 18px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText(`${CONFIG.MODES[mode].label}  //  難度：${difficulty}`, cx, 282);

    ctx.fillStyle = '#d8e8ff';
    ctx.font = '14px "Segoe UI", "Noto Sans TC", sans-serif';
    if (mode === 'IN_FALSUS') {
      ctx.fillText('地面 4 軌判定：D / F / J / K（或點擊軌道）', cx, 320);
      ctx.fillText('空中抬手判定：W / I 或滑鼠快速上移', cx, 348);
      ctx.fillText('支援單擊、長按與空中抬手判定', cx, 376);
    } else {
      ctx.fillText('地面 9 段滑條：A / S / D / F / G / H / J / K / L（支援滑鍵）', cx, 320);
      ctx.fillText('空中空間判定：SPACE 空白鍵或滑鼠快速上揮', cx, 348);
      ctx.fillText('支援單擊、長按、滑動軌跡與空中判定', cx, 376);
    }

    ctx.fillStyle = '#4df3ff';
    ctx.font = 'bold 18px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText('點擊或按空白鍵開始', cx, 468);

    const sign = audioOffsetMs > 0 ? '+' : '';
    ctx.fillStyle = '#a8d4ff';
    ctx.font = 'bold 13px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText(`音畫延遲校正：${sign}${audioOffsetMs} ms（← / → ±5ms 微調）  |  Tab 切換難度`, cx, 502);

    ctx.fillStyle = '#8aa4c8';
    ctx.font = '12px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText('判定區間：PERFECT (±33ms) / GREAT (±66ms) / GOOD (±100ms)', cx, 532);
    ctx.restore();
  }

  renderResult(ctx, state) {
    const { score, maxCombo, stats, mode, difficulty } = state;
    const rank = getRank(score);
    const cx = CONFIG.CANVAS_WIDTH / 2;

    ctx.save();
    ctx.fillStyle = 'rgba(5, 8, 18, 0.84)';
    ctx.fillRect(0, 0, CONFIG.CANVAS_WIDTH, CONFIG.CANVAS_HEIGHT);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#9ec6f0';
    ctx.font = 'bold 14px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText(`結算成績 // ${CONFIG.MODES[mode].label} [${difficulty}]`, cx, 108);

    ctx.fillStyle = rank.color;
    ctx.shadowColor = rank.color;
    ctx.shadowBlur = 28;
    ctx.font = '900 108px "Segoe UI", sans-serif';
    ctx.fillText(rank.label, cx, 224);
    ctx.shadowBlur = 0;

    ctx.fillStyle = '#9ec6f0';
    ctx.font = 'bold 13px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText('最終得分', cx, 260);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 38px "Consolas", monospace';
    ctx.fillText(String(Math.round(score)).padStart(7, '0'), cx, 300);

    ctx.fillStyle = '#8fd8ff';
    ctx.font = 'bold 16px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText(`最大連擊：${maxCombo}`, cx, 334);

    const rows = [
      ['PERFECT', stats.PERFECT, CONFIG.JUDGE_COLORS.PERFECT],
      ['GREAT', stats.GREAT, CONFIG.JUDGE_COLORS.GREAT],
      ['GOOD', stats.GOOD, CONFIG.JUDGE_COLORS.GOOD],
      ['MISS', stats.MISS, CONFIG.JUDGE_COLORS.MISS],
    ];
    rows.forEach(([label, count, color], idx) => {
      const y = 378 + idx * 32;
      ctx.textAlign = 'left';
      ctx.fillStyle = color;
      ctx.font = 'bold 15px "Segoe UI", sans-serif';
      ctx.fillText(label, cx - 150, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(String(count), cx + 150, y);
    });

    ctx.textAlign = 'center';
    ctx.fillStyle = '#4df3ff';
    ctx.font = 'bold 16px "Segoe UI", "Noto Sans TC", sans-serif';
    ctx.fillText('點擊、ENTER / 空白鍵 / R 重來  |  ESC 返回主畫面', cx, 548);
    ctx.restore();
  }
}
