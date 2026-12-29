export const portraitQuery = '(pointer: coarse) and (orientation: portrait) and (max-width: 900px)';
export const portraitBlocked = () => matchMedia(portraitQuery).matches;
export function mobileExperience({ stop, closePanel, message }) {
  const media = matchMedia(portraitQuery);
  function update() {
    const blocked = media.matches;
    document.body.classList.toggle('portrait-mode', blocked);
    document.getElementById('rotate-notice').hidden = !blocked;
    if (blocked) { stop(); closePanel(); }
  }
  async function immersive() {
    // Must originate in a click/submit. Both APIs may legitimately be absent.
    try { if (!document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen(); } catch {}
    let locked = false;
    try { if (screen.orientation?.lock) { await screen.orientation.lock('landscape'); locked = true; } } catch {}
    update();
    if (!locked && media.matches) document.getElementById('rotate-status').textContent = 'Браузер не разрешил автоматический поворот. Поверните телефон вручную и проверьте автоповорот в настройках.';
    else if (!document.fullscreenElement && !media.matches) message('Полноэкранный режим недоступен в этом браузере. Можно продолжать играть.');
  }
  document.getElementById('fullscreen').addEventListener('click', immersive);
  document.getElementById('rotate-fullscreen').addEventListener('click', immersive);
  media.addEventListener('change', update);
  window.addEventListener('resize', update);
  document.addEventListener('fullscreenchange', update);
  update();
  return { immersive };
}
