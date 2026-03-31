// ============================================================
// app.js — 小程序入口
// ============================================================
App({
  onLaunch() {
    // 初始化云开发
    if (!wx.cloud) {
      console.error('请升级微信客户端版本以支持云开发');
      return;
    }
    wx.cloud.init({
      env: 'cloud1-5goq2pzb6c20649c',
      traceUser: true,
    });

    this._getOpenid();
  },

  // 获取 openid（缓存优先）
  _getOpenid() {
    const cached = wx.getStorageSync('openid');
    if (cached) {
      this.globalData.openid = cached;
      return;
    }
    wx.cloud.callFunction({
      name: 'getOpenid',
      success: res => {
        const openid = res.result && res.result.openid;
        if (openid) {
          this.globalData.openid = openid;
          wx.setStorageSync('openid', openid);
        }
      },
      fail: err => console.error('getOpenid 失败', err),
    });
  },

  globalData: {
    openid: '',
    userInfo: null,
  },
});
