// ============================================================
// kickPlayer — 房主踢人云函数（仅等待室阶段）
// ============================================================
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { roomCode, targetId } = event;

  if (!roomCode || !targetId) return { success: false, error: '参数缺失' };
  if (targetId === OPENID) return { success: false, error: '不能踢自己' };

  try {
    const gameRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!gameRes || !gameRes.data) return { success: false, error: '房间不存在' };

    const game = gameRes.data;
    if (game.hostId !== OPENID) return { success: false, error: '只有房主可以踢人' };
    if (game.status !== 'waiting') return { success: false, error: '游戏已开始，无法踢人' };

    const updatedPlayers = game.players.filter(p => p.id !== targetId);
    await db.collection('games').doc(roomCode).update({
      data: { players: updatedPlayers },
    });

    return { success: true };
  } catch (err) {
    console.error('[kickPlayer]', err);
    return { success: false, error: err.message };
  }
};
