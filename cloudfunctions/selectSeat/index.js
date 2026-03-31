// ============================================================
// selectSeat — 选择 / 更换座位云函数
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { roomCode, seatNumber } = event;

  if (!roomCode || seatNumber == null) {
    return { success: false, error: '参数不完整' };
  }

  try {
    // ---------- 读取房间 ----------
    const roomRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!roomRes || !roomRes.data) {
      return { success: false, error: '房间不存在' };
    }
    const game = roomRes.data;

    if (game.status !== 'waiting') {
      return { success: false, error: '游戏已开始' };
    }

    const seat = Number(seatNumber);
    if (seat < 1 || seat > game.maxSeats) {
      return { success: false, error: `座位号必须在 1~${game.maxSeats} 之间` };
    }

    // ---------- 原子检查：座位是否被他人占用 ----------
    const isTaken = game.players.some(p => p.seat === seat && p.id !== OPENID);
    if (isTaken) {
      return { success: false, error: '该座位已被占用' };
    }

    // ---------- 找到当前玩家并更新座位 ----------
    const playerIdx = game.players.findIndex(p => p.id === OPENID);
    if (playerIdx === -1) {
      return { success: false, error: '您不在该房间中' };
    }

    // 幂等：已经是这个座位
    if (game.players[playerIdx].seat === seat) {
      return { success: true, data: { seat } };
    }

    // 更新该玩家的 seat 字段
    const players = game.players.map(p => {
      if (p.id === OPENID) return { ...p, seat };
      return p;
    });

    await db.collection('games').doc(roomCode).update({
      data: { players },
    });

    return { success: true, data: { seat } };
  } catch (err) {
    console.error('[selectSeat]', err);
    return { success: false, error: err.message || '选座失败' };
  }
};
