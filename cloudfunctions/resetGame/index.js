// ============================================================
// resetGame — 重置游戏状态回等待室（开启新局）
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

// ---------- 牌组常量（云函数内自包含）----------
const CARD_TYPE = {
  NUMBER: 'number',
  MODIFIER: 'modifier',
  X2: 'x2',
  SC: 'sc',
  FREEZE: 'freeze',
  FLIP3: 'flip3',
};

function buildDeck() {
  const deck = [];
  for (let n = 0; n <= 12; n++) {
    const count = n === 0 ? 1 : n;
    for (let i = 0; i < count; i++) {
      deck.push({ type: CARD_TYPE.NUMBER, value: n });
    }
  }
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.FREEZE, value: 0 });
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.FLIP3, value: 0 });
  for (let i = 0; i < 3; i++) deck.push({ type: CARD_TYPE.SC, value: 0 });
  for (const v of [2, 4, 6, 8, 10]) deck.push({ type: CARD_TYPE.MODIFIER, value: v });
  deck.push({ type: CARD_TYPE.X2, value: 0 });
  return deck; // 94 张
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
  }
  return arr;
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { roomCode } = event;

  if (!roomCode) return { success: false, error: '参数不完整' };

  try {
    const roomRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!roomRes || !roomRes.data) {
      return { success: false, error: '房间不存在' };
    }
    const game = roomRes.data;

    // 只有房主才能重置
    if (game.hostId !== OPENID) {
      return { success: false, error: '只有房主才能开启新局' };
    }

    // 只有游戏结束状态才能重置
    if (game.status !== 'game_over') {
      return { success: false, error: '游戏尚未结束' };
    }

    // 重置玩家：清零总分和轮次分，清空牌区，清空座位（需重新选座）
    // left 玩家从列表中移除（已离开的人不再占位）
    const players = game.players
      .filter(p => p.status !== 'left')
      .map(p => ({
        id: p.id,
        name: p.name,
        avatarUrl: p.avatarUrl,
        seat: null,
        totalScore: 0,
        roundScore: 0,
        area: { numbers: [], modifiers: [], hasX2: false, scCount: 0 },
      }));

    await db.collection('games').doc(roomCode).update({
      data: {
        status: 'waiting',
        round: 1,
        currentSeat: null,
        turnStartTime: null,
        players,
        drawPile: shuffle(buildDeck()),
        discardCount: 0,
        f3Active: false,
        f3Target: null,
        f3Remaining: 0,
        f3InitiatorSeat: null,
        pendingAction: null,
        bustInfo: null,
        scUsedInfo: null,
        flip7Info: null,
        actionAlert: null,
        log: [],
      },
    });

    return { success: true };
  } catch (err) {
    console.error('[resetGame]', err);
    return { success: false, error: err.message || '重置游戏失败' };
  }
};
