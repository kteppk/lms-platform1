const LOGIN = '/index.html';

export class AuthGuard {
  constructor(onDenied = () => {}) {
    this.onDenied = onDenied;
    this.pending = null;
    this.denied = false;
    this.timer = null;
  }

  verifyAdmin() {
    if (this.denied) return Promise.resolve(false);
    if (this.pending) return this.pending;
    this.pending = this.check().finally(() => { this.pending = null; });
    return this.pending;
  }

  async check() {
    try {
      const response = await fetch('/api/auth/verify-admin', {
        method: 'GET', credentials: 'include', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10000),
      });
      if (response.ok && (await response.json()).ok === true) return true;
    } catch {}
    this.denied = true;
    this.stop();
    this.onDenied();
    location.replace(LOGIN);
    return false;
  }

  async request(path, options) {
    if (this.denied) throw new Error('Доступ к редактору закрыт.');
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin) throw new Error('Данные карт доступны только на текущем домене.');
    const init = { ...options, credentials: 'include', cache: 'no-store', redirect: 'error' };
    let response = await fetch(url, init);
    if (response.status === 403 && await this.verifyAdmin()) response = await fetch(url, init);
    return response;
  }

  start() {
    this.timer ??= setInterval(() => void this.verifyAdmin(), 90_000);
    this.focusCheck ??= () => { if (!document.hidden) void this.verifyAdmin(); };
    document.addEventListener('visibilitychange', this.focusCheck);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.focusCheck) document.removeEventListener('visibilitychange', this.focusCheck);
  }
}

async function start() {
  let editor;
  const guard = new AuthGuard(() => editor?.lock());
  if (!await guard.verifyAdmin()) return;
  try {
    const { LevelEditor } = await import('./LevelEditor.js');
    editor = new LevelEditor(guard);
    await editor.initialize();
    guard.start();
    window.addEventListener('pagehide', () => {
      guard.stop();
      editor.lock();
    }, { once: true });
    window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  } catch (error) {
    editor?.lock();
    console.error('Не удалось запустить редактор', error);
    document.getElementById('loading').textContent = 'Редактор не запустился. Проверьте поддержку WebGL 2 и обновите страницу.';
    document.getElementById('loading').hidden = false;
  }
}

if (typeof document !== 'undefined' && document.getElementById('loading')) void start();
