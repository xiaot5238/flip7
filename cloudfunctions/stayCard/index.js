// ============================================================
// stayCard — 玩家选择 Stay 云函数
// ============================================================
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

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
  const newLog = [...(log || []), { msg, ts: Date.now() }];
  return newLog.slice(-10);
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

    if (game.status !== 'playing') {
      return { success: false, error: '当前不是操作阶段' };
    }

    const currentPlayer = game.players.find(p => p.seat === game.currentSeat);
    if (!currentPlayer) return { success: false, error: '当前座位无玩家' };
    if (currentPlayer.id !== OPENID) return { success: false, error: '还没轮到你' };
    if (currentPlayer.status !== 'active') return { success: false, error: '你已经 Stay 或 Bust' };

    // F3 强制抽牌中不允许 Stay
    if (game.f3Active && game.f3Target === OPENID) {
      return { success: false, error: '强制抽牌中，不能 Stay' };
    }

    // ---- 计算本轮得分 ----
    const pIdx = game.players.findIndex(p => p.id === OPENID);
    const roundScore = calculateScore(game.players[pIdx].area, false);
    game.players[pIdx].status = 'stayed';
    game.players[pIdx].roundScore = roundScore;
    game.players[pIdx].totalScore += roundScore;

    // 清除瞬态事件
    game.bustInfo = null;
    game.scUsedInfo = null;
    game.flip7Info = null;
    game.actionAlert = null;

    game.log = appendLog(game.log, `${currentPlayer.name} 选择 Stay，本轮得 ${roundScore} 分`);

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
    return { success: true, data: { roundScore } };

  } catch (err) {
    console.error('[stayCard]', err);
    return { success: false, error: err.message || 'Stay 操作失败' };
  }
};
