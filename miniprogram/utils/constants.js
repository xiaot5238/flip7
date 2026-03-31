// ============================================================
// constants.js — Flip 7 全局常量与牌组定义
// ============================================================

// ---------- 牌类型标识 ----------
const CARD_TYPE = {
  NUMBER: 'number',
  MODIFIER: 'modifier',  // +2 / +4 / +6 / +8 / +10
  X2: 'x2',
  SC: 'sc',              // Second Chance
  FREEZE: 'freeze',
  FLIP3: 'flip3',
};

// ---------- 完整 94 张牌定义 ----------
// 每张牌：{ type, value }
// value: 数字牌=数字值; modifier=加成值; 其余无意义填0
function buildDeck() {
  const deck = [];

  // 数字牌：n 出现 n 次（0出现1次，1出现1次，2出现2次 … 12出现12次）
  for (let n = 0; n <= 12; n++) {
    const count = n === 0 ? 1 : n; // 0 只有 1 张
    for (let i = 0; i < count; i++) {
      deck.push({ type: CARD_TYPE.NUMBER, value: n });
    }
  }
  // 验证数字牌：1+1+2+3+4+5+6+7+8+9+10+11+12 = 79 ✓

  // 行动 / 修正牌
  // Freeze! ×3
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.FREEZE, value: 0 });
  // Flip Three! ×3
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.FLIP3, value: 0 });
  // Second Chance ×3
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.SC, value: 0 });
  // +2 ×1, +4 ×1, +6 ×1, +8 ×1, +10 ×1
  for (const v of [2, 4, 6, 8, 10]) {
    deck.push({ type: CARD_TYPE.MODIFIER, value: v });
  }
  // ×2 ×1
  deck.push({ type: CARD_TYPE.X2, value: 0 });

  return deck; // 79 + 3 + 3 + 3 + 5 + 1 = 94 张
}

// ---------- Fisher-Yates 洗牌（原地，返回数组本身）----------
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

// ---------- 生成并洗好的新牌堆 ----------
function newShuffledDeck() {
  return shuffle(buildDeck());
}

// ---------- 游戏状态枚举 ----------
const GAME_STATUS = {
  WAITING: 'waiting',
  PLAYING: 'playing',
  SELECTING_TARGET: 'selecting_target',
  ROUND_END: 'round_end',
  GAME_OVER: 'game_over',
};

// ---------- 玩家状态枚举 ----------
const PLAYER_STATUS = {
  ACTIVE: 'active',
  STAYED: 'stayed',
  BUSTED: 'busted',
  LEFT: 'left',
};

// ---------- pendingAction 类型 ----------
const ACTION_TYPE = {
  FREEZE: 'freeze',
  F3: 'f3',
  GIVE_SC: 'give_sc',
};

// ---------- 超时设定（毫秒）----------
const TIMEOUT_MS = {
  HIT_STAY: 30000,
  SELECT_TARGET: 30000,
  ROUND_END: 15000,
};

// ---------- 游戏参数 ----------
const GAME_CONFIG = {
  MAX_SEATS: 6,
  MIN_PLAYERS_TO_START: 2,
  WIN_SCORE: 200,
  FLIP7_BONUS: 15,
  FLIP7_COUNT: 7,        // 数字牌达到 7 张触发
  F3_DRAW_COUNT: 3,
  MAX_LOG_ENTRIES: 10,
  ROUND_END_DISPLAY_SEC: 15,
};

// ---------- 导出 ----------
module.exports = {
  CARD_TYPE,
  GAME_STATUS,
  PLAYER_STATUS,
  ACTION_TYPE,
  TIMEOUT_MS,
  GAME_CONFIG,
  buildDeck,
  shuffle,
  newShuffledDeck,
};
