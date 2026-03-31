// ============================================================
// createRoom — 创建房间云函数
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// ---------- 牌组常量（云函数内自包含，不依赖 miniprogram 路径）----------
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

// ---------- 生成不重复的 6 位数字房间码 ----------
async function generateRoomCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const res = await db.collection('games').doc(code).get().catch(() => null);
    if (!res || !res.data) return code;
  }
  throw new Error('无法生成唯一房间码');
}

// ============================================================
exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();

  try {
    const { name = '玩家', avatarUrl = '' } = event;

    const roomCode = await generateRoomCode();
    const drawPile = shuffle(buildDeck());

    const gameDoc = {
      _id: roomCode,
      status: 'waiting',
      hostId: OPENID,
      maxSeats: 6,
      players: [
        {
          id: OPENID,
          name,
          avatarUrl,
          seat: null,       // 未选座
          totalScore: 0,
          roundScore: 0,
          status: 'active',
          area: {
            numbers: [],
            modifiers: [],
            hasX2: false,
            scCount: 0,
          },
        },
      ],
      drawPile,
      discardCount: 0,
      currentSeat: null,
      round: 0,
      f3Active: false,
      f3Target: null,
      f3Remaining: 0,
      pendingAction: null,
      log: [],
      createdAt: db.serverDate(),
    };

    await db.collection('games').add({ data: gameDoc });

    return { success: true, data: { roomCode } };
  } catch (err) {
    console.error('[createRoom]', err);
    return { success: false, error: err.message || '创建房间失败' };
  }
};
