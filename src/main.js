import { Game } from './core/Game.js';
import { preloadAnimalModels } from './characters/AnimalModels.js';
import { preloadSledModel } from './sled/SledModel.js';
import animalsData from '../data/animals.json';

const loading = document.getElementById('loading');
// 로딩 문구가 먼저 그려지도록 한 프레임 쉬고 시작
requestAnimationFrame(() => setTimeout(async () => {
  try {
    await Promise.all([preloadAnimalModels(animalsData.animals), preloadSledModel()]);
    new Game(document.getElementById('app'));
    loading.remove();
  } catch (e) {
    console.error(e);
    loading.textContent = '게임을 시작하지 못했어요: ' + e.message;
  }
}, 30));
