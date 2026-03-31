// ============================================================
// autoStay — 服务端超时自动 Stay（防掉线卡死）
// 由在线玩家的前端检测到超时后调用
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const TIMEOUT_MS = 30 * 1000; // 服务端判定超时阈值：30 秒

function calculateScore(area, flip7Bonus = false) {
  const numSum = (area.numbers || []).reduce((s, v) => s + v, 0);
  const modSum = (area.modifiers || []).reduce((s, v) => s + v, 0);
  const multiplier = area.hasX2 ? 2 : 1;
  return numSum * multiplier + modSum + (flip7Bonus ? 15 : 0);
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
  if (seated.length === 0) return false;
  return seated.every(p => p.status === 'stayed' || p.status === 'busted' || p.status === 'left');
}

function appendLog(log, msg) {
  return [...(log || []), { msg, ts: Date.now() }].slice(-10);
}

exports.main = async (event, context) => {
  const { roomCode, expectSeat } = event;

  if (!roomCode) return { success: false, error: '参数不完整' };

  try {
    const roomRes = await db.collection('games').doc(roomCode).get().catch(() => null);
    if (!roomRes || !roomRes.data) return { success: false, error: '房间不存在' };

    let game = JSON.parse(JSON.stringify(roomRes.data));
    delete game._id;

    // ---- 乐观锁：当前座位必须与调用者期望的一致 ----
    if (game.currentSeat !== expectSeat) {
      // 座位已变化，说明玩家已操作或已被其他客户端触发，幂等返回成功
      return { success: true, data: { skipped: true } };
    }

    if (game.status !== 'playing') {
      return { success: true, data: { skipped: true } };
    }

    // ---- 服务端时间校验：turnStartTime 必须超过 TIMEOUT_MS ----
    if (!game.turnStartTime) {
      // 没有 turnStartTime（旧数据兼容），直接执行
    } else {
      const turnStart = new Date(game.turnStartTime).getTime();
      const now = Date.now();
      if (now - turnStart < TIMEOUT_MS) {
        // 还没到超时时间，不执行
        return { success: true, data: { skipped: true, reason: 'not_timeout' } };
      }
    }

    // ---- 找到当前玩家 ----
    const currentPlayer = game.players.find(p => p.seat === game.currentSeat);
    if (!currentPlayer) return { success: true, data: { skipped: true } };
    if (currentPlayer.status !== 'active') return { success: true, data: { skipped: true } };

    const pIdx = game.players.findIndex(p => p.seat === game.currentSeat);

    // ---- F3 目标超时：取消 F3 + 自动 Stay ----
    if (game.f3Active && game.f3Target === currentPlayer.id) {
      const initSeat = game.f3InitiatorSeat || game.currentSeat;
      game.f3Active = false;
      game.f3Target = null;
      game.f3Remaining = 0;
      game.f3InitiatorSeat = null;

      const roundScore = calculateScore(game.players[pIdx].area, false);
      game.players[pIdx].status = 'stayed';
      game.players[pIdx].roundScore = roundScore;
      game.players[pIdx].totalScore += roundScore;

      game.bustInfo = null;
      game.scUsedInfo = null;
      game.flip7Info = null;
      game.actionAlert = null;
      game.log = appendLog(game.log, `${currentPlayer.name} F3 超时自动 Stay，本轮得 ${roundScore} 分`);

      if (isRoundOver(game.players)) {
        game.status = 'round_end';
        game.currentSeat = null;
        game.turnStartTime = null;
      } else {
        const next = getNextActiveSeat(game.players, initSeat);
        game.currentSeat = next;
        game.turnStartTime = db.serverDate();
      }

      await db.collection('games').doc(roomCode).set({ data: game });
      return { success: true, data: { autoStayed: currentPlayer.name, f3Cancelled: true } };
    }

    // ---- 普通超时：执行 Stay（逻辑与 stayCard 一致）----
    const roundScore = calculateScore(game.players[pIdx].area, false);
    game.players[pIdx].status = 'stayed';
    game.players[pIdx].roundScore = roundScore;
    game.players[pIdx].totalScore += roundScore;

    game.bustInfo = null;
    game.scUsedInfo = null;
    game.flip7Info = null;
    game.actionAlert = null;
    game.log = appendLog(game.log, `${currentPlayer.name} 超时自动 Stay，本轮得 ${roundScore} 分`);

    // ---- 推进回合 ----
    if (isRoundOver(game.players)) {
      game.status = 'round_end';
      game.currentSeat = null;
      game.turnStartTime = null;
    } else {
      const next = getNextActiveSeat(game.players, game.currentSeat);
      game.currentSeat = next;
      game.turnStartTime = db.serverDate();
    }

    await db.collection('games').doc(roomCode).set({ data: game });
    return { success: true, data: { autoStayed: currentPlayer.name } };

  } catch (err) {
    console.error('[autoStay]', err);
    return { success: false, error: err.message || '自动 Stay 失败' };
  }
};
