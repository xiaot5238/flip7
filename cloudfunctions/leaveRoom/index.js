// ============================================================
// leaveRoom — 离开房间/游戏云函数
// 等待室玩家：从 players[] 移除
// 等待室房主：房间解散（status='dissolved'）
// 游戏中玩家：标记为 'left'，若正好轮到则自动推进
// 游戏中房主：游戏解散（status='dissolved'）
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
  if (seated.length === 0) return false;
  return seated.every(p => p.status === 'stayed' || p.status === 'busted' || p.status === 'left');
}

function appendLog(log, msg) {
  const newLog = [...(log || []), { msg, ts: Date.now() }];
  return newLog.slice(-10);
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext();
  const { roomCode, fromGame } = event;

  if (!roomCode) return { success: false, error: '缺少房间码' };

  try {
    const gameRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!gameRes || !gameRes.data) return { success: true }; // 房间已不存在，忽略

    const game = gameRes.data;
    const isHost = game.hostId === OPENID;
    const isWaiting = game.status === 'waiting';

    // 房主离开：解散（但新局重置的页面跳转不解散）
    const exitRoom = event.exitRoom || false;
    if (isHost) {
      if (fromGame && !exitRoom && (game.status === 'waiting' || game.status === 'game_over')) {
        // waiting: resetGame 已把状态重置，正常的页面跳转
        // game_over 且非主动退出: onNewGame 触发的页面跳转，不解散
        return { success: true };
      }
      await db.collection('games').doc(roomCode).update({
        data: { status: 'dissolved' },
      });
      return { success: true };
    }

    // 普通玩家离开等待室：移除记录
    if (!fromGame && isWaiting) {
      const updatedPlayers = game.players.filter(p => p.id !== OPENID);
      await db.collection('games').doc(roomCode).update({
        data: { players: updatedPlayers },
      });
      return { success: true };
    }

    // 从游戏页面离开：标记为 left，并处理当前回合推进
    const leavingPlayer = game.players.find(p => p.id === OPENID);
    if (!leavingPlayer) return { success: true };

    const updatedPlayers = game.players.map(p =>
      p.id === OPENID ? { ...p, status: 'left' } : p
    );

    const updateData = { players: updatedPlayers };
    updateData.log = appendLog(game.log, `${leavingPlayer.name} 已离开，自动跳过`);

    // 情况 1：该玩家是 selecting_target 的 actor，取消待处理行动
    if (game.status === 'selecting_target' && game.pendingAction && game.pendingAction.actorId === OPENID) {
      updateData.pendingAction = null;
      updateData.status = 'playing';
      if (isRoundOver(updatedPlayers)) {
        updateData.status = 'round_end';
        updateData.currentSeat = null;
      } else {
        // F3 链中离开时，从最初发起者的下一顺位继续
        const refSeat = game.f3InitiatorSeat !== null ? game.f3InitiatorSeat : leavingPlayer.seat;
        const next = getNextActiveSeat(updatedPlayers, refSeat);
        updateData.currentSeat = next;
      }
      // 清除 F3 链状态（若有）
      if (game.f3InitiatorSeat !== null) {
        updateData.f3InitiatorSeat = null;
      }
    }
    // 情况 2：正好轮到该玩家（playing 状态），自动推进
    else if (game.status === 'playing' && leavingPlayer.seat === game.currentSeat) {
      if (isRoundOver(updatedPlayers)) {
        updateData.status = 'round_end';
        updateData.currentSeat = null;
      } else {
        // F3 目标离开时，从最初发起者的下一顺位继续
        const refSeat = game.f3Active ? (game.f3InitiatorSeat || game.currentSeat) : game.currentSeat;
        const next = getNextActiveSeat(updatedPlayers, refSeat);
        updateData.currentSeat = next;
      }
    }

    // 情况 3：该玩家是当前 F3 目标，清除 F3 状态并推进
    if (game.f3Active && game.f3Target === OPENID) {
      updateData.f3Active = false;
      updateData.f3Target = null;
      updateData.f3Remaining = 0;
      updateData.f3InitiatorSeat = null;
      // 如果还没处理过推进（不在情况1/2中），需要推进
      if (!updateData.currentSeat && game.status === 'playing') {
        if (isRoundOver(updatedPlayers)) {
          updateData.status = 'round_end';
          updateData.currentSeat = null;
        } else {
          const refSeat = game.f3InitiatorSeat || leavingPlayer.seat;
          const next = getNextActiveSeat(updatedPlayers, refSeat);
          updateData.currentSeat = next;
        }
      }
    }

    // 回合推进时更新 turnStartTime
    if ('currentSeat' in updateData) {
      updateData.turnStartTime = updateData.currentSeat !== null ? db.serverDate() : null;
    }

    await db.collection('games').doc(roomCode).update({ data: updateData });
    return { success: true };

  } catch (err) {
    console.error('[leaveRoom]', err);
    return { success: false, error: err.message };
  }
};
