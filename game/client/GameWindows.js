let layer = 100;
const windows = new Set();
const clamp = (value, max) => Math.max(0, Math.min(value, Math.max(0, max)));

export function openGameWindow(dialog) {
  const raise = () => { dialog.style.zIndex = ++layer; };
  if (!windows.has(dialog)) {
    windows.add(dialog);
    dialog.classList.add('game-window');
    const header = dialog.querySelector('header');
    header.classList.add('game-window-handle');
    let drag;
    function place(left, top) {
      dialog.classList.add('game-window-positioned');
      dialog.style.left = `${clamp(left, innerWidth - dialog.offsetWidth)}px`;
      dialog.style.top = `${clamp(top, innerHeight - dialog.offsetHeight)}px`;
      dialog.dispatchEvent(new Event('windowposition'));
    }
    dialog.addEventListener('pointerdown', raise);
    dialog.addEventListener('focusin', raise);
    header.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || event.target.closest('button,input,select,textarea,a')) return;
      const { left, top } = dialog.getBoundingClientRect();
      drag = { id: event.pointerId, x: event.clientX - left, y: event.clientY - top };
      header.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    header.addEventListener('pointermove', event => {
      if (drag?.id === event.pointerId) place(event.clientX - drag.x, event.clientY - drag.y);
    });
    header.addEventListener('lostpointercapture', () => { drag = undefined; });
    const fit = () => {
      if (!dialog.open || !dialog.classList.contains('game-window-positioned')) return;
      const { left, top } = dialog.getBoundingClientRect();
      place(left, top);
    };
    dialog.addEventListener('windowlayout', fit);
    window.addEventListener('resize', fit);
    new ResizeObserver(fit).observe(dialog);
  }
  if (!dialog.open) dialog.show();
  raise();
  dialog.dispatchEvent(new Event('windowlayout'));
}

export function closeTopGameWindow() {
  let top;
  for (const dialog of windows) if (dialog.open && (!top || Number(dialog.style.zIndex) > Number(top.style.zIndex))) top = dialog;
  if (top?.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close();
}
