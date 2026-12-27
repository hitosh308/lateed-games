window.CMS.registerEventListener({
  name: 'preSave',
  handler: () => {
    throw new Error('編集機能は WEB-007A 承認後に有効になります。');
  },
});
