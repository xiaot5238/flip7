// ============================================================
// room.js — 等待室页面逻辑
// ============================================================

const app = getApp();
const db = wx.cloud.database();

Page({
  data: {
    roomCode: '',
    maxSeats: 6,
    seats: [],
    unseatedPlayers: [],
    seatedCount: 0,
    isHost: false,
    hostId: '',
    myOpenid: '',
    starting: false,
    gameStatus: 'waiting',
  },

  _watcher: null,
  _isNavigatingToGame: false, // 跳转游戏时不触发 leaveRoom

  onLoad(options) {
    const { roomCode } = options;
    if (!roomCode) { wx.navigateBack(); return; }
    this.setData({ roomCode });
    this._loadRoom();
  },

  onUnload() {
    this._stopWatch();
    if (this._isNavigatingToGame) return;
    // 只在等待室状态下通知服务器离开
    const { roomCode, gameStatus } = this.data;
    if (roomCode && gameStatus === 'waiting') {
      wx.cloud.callFunction({ name: 'leaveRoom', data: { roomCode } });
    }
  },

  // -------- 数据加载 --------

  async _loadRoom() {
    try {
      const openid = app.globalData.openid || wx.getStorageSync('openid');
      this.setData({ myOpenid: openid });

      const roomRes = await db.collection('games').doc(this.data.roomCode).get();
      this._applyGame(roomRes.data);
      this._startWatch();
    } catch (err) {
      console.error('[_loadRoom]', err);
      wx.showToast({ title: '房间不存在', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 1500);
    }
  },

  _applyGame(game) {
    if (!game) return;
    const { players, maxSeats, hostId, status } = game;
    const myOpenid = this.data.myOpenid;

    // 检测房间已解散
    if (status === 'dissolved') {
      this._stopWatch();
      const isHost = hostId === myOpenid;
      wx.showToast({
        title: isHost ? '房间已解散' : '房主已解散房间',
        icon: 'none',
        duration: 2000,
      });
      setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 2000);
      return;
    }

    // 检测自己被踢（不在 players 列表中）
    const isMember = players.some(p => p.id === myOpenid);
    if (!isMember) {
      this._stopWatch();
      wx.showToast({ title: '你已被移出房间', icon: 'none', duration: 2000 });
      setTimeout(() => wx.reLaunch({ url: '/pages/index/index' }), 2000);
      return;
    }

    // 构建座位格子
    const seats = [];
    for (let i = 1; i <= maxSeats; i++) {
      const player = players.find(p => p.seat === i) || null;
      seats.push({ num: i, occupied: !!player, player });
    }

    const unseatedPlayers = players.filter(p => p.seat === null);
    const seatedCount = players.filter(p => p.seat !== null).length;
    const isHost = hostId === myOpenid;

    this.setData({
      seats,
      unseatedPlayers,
      seatedCount,
      isHost,
      hostId,
      maxSeats,
      gameStatus: status,
    });

    if (status === 'playing' || status === 'selecting_target' || status === 'round_end') {
      this._goToGame();
    }
  },

  _goToGame() {
    this._stopWatch();
    this._isNavigatingToGame = true;
    wx.redirectTo({ url: `/pages/game/game?roomCode=${this.data.roomCode}` });
  },

  // -------- 实时监听 --------

  _startWatch() {
    if (this._watcher) return;
    this._watcher = db.collection('games').doc(this.data.roomCode).watch({
      onChange: snapshot => {
        if (snapshot.docs && snapshot.docs.length > 0) {
          this._applyGame(snapshot.docs[0]);
        }
      },
      onError: err => console.error('[room watch error]', err),
    });
  },

  _stopWatch() {
    if (this._watcher) { this._watcher.close(); this._watcher = null; }
  },

  // -------- 座位选择 --------

  async onSelectSeat(e) {
    const seatNumber = e.currentTarget.dataset.seat;
    const { roomCode, seats, myOpenid, isHost } = this.data;
    const cell = seats[seatNumber - 1];

    // 房主点击他人座位 → 踢人
    if (isHost && cell.occupied && cell.player && cell.player.id !== myOpenid) {
      this._confirmKick(cell.player);
      return;
    }

    // 他人已占用的座位（非房主）
    if (cell.occupied && cell.player && cell.player.id !== myOpenid) {
      wx.showToast({ title: '该座位已被占用', icon: 'none' });
      return;
    }

    try {
      const res = await wx.cloud.callFunction({
        name: 'selectSeat',
        data: { roomCode, seatNumber },
      });
      if (!res.result || !res.result.success) {
        wx.showToast({ title: res.result.error || '选座失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[onSelectSeat]', err);
      wx.showToast({ title: '网络异常', icon: 'none' });
    }
  },

  // -------- 踢人（房主专用，等待室） --------

  onTapUnseated(e) {
    const { playerId } = e.currentTarget.dataset;
    const { myOpenid, isHost, unseatedPlayers } = this.data;
    if (!isHost || playerId === myOpenid) return;
    const player = unseatedPlayers.find(p => p.id === playerId);
    if (player) this._confirmKick(player);
  },

  _confirmKick(player) {
    wx.showModal({
      title: '移出房间',
      content: `确定将 ${player.name} 移出房间？`,
      confirmText: '移出',
      confirmColor: '#e94560',
      success: res => {
        if (res.confirm) this._doKick(player.id);
      },
    });
  },

  async _doKick(targetId) {
    try {
      const res = await wx.cloud.callFunction({
        name: 'kickPlayer',
        data: { roomCode: this.data.roomCode, targetId },
      });
      if (!res.result || !res.result.success) {
        wx.showToast({ title: res.result.error || '操作失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[_doKick]', err);
      wx.showToast({ title: '网络异常', icon: 'none' });
    }
  },

  // -------- 开始游戏 --------

  async onStartGame() {
    if (this.data.seatedCount < 2) return;
    this.setData({ starting: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'startGame',
        data: { roomCode: this.data.roomCode },
      });
      if (res.result && !res.result.success) {
        wx.showToast({ title: res.result.error || '开始失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[onStartGame]', err);
      wx.showToast({ title: '网络异常', icon: 'none' });
    } finally {
      this.setData({ starting: false });
    }
  },

  onAvatarError(e) {
    e.target.src = '/assets/default-avatar.png';
  },

  onCopyCode() {
    wx.setClipboardData({
      data: this.data.roomCode,
      success: () => wx.showToast({ title: '房间码已复制', icon: 'success' }),
    });
  },
});
