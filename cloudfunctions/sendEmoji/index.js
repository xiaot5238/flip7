// ============================================================
// sendEmoji — 发送表情包云函数（FEAT-01）
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

// 合法表情 ID 列表
const VALID_EMOJI_IDS = [
  'thumbsup', 'ice', 'bomb', 'cry', 'pig', 'facepalm', 'point', 'salute',
];

// 冷却时间（毫秒）
const COOLDOWN_MS = 1500;

// 允许发送表情的游戏状态
const ALLOWED_STATUSES = ['playing', 'selecting_target', 'round_end'];

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { roomCode, emojiId } = event;
  const toSeat = Number(event.toSeat);

  // ---------- 参数校验 ----------
  if (!roomCode || isNaN(toSeat) || !emojiId) {
    return { success: false, error: '参数不完整' };
  }

  if (!VALID_EMOJI_IDS.includes(emojiId)) {
    return { success: false, error: '无效的表情' };
  }

  // ---------- 查询游戏状态 ----------
  let game;
  try {
    const res = await db.collection('games').doc(roomCode).get();
    game = res.data;
  } catch (e) {
    return { success: false, error: '房间不存在' };
  }

  // 检查游戏状态
  if (!ALLOWED_STATUSES.includes(game.status)) {
    return { success: false, error: '当前状态不可发送表情' };
  }

  // 检查发送者在房间内且有座位
  const sender = game.players.find(p => p.id === OPENID && p.seat !== null);
  if (!sender) {
    return { success: false, error: '你不在游戏中' };
  }

  // 检查目标座位存在
  const target = game.players.find(p => p.seat === toSeat);
  if (!target) {
    return { success: false, error: '目标玩家不存在' };
  }

  // ---------- 冷却校验（基于 games.lastEmoji） ----------
  const now = Date.now();
  if (game.lastEmoji && game.lastEmoji.fromSeat === sender.seat) {
    if (now - game.lastEmoji.ts < COOLDOWN_MS) {
      return { success: false, error: '冷却中，请稍后再试' };
    }
  }

  // ---------- 写入 games 文档的 lastEmoji 字段，复用已有 watch 广播给所有玩家 ----------
  try {
    await db.collection('games').doc(roomCode).update({
      data: {
        lastEmoji: {
          fromSeat: sender.seat,
          toSeat,
          emojiId,
          ts: now,
        },
      },
    });
  } catch (e) {
    return { success: false, error: '发送失败' };
  }

  return { success: true };
};
