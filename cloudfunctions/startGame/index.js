// ============================================================
// startGame — 开始游戏云函数
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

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

    // ---------- 权限校验 ----------
    if (game.hostId !== OPENID) {
      return { success: false, error: '只有房主才能开始游戏' };
    }
    if (game.status !== 'waiting') {
      return { success: false, error: '游戏已开始' };
    }

    // ---------- 已选座人数 ≥ 2 ----------
    const seatedPlayers = game.players.filter(p => p.seat !== null);
    if (seatedPlayers.length < 2) {
      return { success: false, error: '至少需要 2 名玩家选座后才能开始' };
    }

    // ---------- 找最小座位号 ----------
    const minSeat = Math.min(...seatedPlayers.map(p => p.seat));

    // ---------- 初始化所有玩家状态 ----------
    const players = game.players.map(p => ({
      ...p,
      status: p.seat !== null ? 'active' : p.status,
      totalScore: 0,
      roundScore: 0,
      area: { numbers: [], modifiers: [], hasX2: false, scCount: 0 },
    }));

    await db.collection('games').doc(roomCode).update({
      data: {
        status: 'playing',
        round: 1,
        currentSeat: minSeat,
        turnStartTime: db.serverDate(),
        players,
        f3Active: false,
        f3Target: null,
        f3Remaining: 0,
        f3InitiatorSeat: null,
        pendingAction: null,
        bustInfo: null,
        scUsedInfo: null,
        flip7Info: null,
        actionAlert: null,
        log: [{ msg: `第 1 轮开始！当前玩家：座位 ${minSeat}`, ts: Date.now() }],
      },
    });

    return { success: true, data: { currentSeat: minSeat } };
  } catch (err) {
    console.error('[startGame]', err);
    return { success: false, error: err.message || '开始游戏失败' };
  }
};
