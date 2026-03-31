// ============================================================
// nextRound — 开始下一轮 / 检查游戏结束
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const WIN_SCORE = 200;

function appendLog(log, msg) {
  return [...(log || []), { msg, ts: Date.now() }].slice(-10);
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { roomCode } = event;

  if (!roomCode) return { success: false, error: '参数不完整' };

  try {
    const roomRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!roomRes || !roomRes.data) return { success: false, error: '房间不存在' };

    let game = JSON.parse(JSON.stringify(roomRes.data));
    delete game._id;

    if (game.status !== 'round_end') {
      return { success: false, error: '当前不在轮次结束阶段' };
    }

    // ---- 检查胜利条件 ----
    const maxScore = Math.max(...game.players.filter(p => p.seat !== null).map(p => p.totalScore));
    if (maxScore >= WIN_SCORE) {
      game.status = 'game_over';
      const winners = game.players.filter(p => p.totalScore === maxScore).map(p => p.name);
      game.log = appendLog(game.log, `游戏结束！获胜者：${winners.join('、')}（${maxScore} 分）`);
      await db.collection('games').doc(roomCode).set({ data: game });
      return { success: true, data: { gameOver: true, winners } };
    }

    // ---- 开始新轮 ----
    const newRound = game.round + 1;

    // 清空所有有座位玩家的牌区，累计弃牌（'left' 玩家保持 left 状态）
    let addDiscard = 0;
    const players = game.players.map(p => {
      if (p.seat !== null) {
        const cardCount = (p.area.numbers || []).length + (p.area.modifiers || []).length +
          (p.area.hasX2 ? 1 : 0) + p.area.scCount;
        addDiscard += cardCount;
        return {
          ...p,
          status: p.status === 'left' ? 'left' : 'active',
          roundScore: 0,
          area: { numbers: [], modifiers: [], hasX2: false, scCount: 0 },
        };
      }
      return p;
    });

    // 找最小的 active 座位号作为新轮起始（跳过 left 玩家）
    const activeSeats = players.filter(p => p.seat !== null && p.status === 'active').map(p => p.seat).sort((a, b) => a - b);
    const minSeat = activeSeats[0] || 1;

    game.players = players;
    game.discardCount += addDiscard;
    game.round = newRound;
    game.currentSeat = minSeat;
    game.turnStartTime = db.serverDate();
    game.status = 'playing';
    game.f3Active = false;
    game.f3Target = null;
    game.f3Remaining = 0;
    game.f3InitiatorSeat = null;
    game.pendingAction = null;
    game.bustInfo = null;
    game.scUsedInfo = null;
    game.flip7Info = null;
    game.actionAlert = null;
    game.log = appendLog(game.log, `第 ${newRound} 轮开始！`);

    await db.collection('games').doc(roomCode).set({ data: game });
    return { success: true, data: { gameOver: false, round: newRound } };

  } catch (err) {
    console.error('[nextRound]', err);
    return { success: false, error: err.message || '开始下一轮失败' };
  }
};
