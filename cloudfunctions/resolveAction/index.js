// ============================================================
// resolveAction — 处理 Freeze! / Flip 3! / give_sc 目标选择
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

function calculateScore(area) {
  const numSum = (area.numbers || []).reduce((s, v) => s + v, 0);
  const modSum = (area.modifiers || []).reduce((s, v) => s + v, 0);
  const multiplier = area.hasX2 ? 2 : 1;
  return numSum * multiplier + modSum;
}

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
  const { OPENID } = cloud.getWXContext();
  const { roomCode, targetId } = event;

  if (!roomCode || !targetId) return { success: false, error: '参数不完整' };

  try {
    const roomRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!roomRes || !roomRes.data) return { success: false, error: '房间不存在' };

    let game = JSON.parse(JSON.stringify(roomRes.data));
    delete game._id;

    if (game.status !== 'selecting_target') {
      return { success: false, error: '当前不在目标选择阶段' };
    }

    const action = game.pendingAction;
    if (!action) return { success: false, error: '无待处理行动' };

    // ---- 权限校验：只有 actorId 或 超时触发者 可以执行 ----
    if (action.actorId !== OPENID) {
      return { success: false, error: '无权处理该行动' };
    }

    // ---- 目标合法性校验 ----
    if (!action.eligibleTargets.includes(targetId)) {
      return { success: false, error: '目标玩家不合法' };
    }

    const targetIdx = game.players.findIndex(p => p.id === targetId);
    if (targetIdx === -1) return { success: false, error: '目标玩家不存在' };

    const actorPlayer = game.players.find(p => p.id === action.actorId);
    const targetPlayer = game.players[targetIdx];

    // 验证目标玩家仍然活跃（可能在选择期间已离开）
    if (targetPlayer.status === 'left') {
      return { success: false, error: '目标玩家已离开，请重新选择' };
    }

    // ======================================================
    // 按行动类型处理
    // ======================================================

    if (action.type === 'freeze') {
      // ---- Freeze!：目标立刻 Stay ----
      const rs = calculateScore(targetPlayer.area);
      game.players[targetIdx].status = 'stayed';
      game.players[targetIdx].roundScore = rs;
      game.players[targetIdx].totalScore += rs;
      game.log = appendLog(game.log, `${actorPlayer.name} 冻结了 ${targetPlayer.name}，${targetPlayer.name} 本轮得 ${rs} 分`);
      game.actionAlert = { type: 'freeze', actorName: actorPlayer.name, targetId };

      // 清除 pendingAction
      game.pendingAction = null;
      game.status = 'playing';

      if (isRoundOver(game.players)) {
        game.status = 'round_end';
        game.currentSeat = null;
      } else if (game.f3Active) {
        // F3 过程中抽到 Freeze!，这张牌算 F3 的一次抽牌
        game.f3Remaining -= 1;
        const f3TargetPlayer = game.players.find(p => p.id === game.f3Target);
        const f3TargetStillActive = f3TargetPlayer && f3TargetPlayer.status === 'active';

        if (!f3TargetStillActive || game.f3Remaining <= 0) {
          // F3 目标已被冻结/爆牌/离开，或 F3 次数用完 → 结束 F3
          const initSeat = game.f3InitiatorSeat || actorPlayer.seat;
          game.f3Active = false;
          game.f3Target = null;
          game.f3Remaining = 0;
          game.f3InitiatorSeat = null;
          const next = getNextActiveSeat(game.players, initSeat);
          if (next === null) {
            game.status = 'round_end';
            game.currentSeat = null;
          } else {
            game.currentSeat = next;
          }
        } else {
          // F3 继续，回到 f3Target 座位
          game.currentSeat = f3TargetPlayer.seat;
        }
      } else {
        // 推进回合（从 actorId 的 currentSeat 开始找下一个）
        game.currentSeat = getNextActiveSeat(game.players, actorPlayer.seat);
      }

    } else if (action.type === 'f3') {
      // ---- Flip 3!：设置 F3 状态，跳到目标玩家 ----
      if (game.f3InitiatorSeat === null) {
        game.f3InitiatorSeat = actorPlayer.seat;
      }
      game.f3Active = true;
      game.f3Target = targetId;
      game.f3Remaining = 3;
      game.pendingAction = null;
      game.status = 'playing';
      game.currentSeat = targetPlayer.seat;
      game.log = appendLog(game.log, `${actorPlayer.name} 选择 ${targetPlayer.name} 强制抽 3 张！`);
      game.actionAlert = { type: 'f3', actorName: actorPlayer.name, targetId };

    } else if (action.type === 'give_sc') {
      // ---- give_sc：目标获得 SC ----
      game.players[targetIdx].area.scCount = Math.min(game.players[targetIdx].area.scCount + 1, 1);
      game.log = appendLog(game.log, `${actorPlayer.name} 将多余的 Second Chance 送给了 ${targetPlayer.name}`);
      game.actionAlert = { type: 'give_sc', actorName: actorPlayer.name, targetId };

      game.pendingAction = null;
      game.status = 'playing';

      if (isRoundOver(game.players)) {
        game.status = 'round_end';
        game.currentSeat = null;
      } else if (game.f3Active) {
        // F3 过程中抽到 SC 送人，这张牌算 F3 的一次抽牌
        game.f3Remaining -= 1;
        const f3TargetPlayer = game.players.find(p => p.id === game.f3Target);
        const f3TargetStillActive = f3TargetPlayer && f3TargetPlayer.status === 'active';

        if (!f3TargetStillActive || game.f3Remaining <= 0) {
          // F3 次数用完或目标不再活跃 → 结束 F3
          const initSeat = game.f3InitiatorSeat || actorPlayer.seat;
          game.f3Active = false;
          game.f3Target = null;
          game.f3Remaining = 0;
          game.f3InitiatorSeat = null;
          const next = getNextActiveSeat(game.players, initSeat);
          if (next === null) {
            game.status = 'round_end';
            game.currentSeat = null;
          } else {
            game.currentSeat = next;
          }
        } else {
          // F3 继续，回到 f3Target 座位
          game.currentSeat = f3TargetPlayer.seat;
        }
      } else {
        // give_sc 后继续当前玩家的回合（不推进）
        game.currentSeat = actorPlayer.seat;
      }
    }

    // 回合推进时更新 turnStartTime
    game.turnStartTime = game.currentSeat !== null ? db.serverDate() : null;

    await db.collection('games').doc(roomCode).set({ data: game });
    return { success: true, data: { actionType: action.type } };

  } catch (err) {
    console.error('[resolveAction]', err);
    return { success: false, error: err.message || '处理行动失败' };
  }
};
