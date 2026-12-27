if (window.location.hostname === '127.0.0.1') {
  startPrototype();
}

async function startPrototype() {
  const status = document.getElementById('prototype-status');
  const message = document.getElementById('prototype-message');

  try {
    const response = await fetch('/api/v1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'info' }),
    });
    if (!response.ok) return;

    const { type, publish_modes: modes } = await response.json();
    if (type !== 'local_git' || !modes?.includes('editorial_workflow')) return;

    window.CMS_MANUAL_INIT = true;
    const script = document.createElement('script');
    script.src = './vendor/decap-cms.js';
    script.onload = () => {
      if (!window.CMS) {
        message.textContent = 'Decap CMS の初期化に失敗しました。';
        return;
      }
      window.CMS.init();
      status.remove();
    };
    script.onerror = () => {
      message.textContent = 'Decap CMS を読み込めませんでした。試作用サーバーの依存関係を確認してください。';
    };
    document.head.append(script);
  } catch {
    message.textContent = '編集画面は npm --prefix cms-prototype run local で起動したサーバーから開いてください。';
  }
}
