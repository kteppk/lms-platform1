export function spentSkillPoints(learned) {
  return Object.values(learned).reduce((sum, rank) => sum + rank, 0);
}

export function earlierBranchPoints(skill, learned, skills) {
  return Object.entries(learned).reduce((sum, [id, rank]) => {
    const previous = skills[id];
    return previous?.branch === skill.branch && previous.tier < skill.tier ? sum + rank : sum;
  }, 0);
}

export function skillGate(skill, learned, points, level, content) {
  const tier = content.skillTiers[skill.tier];
  if ((learned[skill.id] ?? 0) >= skill.maxRank) return 'Достигнут максимальный ранг.';
  if (level < tier.level) return `Требуется уровень ${tier.level}.`;
  if (earlierBranchPoints(skill, learned, content.skills) < tier.points) {
    return `Нужно вложить ${tier.points} очк. в предыдущие ярусы ветки.`;
  }
  if (points < 1) return 'Нужно очко талантов.';
  return '';
}

export function skillEffect(skill, rank, stats) {
  const { base, perRank, stat, duration = 0, durationPerRank = 0 } = skill.effect;
  const amount = base + (rank - 1) * perRank;
  return { amount: stat && skill.type === 'active' ? amount * stats[stat] : amount,
    duration: duration + (rank - 1) * durationPerRank };
}

export function describeSkill(skill, rank, stats) {
  const { amount, duration } = skillEffect(skill, rank, stats);
  const values = { value: Number(amount.toFixed(1)), percent: Math.round(amount * 100), duration };
  return skill.description.replace(/\{(value|percent|duration)\}/g, (_match, key) => values[key].toLocaleString('ru-RU'));
}
