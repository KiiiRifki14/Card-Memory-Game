import { chooseChessBotMove } from './bot.js?v=41';

self.onmessage = (event) => {
  const { requestId, state, difficulty, timeBudgetMs } = event.data || {};
  try {
    const result = chooseChessBotMove(state, difficulty || 'MEDIUM', {
      timeBudgetMs
    });
    self.postMessage({ requestId, ok: true, result });
  } catch (err) {
    self.postMessage({ requestId, ok: false, error: err?.message || 'Bot gagal menghitung langkah.' });
  }
};
