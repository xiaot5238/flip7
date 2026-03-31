// ============================================================
// giveSecondChance — 超时随机送出 Second Chance
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function getNextActiveSeat(players, currentSeat) {
  const activeSeats = players
    .filter(p => p.status === 'active' && p.seat !== null)
    .map(p => p.seat)
    .sort((a, b) => a - b);
  if (activeSeats.length === 0) return null;
  const next = activeSeats.find(s => s > currentSeat);
  return next !== undefined ? next : activeSeats[0];
}

function isRoundOver(players) {
  const seated = players.filter(p => p.seat !== null);
  return seated.length > 0 && seated.every(p => p.status === 'stayed' || p.status === 'busted' || p.status === 'left');
}

function appendLog(log, msg) {
  return [...(log || []), { msg, ts: Date.now() }].slice(-10);
}

exports.main = async (event, context) => {
  const { roomCode } = event;
  // 注意：此函数可由超时触发，不校验 OPENID

  if (!roomCode) return { success: false, error: '参数不完整' };

  try {
    const roomRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!roomRes || !roomRes.data) return { success: false, error: '房间不存在' };

    let game = JSON.parse(JSON.stringify(roomRes.data));
    delete game._id;

    if (game.status !== 'selecting_target') {
      return { success: false, error: '当前不在目标选择阶段' };
    }

    const action = game.pendingAction;
    if (!action || action.type !== 'give_sc') {
      return { success: false, error: '无待处理的 give_sc 行动' };
    }

    // ---- 随机选一个仍然 active 的 eligible target ----
    const actorPlayer = game.players.find(p => p.id === action.actorId);
    // 过滤掉已 left 的玩家，从仍活跃的目标中选
    const activeTargets = action.eligibleTargets.filter(id => {
      const p = game.players.find(x => x.id === id);
      return p && p.status === 'active';
    });

    let chosenTargetId = null;
    if (activeTargets.length > 0) {
      chosenTargetId = activeTargets[Math.floor(Math.random() * activeTargets.length)];
      const targetIdx = game.players.findIndex(p => p.id === chosenTargetId);
      const targetPlayer = game.players[targetIdx];
      game.players[targetIdx].area.scCount = Math.min(game.players[targetIdx].area.scCount + 1, 1);
      game.log = appendLog(game.log, `超时！${actorPlayer.name} 的 Second Chance 随机送给了 ${targetPlayer.name}`);
    } else {
      // 所有目标都已离开，SC 进弃牌堆
      game.discardCount = (game.discardCount || 0) + 1;
      game.log = appendLog(game.log, `超时！无可用目标，${actorPlayer.name} 的 Second Chance 已弃置`);
    }

    game.pendingAction = null;
    game.status = 'playing';

    // 处理回合推进，考虑 F3 状态
    if (isRoundOver(game.players)) {
      game.status = 'round_end';
      game.currentSeat = null;
    } else if (game.f3Active) {
      // F3 过程中送出 SC，回到 F3 目标继续抽牌
      const f3TargetPlayer = game.players.find(p => p.id === game.f3Target);
      if (f3TargetPlayer && f3TargetPlayer.status === 'active') {
        game.currentSeat = f3TargetPlayer.seat;
      } else {
        // F3 目标已不活跃，取消 F3
        const initSeat = game.f3InitiatorSeat || actorPlayer.seat;
        game.f3Active = false;
        game.f3Target = null;
        game.f3Remaining = 0;
        game.f3InitiatorSeat = null;
        game.currentSeat = getNextActiveSeat(game.players, initSeat);
      }
    } else {
      game.currentSeat = actorPlayer.seat;
    }

    // 回合推进时更新 turnStartTime
    game.turnStartTime = game.currentSeat !== null ? db.serverDate() : null;

    await db.collection('games').doc(roomCode).set({ data: game });
    return { success: true, data: { targetId: chosenTargetId } };

  } catch (err) {
    console.error('[giveSecondChance]', err);
    return { success: false, error: err.message || '操作失败' };
  }
};
