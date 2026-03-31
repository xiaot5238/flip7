// ============================================================
// gameLogic.js — Flip 7 核心游戏逻辑工具函数
// 云函数和前端均可 require 此文件
// ============================================================

const {
  CARD_TYPE,
  PLAYER_STATUS,
  GAME_CONFIG,
  newShuffledDeck,
  shuffle,
} = require('./constants');

// ============================================================
// 计分
// ============================================================

/**
 * 计算玩家本轮得分
 * 公式：(数字牌总和) × (hasX2 ? 2 : 1) + modifiers总和 + (flip7Bonus ? 15 : 0)
 * @param {object} area - 玩家牌区 { numbers[], modifiers[], hasX2, scCount }
 * @param {boolean} [flip7Bonus=false]
 * @returns {number}
 */
function calculateScore(area, flip7Bonus = false) {
  const numSum = (area.numbers || []).reduce((s, v) => s + v, 0);
  const modSum = (area.modifiers || []).reduce((s, v) => s + v, 0);
  const multiplier = area.hasX2 ? 2 : 1;
  const bonus = flip7Bonus ? GAME_CONFIG.FLIP7_BONUS : 0;
  return numSum * multiplier + modSum + bonus;
}

// ============================================================
// 胜利判断
// ============================================================

/**
 * 检查是否有玩家达到胜利分数
 * @param {Array} players
 * @returns {Array} 获胜玩家列表（可能并列）
 */
function checkWinner(players) {
  const maxScore = Math.max(...players.map(p => p.totalScore));
  if (maxScore < GAME_CONFIG.WIN_SCORE) return [];
  return players.filter(p => p.totalScore === maxScore);
}

// ============================================================
// 座位 / 回合推进
// ============================================================

/**
 * 获取指定座位号之后的下一个 Active 玩家座位号
 * 按座位号升序循环；若全部结束返回 null
 * @param {Array} players - 所有玩家
 * @param {number} currentSeat - 当前座位号（从这个之后开始找）
 * @param {number} maxSeats
 * @returns {number|null}
 */
function getNextActiveSeat(players, currentSeat, maxSeats) {
  const activePlayers = players.filter(p => p.status === PLAYER_STATUS.ACTIVE && p.seat !== null && p.status !== PLAYER_STATUS.LEFT);
  if (activePlayers.length === 0) return null;

  // 收集所有 active 座位号并排序
  const activeSeats = activePlayers.map(p => p.seat).sort((a, b) => a - b);

  // 找到比 currentSeat 大的第一个
  const next = activeSeats.find(s => s > currentSeat);
  if (next !== undefined) return next;

  // 循环到最小的
  return activeSeats[0];
}

/**
 * 获取所有有座位的玩家中最小的座位号（用于新轮开始）
 * @param {Array} players
 * @returns {number|null}
 */
function getFirstActiveSeat(players) {
  const seated = players.filter(p => p.seat !== null && p.status === PLAYER_STATUS.ACTIVE);
  if (seated.length === 0) return null;
  return Math.min(...seated.map(p => p.seat));
}

/**
 * 判断是否所有非空座位玩家都已结束（stayed 或 busted）
 * @param {Array} players
 * @returns {boolean}
 */
function isRoundOver(players) {
  const seated = players.filter(p => p.seat !== null);
  if (seated.length === 0) return false;
  return seated.every(p =>
    p.status === PLAYER_STATUS.STAYED ||
    p.status === PLAYER_STATUS.BUSTED ||
    p.status === PLAYER_STATUS.LEFT
  );
}

/**
 * 获取所有 Active 玩家（不含指定 excludeId）
 * @param {Array} players
 * @param {string} [excludeId]
 * @returns {Array}
 */
function getActivePlayers(players, excludeId) {
  return players.filter(p =>
    p.status === PLAYER_STATUS.ACTIVE &&
    p.seat !== null &&
    p.id !== excludeId &&
    p.status !== PLAYER_STATUS.LEFT
  );
}

// ============================================================
// 牌堆管理
// ============================================================

/**
 * 从牌堆顶部取一张牌
 * 若牌堆为空则重新洗牌（Fisher-Yates）后取
 * @param {Array} drawPile - 当前牌堆（会被修改）
 * @param {number} discardCount - 弃牌堆数量（仅记录用，不传实际弃牌内容）
 * @returns {{ card: object, newDrawPile: Array, reshuffled: boolean }}
 */
function drawCard(drawPile, discardCount) {
  let pile = drawPile.slice(); // 复制，不直接修改传入引用
  let reshuffled = false;

  if (pile.length === 0) {
    // 重洗
    pile = newShuffledDeck();
    reshuffled = true;
  }

  const card = pile.shift(); // 从顶部取
  return { card, newDrawPile: pile, reshuffled };
}

// ============================================================
// 牌区操作
// ============================================================

/**
 * 初始化空牌区
 */
function emptyArea() {
  return {
    numbers: [],
    modifiers: [],
    hasX2: false,
    scCount: 0,
  };
}

/**
 * 检查数字牌是否已存在（重复检测）
 * @param {Array} numbers
 * @param {number} value
 * @returns {boolean}
 */
function hasNumberCard(numbers, value) {
  return numbers.includes(value);
}

// ============================================================
// 日志
// ============================================================

/**
 * 追加一条日志，最多保留 MAX_LOG_ENTRIES 条
 * @param {Array} log
 * @param {string} message
 * @returns {Array}
 */
function appendLog(log, message) {
  const newLog = [...(log || []), { msg: message, ts: Date.now() }];
  return newLog.slice(-GAME_CONFIG.MAX_LOG_ENTRIES);
}

// ============================================================
// 牌面显示文本（前端用）
// ============================================================

/**
 * 将牌对象转为显示文字
 * @param {{ type: string, value: number }} card
 * @returns {string}
 */
function cardLabel(card) {
  switch (card.type) {
    case CARD_TYPE.NUMBER:   return String(card.value);
    case CARD_TYPE.MODIFIER: return `+${card.value}`;
    case CARD_TYPE.X2:       return '×2';
    case CARD_TYPE.SC:       return 'SC';
    case CARD_TYPE.FREEZE:   return 'Freeze!';
    case CARD_TYPE.FLIP3:    return 'Flip 3!';
    default:                 return '?';
  }
}

// ============================================================
// 导出
// ============================================================

module.exports = {
  calculateScore,
  checkWinner,
  getNextActiveSeat,
  getFirstActiveSeat,
  isRoundOver,
  getActivePlayers,
  drawCard,
  emptyArea,
  hasNumberCard,
  appendLog,
  cardLabel,
};
