// ============================================================
// joinRoom — 加入房间云函数
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { roomCode, name = '玩家', avatarUrl = '' } = event;

  if (!roomCode) return { success: false, error: '请输入房间码' };

  try {
    // ---------- 读取房间 ----------
    const roomRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!roomRes || !roomRes.data) {
      return { success: false, error: '房间不存在' };
    }
    const game = roomRes.data;

    // ---------- 玩家已在房间（包括游戏进行中重新加入）----------
    if (game.players.some(p => p.id === OPENID)) {
      const updatedPlayers = game.players.map(p => {
        if (p.id !== OPENID) return p;
        // 更新头像和昵称；若之前已离开则恢复为 active
        const patch = { name, avatarUrl };
        if (p.status === 'left') {
          patch.status = 'active';
          patch.roundScore = 0;
          patch.area = { numbers: [], modifiers: [], hasX2: false, scCount: 0 };
        }
        return { ...p, ...patch };
      });
      await db.collection('games').doc(roomCode).update({
        data: { players: updatedPlayers },
      });
      return { success: true, data: { roomCode } };
    }

    // ---------- 等待室才允许新玩家加入 ----------
    if (game.status !== 'waiting') {
      return { success: false, error: '游戏已开始，无法加入' };
    }

    // ---------- 座位上限校验 ----------
    if (game.players.length >= game.maxSeats) {
      return { success: false, error: '房间已满' };
    }

    // ---------- 加入玩家 ----------
    const newPlayer = {
      id: OPENID,
      name,
      avatarUrl,
      seat: null,
      totalScore: 0,
      roundScore: 0,
      status: 'active',
      area: {
        numbers: [],
        modifiers: [],
        hasX2: false,
        scCount: 0,
      },
    };

    await db.collection('games').doc(roomCode).update({
      data: {
        players: _.push(newPlayer),
      },
    });

    return { success: true, data: { roomCode } };
  } catch (err) {
    console.error('[joinRoom]', err);
    return { success: false, error: err.message || '加入房间失败' };
  }
};
