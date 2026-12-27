import { Game } from './core/Game.js';
import { GameLoop } from './core/GameLoop.js';

const canvas = document.getElementById('game-canvas');
const modeButtons = Array.from(document.querySelectorAll('.mode-btn'));
const sourceTabs = Array.from(document.querySelectorAll('.source-tab'));
const audioUploadInput = document.getElementById('audio-upload');
const audioUploadBtn = document.getElementById('audio-upload-btn');
const officialSongSelect = document.getElementById('official-song-select');

const game = new Game(canvas, modeButtons);

sourceTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    tab.blur();
    game.setSongSource(tab.dataset.source);
  });
});

officialSongSelect?.addEventListener('change', () => {
  officialSongSelect.blur();
  game.selectOfficialSong(officialSongSelect.value);
});

audioUploadBtn?.addEventListener('click', () => {
  audioUploadBtn.blur();
  audioUploadInput?.click();
});

audioUploadInput?.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) game.loadAudioFile(file);
  e.target.value = '';
});

const loop = new GameLoop(
  (dt) => game.update(dt),
  () => game.render()
);

loop.start();
