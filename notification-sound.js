const NotificationSound = (() => {
  const preference = 'lms-notification-sound';
  let context, lastPlayed = -Infinity, enabled = true;
  try { enabled = localStorage.getItem(preference) !== 'off'; } catch {}

  function unlock(event) {
    if (!event.isTrusted || !enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      context ??= new Audio();
      if (context.state !== 'running') void context.resume().catch(() => {});
    } catch {}
  }

  function play() {
    if (!enabled || context?.state !== 'running' || document.hidden) return;
    const now = context.currentTime;
    if (now - lastPlayed < 0.8) return;
    lastPlayed = now;
    for (const [index, frequency] of [660, 880].entries()) {
      const time = now + index * 0.09;
      const note = context.createOscillator(), volume = context.createGain();
      note.frequency.value = frequency;
      volume.gain.setValueAtTime(0.001, time);
      volume.gain.exponentialRampToValueAtTime(0.075, time + 0.025);
      volume.gain.exponentialRampToValueAtTime(0.001, time + 0.17);
      note.connect(volume).connect(context.destination);
      note.start(time);
      note.stop(time + 0.18);
    }
  }

  for (const event of ['click', 'keydown']) document.addEventListener(event, unlock, {capture:true, passive:true});
  function bind(checkbox) {
    checkbox.checked = enabled;
    checkbox.onchange = event => {
      enabled = checkbox.checked;
      try { localStorage.setItem(preference, enabled ? 'on' : 'off'); } catch {}
      unlock(event);
    };
  }
  return {play, bind};
})();
