const families = {
  interface: 'Georgia, serif',
  detail: '"Arial Narrow", Arial, sans-serif',
};

export function canvasFont(role, size, weight = 400) {
  return `${weight} ${size}px ${families[role]}`;
}

export async function loadCanvasFonts() {
  const styles = getComputedStyle(document.documentElement);
  for (const role of Object.keys(families)) {
    families[role] = styles.getPropertyValue(`--font-${role}`).trim() || families[role];
  }
  await Promise.allSettled([
    document.fonts.load(canvasFont('interface', 27, 700), 'Имя героя !?'),
    document.fonts.load(canvasFont('detail', 24, 600), 'Сообщение ёж'),
  ]);
}
