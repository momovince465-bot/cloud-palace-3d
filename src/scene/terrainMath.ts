export interface CameraPreset {
  id: string;
  labelZh: string;
  position: [number, number, number];
  target: [number, number, number];
}

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: 'panorama',
    labelZh: '全景俯览',
    position: [15.5, 16.5, 48.0],
    target: [-1.2, 6.0, -1.8],
  },
  {
    id: 'palace',
    labelZh: '主殿仰视',
    position: [1.2, 6.2, 18.5],
    target: [-2.8, 6.4, -1.5],
  },
  {
    id: 'waterfall',
    labelZh: '飞瀑东阁',
    position: [21, 8.8, 19],
    target: [6.5, 3.6, 0.5],
  },
  {
    id: 'peaks',
    labelZh: '仙山奇峰',
    position: [-23, 18, 28],
    target: [-7.5, 10.5, -6.5],
  },
  {
    id: 'underside',
    labelZh: '云底悬岛',
    position: [22, -7.5, 36],
    target: [0, -1.8, 0],
  },
];

export const ISLAND_BASE_RADIUS = 19.5;

/**
 * Computes the organic contour radius of the floating mountain-island base
 * at a given polar angle so the island looks naturally sculpted rather than circular.
 */
export function islandRadiusAt(angle: number): number {
  return (
    ISLAND_BASE_RADIUS +
    1.8 * Math.sin(angle * 2.0 + 0.4) +
    1.15 * Math.cos(angle * 3.0 - 0.7) +
    0.65 * Math.sin(angle * 5.0 + 1.2)
  );
}

/**
 * Deterministic 2D smooth value noise for natural rock & slope undulation.
 */
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function smoothNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number): number {
  return (
    0.55 * smoothNoise2D(x, z) +
    0.3 * smoothNoise2D(x * 2.1 + 7.3, z * 2.1 - 3.1) +
    0.15 * smoothNoise2D(x * 4.3 - 2.1, z * 4.3 + 5.7)
  );
}

/**
 * Returns the X center of the winding mountain river at a given Z coordinate.
 * Flows from the rear-right waterfall gorge (x ~ 8.5, z ~ -4) around foreground rocks (z ~ 10..18).
 */
export function riverCenterXAt(z: number): number {
  // Starts near x=8.2 around z=-4, bends inward toward x=2.2 around z=7, then sweeps out to x=4.5 at z=18
  const t = Math.max(0, Math.min(1, (z + 6) / 24));
  return 8.0 - 5.2 * Math.sin(t * Math.PI * 0.88) + 1.1 * Math.cos(t * Math.PI * 1.8);
}

export function riverHalfWidthAt(z: number): number {
  const t = Math.max(0, Math.min(1, (z + 6) / 24));
  return 1.35 + t * 1.45;
}

export function isInRiverChannel(x: number, z: number): boolean {
  if (z < -4.5 || z > 19.5) return false;
  const cx = riverCenterXAt(z);
  const hw = riverHalfWidthAt(z);
  return Math.abs(x - cx) <= hw;
}

function gaussianBump(
  x: number,
  z: number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  height: number,
): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  const d2 = dx * dx + dz * dz;
  if (d2 > 6.0) return 0;
  return height * Math.exp(-d2);
}

export const ARCH_LAYOUT = {
  UPPER_DECK_WORLD_Y: 3.7,
  PALACE_X: -2.6,
  PALACE_Z: -1.6,
  PALACE_ROT_Y: 0,
  EAST_X: 8.4,
  EAST_Z: -1.6,
  EAST_ROT_Y: 0,
  COURTYARD_Y: 1.6,
  LOWER_TERRACE_Y: 1.15,
  EAST_BANK_Y: 1.6,
} as const;

export const ARCH_ELEVATIONS = {
  COURTYARD_Y: ARCH_LAYOUT.COURTYARD_Y,
  LOWER_TERRACE_Y: ARCH_LAYOUT.LOWER_TERRACE_Y,
  EAST_BANK_Y: ARCH_LAYOUT.EAST_BANK_Y,
  UPPER_DECK_WORLD_Y: ARCH_LAYOUT.UPPER_DECK_WORLD_Y,
} as const;

function pointToSegmentDist(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const len2 = vx * vx + vz * vz;
  if (len2 < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2));
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}

function worldToLocalXZ(
  wx: number,
  wz: number,
  ax: number,
  az: number,
  rotY: number,
): [number, number] {
  const dx = wx - ax;
  const dz = wz - az;
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  return [dx * c - dz * s, dx * s + dz * c];
}

/**
 * Signed clearance distance (negative = inside footprint) from any world (x, z)
 * point to the upper palace complex, wings, covered gallery, and east pavilion.
 */
export function distanceToUpperPalaceEnvelope(x: number, z: number): number {
  const boxSDF = (px: number, pz: number, minX: number, maxX: number, minZ: number, maxZ: number) => {
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const hx = (maxX - minX) * 0.5;
    const hz = (maxZ - minZ) * 0.5;
    const dx = Math.abs(px - cx) - hx;
    const dz = Math.abs(pz - cz) - hz;
    const out = Math.hypot(Math.max(dx, 0), Math.max(dz, 0));
    const inside = Math.min(Math.max(dx, dz), 0);
    return out + inside;
  };

  const [plx, plz] = worldToLocalXZ(
    x,
    z,
    ARCH_LAYOUT.PALACE_X,
    ARCH_LAYOUT.PALACE_Z,
    ARCH_LAYOUT.PALACE_ROT_Y,
  );
  const dMain = boxSDF(plx, plz, -4.8, 4.8, -3.8, 3.8);
  const dLeftWing = boxSDF(plx, plz, -7.8, -4.4, -2.5, 2.2);
  const dRearWing = boxSDF(plx, plz, -4.4, -0.1, -7.8, -3.8);

  const [elx, elz] = worldToLocalXZ(
    x,
    z,
    ARCH_LAYOUT.EAST_X,
    ARCH_LAYOUT.EAST_Z,
    ARCH_LAYOUT.EAST_ROT_Y,
  );
  const dEast = boxSDF(elx, elz, -3.25, 3.25, -2.95, 2.95);

  const dCorridor = pointToSegmentDist(x, z, 2.2, -1.2, 5.4, -1.2) - 1.35;

  return Math.min(dMain, dLeftWing, dRearWing, dEast, dCorridor);
}

/**
 * Gently pushes a mountain vertex outside the palace+wings+corridor clearance zone
 * so sculpted crags frame behind the palaces with open air rather than intersecting eaves.
 */
export function pushMountainOutsidePalace(
  wx: number,
  wz: number,
  anchorX: number,
  anchorZ: number,
  minClearance = 1.6,
): [number, number] {
  const sdf = distanceToUpperPalaceEnvelope(wx, wz);
  if (sdf >= minClearance) return [wx, wz];

  // Push outward away from the nearest architectural center along peak-to-vertex or center-to-peak vector
  let dirX = anchorX - ARCH_LAYOUT.PALACE_X;
  let dirZ = anchorZ - ARCH_LAYOUT.PALACE_Z;
  if (anchorX > 3.5) {
    dirX = anchorX - ARCH_LAYOUT.EAST_X;
    dirZ = anchorZ - ARCH_LAYOUT.EAST_Z;
  }
  const len = Math.hypot(dirX, dirZ) || 1;
  dirX /= len;
  dirZ /= len;

  const pushDist = minClearance - sdf + 0.15;
  return [wx + dirX * pushDist, wz + dirZ * pushDist];
}

export interface RidgeStation {
  x: number;
  z: number;
  y: number;
  steepSpan: number;
  gentleSpan: number;
  crestHalfWidth: number;
}

export interface SampledRidgePoint extends RidgeStation {
  tx: number;
  tz: number;
  nx: number;
  nz: number;
}

/**
 * Smoothly samples a multi-station mountain ridge spine (`次峰 — 主峰 — 山脊`),
 * returning position, crest elevation, asymmetric left/right spans, and 2D unit tangent/normal.
 */
export function sampleRidgeSpine(stations: RidgeStation[], u: number): SampledRidgePoint {
  const count = stations.length;
  if (count === 0) {
    return { x: 0, z: 0, y: 0, steepSpan: 3, gentleSpan: 4.5, crestHalfWidth: 0.7, tx: 1, tz: 0, nx: 0, nz: 1 };
  }
  if (count === 1) {
    return { ...stations[0], tx: 1, tz: 0, nx: 0, nz: 1 };
  }

  const clamped = Math.max(0, Math.min(1, u));
  const scaled = clamped * (count - 1);
  const idx = Math.min(count - 2, Math.floor(scaled));
  const f = scaled - idx;
  // Cosine-eased Catmull-style interpolation for natural ridge saddles & crests
  const smoothF = f * f * (3 - 2 * f);

  const p0 = stations[Math.max(0, idx - 1)];
  const p1 = stations[idx];
  const p2 = stations[idx + 1];
  const p3 = stations[Math.min(count - 1, idx + 2)];

  const catmull = (a: number, b: number, c: number, d: number, t: number) => {
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      0.5 *
      (2 * b +
        (-a + c) * t +
        (2 * a - 5 * b + 4 * c - d) * t2 +
        (-a + 3 * b - 3 * c + d) * t3)
    );
  };

  const x = catmull(p0.x, p1.x, p2.x, p3.x, f);
  const z = catmull(p0.z, p1.z, p2.z, p3.z, f);
  const y = p1.y + (p2.y - p1.y) * smoothF;
  const steepSpan = p1.steepSpan + (p2.steepSpan - p1.steepSpan) * smoothF;
  const gentleSpan = p1.gentleSpan + (p2.gentleSpan - p1.gentleSpan) * smoothF;
  const crestHalfWidth = p1.crestHalfWidth + (p2.crestHalfWidth - p1.crestHalfWidth) * smoothF;

  // Finite-difference tangent along spline for stable cross-section normal
  const eps = 0.008;
  const uA = Math.max(0, clamped - eps);
  const uB = Math.min(1, clamped + eps);
  const evalXZ = (uu: number): [number, number] => {
    const sc = uu * (count - 1);
    const i = Math.min(count - 2, Math.floor(sc));
    const tf = sc - i;
    const s0 = stations[Math.max(0, i - 1)];
    const s1 = stations[i];
    const s2 = stations[i + 1];
    const s3 = stations[Math.min(count - 1, i + 2)];
    return [catmull(s0.x, s1.x, s2.x, s3.x, tf), catmull(s0.z, s1.z, s2.z, s3.z, tf)];
  };
  const [ax, az] = evalXZ(uA);
  const [bx, bz] = evalXZ(uB);
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const tx = dx / len;
  const tz = dz / len;

  return {
    x,
    z,
    y,
    steepSpan,
    gentleSpan,
    crestHalfWidth,
    tx,
    tz,
    nx: -tz,
    nz: tx,
  };
}

/**
 * Authoritative terrain heightfield for the top surface of the floating island.
 * Every palace platform, tree, rock, bridge, and figure queries this function
 * so all objects rest flush on the ground with zero floating or clipping.
 */
export function groundHeightAt(x: number, z: number): number {
  // Base gentle slope: higher in back-left (-x, -z), lower in front-right (+x, +z)
  let h = 0.7 - x * 0.055 - z * 0.085;

  // Main Palace flat terrace plateau around (-2.6, -1.6)
  const palaceDist = Math.hypot((x - ARCH_LAYOUT.PALACE_X) / 6.8, (z - ARCH_LAYOUT.PALACE_Z) / 5.2);
  const palaceBlend = Math.exp(-Math.pow(Math.max(0, palaceDist - 0.74), 2) * 3.4);
  const palaceTargetHeight = 2.55;

  // Front courtyard plateau around (-2.5, 5.2)
  const courtDist = Math.hypot((x + 2.5) / 4.4, (z - 5.2) / 3.0);
  const courtBlend = Math.exp(-Math.pow(Math.max(0, courtDist - 0.62), 2) * 3.5);
  const courtTargetHeight = 1.2;

  // East Pavilion plateau around (8.4, -0.4)
  const eastDist = Math.hypot((x - ARCH_LAYOUT.EAST_X) / 3.8, (z - ARCH_LAYOUT.EAST_Z) / 3.4);
  const eastBlend = Math.exp(-Math.pow(Math.max(0, eastDist - 0.68), 2) * 3.5);
  const eastTargetHeight = 2.05;

  // Rear-left grand mountain massif base rise (gentle foundation under chiseled ridges, no smooth dome overflow)
  h += gaussianBump(x, z, -12.4, -9.8, 5.4, 4.6, 5.4);
  h += gaussianBump(x, z, -6.8, -12.0, 4.8, 3.9, 4.2);
  h += gaussianBump(x, z, -14.4, -3.6, 3.6, 4.0, 3.0);

  // Right-side waterfall cliff ridge set back behind East Pavilion
  h += gaussianBump(x, z, 12.2, -7.2, 3.8, 3.6, 4.2);
  h += gaussianBump(x, z, 14.2, 2.0, 3.2, 4.0, 2.0);

  // Foreground framing knolls (outside Lower West Viewing Terrace and right bank)
  h += gaussianBump(x, z, -12.6, 8.2, 3.2, 3.4, 2.1);
  h += gaussianBump(x, z, 9.8, 10.0, 3.6, 3.4, 1.8);

  // West Viewing Terrace clearing plateau around (-7.95, 7.0)
  const lowerTerraceDist = Math.hypot((x + 7.95) / 2.95, (z - 7.0) / 4.65);
  const lowerTerraceBlend = Math.exp(-Math.pow(Math.max(0, lowerTerraceDist - 0.68), 2) * 3.8);
  const lowerTerraceGroundTarget = 0.42;

  // Organic mineral rock undulation outside flat terraces
  const noiseVal = (fbm2D(x * 0.22 + 3.1, z * 0.22 - 1.7) - 0.45) * 1.1;
  h += noiseVal;

  // Blend in flat architectural terraces so palaces sit cleanly level
  h = h * (1 - palaceBlend * 0.94) + palaceTargetHeight * (palaceBlend * 0.94);
  h = h * (1 - courtBlend * 0.88) + courtTargetHeight * (courtBlend * 0.88);
  h = h * (1 - eastBlend * 0.9) + eastTargetHeight * (eastBlend * 0.9);
  h = h * (1 - lowerTerraceBlend * 0.86) + lowerTerraceGroundTarget * (lowerTerraceBlend * 0.86);

  // Carve winding river channel from waterfall gorge (-4 < z < 19)
  if (z > -5.5) {
    const cx = riverCenterXAt(z);
    const hw = riverHalfWidthAt(z);
    const dist = Math.abs(x - cx);
    if (dist < hw * 1.75) {
      const carve = Math.cos(Math.min(1, dist / (hw * 1.75)) * Math.PI * 0.5);
      h -= carve * carve * 1.45;
    }
  }

  // Taper down slightly at the very rim of the floating island
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const maxR = islandRadiusAt(angle);
  if (r > maxR * 0.82) {
    const edgeT = Math.min(1, (r - maxR * 0.82) / (maxR * 0.22));
    h -= edgeT * edgeT * 1.35;
  }

  return h;
}

/**
 * Checks that a foliage or boulder placement stays strictly clear of the river channel,
 * palace decks, covered corridor, walkable terraces, staircases, and bridges
 * (including tree crown spread margin so branches never clip railings or eaves).
 */
export function isClearForPlant(x: number, z: number, riverMargin = 1.25): boolean {
  // 1. River channel exclusion
  if (z >= -5.5 && z <= 19.5) {
    const cx = riverCenterXAt(z);
    const hw = riverHalfWidthAt(z);
    if (Math.abs(x - cx) < hw + riverMargin) return false;
  }

  // 2. Island outer rim margin
  const r = Math.hypot(x, z);
  const maxR = islandRadiusAt(Math.atan2(z, x));
  if (r > maxR - 1.45) return false;

  // 3. Upper palace complex, side wings, east pavilion & covered corridor clearance (with canopy margin)
  if (distanceToUpperPalaceEnvelope(x, z) < 1.55) return false;

  // 4. Front courtyard & grand stair footprint
  if (x >= -6.2 && x <= 1.0 && z >= 2.1 && z <= 7.9) return false;

  // 5. West viewing terrace & stairs footprint
  if (x >= -10.0 && x <= -5.4 && z >= 3.6 && z <= 12.6) return false;

  // 6. Stream bridge, east pavilion stair & east forecourt stone terrace
  if (x >= -0.4 && x <= 10.6 && z >= 1.0 && z <= 7.8) return false;

  return true;
}
