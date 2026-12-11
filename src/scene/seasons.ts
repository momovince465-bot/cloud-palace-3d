export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';

export interface RGB {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
}

export interface SeasonConfig {
  id: SeasonId;
  nameZh: string;
  subtitleZh: string;
  accentHex: string;
  // Sky & atmosphere (brighter, more vivid than aged silk painting)
  skyZenith: RGB;
  skyHorizon: RGB;
  cloudFill: RGB;
  cloudRim: RGB;
  cloudShadow: RGB;
  fogColor: RGB;
  fogDensity: number;
  // Lighting
  sunColor: RGB;
  sunIntensity: number;
  sunPosition: [number, number, number];
  hemiSky: RGB;
  hemiGround: RGB;
  hemiIntensity: number;
  fillColor: RGB;
  fillIntensity: number;
  // Landscape & flora colors (vivid青绿 mineral tones + seasonal transforms)
  mountainMalachite: RGB;
  mountainAzurite: RGB;
  mountainOchre: RGB;
  grassTint: RGB;
  pineCanopy: RGB;
  blossomCanopy: RGB;
  blossomSecondary: RGB;
  waterColor: RGB;
  waterFoam: RGB;
  // Seasonal effects
  snowAmount: number; // 0..1
  petalAmount: number; // 0..1 (spring blossoms)
  leafAmount: number; // 0..1 (autumn maple/ginkgo leaves)
  snowFallAmount: number; // 0..1 (winter snowfall)
  summerMoteAmount: number; // 0..1 (summer fireflies/motes)
  blossomScale: number; // 0..1 kept at 1.0 (zero crown scaling in winter)
  leafRetention: number; // 0..1 (1.0 in lush seasons, ~0.28 in winter for partial leaf drop)
  lanternGlow: number; // 0..1
  particleColorA: RGB;
  particleColorB: RGB;
  particleFallSpeed: number;
  particleSway: number;
}

export interface InterpolatedSeason {
  cycleProgress: number; // 0..4
  primarySeason: SeasonId;
  blendFactor: number;
  skyZenith: RGB;
  skyHorizon: RGB;
  cloudFill: RGB;
  cloudRim: RGB;
  cloudShadow: RGB;
  fogColor: RGB;
  fogDensity: number;
  sunColor: RGB;
  sunIntensity: number;
  sunPosition: [number, number, number];
  hemiSky: RGB;
  hemiGround: RGB;
  hemiIntensity: number;
  fillColor: RGB;
  fillIntensity: number;
  mountainMalachite: RGB;
  mountainAzurite: RGB;
  mountainOchre: RGB;
  grassTint: RGB;
  pineCanopy: RGB;
  blossomCanopy: RGB;
  blossomSecondary: RGB;
  waterColor: RGB;
  waterFoam: RGB;
  snowAmount: number;
  petalAmount: number;
  leafAmount: number;
  snowFallAmount: number;
  summerMoteAmount: number;
  blossomScale: number;
  leafRetention: number;
  lanternGlow: number;
  particleColorA: RGB;
  particleColorB: RGB;
  particleFallSpeed: number;
  particleSway: number;
}

function hex(value: string): RGB {
  const clean = value.replace('#', '');
  const n = parseInt(clean, 16);
  return {
    r: ((n >> 16) & 255) / 255,
    g: ((n >> 8) & 255) / 255,
    b: (n & 255) / 255,
  };
}

export const SEASON_ORDER: SeasonId[] = ['spring', 'summer', 'autumn', 'winter'];

export const SEASONS: Record<SeasonId, SeasonConfig> = {
  spring: {
    id: 'spring',
    nameZh: '春 · 芳菲',
    subtitleZh: '青绿初染 · 桃李映阁',
    accentHex: '#EB8CA8',
    skyZenith: hex('#738E9C'),
    skyHorizon: hex('#E5BE70'),
    cloudFill: hex('#FDF4DE'),
    cloudRim: hex('#BA8741'),
    cloudShadow: hex('#C9A063'),
    fogColor: hex('#E2BF79'),
    fogDensity: 0.003,
    sunColor: hex('#FFE8BA'),
    sunIntensity: 1.46,
    sunPosition: [26, 34, 24],
    hemiSky: hex('#A6CBE0'),
    hemiGround: hex('#8C6738'),
    hemiIntensity: 0.58,
    fillColor: hex('#8CBAD6'),
    fillIntensity: 0.44,
    mountainMalachite: hex('#2B9462'),
    mountainAzurite: hex('#1C5A8C'),
    mountainOchre: hex('#C79148'),
    grassTint: hex('#5B9952'),
    pineCanopy: hex('#18472E'),
    blossomCanopy: hex('#EB94B0'),
    blossomSecondary: hex('#FAD5E1'),
    waterColor: hex('#3A798E'),
    waterFoam: hex('#D8E2DE'),
    snowAmount: 0.0,
    petalAmount: 1.0,
    leafAmount: 0.0,
    snowFallAmount: 0.0,
    summerMoteAmount: 0.0,
    blossomScale: 1.0,
    leafRetention: 1.0,
    lanternGlow: 0.55,
    particleColorA: hex('#FFADC4'),
    particleColorB: hex('#FFF0EB'),
    particleFallSpeed: 0.9,
    particleSway: 1.35,
  },
  summer: {
    id: 'summer',
    nameZh: '夏 · 苍翠',
    subtitleZh: '石青石绿 · 飞瀑晴岚',
    accentHex: '#25B888',
    skyZenith: hex('#3A759E'),
    skyHorizon: hex('#E6C77E'),
    cloudFill: hex('#FFFDF5'),
    cloudRim: hex('#C4944B'),
    cloudShadow: hex('#9EB0BD'),
    fogColor: hex('#D8D8BA'),
    fogDensity: 0.0028,
    sunColor: hex('#FFF2CC'),
    sunIntensity: 1.56,
    sunPosition: [22, 42, 22],
    hemiSky: hex('#7EC0E3'),
    hemiGround: hex('#69733C'),
    hemiIntensity: 0.62,
    fillColor: hex('#76B0D4'),
    fillIntensity: 0.46,
    mountainMalachite: hex('#1E8C5A'),
    mountainAzurite: hex('#17518F'),
    mountainOchre: hex('#B5803B'),
    grassTint: hex('#3B8544'),
    pineCanopy: hex('#133D26'),
    blossomCanopy: hex('#2D9454'),
    blossomSecondary: hex('#58B56A'),
    waterColor: hex('#34758A'),
    waterFoam: hex('#DCE7E5'),
    snowAmount: 0.0,
    petalAmount: 0.0,
    leafAmount: 0.0,
    snowFallAmount: 0.0,
    summerMoteAmount: 1.0,
    blossomScale: 1.0,
    leafRetention: 1.0,
    lanternGlow: 0.35,
    particleColorA: hex('#FFE885'),
    particleColorB: hex('#80EDB8'),
    particleFallSpeed: 0.35,
    particleSway: 1.1,
  },
  autumn: {
    id: 'autumn',
    nameZh: '秋 · 丹枫',
    subtitleZh: '金桂流霞 · 层林尽染',
    accentHex: '#E87A2C',
    skyZenith: hex('#5C6D8A'),
    skyHorizon: hex('#E3A24F'),
    cloudFill: hex('#FCEAD0'),
    cloudRim: hex('#BD652B'),
    cloudShadow: hex('#A16843'),
    fogColor: hex('#DBA96E'),
    fogDensity: 0.0034,
    sunColor: hex('#FFBE6B'),
    sunIntensity: 1.48,
    sunPosition: [34, 24, 22],
    hemiSky: hex('#E6AA67'),
    hemiGround: hex('#784523'),
    hemiIntensity: 0.56,
    fillColor: hex('#8DA2C2'),
    fillIntensity: 0.42,
    mountainMalachite: hex('#3D7D55'),
    mountainAzurite: hex('#235182'),
    mountainOchre: hex('#C97A34'),
    grassTint: hex('#9E7932'),
    pineCanopy: hex('#1B452D'),
    blossomCanopy: hex('#D43B1C'),
    blossomSecondary: hex('#EB9323'),
    waterColor: hex('#3B6B7D'),
    waterFoam: hex('#E2DDD2'),
    snowAmount: 0.0,
    petalAmount: 0.0,
    leafAmount: 1.0,
    snowFallAmount: 0.0,
    summerMoteAmount: 0.0,
    blossomScale: 1.0,
    leafRetention: 0.88,
    lanternGlow: 0.85,
    particleColorA: hex('#E34422'),
    particleColorB: hex('#F0AB2E'),
    particleFallSpeed: 1.25,
    particleSway: 1.7,
  },
  winter: {
    id: 'winter',
    nameZh: '冬 · 瑞雪',
    subtitleZh: '琼阁覆雪 · 寒山凝翠',
    accentHex: '#7DC0EB',
    skyZenith: hex('#4A6B8C'),
    skyHorizon: hex('#CEDCE8'),
    cloudFill: hex('#F5F9FD'),
    cloudRim: hex('#AFC4D8'),
    cloudShadow: hex('#C2D4E4'),
    fogColor: hex('#C3D4E3'),
    fogDensity: 0.0038,
    sunColor: hex('#E8F3FF'),
    sunIntensity: 1.34,
    sunPosition: [24, 28, 28],
    hemiSky: hex('#B5D5F0'),
    hemiGround: hex('#5E7287'),
    hemiIntensity: 0.62,
    fillColor: hex('#8AB0D4'),
    fillIntensity: 0.5,
    mountainMalachite: hex('#2C636B'),
    mountainAzurite: hex('#204878'),
    mountainOchre: hex('#7B797A'),
    grassTint: hex('#788E99'),
    pineCanopy: hex('#163B32'),
    blossomCanopy: hex('#C9798A'),
    blossomSecondary: hex('#B58A7E'),
    waterColor: hex('#4F6E84'),
    waterFoam: hex('#D7E2EC'),
    snowAmount: 1.0,
    petalAmount: 0.0,
    leafAmount: 0.0,
    snowFallAmount: 1.0,
    summerMoteAmount: 0.0,
    blossomScale: 1.0,
    leafRetention: 0.24,
    lanternGlow: 1.0,
    particleColorA: hex('#FFFFFF'),
    particleColorB: hex('#D1E8FF'),
    particleFallSpeed: 1.45,
    particleSway: 0.9,
  },
};

export function lerpNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpRGB(a: RGB, b: RGB, t: number): RGB {
  return {
    r: lerpNumber(a.r, b.r, t),
    g: lerpNumber(a.g, b.g, t),
    b: lerpNumber(a.b, b.b, t),
  };
}

export function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function normalizeCycleProgress(progress: number): number {
  const mod = progress % 4;
  return mod < 0 ? mod + 4 : mod;
}

/**
 * Samples the smoothly interpolated visual atmosphere & mineral pigment palette
 * for any continuous seasonal cycle progress in [0, 4).
 * 0 = Spring, 1 = Summer, 2 = Autumn, 3 = Winter.
 */
export function sampleSeasonState(rawProgress: number): InterpolatedSeason {
  const cycleProgress = normalizeCycleProgress(rawProgress);
  const idxA = Math.floor(cycleProgress) % 4;
  const idxB = (idxA + 1) % 4;
  const rawFrac = cycleProgress - Math.floor(cycleProgress);
  // Hold the pure season cleanly for the first 25% of each phase, then glide smoothly
  const transitionFrac = smoothstep01((rawFrac - 0.15) / 0.85);

  const a = SEASONS[SEASON_ORDER[idxA]];
  const b = SEASONS[SEASON_ORDER[idxB]];

  const primarySeason = rawFrac < 0.5 ? a.id : b.id;

  return {
    cycleProgress,
    primarySeason,
    blendFactor: transitionFrac,
    skyZenith: lerpRGB(a.skyZenith, b.skyZenith, transitionFrac),
    skyHorizon: lerpRGB(a.skyHorizon, b.skyHorizon, transitionFrac),
    cloudFill: lerpRGB(a.cloudFill, b.cloudFill, transitionFrac),
    cloudRim: lerpRGB(a.cloudRim, b.cloudRim, transitionFrac),
    cloudShadow: lerpRGB(a.cloudShadow, b.cloudShadow, transitionFrac),
    fogColor: lerpRGB(a.fogColor, b.fogColor, transitionFrac),
    fogDensity: lerpNumber(a.fogDensity, b.fogDensity, transitionFrac),
    sunColor: lerpRGB(a.sunColor, b.sunColor, transitionFrac),
    sunIntensity: lerpNumber(a.sunIntensity, b.sunIntensity, transitionFrac),
    sunPosition: [
      lerpNumber(a.sunPosition[0], b.sunPosition[0], transitionFrac),
      lerpNumber(a.sunPosition[1], b.sunPosition[1], transitionFrac),
      lerpNumber(a.sunPosition[2], b.sunPosition[2], transitionFrac),
    ],
    hemiSky: lerpRGB(a.hemiSky, b.hemiSky, transitionFrac),
    hemiGround: lerpRGB(a.hemiGround, b.hemiGround, transitionFrac),
    hemiIntensity: lerpNumber(a.hemiIntensity, b.hemiIntensity, transitionFrac),
    fillColor: lerpRGB(a.fillColor, b.fillColor, transitionFrac),
    fillIntensity: lerpNumber(a.fillIntensity, b.fillIntensity, transitionFrac),
    mountainMalachite: lerpRGB(
      a.mountainMalachite,
      b.mountainMalachite,
      transitionFrac,
    ),
    mountainAzurite: lerpRGB(a.mountainAzurite, b.mountainAzurite, transitionFrac),
    mountainOchre: lerpRGB(a.mountainOchre, b.mountainOchre, transitionFrac),
    grassTint: lerpRGB(a.grassTint, b.grassTint, transitionFrac),
    pineCanopy: lerpRGB(a.pineCanopy, b.pineCanopy, transitionFrac),
    blossomCanopy: lerpRGB(a.blossomCanopy, b.blossomCanopy, transitionFrac),
    blossomSecondary: lerpRGB(
      a.blossomSecondary,
      b.blossomSecondary,
      transitionFrac,
    ),
    waterColor: lerpRGB(a.waterColor, b.waterColor, transitionFrac),
    waterFoam: lerpRGB(a.waterFoam, b.waterFoam, transitionFrac),
    snowAmount: lerpNumber(a.snowAmount, b.snowAmount, transitionFrac),
    petalAmount: lerpNumber(a.petalAmount, b.petalAmount, transitionFrac),
    leafAmount: lerpNumber(a.leafAmount, b.leafAmount, transitionFrac),
    snowFallAmount: lerpNumber(a.snowFallAmount, b.snowFallAmount, transitionFrac),
    summerMoteAmount: lerpNumber(a.summerMoteAmount, b.summerMoteAmount, transitionFrac),
    blossomScale: lerpNumber(a.blossomScale, b.blossomScale, transitionFrac),
    leafRetention: lerpNumber(a.leafRetention, b.leafRetention, transitionFrac),
    lanternGlow: lerpNumber(a.lanternGlow, b.lanternGlow, transitionFrac),
    particleColorA: lerpRGB(a.particleColorA, b.particleColorA, transitionFrac),
    particleColorB: lerpRGB(a.particleColorB, b.particleColorB, transitionFrac),
    particleFallSpeed: lerpNumber(
      a.particleFallSpeed,
      b.particleFallSpeed,
      transitionFrac,
    ),
    particleSway: lerpNumber(a.particleSway, b.particleSway, transitionFrac),
  };
}

/**
 * Shortest directional delta between two seasonal progress values on [0, 4).
 */
export function shortestSeasonDelta(current: number, target: number): number {
  const c = normalizeCycleProgress(current);
  const t = normalizeCycleProgress(target);
  let delta = t - c;
  if (delta > 2) delta -= 4;
  if (delta < -2) delta += 4;
  return delta;
}
