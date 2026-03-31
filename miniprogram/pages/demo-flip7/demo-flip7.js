Page({
  data: {
    showEffect: false,
    cards: [3, 5, 1, 9, 11, 6, 8]
  },
  onTrigger() {
    this.setData({ showEffect: true });
    setTimeout(() => {
      this.setData({ showEffect: false });
    }, 4000);
  },
  onClose() {
    this.setData({ showEffect: false });
  },
  noop() {}
});
