export const CONFIG = {
  CANVAS_WIDTH: 960,
  CANVAS_HEIGHT: 640,
  LANE_COUNT: 4,
  BPM: 140,
  APPROACH_TIME: 1.05,
  HOLD_TICK_INTERVAL: 0.12,
  SLIDE_TICK_INTERVAL: 0.09,
  AIR_Y_VELOCITY_THRESHOLD: -10,
  AUDIO_OFFSET_MS: 0,
  AUDIO_OFFSET_STEP_MS: 5,
  DIFFICULTIES: ['NORMAL', 'HARD'],

  SONG_SOURCES: {
    BUILTIN: 'BUILTIN',
    CUSTOM: 'CUSTOM',
    OFFICIAL: 'OFFICIAL',
  },

  PERSPECTIVE: {
    TOP_Y: 96,
    JUDGE_Y: 540,
    AIR_Y: 286,
    TOP_WIDTH: 204,
    BOTTOM_WIDTH: 720,
    POWER: 1.72,
  },

  JUDGE_MS: {
    PERFECT: 33,
    GREAT: 66,
    GOOD: 100,
    MISS: 145,
  },

  JUDGE_WEIGHTS: {
    PERFECT: 1.0,
    GREAT: 0.85,
    GOOD: 0.5,
    MISS: 0,
  },

  JUDGE_COLORS: {
    PERFECT: '#ffe86b',
    GREAT: '#4df3ff',
    GOOD: '#ff70c8',
    MISS: '#ff4d5e',
  },

  RANKS: [
    { label: 'SSS', minScore: 990000, color: '#ffe86b' },
    { label: 'SS', minScore: 970000, color: '#ffd147' },
    { label: 'S', minScore: 950000, color: '#4df3ff' },
    { label: 'AA', minScore: 900000, color: '#8f7cff' },
    { label: 'A', minScore: 800000, color: '#58e69a' },
    { label: 'B', minScore: 700000, color: '#8db2d9' },
    { label: 'C', minScore: 0, color: '#ff6d7a' },
  ],

  MODES: {
    IN_FALSUS: {
      id: 'IN_FALSUS',
      label: 'In Falsus 模式',
      groundKeys: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
      groundLabels: ['D', 'F', 'J', 'K'],
      airKeys: ['KeyW', 'KeyI'],
      airHint: 'W / I / 滑鼠上移',
    },
    CHUNITHM: {
      id: 'CHUNITHM',
      label: 'CHUNITHM 模式',
      sliderKeys: ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL'],
      sliderLabels: ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L'],
      airKeys: ['Space'],
      airHint: 'SPACE / 滑鼠上揮',
    },
  },
};

export function projectTrack(t, lanePos = 0, totalLanes = CONFIG.LANE_COUNT) {
  const { TOP_Y, JUDGE_Y, TOP_WIDTH, BOTTOM_WIDTH, POWER } = CONFIG.PERSPECTIVE;
  const p = t <= 0 ? 0 : (t <= 1 ? Math.pow(t, POWER) : 1 + (t - 1) * POWER);
  const y = TOP_Y + (JUDGE_Y - TOP_Y) * p;
  const trackW = TOP_WIDTH + (BOTTOM_WIDTH - TOP_WIDTH) * p;
  const laneW = trackW / totalLanes;
  const x = CONFIG.CANVAS_WIDTH / 2 - trackW / 2 + lanePos * laneW;
  const scale = trackW / BOTTOM_WIDTH;
  return { x, y, trackW, laneW, scale, p };
}

export function getRank(score) {
  for (const rank of CONFIG.RANKS) {
    if (score >= rank.minScore) return rank;
  }
  return CONFIG.RANKS[CONFIG.RANKS.length - 1];
}
