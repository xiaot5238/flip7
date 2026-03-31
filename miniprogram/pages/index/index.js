// ============================================================
// index.js — 首页逻辑
// ============================================================

const app = getApp();

Page({
  data: {
    userInfo: null,
    nickName: '',
    roomCode: '',
    creating: false,
    joining: false,
    tempAvatarUrl: '',
    showDetailRules: false,
  },

  onLoad() {
    const userInfo = wx.getStorageSync('userInfo');
    if (userInfo) {
      const url = userInfo.avatarUrl || '';
      // 旧版本存的是本地临时路径，无法跨设备访问，强制清除重设
      if (url.startsWith('wxfile://') || url.startsWith('http://tmp') || (!url.startsWith('cloud://') && !url.startsWith('/') && !url.startsWith('https://'))) {
        wx.removeStorageSync('userInfo');
        return;
      }
      this.setData({ userInfo, nickName: userInfo.nickName });
      app.globalData.userInfo = userInfo;
    }
  },

  // -------- 详细规则展开/收起 --------

  onToggleDetailRules() {
    this.setData({ showDetailRules: !this.data.showDetailRules });
  },

  // -------- 用户信息 --------

  async onChooseAvatar(e) {
    const { avatarUrl } = e.detail;
    try {
      const ext = avatarUrl.includes('.') ? avatarUrl.split('.').pop().split('?')[0] : 'jpg';
      const cloudPath = `avatars/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`;
      const uploadRes = await wx.cloud.uploadFile({ cloudPath, filePath: avatarUrl });
      const newUrl = uploadRes.fileID;
      this.setData({ tempAvatarUrl: newUrl });
      // 已有资料时，头像选完立即保存
      const nick = (this.data.nickName || '').trim();
      if (this.data.userInfo && nick) {
        this._saveUserInfo(newUrl, nick);
      }
    } catch (err) {
      console.error('上传头像失败', err);
      this.setData({ tempAvatarUrl: '/assets/default-avatar.png' });
    }
  },

  onNicknameInput(e) {
    this.setData({ nickName: e.detail.value });
  },

  onNicknameBlur() {
    const { nickName, tempAvatarUrl, userInfo } = this.data;
    const trimmed = nickName.trim();
    if (!trimmed) {
      // 昵称为空：恢复原昵称
      if (userInfo) this.setData({ nickName: userInfo.nickName });
      return;
    }
    const avatarUrl = tempAvatarUrl || (userInfo && userInfo.avatarUrl) || '/assets/default-avatar.png';
    // 首次设置需要头像；已有资料直接保存
    if (userInfo || tempAvatarUrl) {
      this._saveUserInfo(avatarUrl, trimmed);
    }
  },

  _saveUserInfo(avatarUrl, nickName) {
    const userInfo = { nickName, avatarUrl };
    this.setData({ userInfo, nickName });
    app.globalData.userInfo = userInfo;
    wx.setStorageSync('userInfo', userInfo);
  },

  // -------- 房间码输入 --------

  onRoomCodeInput(e) {
    const val = e.detail.value.replace(/\D/g, '').slice(0, 6);
    this.setData({ roomCode: val });
  },

  // -------- 创建房间 --------

  async onCreateRoom() {
    const userInfo = this._ensureUserInfo();
    if (!userInfo) return;

    this.setData({ creating: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'createRoom',
        data: { name: userInfo.nickName, avatarUrl: userInfo.avatarUrl },
      });
      if (res.result && res.result.success) {
        wx.navigateTo({ url: `/pages/room/room?roomCode=${res.result.data.roomCode}` });
      } else {
        wx.showToast({ title: res.result.error || '创建失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[onCreateRoom]', err);
      wx.showToast({ title: '网络异常，请重试', icon: 'none' });
    } finally {
      this.setData({ creating: false });
    }
  },

  // -------- 加入房间 --------

  async onJoinRoom() {
    const userInfo = this._ensureUserInfo();
    if (!userInfo) return;
    const { roomCode } = this.data;
    if (roomCode.length !== 6) {
      wx.showToast({ title: '请输入 6 位房间码', icon: 'none' });
      return;
    }

    this.setData({ joining: true });
    try {
      const res = await wx.cloud.callFunction({
        name: 'joinRoom',
        data: { roomCode, name: userInfo.nickName, avatarUrl: userInfo.avatarUrl },
      });
      if (res.result && res.result.success) {
        wx.navigateTo({ url: `/pages/room/room?roomCode=${roomCode}` });
      } else {
        wx.showToast({ title: res.result.error || '加入失败', icon: 'none' });
      }
    } catch (err) {
      console.error('[onJoinRoom]', err);
      wx.showToast({ title: '网络异常，请重试', icon: 'none' });
    } finally {
      this.setData({ joining: false });
    }
  },

  // -------- 内部工具 --------

  _ensureUserInfo() {
    // 已有资料直接返回
    let ui = this.data.userInfo || app.globalData.userInfo;
    if (ui && ui.nickName) return ui;

    // 头像和昵称都已填写但尚未保存（光标还在输入框里）→ 立即保存
    const { tempAvatarUrl, nickName } = this.data;
    const trimmed = (nickName || '').trim();
    if (tempAvatarUrl && trimmed) {
      this._saveUserInfo(tempAvatarUrl, trimmed);
      return { nickName: trimmed, avatarUrl: tempAvatarUrl };
    }

    wx.showToast({ title: '请先设置昵称和头像', icon: 'none' });
    return null;
  },
});
