export const abbeySite = Object.freeze({ x: 0, z: -49 });
export const brookHeight = -1.5;
export const brookEnd = 195;
export const brookZ = x => 82 + 9 * Math.sin(x / 44) + 4 * Math.sin(x / 23);
export const brookWidth = x => 5.8 * Math.min(1, (brookEnd - Math.abs(x)) / 18);
export const roadX = z => 21 * Math.sin((z + 39) / 40) * (1 - Math.exp(-Math.abs(z + 39) / 25))
  + 7 * Math.sin((z + 39) / 26);
export const bridgeX = 4;
export const bridgeZ = brookZ(bridgeX);
export const routeX = z => {
  const crossing = Math.max(0, 1 - Math.abs(z - bridgeZ) / 25);
  const blend = crossing * crossing * (3 - 2 * crossing);
  return roadX(z) * (1 - blend) + bridgeX * blend;
};
