import * as THREE from 'three';
import type { SceneTextureBundle } from './textures';
import { ARCH_LAYOUT, groundHeightAt } from './terrainMath';
import type { InterpolatedSeason } from './seasons';
import { createWalkableFigures, type WalkEdge, type WalkNode } from './figures';

export interface ArchitectureSystem {
  group: THREE.Group;
  update: (elapsed: number, delta: number, season: InterpolatedSeason) => void;
  dispose: () => void;
}

interface SolidRoofGeometries {
  topGeo: THREE.BufferGeometry;
  soffitGeo: THREE.BufferGeometry;
  fasciaGeo: THREE.BufferGeometry;
  tileLipGeo: THREE.BufferGeometry;
}

/**
 * Computes roof surface height at normalized (u, v) in [0, 1]^2 with a level
 * central main ridge (正脊), unified concave slope (反宇), and restrained
 * upturned corner flying eaves (统一克制弧度飞檐).
 */
function sampleChineseRoofPoint(
  u: number,
  v: number,
  width: number,
  depth: number,
  height: number,
  overhang: number,
  cornerLift: number,
  maxRidgeFrac = 0.35,
): THREE.Vector3 {
  const hw = width * 0.5 + overhang;
  const hd = depth * 0.5 + overhang;
  const ridgeFrac = Math.min(maxRidgeFrac, Math.max(0.18, (width - depth * 0.55) / (2 * hw)));

  const su = u * 2 - 1;
  const sv = v * 2 - 1;
  const nx = Math.abs(su);
  const nz = Math.abs(sv);

  const dxNorm = Math.max(0, (nx - ridgeFrac) / Math.max(0.001, 1 - ridgeFrac));
  const dzNorm = nz;
  const rim = Math.max(dxNorm, dzNorm); // 0 along central ridge spine, 1 at all eaves edges
  const elevFactor = 1 - rim;

  // Restrained, smooth corner uplift following the diagonal hip ridge curve
  const cornerMask = Math.pow(dxNorm * dzNorm, 1.4) * Math.pow(rim, 1.2);
  const flare = cornerMask * 0.065;
  const px = su * hw * (1 + flare);
  const pz = sv * hd * (1 + flare);
  const py = Math.pow(elevFactor, 1.46) * height + cornerMask * cornerLift;

  return new THREE.Vector3(px, py, pz);
}

/**
 * Generates a volumetric, heavy-eave traditional Chinese roof with:
 * - Mineral-glazed tile upper slope (topGeo)
 * - Painted dark cedar soffit underside (soffitGeo)
 * - Upper tile cornice lip (tileLipGeo, 瓦口檐口)
 * - Lower solid timber fascia rim (fasciaGeo, 连檐板)
 */
function createSolidRoofGeometries(
  width: number,
  depth: number,
  height: number,
  overhang: number,
  cornerLift: number,
  eaveThickness = 0.24,
  segments = 18,
  maxRidgeFrac = 0.35,
): SolidRoofGeometries {
  const topPos: number[] = [];
  const midPos: number[] = [];
  const botPos: number[] = [];
  const uvs: number[] = [];
  const topIdx: number[] = [];
  const botIdx: number[] = [];

  for (let iy = 0; iy <= segments; iy++) {
    const v = iy / segments;
    for (let ix = 0; ix <= segments; ix++) {
      const u = ix / segments;
      const p = sampleChineseRoofPoint(
        u,
        v,
        width,
        depth,
        height,
        overhang,
        cornerLift,
        maxRidgeFrac,
      );
      const su = u * 2 - 1;
      const sv = v * 2 - 1;
      const hw = width * 0.5 + overhang;
      const ridgeFrac = Math.min(maxRidgeFrac, Math.max(0.18, (width - depth * 0.55) / (2 * hw)));
      const dxNorm = Math.max(0, (Math.abs(su) - ridgeFrac) / Math.max(0.001, 1 - ridgeFrac));
      const rim = Math.max(dxNorm, Math.abs(sv));
      const localThick = eaveThickness * (1.22 - 0.22 * rim);

      topPos.push(p.x, p.y, p.z);
      midPos.push(p.x, p.y - localThick * 0.38, p.z);
      botPos.push(p.x, p.y - localThick, p.z);
      uvs.push(u * 2.5, v * 2.5);
    }
  }

  const stride = segments + 1;
  for (let iy = 0; iy < segments; iy++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = (iy + 1) * stride + ix;
      const d = c + 1;
      topIdx.push(a, c, b, b, c, d);
      botIdx.push(a, b, c, b, d, c);
    }
  }

  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPos, 3));
  topGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  topGeo.setIndex(topIdx);
  topGeo.computeVertexNormals();

  const soffitGeo = new THREE.BufferGeometry();
  soffitGeo.setAttribute('position', new THREE.Float32BufferAttribute(botPos, 3));
  soffitGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  soffitGeo.setIndex(botIdx);
  soffitGeo.computeVertexNormals();

  const buildBandFromPositions = (upperArr: number[], lowerArr: number[]) => {
    const fPos: number[] = [];
    const fUv: number[] = [];
    const fIdx: number[] = [];

    const addPerimeterEdge = (coords: Array<[number, number]>) => {
      const baseVert = fPos.length / 3;
      for (let i = 0; i < coords.length; i++) {
        const [ix, iy] = coords[i];
        const idx = (iy * stride + ix) * 3;
        fPos.push(upperArr[idx], upperArr[idx + 1], upperArr[idx + 2]);
        fPos.push(lowerArr[idx], lowerArr[idx + 1], lowerArr[idx + 2]);
        const t = i / (coords.length - 1);
        fUv.push(t * 4.0, 1);
        fUv.push(t * 4.0, 0);
      }
      for (let i = 0; i < coords.length - 1; i++) {
        const a = baseVert + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        fIdx.push(a, b, c, b, d, c);
      }
    };

    const frontCoords: Array<[number, number]> = [];
    for (let ix = 0; ix <= segments; ix++) frontCoords.push([ix, segments]);
    addPerimeterEdge(frontCoords);

    const rightCoords: Array<[number, number]> = [];
    for (let iy = segments; iy >= 0; iy--) rightCoords.push([segments, iy]);
    addPerimeterEdge(rightCoords);

    const backCoords: Array<[number, number]> = [];
    for (let ix = segments; ix >= 0; ix--) backCoords.push([ix, 0]);
    addPerimeterEdge(backCoords);

    const leftCoords: Array<[number, number]> = [];
    for (let iy = 0; iy <= segments; iy++) leftCoords.push([0, iy]);
    addPerimeterEdge(leftCoords);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(fUv, 2));
    geo.setIndex(fIdx);
    geo.computeVertexNormals();
    return geo;
  };

  const tileLipGeo = buildBandFromPositions(topPos, midPos);
  const fasciaGeo = buildBandFromPositions(midPos, botPos);

  return { topGeo, soffitGeo, fasciaGeo, tileLipGeo };
}

interface SnowOverlayTarget {
  mat: THREE.Material;
  list: THREE.Mesh[];
}

/**
 * Generates a carved white-marble balustrade segment (白玉栏杆) with lotus post finials
 * and optional winter top-rail snow caps.
 */
function createBalustradeSegment(
  length: number,
  marbleMat: THREE.Material,
  registerGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  height = 0.56,
  postCount?: number,
  includeEndPosts = true,
  snowTarget?: SnowOverlayTarget,
): THREE.Group {
  const g = new THREE.Group();
  const count = postCount ?? Math.max(2, Math.round(length / 0.82) + 1);
  const postGeo = registerGeo(new THREE.BoxGeometry(0.115, height + 0.12, 0.115));
  const capGeo = registerGeo(new THREE.SphereGeometry(0.068, 8, 6));
  const railGeo = registerGeo(new THREE.BoxGeometry(length, 0.08, 0.085));
  const sillGeo = registerGeo(new THREE.BoxGeometry(length, 0.08, 0.135));
  const panelGeo = registerGeo(new THREE.BoxGeometry(length, height * 0.54, 0.052));

  for (let i = 0; i < count; i++) {
    if (!includeEndPosts && (i === 0 || i === count - 1)) continue;
    const x = -length * 0.5 + (i / (count - 1)) * length;
    const post = new THREE.Mesh(postGeo, marbleMat);
    post.position.set(x, (height + 0.12) * 0.5, 0);
    post.castShadow = true;
    post.receiveShadow = true;
    g.add(post);

    const cap = new THREE.Mesh(capGeo, marbleMat);
    cap.position.set(x, height + 0.15, 0);
    g.add(cap);

    if (snowTarget) {
      const snowCap = new THREE.Mesh(registerGeo(new THREE.SphereGeometry(0.088, 8, 5)), snowTarget.mat);
      snowCap.scale.set(1.08, 0.62, 1.08);
      snowCap.position.set(x, height + 0.198, 0);
      g.add(snowCap);
      snowTarget.list.push(snowCap);
    }
  }

  const bottomSill = new THREE.Mesh(sillGeo, marbleMat);
  bottomSill.position.set(0, 0.04, 0);
  bottomSill.receiveShadow = true;
  const topRail = new THREE.Mesh(railGeo, marbleMat);
  topRail.position.set(0, height, 0);
  topRail.castShadow = true;

  const midPanel = new THREE.Mesh(panelGeo, marbleMat);
  midPanel.position.set(0, height * 0.45, 0);
  midPanel.receiveShadow = true;

  g.add(bottomSill, topRail, midPanel);

  if (snowTarget) {
    const snowRail = new THREE.Mesh(
      registerGeo(new THREE.BoxGeometry(length, 0.066, 0.122)),
      snowTarget.mat,
    );
    snowRail.position.set(0, height + 0.064, 0);
    g.add(snowRail);
    snowTarget.list.push(snowRail);
  }

  return g;
}

/**
 * Builds a closed, continuous multi-corner balustrade chain where every corner
 * vertex shares a carved post + lotus finial with zero gaps or loose floating ends.
 */
function buildBalustradeChain(
  pointsXZ: Array<[number, number]>,
  y: number,
  marbleMat: THREE.Material,
  registerGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  height = 0.54,
  snowTarget?: SnowOverlayTarget,
): THREE.Group {
  const chain = new THREE.Group();
  const postGeo = registerGeo(new THREE.BoxGeometry(0.125, height + 0.14, 0.125));
  const capGeo = registerGeo(new THREE.SphereGeometry(0.074, 8, 6));
  const snowCapGeo = snowTarget ? registerGeo(new THREE.SphereGeometry(0.082, 8, 5)) : null;

  for (const [vx, vz] of pointsXZ) {
    const post = new THREE.Mesh(postGeo, marbleMat);
    post.position.set(vx, y + (height + 0.14) * 0.5, vz);
    post.castShadow = true;
    post.receiveShadow = true;
    const cap = new THREE.Mesh(capGeo, marbleMat);
    cap.position.set(vx, y + height + 0.17, vz);
    chain.add(post, cap);

    if (snowTarget && snowCapGeo) {
      const sc = new THREE.Mesh(snowCapGeo, snowTarget.mat);
      sc.scale.set(1.06, 0.56, 1.06);
      sc.position.set(vx, y + height + 0.215, vz);
      chain.add(sc);
      snowTarget.list.push(sc);
    }
  }

  for (let i = 0; i < pointsXZ.length - 1; i++) {
    const [x1, z1] = pointsXZ[i];
    const [x2, z2] = pointsXZ[i + 1];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;

    const seg = createBalustradeSegment(len, marbleMat, registerGeo, height, undefined, false, snowTarget);
    seg.position.set((x1 + x2) * 0.5, y, (z1 + z2) * 0.5);
    seg.rotation.y = -Math.atan2(dz, dx);
    chain.add(seg);
  }

  return chain;
}

/**
 * Builds a solid paved polygonal stone terrace with a carved white-marble top
 * slab and a deep masonry retaining wall embedded cleanly into the slope.
 */
function buildPavedPolygonTerrace(
  pointsXZ: Array<[number, number]>,
  topY: number,
  bottomY: number,
  slabMat: THREE.Material,
  wallMat: THREE.Material,
  registerGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  snowTarget?: SnowOverlayTarget,
): THREE.Group {
  const terrace = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(pointsXZ[0][0], -pointsXZ[0][1]);
  for (let i = 1; i < pointsXZ.length; i++) {
    shape.lineTo(pointsXZ[i][0], -pointsXZ[i][1]);
  }
  shape.closePath();

  const slabThick = 0.18;
  const wallDepth = Math.max(0.4, topY - slabThick - bottomY);

  const wallGeo = registerGeo(
    new THREE.ExtrudeGeometry(shape, { depth: wallDepth, bevelEnabled: false }),
  );
  wallGeo.rotateX(-Math.PI / 2);
  const wallMesh = new THREE.Mesh(wallGeo, wallMat);
  wallMesh.position.y = bottomY;
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;

  const slabGeo = registerGeo(
    new THREE.ExtrudeGeometry(shape, {
      depth: slabThick,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.03,
      bevelSegments: 1,
    }),
  );
  slabGeo.rotateX(-Math.PI / 2);
  const slabMesh = new THREE.Mesh(slabGeo, slabMat);
  slabMesh.position.y = topY - slabThick;
  slabMesh.receiveShadow = true;
  slabMesh.castShadow = true;

  terrace.add(wallMesh, slabMesh);

  // Layered coping-edge snow rims along terrace perimeter (台基边缘积雪)
  if (snowTarget) {
    for (let i = 0; i < pointsXZ.length; i++) {
      const [x1, z1] = pointsXZ[i];
      const [x2, z2] = pointsXZ[(i + 1) % pointsXZ.length];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const rim = new THREE.Mesh(
        registerGeo(new THREE.BoxGeometry(len + 0.08, 0.076, 0.28)),
        snowTarget.mat,
      );
      rim.position.set((x1 + x2) * 0.5, topY + 0.042, (z1 + z2) * 0.5);
      rim.rotation.y = -Math.atan2(dz, dx);
      terrace.add(rim);
      snowTarget.list.push(rim);
    }
  }

  return terrace;
}

/**
 * Builds a grounded stone stairway with side cheeks and sloped marble handrails
 * connecting two exact world elevation planes.
 */
function buildStairFlight(
  startXZ: [number, number],
  endXZ: [number, number],
  startY: number,
  endY: number,
  width: number,
  marbleMat: THREE.Material,
  stoneMat: THREE.Material,
  registerGeo: <T extends THREE.BufferGeometry>(g: T) => T,
): THREE.Group {
  const flight = new THREE.Group();
  const dx = endXZ[0] - startXZ[0];
  const dz = endXZ[1] - startXZ[1];
  const horizLen = Math.hypot(dx, dz);
  const drop = startY - endY;
  const steps = Math.max(4, Math.round(Math.abs(drop) / 0.17));

  flight.position.set(startXZ[0], startY, startXZ[1]);
  flight.rotation.y = Math.atan2(dx, dz);

  const stepDepth = horizLen / steps + 0.08;
  const stepGeo = registerGeo(new THREE.BoxGeometry(width, 0.28, stepDepth));
  for (let s = 0; s < steps; s++) {
    const t = s / (steps - 1);
    const step = new THREE.Mesh(stepGeo, stoneMat);
    step.position.set(0, -0.14 - t * drop, ((s + 0.5) / steps) * horizLen);
    step.castShadow = true;
    step.receiveShadow = true;
    flight.add(step);
  }

  // Deep masonry under-stair skirt so stairs are solid from any underside angle
  const slopeLen = Math.hypot(horizLen, drop);
  const slopeAngle = Math.atan2(drop, horizLen);
  const skirtGeo = registerGeo(new THREE.BoxGeometry(width + 0.24, 1.35, slopeLen));
  const skirt = new THREE.Mesh(skirtGeo, stoneMat);
  skirt.position.set(0, -drop * 0.5 - 0.68, horizLen * 0.5);
  skirt.rotation.x = slopeAngle;
  skirt.receiveShadow = true;
  flight.add(skirt);

  // Sloped marble stair cheeks + terminal posts
  const cheekGeo = registerGeo(new THREE.BoxGeometry(0.18, 0.52, slopeLen + 0.14));
  const postGeo = registerGeo(new THREE.BoxGeometry(0.13, 0.64, 0.13));
  const capGeo = registerGeo(new THREE.SphereGeometry(0.075, 8, 6));
  for (const side of [-1, 1]) {
    const cx = side * (width * 0.5 + 0.09);
    const cheek = new THREE.Mesh(cheekGeo, marbleMat);
    cheek.position.set(cx, -drop * 0.5 + 0.22, horizLen * 0.5);
    cheek.rotation.x = slopeAngle;
    cheek.castShadow = true;
    flight.add(cheek);

    const topPost = new THREE.Mesh(postGeo, marbleMat);
    topPost.position.set(cx, 0.32, 0.04);
    const topCap = new THREE.Mesh(capGeo, marbleMat);
    topCap.position.set(cx, 0.68, 0.04);

    const botPost = new THREE.Mesh(postGeo, marbleMat);
    botPost.position.set(cx, -drop + 0.32, horizLen - 0.04);
    const botCap = new THREE.Mesh(capGeo, marbleMat);
    botCap.position.set(cx, -drop + 0.68, horizLen - 0.04);
    flight.add(topPost, topCap, botPost, botCap);
  }

  return flight;
}

export function createArchitecture(
  scene: THREE.Scene,
  textures: SceneTextureBundle,
  isSoftwareGl: boolean,
): ArchitectureSystem {
  const group = new THREE.Group();
  const disposables: THREE.BufferGeometry[] = [];

  // Desaturated, calm classical Chinese mineral pigment & lacquer palette (沉稳朱红、灰绿屋面、暖白台基、哑光旧金，无强反光)
  const blueRoofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.blueTileMap,
    bumpMap: textures.tileBumpMap,
    bumpScale: 0.048,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.03,
    side: THREE.DoubleSide,
  });

  const greenRoofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.greenTileMap,
    bumpMap: textures.tileBumpMap,
    bumpScale: 0.046,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.03,
    side: THREE.DoubleSide,
  });

  const eaveWoodMat = new THREE.MeshStandardMaterial({
    color: 0x451b17,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.03,
    side: THREE.DoubleSide,
  });

  const fasciaMat = new THREE.MeshStandardMaterial({
    color: 0x62241e,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.03,
    side: THREE.DoubleSide,
  });

  const vermilionMat = new THREE.MeshStandardMaterial({
    color: 0x7c2c24,
    roughness: 0.82,
    metalness: 0.0,
    envMapIntensity: 0.03,
  });

  // Matte aged antique bronze-gold structural ridges (哑光旧金，无强反光)
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0x917444,
    roughness: 0.84,
    metalness: 0.06,
    envMapIntensity: 0.04,
  });

  const latticeMat = new THREE.MeshStandardMaterial({
    color: 0xe6dbc8,
    map: textures.latticeMap,
    emissive: new THREE.Color(0xd18c3e),
    emissiveMap: textures.latticeEmissiveMap,
    emissiveIntensity: 0.24,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.03,
  });

  const friezeMat = new THREE.MeshStandardMaterial({
    color: 0xdfd5c1,
    map: textures.friezeMap,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.03,
  });

  const marbleMat = new THREE.MeshStandardMaterial({
    color: 0xded5c4,
    map: textures.marbleMap,
    bumpMap: textures.marbleBumpMap,
    bumpScale: 0.04,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.02,
  });

  const stoneStepMat = new THREE.MeshStandardMaterial({
    color: 0xc5b8a2,
    map: textures.marbleMap,
    bumpMap: textures.marbleBumpMap,
    bumpScale: 0.055,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.02,
  });

  const lanternMat = new THREE.MeshStandardMaterial({
    color: 0xdca046,
    emissive: new THREE.Color(0xe6882e),
    emissiveIntensity: 0.56,
    roughness: 0.68,
    metalness: 0.02,
  });

  // Layered winter snow material with subtle pale-blue underside/slope shadow (微弱淡蓝阴影)
  const snowSunUniform = { value: new THREE.Vector3(24, 28, 28).normalize() };
  const snowMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.08,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  snowMat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowSun = snowSunUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vSnowNormalW;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
         vSnowNormalW = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uSnowSun;
         varying vec3 vSnowNormalW;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 nW = normalize(vSnowNormalW);
         float lit = clamp(dot(nW, normalize(uSnowSun)) * 0.55 + nW.y * 0.45, 0.0, 1.0);
         vec3 snowShadeCol = vec3(0.76, 0.85, 0.94); // pale cool winter blue shadow
         vec3 snowPeakCol = vec3(0.97, 0.985, 1.0);
         diffuseColor.rgb *= mix(snowShadeCol, snowPeakCol, smoothstep(0.18, 0.78, lit));`,
      );
  };

  const snowOverlays: THREE.Mesh[] = [];
  const snowTarget: SnowOverlayTarget = { mat: snowMat, list: snowOverlays };
  const registerGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };

  /**
   * Assembles a grounded, structurally unified Chinese imperial palace story:
   * - Solid recessed timber/stone waist core + cantilevered bracket collar + thick carved
   *   stone balcony slab (`平坐台明`) so upper tiers nest solidly over lower roofs
   * - Balcony balustrades seated squarely atop the stone slab perimeter (zero floating sleeve)
   * - Orderly colonnade bays resting on marble plinths (`柱础`) + calm lattice screens
   * - Bracket frieze (`额枋`) + DouGong ring + sloped rafters (`飞椽`) seated flush to soffit
   * - Thick heavy-eave roof (`厚檐屋面`) + surface-hugging structural hip ridges (`垂脊/戗脊`)
   */
  function buildPalaceTier(
    w: number,
    d: number,
    h: number,
    roofHeight: number,
    overhang: number,
    cornerLift: number,
    roofMat: THREE.Material,
    includeRidgeFinial = false,
    includeBalconyRail = false,
    podiumDepth = 0,
    colsZOverride?: number,
    hasUpperTier = false,
  ): THREE.Group {
    const tier = new THREE.Group();
    const galleryW = w * 1.14;
    const galleryD = d * 1.14;

    // Grounded timber-and-stone waist gallery deck (平坐台明，稳固嵌套于下层屋顶)
    if (podiumDepth > 0) {
      const waistCoreGeo = registerGeo(new THREE.BoxGeometry(w * 0.9, podiumDepth, d * 0.9));
      const waistCore = new THREE.Mesh(waistCoreGeo, eaveWoodMat);
      waistCore.position.y = -podiumDepth * 0.5 - 0.06;
      waistCore.castShadow = true;
      waistCore.receiveShadow = true;
      tier.add(waistCore);

      const waistCollarGeo = registerGeo(new THREE.BoxGeometry(galleryW * 0.96, 0.16, galleryD * 0.96));
      const waistCollar = new THREE.Mesh(waistCollarGeo, friezeMat);
      waistCollar.position.y = -0.22;
      tier.add(waistCollar);

      const balconySlabGeo = registerGeo(new THREE.BoxGeometry(galleryW, 0.18, galleryD));
      const balconySlab = new THREE.Mesh(balconySlabGeo, marbleMat);
      balconySlab.position.y = -0.09;
      balconySlab.castShadow = true;
      balconySlab.receiveShadow = true;
      tier.add(balconySlab);
    }

    // Back layer: recessed lattice pavilion core seated on a carved stone sill (后层墙体与门槛石，留出清晰外廊通道)
    const wallSillGeo = registerGeo(new THREE.BoxGeometry(w * 0.77, 0.11, d * 0.77));
    const wallSill = new THREE.Mesh(wallSillGeo, marbleMat);
    wallSill.position.y = 0.055;
    wallSill.receiveShadow = true;
    tier.add(wallSill);

    const coreGeo = registerGeo(new THREE.BoxGeometry(w * 0.74, h - 0.08, d * 0.74));
    const coreMesh = new THREE.Mesh(coreGeo, latticeMat);
    coreMesh.position.y = (h - 0.08) * 0.5 + 0.08;
    coreMesh.castShadow = true;
    coreMesh.receiveShadow = true;
    tier.add(coreMesh);

    // Front layer (when upper tier): balcony balustrade seated flush inside slab perimeter
    if (includeBalconyRail) {
      const railY = 0.0;
      const rx = galleryW * 0.5 - 0.1;
      const rz = galleryD * 0.5 - 0.1;
      tier.add(
        buildBalustradeChain(
          [
            [-rx, rz],
            [rx, rz],
            [rx, -rz],
            [-rx, -rz],
            [-rx, rz],
          ],
          railY,
          marbleMat,
          registerGeo,
          0.38,
          snowTarget,
        ),
      );
    }

    // Middle layer: orderly vertical cinnabar columns resting on marble drum plinths (柱础 -> 柱身 -> 梁枋)
    const pillarGeo = registerGeo(new THREE.CylinderGeometry(0.102, 0.114, h - 0.1, 8));
    const plinthGeo = registerGeo(new THREE.CylinderGeometry(0.15, 0.175, 0.14, 8));
    const colsX = w >= 6.4 ? 6 : w >= 4.0 ? 4 : 2;
    const colsZ = colsZOverride ?? (d >= 4.4 ? 4 : 2);
    const tieBeamXGeo = registerGeo(new THREE.BoxGeometry(0.14, 0.18, d * 0.14));
    const tieBeamZGeo = registerGeo(new THREE.BoxGeometry(w * 0.14, 0.18, 0.14));

    for (let ix = 0; ix <= colsX; ix++) {
      for (let iz = 0; iz <= colsZ; iz++) {
        if (ix !== 0 && ix !== colsX && iz !== 0 && iz !== colsZ) continue;
        const px = -w * 0.46 + (ix / colsX) * (w * 0.92);
        const pz = -d * 0.46 + (iz / colsZ) * (d * 0.92);
        const pillar = new THREE.Mesh(pillarGeo, vermilionMat);
        pillar.position.set(px, (h - 0.1) * 0.5 + 0.1, pz);
        pillar.castShadow = true;
        tier.add(pillar);

        const plinth = new THREE.Mesh(plinthGeo, marbleMat);
        plinth.position.set(px, 0.07, pz);
        tier.add(plinth);

        // Transverse tie-beam (穿插枋) bridging outer colonnade columns squarely back into inner core wall
        if (iz === 0 || iz === colsZ) {
          const tie = new THREE.Mesh(tieBeamXGeo, eaveWoodMat);
          tie.position.set(px, h - 0.16, pz * 0.87);
          tier.add(tie);
        } else {
          const tie = new THREE.Mesh(tieBeamZGeo, eaveWoodMat);
          tie.position.set(px * 0.87, h - 0.16, pz);
          tier.add(tie);
        }
      }
    }

    // Qinglv-gold painted bracket frieze band (彩画额枋) + upper eave purlin ring (撩檐枋)
    const friezeGeo = registerGeo(new THREE.BoxGeometry(w * 0.98, 0.28, d * 0.98));
    const frieze = new THREE.Mesh(friezeGeo, friezeMat);
    frieze.position.y = h - 0.13;
    tier.add(frieze);

    const purlinThick = 0.13;
    const purlinW = w + overhang * 0.62;
    const purlinD = d + overhang * 0.62;
    const fbPurlinGeo = registerGeo(new THREE.BoxGeometry(purlinW, purlinThick, 0.14));
    const lrPurlinGeo = registerGeo(new THREE.BoxGeometry(0.14, purlinThick, purlinD));
    for (const sz of [-1, 1]) {
      const p = new THREE.Mesh(fbPurlinGeo, eaveWoodMat);
      p.position.set(0, h + 0.03, sz * (purlinD * 0.5));
      tier.add(p);
    }
    for (const sx of [-1, 1]) {
      const p = new THREE.Mesh(lrPurlinGeo, eaveWoodMat);
      p.position.set(sx * (purlinW * 0.5), h + 0.03, 0);
      tier.add(p);
    }

    // Structural DouGong corbel ring (坐斗 + 翘昂 + 斗帽) directly over every column supporting roof eaves
    const douGeo = registerGeo(new THREE.BoxGeometry(0.22, 0.1, 0.22));
    const gongGeo = registerGeo(new THREE.BoxGeometry(0.3, 0.08, 0.36));
    const capGeo = registerGeo(new THREE.BoxGeometry(0.36, 0.09, 0.42));
    for (let i = 0; i <= colsX; i++) {
      const gx = -w * 0.46 + (i / colsX) * (w * 0.92);
      for (const gz of [-d * 0.48, d * 0.48]) {
        const dou = new THREE.Mesh(douGeo, vermilionMat);
        dou.position.set(gx, h - 0.1, gz);
        const gong = new THREE.Mesh(gongGeo, goldMat);
        gong.position.set(gx, h - 0.02, gz * 1.03);
        const cap = new THREE.Mesh(capGeo, eaveWoodMat);
        cap.position.set(gx, h + 0.06, gz * 1.06);
        tier.add(dou, gong, cap);
      }
    }
    const gongSideGeo = registerGeo(new THREE.BoxGeometry(0.36, 0.08, 0.3));
    const capSideGeo = registerGeo(new THREE.BoxGeometry(0.42, 0.09, 0.36));
    for (let i = 1; i < colsZ; i++) {
      const gz = -d * 0.46 + (i / colsZ) * (d * 0.92);
      for (const gx of [-w * 0.48, w * 0.48]) {
        const dou = new THREE.Mesh(douGeo, vermilionMat);
        dou.position.set(gx, h - 0.1, gz);
        const gong = new THREE.Mesh(gongSideGeo, goldMat);
        gong.position.set(gx * 1.03, h - 0.02, gz);
        const cap = new THREE.Mesh(capSideGeo, eaveWoodMat);
        cap.position.set(gx * 1.06, h + 0.06, gz);
        tier.add(dou, gong, cap);
      }
    }

    // Thick heavy-eave glazed tile roof + upper tile cornice lip + lower dark-red fascia + soffit
    const eaveThick = Math.max(0.24, Math.min(0.3, w * 0.042));
    const roofLift = h + 0.16;
    const { topGeo, soffitGeo, fasciaGeo, tileLipGeo } = createSolidRoofGeometries(
      w,
      d,
      roofHeight,
      overhang,
      cornerLift,
      eaveThick,
      18,
    );
    disposables.push(topGeo, soffitGeo, fasciaGeo, tileLipGeo);

    const roofTop = new THREE.Mesh(topGeo, roofMat);
    roofTop.position.y = roofLift;
    roofTop.castShadow = true;
    roofTop.receiveShadow = true;

    const roofTileLip = new THREE.Mesh(tileLipGeo, roofMat);
    roofTileLip.position.y = roofLift;

    const roofSoffit = new THREE.Mesh(soffitGeo, eaveWoodMat);
    roofSoffit.position.y = roofLift;
    roofSoffit.receiveShadow = true;

    const roofFascia = new THREE.Mesh(fasciaGeo, fasciaMat);
    roofFascia.position.y = roofLift;
    roofFascia.castShadow = true;

    tier.add(roofTop, roofTileLip, roofSoffit, roofFascia);

    // Radiating Wooden Eave Rafters (飞椽) traced from purlin directly to curved roof soffit
    const addSlopedRafter = (inner: THREE.Vector3, outer: THREE.Vector3) => {
      const dir = outer.clone().sub(inner);
      const len = dir.length();
      if (len < 0.1) return;
      const rGeo = registerGeo(new THREE.BoxGeometry(0.06, 0.065, len));
      const rMesh = new THREE.Mesh(rGeo, eaveWoodMat);
      rMesh.position.copy(inner).lerp(outer, 0.5);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
      rMesh.quaternion.copy(q);
      tier.add(rMesh);
    };

    const rafterCountX = Math.max(6, Math.round((w + overhang) * 1.9));
    for (let i = 0; i <= rafterCountX; i++) {
      const u = 0.04 + (i / rafterCountX) * 0.92;
      for (const sz of [-1, 1]) {
        const vEdge = sz > 0 ? 0.97 : 0.03;
        const pSurf = sampleChineseRoofPoint(u, vEdge, w, d, roofHeight, overhang, cornerLift);
        const outer = new THREE.Vector3(pSurf.x, roofLift + pSurf.y - eaveThick * 0.72, pSurf.z);
        const inner = new THREE.Vector3(
          Math.max(-w * 0.48, Math.min(w * 0.48, pSurf.x * 0.86)),
          h + 0.02,
          sz * (d * 0.46),
        );
        addSlopedRafter(inner, outer);
      }
    }
    const rafterCountZ = Math.max(4, Math.round((d + overhang) * 1.9));
    for (let i = 1; i < rafterCountZ; i++) {
      const v = 0.08 + (i / rafterCountZ) * 0.84;
      for (const sx of [-1, 1]) {
        const uEdge = sx > 0 ? 0.97 : 0.03;
        const pSurf = sampleChineseRoofPoint(uEdge, v, w, d, roofHeight, overhang, cornerLift);
        const outer = new THREE.Vector3(pSurf.x, roofLift + pSurf.y - eaveThick * 0.72, pSurf.z);
        const inner = new THREE.Vector3(
          sx * (w * 0.46),
          h + 0.02,
          Math.max(-d * 0.48, Math.min(d * 0.48, pSurf.z * 0.86)),
        );
        addSlopedRafter(inner, outer);
      }
    }

    const snowRoof = new THREE.Mesh(topGeo, snowMat);
    snowRoof.position.y = roofLift + 0.056;
    tier.add(snowRoof);
    snowOverlays.push(snowRoof);

    // Structural main ridge (正脊) & Chiwen finials — omitted on lower waist roofs that carry an upper story
    const hw = w * 0.5 + overhang;
    const ridgeFrac = Math.min(0.35, Math.max(0.18, (w - d * 0.55) / (2 * hw)));
    const ridgeLen = 2 * ridgeFrac * hw;
    if (!hasUpperTier) {
      const ridgeGeo = registerGeo(new THREE.BoxGeometry(ridgeLen + 0.14, 0.18, 0.16));
      const ridge = new THREE.Mesh(ridgeGeo, goldMat);
      ridge.position.y = roofLift + roofHeight + 0.04;
      tier.add(ridge);
    }

    // Rectangular-chamfered structural hip ridges (垂脊/戗脊 — 块面棱线贴合屋面，绝非圆管塑料条)
    const bellGeo = registerGeo(new THREE.ConeGeometry(0.042, 0.13, 6));
    const beastGeo = registerGeo(new THREE.BoxGeometry(0.064, 0.078, 0.072));
    const zAxis = new THREE.Vector3(0, 0, 1);
    const hipStartT = hasUpperTier ? 0.42 : 0.0;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const ridgePts: THREE.Vector3[] = [];
        const samples = 10;
        for (let s = 0; s <= samples; s++) {
          const t = hipStartT + (1 - hipStartT) * (s / samples);
          const u = 0.5 + sx * 0.5 * (ridgeFrac + (1 - ridgeFrac) * t);
          const v = 0.5 + sz * 0.5 * t;
          const p = sampleChineseRoofPoint(u, v, w, d, roofHeight, overhang, cornerLift);
          ridgePts.push(new THREE.Vector3(p.x, roofLift + p.y + 0.028, p.z));
        }
        for (let s = 0; s < ridgePts.length - 1; s++) {
          const pA = ridgePts[s];
          const pB = ridgePts[s + 1];
          const dir = pB.clone().sub(pA);
          const segLen = dir.length() + 0.025;
          const segGeo = registerGeo(new THREE.BoxGeometry(0.095, 0.088, segLen));
          const segMesh = new THREE.Mesh(segGeo, goldMat);
          segMesh.position.copy(pA).lerp(pB, 0.5);
          segMesh.quaternion.setFromUnitVectors(zAxis, dir.normalize());
          tier.add(segMesh);
        }

        // Compact seated ridge beasts along lower hip ridge
        const hipCurve = new THREE.CatmullRomCurve3(ridgePts);
        for (let b = 0; b < 3; b++) {
          const bt = 0.65 + b * 0.12;
          const bPos = hipCurve.getPoint(bt);
          const beast = new THREE.Mesh(beastGeo, goldMat);
          beast.position.set(bPos.x, bPos.y + 0.048, bPos.z);
          beast.scale.setScalar(0.9 - b * 0.12);
          tier.add(beast);
        }

        // Restrained corner wind-bell under eave tip
        const tipPt = ridgePts[ridgePts.length - 1];
        const bell = new THREE.Mesh(bellGeo, goldMat);
        bell.position.set(tipPt.x * 0.98, tipPt.y - eaveThick - 0.11, tipPt.z * 0.98);
        tier.add(bell);
      }
    }

    // Compact seated Chiwen ridge-end scrolls (吻兽坐脊端) on freestanding/top roofs
    if (!hasUpperTier) {
      const chiwenGeo = registerGeo(new THREE.BoxGeometry(0.14, 0.21, 0.16));
      const leftFinial = new THREE.Mesh(chiwenGeo, goldMat);
      leftFinial.position.set(-ridgeLen * 0.5, roofLift + roofHeight + 0.12, 0);
      leftFinial.rotation.z = 0.16;
      const rightFinial = new THREE.Mesh(chiwenGeo, goldMat);
      rightFinial.position.set(ridgeLen * 0.5, roofLift + roofHeight + 0.12, 0);
      rightFinial.rotation.z = -0.16;
      tier.add(leftFinial, rightFinial);
    }

    // Crowning matte old-gold lotus spire (宝顶) on top pavilion
    if (includeRidgeFinial) {
      const spireBase = new THREE.Mesh(
        registerGeo(new THREE.CylinderGeometry(0.17, 0.26, 0.2, 10)),
        goldMat,
      );
      spireBase.position.y = roofLift + roofHeight + 0.16;
      const spireOrb = new THREE.Mesh(
        registerGeo(new THREE.SphereGeometry(0.15, 10, 8)),
        goldMat,
      );
      spireOrb.position.y = roofLift + roofHeight + 0.38;
      const spireNeedle = new THREE.Mesh(
        registerGeo(new THREE.ConeGeometry(0.075, 0.44, 8)),
        goldMat,
      );
      spireNeedle.position.y = roofLift + roofHeight + 0.68;
      tier.add(spireBase, spireOrb, spireNeedle);
    }

    return tier;
  }

  // =========================================================================
  // 1. MAIN IMPERIAL PALACE COMPLEX (主殿重檐楼阁 — 退让山体，轴线清晰)
  // =========================================================================
  const palaceAnchorX = ARCH_LAYOUT.PALACE_X;
  const palaceAnchorZ = ARCH_LAYOUT.PALACE_Z;
  const palaceRotY = ARCH_LAYOUT.PALACE_ROT_Y;
  const palaceBaseY = groundHeightAt(palaceAnchorX, palaceAnchorZ);
  const terraceTopY = ARCH_LAYOUT.UPPER_DECK_WORLD_Y - palaceBaseY;

  const palaceToWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
    palaceAnchorX + lx * Math.cos(palaceRotY) + lz * Math.sin(palaceRotY),
    palaceBaseY + ly,
    palaceAnchorZ - lx * Math.sin(palaceRotY) + lz * Math.cos(palaceRotY),
  ];

  const mainPalace = new THREE.Group();
  mainPalace.position.set(palaceAnchorX, palaceBaseY, palaceAnchorZ);
  mainPalace.rotation.y = palaceRotY;

  // Grand Stone Terrace Platform (台基: 顶面、正面、侧边与须弥底座层次清晰)
  const terraceW = 9.6;
  const terraceD = 7.6;
  const terraceH = 2.85;
  const terraceMesh = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(terraceW, terraceH, terraceD)),
    stoneStepMat,
  );
  terraceMesh.position.y = terraceTopY - terraceH * 0.5 - 0.18;
  terraceMesh.castShadow = true;
  terraceMesh.receiveShadow = true;
  mainPalace.add(terraceMesh);

  const terraceFoot = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(terraceW + 0.36, 0.26, terraceD + 0.36)),
    stoneStepMat,
  );
  terraceFoot.position.y = terraceTopY - terraceH - 0.1;
  mainPalace.add(terraceFoot);

  // Carved marble top deck slab projecting cleanly over masonry wall
  const deckSlab = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(terraceW + 0.36, 0.18, terraceD + 0.36)),
    marbleMat,
  );
  deckSlab.position.y = terraceTopY - 0.09;
  deckSlab.receiveShadow = true;
  mainPalace.add(deckSlab);

  // Terrace white marble balustrades seated squarely atop deck slab edge ([-4.82..+4.82, -3.82..+3.82])
  // Clean openings for Front Grand Stairs ([-1.30..1.30]), East Gallery Portal ([-0.35..1.15]), Left Wing ([-2.40..2.08]), and Rear Pavilion Stairs ([-3.05..-1.45])
  mainPalace.add(
    buildBalustradeChain(
      [
        [-4.82, 2.08],
        [-4.82, 3.82],
        [-1.3, 3.82],
      ],
      terraceTopY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
    buildBalustradeChain(
      [
        [1.3, 3.82],
        [4.82, 3.82],
        [4.82, 1.15],
      ],
      terraceTopY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
    buildBalustradeChain(
      [
        [4.82, -0.35],
        [4.82, -3.82],
        [-1.45, -3.82],
      ],
      terraceTopY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
    buildBalustradeChain(
      [
        [-3.05, -3.82],
        [-4.82, -3.82],
        [-4.82, -2.4],
      ],
      terraceTopY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
  );

  // Main Palace terrace edge snow trims (台基边缘积雪)
  for (const sz of [-1, 1]) {
    const edgeSnow = new THREE.Mesh(
      registerGeo(new THREE.BoxGeometry(terraceW + 0.28, 0.048, 0.22)),
      snowMat,
    );
    edgeSnow.position.set(0, terraceTopY + 0.026, sz * (terraceD * 0.5 + 0.04));
    mainPalace.add(edgeSnow);
    snowOverlays.push(edgeSnow);
  }
  for (const sx of [-1, 1]) {
    const edgeSnow = new THREE.Mesh(
      registerGeo(new THREE.BoxGeometry(0.22, 0.048, terraceD + 0.28)),
      snowMat,
    );
    edgeSnow.position.set(sx * (terraceW * 0.5 + 0.04), terraceTopY + 0.026, 0);
    mainPalace.add(edgeSnow);
    snowOverlays.push(edgeSnow);
  }

  // Grand Central Ceremonial Staircase (御道台阶) landing flush onto the Front Courtyard north edge (world z = 4.10, y = 1.60)
  const courtyardWorldY = ARCH_LAYOUT.COURTYARD_Y;
  const localCourtyardY = courtyardWorldY - palaceBaseY;
  const stairSteps = 12;
  const stairWidth = 2.4;
  const stairRun = 1.68;
  const stairDrop = terraceTopY - localCourtyardY;
  for (let s = 0; s < stairSteps; s++) {
    const frac = s / (stairSteps - 1);
    const stepMesh = new THREE.Mesh(
      registerGeo(new THREE.BoxGeometry(stairWidth, 0.28, stairRun / stairSteps + 0.14)),
      stoneStepMat,
    );
    stepMesh.position.set(
      0,
      terraceTopY - 0.12 - frac * stairDrop,
      terraceD * 0.5 + 0.08 + frac * stairRun,
    );
    stepMesh.castShadow = true;
    stepMesh.receiveShadow = true;
    mainPalace.add(stepMesh);
  }
  const cheekLen = Math.hypot(stairRun, stairDrop);
  const cheekAngle = Math.atan2(stairDrop, stairRun);
  const stairUnderGeo = registerGeo(new THREE.BoxGeometry(stairWidth + 0.32, 1.4, cheekLen));
  const stairUnder = new THREE.Mesh(stairUnderGeo, stoneStepMat);
  stairUnder.position.set(
    0,
    terraceTopY - stairDrop * 0.5 - 0.72,
    terraceD * 0.5 + 0.08 + stairRun * 0.5,
  );
  stairUnder.rotation.x = cheekAngle;
  mainPalace.add(stairUnder);

  const rampMesh = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(0.68, 0.18, cheekLen + 0.12)),
    marbleMat,
  );
  rampMesh.position.set(
    0,
    terraceTopY - stairDrop * 0.5 + 0.04,
    terraceD * 0.5 + 0.1 + stairRun * 0.5,
  );
  rampMesh.rotation.x = cheekAngle;
  mainPalace.add(rampMesh);

  const cheekGeo = registerGeo(new THREE.BoxGeometry(0.22, 0.56, cheekLen));
  for (const side of [-1, 1]) {
    const cheek = new THREE.Mesh(cheekGeo, marbleMat);
    cheek.position.set(
      side * (stairWidth * 0.5 + 0.1),
      terraceTopY - stairDrop * 0.5 + 0.14,
      terraceD * 0.5 + 0.12 + stairRun * 0.5,
    );
    cheek.rotation.x = cheekAngle;
    mainPalace.add(cheek);
  }

  // Three Stacked Imperial Palace Tiers with Non-Intersecting Waist Roofs (腰檐不穿刺上层平坐台明)
  const tier1 = buildPalaceTier(7.2, 5.2, 2.55, 0.88, 0.92, 0.26, blueRoofMat, false, false, 0, undefined, true);
  tier1.position.y = terraceTopY;
  mainPalace.add(tier1);

  // Hanging glowing palace lanterns under Tier 1 front eaves
  const lanternBodyGeo = registerGeo(new THREE.SphereGeometry(0.125, 8, 6));
  const lanternCapGeo = registerGeo(new THREE.CylinderGeometry(0.075, 0.075, 0.04, 6));
  for (const lx of [-2.4, -0.9, 0.9, 2.4]) {
    const lantern = new THREE.Mesh(lanternBodyGeo, lanternMat);
    lantern.scale.set(0.95, 1.25, 0.95);
    lantern.position.set(lx, terraceTopY + 2.12, 2.86);
    const lCap = new THREE.Mesh(lanternCapGeo, goldMat);
    lCap.position.set(lx, terraceTopY + 2.28, 2.86);
    mainPalace.add(lantern, lCap);
  }

  const tier2 = buildPalaceTier(5.0, 3.6, 1.82, 0.74, 0.8, 0.24, blueRoofMat, false, true, 0.96, undefined, true);
  tier2.position.y = terraceTopY + 3.68;
  mainPalace.add(tier2);

  const tier3 = buildPalaceTier(3.2, 2.4, 1.4, 1.12, 0.7, 0.22, blueRoofMat, true, true, 0.86, undefined, false);
  tier3.position.y = terraceTopY + 6.48;
  mainPalace.add(tier3);

  // Left Stepped Green-Roof Side Wing (左侧配殿 — 屋脊低于主殿檐口且水平退让，零穿插)
  const leftWing = buildPalaceTier(2.4, 3.8, 1.52, 0.76, 0.48, 0.18, greenRoofMat, false, false, 0);
  leftWing.position.set(-6.15, terraceTopY - 0.32, -0.15);
  mainPalace.add(leftWing);

  const leftWingBase = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(2.95, 2.6, 4.35)),
    stoneStepMat,
  );
  leftWingBase.position.set(-6.15, terraceTopY - 1.65, -0.15);
  leftWingBase.receiveShadow = true;
  mainPalace.add(leftWingBase);

  const leftWingSlab = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(3.1, 0.16, 4.5)),
    marbleMat,
  );
  leftWingSlab.position.set(-6.15, terraceTopY - 0.4, -0.15);
  mainPalace.add(leftWingSlab);

  // Rear Upper Pavilion Hall connected directly to Main Palace north terrace via stone steps, marble deck & balustrades
  const rearX = -2.25;
  const rearZ = -6.1;
  const rearTopY = terraceTopY + 0.72;
  const rearDeckW = 3.8;
  const rearDeckD = 2.9;

  const rearWingBase = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(rearDeckW, 3.8, rearDeckD)),
    stoneStepMat,
  );
  rearWingBase.position.set(rearX, rearTopY - 1.9 - 0.18, rearZ);
  rearWingBase.castShadow = true;
  rearWingBase.receiveShadow = true;
  mainPalace.add(rearWingBase);

  const rearWingSlab = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(rearDeckW + 0.24, 0.18, rearDeckD + 0.24)),
    marbleMat,
  );
  rearWingSlab.position.set(rearX, rearTopY - 0.09, rearZ);
  rearWingSlab.castShadow = true;
  rearWingSlab.receiveShadow = true;
  mainPalace.add(rearWingSlab);

  mainPalace.add(
    buildBalustradeChain(
      [
        [rearX - 0.8, rearZ + rearDeckD * 0.5 - 0.06],
        [rearX - rearDeckW * 0.5 + 0.06, rearZ + rearDeckD * 0.5 - 0.06],
        [rearX - rearDeckW * 0.5 + 0.06, rearZ - rearDeckD * 0.5 + 0.06],
        [rearX + rearDeckW * 0.5 - 0.06, rearZ - rearDeckD * 0.5 + 0.06],
        [rearX + rearDeckW * 0.5 - 0.06, rearZ + rearDeckD * 0.5 - 0.06],
        [rearX + 0.8, rearZ + rearDeckD * 0.5 - 0.06],
      ],
      rearTopY,
      marbleMat,
      registerGeo,
      0.5,
      snowTarget,
    ),
  );
  for (const sz of [-1, 1]) {
    const rim = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(rearDeckW + 0.2, 0.045, 0.2)), snowMat);
    rim.position.set(rearX, rearTopY + 0.024, rearZ + sz * (rearDeckD * 0.5 + 0.03));
    mainPalace.add(rim);
    snowOverlays.push(rim);
  }
  for (const sx of [-1, 1]) {
    const rim = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(0.2, 0.045, rearDeckD + 0.2)), snowMat);
    rim.position.set(rearX + sx * (rearDeckW * 0.5 + 0.03), rearTopY + 0.024, rearZ);
    mainPalace.add(rim);
    snowOverlays.push(rim);
  }

  // Connecting Stone Staircase ascending straight from Main Palace rear terrace (z = -3.80) up to Rear Pavilion deck (z = -4.65)
  const rearConnectingStairs = buildStairFlight(
    [rearX, -3.8],
    [rearX, rearZ + rearDeckD * 0.5],
    terraceTopY,
    rearTopY,
    1.42,
    marbleMat,
    stoneStepMat,
    registerGeo,
  );
  mainPalace.add(rearConnectingStairs);

  const rearWing = buildPalaceTier(3.2, 2.2, 1.48, 0.78, 0.48, 0.18, greenRoofMat, false, false, 0, undefined, false);
  rearWing.position.set(rearX, rearTopY, rearZ - 0.08);
  mainPalace.add(rearWing);

  group.add(mainPalace);

  // =========================================================================
  // 2. EAST PAVILION & LEVEL COVERED GALLERY (同高台明 + 物理自洽平直丹柱游廊)
  // =========================================================================
  const eastX = ARCH_LAYOUT.EAST_X;
  const eastZ = ARCH_LAYOUT.EAST_Z;
  const eastRotY = ARCH_LAYOUT.EAST_ROT_Y;
  const eastY = groundHeightAt(eastX, eastZ);
  const eastTopY = ARCH_LAYOUT.UPPER_DECK_WORLD_Y - eastY;

  const eastToWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
    eastX + lx * Math.cos(eastRotY) + lz * Math.sin(eastRotY),
    eastY + ly,
    eastZ - lx * Math.sin(eastRotY) + lz * Math.cos(eastRotY),
  ];

  const eastPavilion = new THREE.Group();
  eastPavilion.position.set(eastX, eastY, eastZ);
  eastPavilion.rotation.y = eastRotY;

  const eastDeckH = 3.85;
  const eastDeck = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(6.0, eastDeckH, 5.4)),
    stoneStepMat,
  );
  eastDeck.position.y = eastTopY - eastDeckH * 0.5 - 0.18;
  eastDeck.castShadow = true;
  eastDeck.receiveShadow = true;
  eastPavilion.add(eastDeck);

  const eastSlab = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(6.24, 0.18, 5.64)),
    marbleMat,
  );
  eastSlab.position.y = eastTopY - 0.09;
  eastSlab.receiveShadow = true;
  eastPavilion.add(eastSlab);

  // East Pavilion balustrades seated squarely inside marble slab edge, open for West Covered Gallery Portal ([-0.35..1.15]) & Front Stair ([-1.77..0.17])
  eastPavilion.add(
    buildBalustradeChain(
      [
        [-1.77, 2.68],
        [-2.96, 2.68],
        [-2.96, 1.15],
      ],
      eastTopY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
    buildBalustradeChain(
      [
        [-2.96, -0.35],
        [-2.96, -2.68],
        [2.96, -2.68],
        [2.96, 2.68],
        [0.17, 2.68],
      ],
      eastTopY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
  );
  for (const sz of [-1, 1]) {
    const rim = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(6.24, 0.048, 0.22)), snowMat);
    rim.position.set(0, eastTopY + 0.026, sz * 2.72);
    eastPavilion.add(rim);
    snowOverlays.push(rim);
  }
  for (const sx of [-1, 1]) {
    const rim = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(0.22, 0.048, 5.64)), snowMat);
    rim.position.set(sx * 3.02, eastTopY + 0.026, 0);
    eastPavilion.add(rim);
    snowOverlays.push(rim);
  }

  // East Pavilion Front Staircase descending cleanly onto East Forecourt Terrace north edge (world x = 7.60, z = 4.10, y = 1.60)
  const eastBankWorldY = ARCH_LAYOUT.EAST_BANK_Y;
  const eastStairLocalEndY = eastBankWorldY - eastY;
  const eastStair = buildStairFlight(
    [-0.8, 2.68],
    [-0.8, 5.7],
    eastTopY,
    eastStairLocalEndY,
    1.76,
    marbleMat,
    stoneStepMat,
    registerGeo,
  );
  eastPavilion.add(eastStair);

  const eastLower = buildPalaceTier(4.2, 3.4, 2.06, 0.62, 0.62, 0.22, greenRoofMat, false, false, 0, 3, true);
  eastLower.position.y = eastTopY;
  eastPavilion.add(eastLower);

  const eastUpper = buildPalaceTier(3.0, 2.3, 1.24, 1.02, 0.64, 0.22, blueRoofMat, true, true, 0.84, undefined, false);
  eastUpper.position.y = eastTopY + 2.94;
  eastPavilion.add(eastUpper);

  group.add(eastPavilion);

  // Level Covered Gallery Bridge (丹柱平廊 — 正交水平衔接两殿台基，柱列/栏杆/屋檐完全平直零歪斜)
  const [bsX, bsY, bsZ] = palaceToWorld(4.8, terraceTopY, 0.4);
  const [beX, beY, beZ] = eastToWorld(-3.0, eastTopY, 0.4);
  const bridgeStart = new THREE.Vector3(bsX, bsY, bsZ);
  const bridgeEnd = new THREE.Vector3(beX, beY, beZ);
  const bridgeMid = bridgeStart.clone().lerp(bridgeEnd, 0.5);
  const bridgeHorizDx = bridgeEnd.x - bridgeStart.x;
  const bridgeHorizDz = bridgeEnd.z - bridgeStart.z;
  const bridgeHorizLen = Math.hypot(bridgeHorizDx, bridgeHorizDz);
  const bridgeAngle = Math.atan2(bridgeHorizDz, bridgeHorizDx);

  const galleryGroup = new THREE.Group();
  galleryGroup.position.copy(bridgeMid);
  galleryGroup.rotation.y = -bridgeAngle;

  const galleryDeck = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(bridgeHorizLen + 0.72, 0.22, 1.56)),
    marbleMat,
  );
  galleryDeck.position.y = -0.11;
  galleryDeck.castShadow = true;
  galleryDeck.receiveShadow = true;
  galleryGroup.add(galleryDeck);

  const gallerySubBeam = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(bridgeHorizLen + 0.55, 0.42, 1.38)),
    stoneStepMat,
  );
  gallerySubBeam.position.y = -0.43;
  gallerySubBeam.castShadow = true;
  gallerySubBeam.receiveShadow = true;
  galleryGroup.add(gallerySubBeam);

  for (const px of [-bridgeHorizLen * 0.25, bridgeHorizLen * 0.25]) {
    const pier = new THREE.Mesh(
      registerGeo(new THREE.BoxGeometry(0.76, 3.8, 1.34)),
      stoneStepMat,
    );
    pier.position.set(px, -2.35, 0);
    pier.castShadow = true;
    pier.receiveShadow = true;
    galleryGroup.add(pier);
  }

  // Level balustrades on both sides (flush atop y = 0.0 floor deck)
  const galleryRailA = createBalustradeSegment(
    bridgeHorizLen + 0.06,
    marbleMat,
    registerGeo,
    0.48,
    4,
    true,
    snowTarget,
  );
  galleryRailA.position.set(0, 0, 0.7);
  const galleryRailB = createBalustradeSegment(
    bridgeHorizLen + 0.06,
    marbleMat,
    registerGeo,
    0.48,
    4,
    true,
    snowTarget,
  );
  galleryRailB.position.set(0, 0, -0.7);
  galleryGroup.add(galleryRailA, galleryRailB);

  // Plinth-seated vertical vermilion columns + cross-beams + DouGong capitals
  const gColH = 1.38;
  const gColGeo = registerGeo(new THREE.CylinderGeometry(0.062, 0.072, gColH, 8));
  const gPlinthGeo = registerGeo(new THREE.CylinderGeometry(0.098, 0.116, 0.11, 8));
  const gCrossBeamGeo = registerGeo(new THREE.BoxGeometry(0.11, 0.14, 1.24));
  const gDouGeo = registerGeo(new THREE.BoxGeometry(0.16, 0.08, 0.16));
  const gGongGeo = registerGeo(new THREE.BoxGeometry(0.22, 0.07, 0.26));
  const colBayCount = 3;
  for (let i = 0; i <= colBayCount; i++) {
    const cx = (-0.42 + (i / colBayCount) * 0.84) * bridgeHorizLen;
    const crossBeam = new THREE.Mesh(gCrossBeamGeo, eaveWoodMat);
    crossBeam.position.set(cx, 1.38, 0);
    galleryGroup.add(crossBeam);

    for (const cz of [-0.6, 0.6]) {
      const plinth = new THREE.Mesh(gPlinthGeo, marbleMat);
      plinth.position.set(cx, 0.055, cz);
      const col = new THREE.Mesh(gColGeo, vermilionMat);
      col.position.set(cx, gColH * 0.5 + 0.06, cz);
      col.castShadow = true;
      const dou = new THREE.Mesh(gDouGeo, vermilionMat);
      dou.position.set(cx, 1.4, cz);
      const gong = new THREE.Mesh(gGongGeo, goldMat);
      gong.position.set(cx, 1.47, cz * 1.04);
      galleryGroup.add(plinth, col, dou, gong);
    }
  }

  // Level painted bracket frieze & dark cedar eave purlins + rafters
  const galleryFrieze = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(bridgeHorizLen - 0.12, 0.2, 1.28)),
    friezeMat,
  );
  galleryFrieze.position.y = 1.44;
  galleryGroup.add(galleryFrieze);

  const gPurlinGeo = registerGeo(new THREE.BoxGeometry(bridgeHorizLen - 0.1, 0.09, 0.1));
  for (const cz of [-0.68, 0.68]) {
    const p = new THREE.Mesh(gPurlinGeo, eaveWoodMat);
    p.position.set(0, 1.52, cz);
    galleryGroup.add(p);
  }

  // Crisp level green-tile pitched roof cleanly tucked BETWEEN tier1 & eastLower eaves with zero overlap
  const bridgeRoofLen = Math.max(2.1, bridgeHorizLen - 0.36);
  const bridgeRoofGeos = createSolidRoofGeometries(
    bridgeRoofLen,
    1.28,
    0.4,
    0.22,
    0.09,
    0.18,
    12,
    0.72,
  );
  disposables.push(
    bridgeRoofGeos.topGeo,
    bridgeRoofGeos.soffitGeo,
    bridgeRoofGeos.fasciaGeo,
    bridgeRoofGeos.tileLipGeo,
  );

  const bridgeRoofLift = 1.55;
  const bridgeRoofTop = new THREE.Mesh(bridgeRoofGeos.topGeo, greenRoofMat);
  bridgeRoofTop.position.y = bridgeRoofLift;
  bridgeRoofTop.castShadow = true;
  bridgeRoofTop.receiveShadow = true;
  const bridgeRoofLip = new THREE.Mesh(bridgeRoofGeos.tileLipGeo, greenRoofMat);
  bridgeRoofLip.position.y = bridgeRoofLift;
  const bridgeRoofSoffit = new THREE.Mesh(bridgeRoofGeos.soffitGeo, eaveWoodMat);
  bridgeRoofSoffit.position.y = bridgeRoofLift;
  const bridgeRoofFascia = new THREE.Mesh(bridgeRoofGeos.fasciaGeo, fasciaMat);
  bridgeRoofFascia.position.y = bridgeRoofLift;

  const gRafterGeo = registerGeo(new THREE.BoxGeometry(0.05, 0.055, 0.34));
  const gRafterCount = 7;
  for (let i = 0; i <= gRafterCount; i++) {
    const rx = (-0.45 + (i / gRafterCount) * 0.9) * bridgeRoofLen;
    for (const sz of [-1, 1]) {
      const rMesh = new THREE.Mesh(gRafterGeo, eaveWoodMat);
      rMesh.position.set(rx, 1.49, sz * 0.72);
      rMesh.rotation.x = sz * 0.24;
      galleryGroup.add(rMesh);
    }
  }

  const bridgeHw = bridgeRoofLen * 0.5 + 0.22;
  const bridgeRidgeFrac = Math.min(0.72, Math.max(0.18, (bridgeRoofLen - 1.28 * 0.55) / (2 * bridgeHw)));
  const bridgeRidge = new THREE.Mesh(
    registerGeo(new THREE.BoxGeometry(2 * bridgeRidgeFrac * bridgeHw + 0.08, 0.11, 0.11)),
    goldMat,
  );
  bridgeRidge.position.y = bridgeRoofLift + 0.4 + 0.03;
  galleryGroup.add(bridgeRoofTop, bridgeRoofLip, bridgeRoofSoffit, bridgeRoofFascia, bridgeRidge);

  const bridgeSnow = new THREE.Mesh(bridgeRoofGeos.topGeo, snowMat);
  bridgeSnow.position.y = bridgeRoofLift + 0.042;
  galleryGroup.add(bridgeSnow);
  snowOverlays.push(bridgeSnow);

  group.add(galleryGroup);

  // =========================================================================
  // 3. AXIAL COURTYARDS, STEPPED VIEWING TERRACE & PERPENDICULAR ARCH BRIDGE
  // =========================================================================
  // 3A. Crisp Rectilinear Main Front Courtyard (前庭月台, x: [-5.4..0.2], z: [4.1..7.3], y = 1.60)
  const frontCourtyardPts: Array<[number, number]> = [
    [-5.4, 4.1],
    [0.2, 4.1],
    [0.2, 7.3],
    [-5.4, 7.3],
  ];
  group.add(
    buildPavedPolygonTerrace(
      frontCourtyardPts,
      courtyardWorldY,
      -0.35,
      marbleMat,
      stoneStepMat,
      registerGeo,
      snowTarget,
    ),
  );
  // Courtyard balustrades with exact symmetric portals for Grand Stairs (x=[-3.90..-1.30]), West Stairs (x=-5.4, z=[4.95..6.45]), Stream Bridge (x=0.2, z=[4.95..6.45])
  group.add(
    buildBalustradeChain(
      [
        [-5.4, 4.95],
        [-5.4, 4.1],
        [-3.9, 4.1],
      ],
      courtyardWorldY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
    buildBalustradeChain(
      [
        [-1.3, 4.1],
        [0.2, 4.1],
        [0.2, 4.95],
      ],
      courtyardWorldY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
    buildBalustradeChain(
      [
        [0.2, 6.45],
        [0.2, 7.3],
        [-5.4, 7.3],
        [-5.4, 6.45],
      ],
      courtyardWorldY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
  );

  // 3B. Aligned Straight West Staircase descending from Front Courtyard (1.60) to West Viewing Terrace (1.15) along center line z = 5.70
  const lowerTerraceY = ARCH_LAYOUT.LOWER_TERRACE_Y;
  group.add(
    buildStairFlight(
      [-5.4, 5.7],
      [-6.7, 5.7],
      courtyardWorldY,
      lowerTerraceY,
      1.32,
      marbleMat,
      stoneStepMat,
      registerGeo,
    ),
  );

  // 3C. Rectilinear West Garden Viewing Terrace (西侧临水月台, x: [-9.2..-6.7], z: [4.1..10.6], y = 1.15)
  const lowerTerracePts: Array<[number, number]> = [
    [-6.7, 4.1],
    [-9.2, 4.1],
    [-9.2, 10.6],
    [-6.7, 10.6],
  ];
  group.add(
    buildPavedPolygonTerrace(
      lowerTerracePts,
      lowerTerraceY,
      -0.65,
      marbleMat,
      stoneStepMat,
      registerGeo,
      snowTarget,
    ),
  );
  // Continuous perimeter balustrades leaving clean portal for West Stairs (east edge z=[4.95..6.45]) & Exit Stairs (south edge x=[-8.84..-7.06])
  group.add(
    buildBalustradeChain(
      [
        [-6.7, 4.95],
        [-6.7, 4.1],
        [-9.2, 4.1],
        [-9.2, 10.6],
        [-8.84, 10.6],
      ],
      lowerTerraceY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
    buildBalustradeChain(
      [
        [-7.06, 10.6],
        [-6.7, 10.6],
        [-6.7, 6.45],
      ],
      lowerTerraceY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
  );
  // Straight south garden stair descending onto foreground meadow
  const lowerExitGroundY = groundHeightAt(-7.95, 12.15);
  group.add(
    buildStairFlight(
      [-7.95, 10.6],
      [-7.95, 12.15],
      lowerTerraceY,
      lowerExitGroundY,
      1.6,
      marbleMat,
      stoneStepMat,
      registerGeo,
    ),
  );

  // 3D. Perpendicular Arched Jade Bridge (汉白玉拱桥) cleanly linking Front Courtyard (0.2, 5.7) to East Forecourt (4.8, 5.7)
  const bridgeWestPt = new THREE.Vector3(0.2, 1.6, 5.7);
  const bridgeEastPt = new THREE.Vector3(4.8, 1.6, 5.7);
  const streamSpan = bridgeWestPt.distanceTo(bridgeEastPt);
  const archHeight = 0.54;
  const streamBridge = new THREE.Group();
  streamBridge.position.copy(bridgeWestPt).lerp(bridgeEastPt, 0.5);

  const archSegs = 12;
  const deckW = 1.62;
  for (let i = 0; i < archSegs; i++) {
    const t0 = i / archSegs;
    const t1 = (i + 1) / archSegs;
    const x0 = (t0 - 0.5) * streamSpan;
    const x1 = (t1 - 0.5) * streamSpan;
    const y0 = Math.sin(t0 * Math.PI) * archHeight;
    const y1 = Math.sin(t1 * Math.PI) * archHeight;
    const segLen = Math.hypot(x1 - x0, y1 - y0) + 0.04;
    const segAngle = Math.atan2(y1 - y0, x1 - x0);

    const plank = new THREE.Mesh(
      registerGeo(new THREE.BoxGeometry(segLen, 0.24, deckW)),
      stoneStepMat,
    );
    plank.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5 - 0.12, 0);
    plank.rotation.z = segAngle;
    plank.castShadow = true;
    plank.receiveShadow = true;
    streamBridge.add(plank);
  }

  for (const ax of [-streamSpan * 0.5 + 0.22, streamSpan * 0.5 - 0.22]) {
    const abutment = new THREE.Mesh(
      registerGeo(new THREE.BoxGeometry(0.68, 2.0, deckW + 0.16)),
      stoneStepMat,
    );
    abutment.position.set(ax, -1.0, 0);
    abutment.castShadow = true;
    abutment.receiveShadow = true;
    streamBridge.add(abutment);
  }

  const bridgePostCount = 7;
  const sbPostGeo = registerGeo(new THREE.BoxGeometry(0.11, 0.58, 0.11));
  const sbCapGeo = registerGeo(new THREE.SphereGeometry(0.068, 8, 6));
  const sbSnowCapGeo = registerGeo(new THREE.SphereGeometry(0.076, 8, 5));
  const railHeight = 0.46;
  for (const sideZ of [-0.75, 0.75]) {
    for (let i = 0; i < bridgePostCount; i++) {
      const t = i / (bridgePostCount - 1);
      const px = (t - 0.5) * streamSpan;
      const py = Math.sin(t * Math.PI) * archHeight;
      const post = new THREE.Mesh(sbPostGeo, marbleMat);
      post.position.set(px, py + 0.27, sideZ);
      post.castShadow = true;
      const cap = new THREE.Mesh(sbCapGeo, marbleMat);
      cap.position.set(px, py + 0.6, sideZ);
      const snowCap = new THREE.Mesh(sbSnowCapGeo, snowMat);
      snowCap.scale.set(1.05, 0.55, 1.05);
      snowCap.position.set(px, py + 0.64, sideZ);
      snowOverlays.push(snowCap);
      streamBridge.add(post, cap, snowCap);

      if (i < bridgePostCount - 1) {
        const tn = (i + 1) / (bridgePostCount - 1);
        const nx = (tn - 0.5) * streamSpan;
        const ny = Math.sin(tn * Math.PI) * archHeight;
        const rLen = Math.hypot(nx - px, ny - py) + 0.02;
        const rAng = Math.atan2(ny - py, nx - px);

        const topR = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(rLen, 0.075, 0.08)), marbleMat);
        topR.position.set((px + nx) * 0.5, (py + ny) * 0.5 + railHeight, sideZ);
        topR.rotation.z = rAng;
        const snowR = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(rLen, 0.066, 0.12)), snowMat);
        snowR.position.set((px + nx) * 0.5, (py + ny) * 0.5 + railHeight + 0.062, sideZ);
        snowR.rotation.z = rAng;
        snowOverlays.push(snowR);
        const midR = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(rLen, 0.22, 0.05)), marbleMat);
        midR.position.set((px + nx) * 0.5, (py + ny) * 0.5 + railHeight * 0.48, sideZ);
        midR.rotation.z = rAng;
        streamBridge.add(topR, snowR, midR);
      }
    }
  }
  group.add(streamBridge);

  // 3E. Crisp Rectilinear East Forecourt Terrace (东岸水榭月台, x: [4.8..10.4], z: [4.1..7.3], y = 1.60) matching Front Courtyard
  const eastBankPts: Array<[number, number]> = [
    [4.8, 4.1],
    [10.4, 4.1],
    [10.4, 7.3],
    [4.8, 7.3],
  ];
  group.add(
    buildPavedPolygonTerrace(
      eastBankPts,
      eastBankWorldY,
      -0.35,
      marbleMat,
      stoneStepMat,
      registerGeo,
      snowTarget,
    ),
  );
  // Continuous railings joining flush to Stream Bridge east handrails (x=4.8, z=[4.95..6.45]) and open toward East Pavilion Stairs (z=4.1, x=[6.63..8.57])
  group.add(
    buildBalustradeChain(
      [
        [4.8, 4.95],
        [4.8, 4.1],
        [6.63, 4.1],
      ],
      eastBankWorldY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
    buildBalustradeChain(
      [
        [8.57, 4.1],
        [10.4, 4.1],
        [10.4, 7.3],
        [4.8, 7.3],
        [4.8, 6.45],
      ],
      eastBankWorldY,
      marbleMat,
      registerGeo,
      0.54,
      snowTarget,
    ),
  );

  // =========================================================================
  // 4. REFINED ARTICULATED CLASSICAL FIGURES & WALKABLE PATH GRAPH (居中外廊行道，绝不穿柱穿栏)
  // =========================================================================
  const [pTerraceCenterX, pTerraceCenterY, pTerraceCenterZ] = palaceToWorld(0, terraceTopY, 3.12);
  const [pTerraceLeftX, pTerraceLeftY, pTerraceLeftZ] = palaceToWorld(-2.4, terraceTopY, 3.12);
  const [pWestCorridorX, pWestCorridorY, pWestCorridorZ] = palaceToWorld(-4.22, terraceTopY, 3.12);
  const [pNwCornerX, pNwCornerY, pNwCornerZ] = palaceToWorld(-4.22, terraceTopY, -3.18);
  const [pRearStairFootX, pRearStairFootY, pRearStairFootZ] = palaceToWorld(rearX, terraceTopY, -3.8);
  const [pRearStairTopX, pRearStairTopY, pRearStairTopZ] = palaceToWorld(rearX, rearTopY, rearZ + rearDeckD * 0.5);
  const [pRearDeckX, pRearDeckY, pRearDeckZ] = palaceToWorld(rearX, rearTopY, rearZ + rearDeckD * 0.5 - 0.22);
  const [pTerraceRightX, pTerraceRightY, pTerraceRightZ] = palaceToWorld(4.06, terraceTopY, 3.12);
  const [pEastPortalX, pEastPortalY, pEastPortalZ] = palaceToWorld(4.06, terraceTopY, 0.4);
  const [pGalleryEntryX, pGalleryEntryY, pGalleryEntryZ] = palaceToWorld(4.8, terraceTopY, 0.4);
  const [pStairTopX, pStairTopY, pStairTopZ] = palaceToWorld(0, terraceTopY, 3.8);
  const [pStairFootX, , pStairFootZ] = palaceToWorld(0, localCourtyardY, 5.7);

  const [eGalleryEntryX, eGalleryEntryY, eGalleryEntryZ] = eastToWorld(-3.0, eastTopY, 0.4);
  const [eWestPortalX, eWestPortalY, eWestPortalZ] = eastToWorld(-2.44, eastTopY, 0.4);
  const [eCornerSwX, eCornerSwY, eCornerSwZ] = eastToWorld(-2.44, eastTopY, 2.24);
  const [eDeckCenterX, eDeckCenterY, eDeckCenterZ] = eastToWorld(-0.8, eastTopY, 2.24);
  const [eStairTopX, eStairTopY, eStairTopZ] = eastToWorld(-0.8, eastTopY, 2.68);
  const [eStairFootX, , eStairFootZ] = eastToWorld(-0.8, eastStairLocalEndY, 5.7);

  const walkNodes: WalkNode[] = [
    { id: 'palace_left', x: pTerraceLeftX, y: pTerraceLeftY, z: pTerraceLeftZ, scenicPause: true, lookYaw: 0.2 },
    { id: 'palace_west_corridor', x: pWestCorridorX, y: pWestCorridorY, z: pWestCorridorZ },
    { id: 'palace_nw_corner', x: pNwCornerX, y: pNwCornerY, z: pNwCornerZ },
    { id: 'palace_rear_stair_foot', x: pRearStairFootX, y: pRearStairFootY, z: pRearStairFootZ },
    { id: 'palace_rear_stair_top', x: pRearStairTopX, y: pRearStairTopY, z: pRearStairTopZ },
    { id: 'rear_wing_deck', x: pRearDeckX, y: pRearDeckY, z: pRearDeckZ, scenicPause: true, lookYaw: -0.4 },
    { id: 'palace_center', x: pTerraceCenterX, y: pTerraceCenterY, z: pTerraceCenterZ },
    { id: 'palace_right', x: pTerraceRightX, y: pTerraceRightY, z: pTerraceRightZ },
    { id: 'palace_east_portal', x: pEastPortalX, y: pEastPortalY, z: pEastPortalZ },
    { id: 'palace_gallery_entry', x: pGalleryEntryX, y: pGalleryEntryY, z: pGalleryEntryZ },
    { id: 'gallery_mid', x: bridgeMid.x, y: bridgeMid.y, z: bridgeMid.z, scenicPause: true, lookYaw: 0.0 },
    { id: 'east_gallery_entry', x: eGalleryEntryX, y: eGalleryEntryY, z: eGalleryEntryZ },
    { id: 'east_west_portal', x: eWestPortalX, y: eWestPortalY, z: eWestPortalZ },
    { id: 'east_corner_sw', x: eCornerSwX, y: eCornerSwY, z: eCornerSwZ },
    { id: 'east_deck', x: eDeckCenterX, y: eDeckCenterY, z: eDeckCenterZ, scenicPause: true, lookYaw: -0.1 },
    { id: 'east_stair_top', x: eStairTopX, y: eStairTopY, z: eStairTopZ },
    { id: 'east_stair_foot', x: eStairFootX, y: eastBankWorldY, z: eStairFootZ },
    { id: 'east_court_center', x: 7.6, y: eastBankWorldY, z: 5.7, scenicPause: true, lookYaw: -1.2 },
    { id: 'east_court_south', x: 9.0, y: eastBankWorldY, z: 6.4, scenicPause: true, lookYaw: 0.4 },
    { id: 'bridge_east', x: 4.8, y: courtyardWorldY, z: 5.7 },
    { id: 'bridge_west', x: 0.2, y: courtyardWorldY, z: 5.7 },
    { id: 'palace_stair_top', x: pStairTopX, y: pStairTopY, z: pStairTopZ },
    { id: 'palace_stair_foot', x: pStairFootX, y: courtyardWorldY, z: pStairFootZ },
    { id: 'court_center', x: -2.6, y: courtyardWorldY, z: 5.7, scenicPause: true, lookYaw: 0.2 },
    { id: 'court_west_portal', x: -5.3, y: courtyardWorldY, z: 5.7 },
    { id: 'west_terrace_top', x: -6.8, y: lowerTerraceY, z: 5.7 },
    { id: 'west_terrace_mid', x: -7.95, y: lowerTerraceY, z: 7.8, scenicPause: true, lookYaw: -1.4 },
    { id: 'west_terrace_south', x: -7.95, y: lowerTerraceY, z: 10.3, scenicPause: true, lookYaw: 0.1 },
    { id: 'west_exit_foot', x: -7.95, y: lowerExitGroundY, z: 12.15, scenicPause: true, lookYaw: 0.2 },
  ];

  const walkEdges: WalkEdge[] = [
    { from: 'palace_left', to: 'palace_center' },
    { from: 'palace_left', to: 'palace_west_corridor' },
    { from: 'palace_west_corridor', to: 'palace_nw_corner' },
    { from: 'palace_nw_corner', to: 'palace_rear_stair_foot' },
    { from: 'palace_rear_stair_foot', to: 'palace_rear_stair_top' },
    { from: 'palace_rear_stair_top', to: 'rear_wing_deck' },
    { from: 'palace_center', to: 'palace_stair_top' },
    { from: 'palace_center', to: 'palace_right' },
    { from: 'palace_right', to: 'palace_east_portal' },
    { from: 'palace_east_portal', to: 'palace_gallery_entry' },
    { from: 'palace_gallery_entry', to: 'gallery_mid' },
    { from: 'gallery_mid', to: 'east_gallery_entry' },
    { from: 'east_gallery_entry', to: 'east_west_portal' },
    { from: 'east_west_portal', to: 'east_corner_sw' },
    { from: 'east_corner_sw', to: 'east_deck' },
    { from: 'east_deck', to: 'east_stair_top' },
    { from: 'east_stair_top', to: 'east_stair_foot' },
    { from: 'east_stair_foot', to: 'east_court_center' },
    { from: 'east_court_center', to: 'east_court_south' },
    { from: 'east_court_center', to: 'bridge_east' },
    { from: 'bridge_west', to: 'bridge_east', archHeight },
    { from: 'bridge_west', to: 'court_center' },
    { from: 'court_center', to: 'palace_stair_foot' },
    { from: 'palace_stair_foot', to: 'palace_stair_top' },
    { from: 'court_center', to: 'court_west_portal' },
    { from: 'court_west_portal', to: 'west_terrace_top' },
    { from: 'west_terrace_top', to: 'west_terrace_mid' },
    { from: 'west_terrace_mid', to: 'west_terrace_south' },
    { from: 'west_terrace_south', to: 'west_exit_foot' },
  ];

  const figureSystem = createWalkableFigures(walkNodes, walkEdges, [
    { fromId: 'palace_left', toId: 'palace_center', t: 0.45, role: 'lady', paletteIdx: 1 },
    { fromId: 'palace_nw_corner', toId: 'palace_rear_stair_foot', t: 0.55, role: 'attendant', paletteIdx: 4 },
    { fromId: 'palace_stair_top', toId: 'palace_stair_foot', t: 0.45, role: 'scholar', paletteIdx: 0 },
    { fromId: 'court_center', toId: 'bridge_west', t: 0.25, role: 'lady', paletteIdx: 4 },
    { fromId: 'court_center', toId: 'court_west_portal', t: 0.55, role: 'attendant', paletteIdx: 2 },
    { fromId: 'bridge_west', toId: 'bridge_east', t: 0.42, role: 'scholar', paletteIdx: 5 },
    { fromId: 'bridge_west', toId: 'bridge_east', t: 0.68, role: 'lady', paletteIdx: 3 },
    { fromId: 'gallery_mid', toId: 'east_west_portal', t: 0.35, role: 'scholar', paletteIdx: 0 },
    { fromId: 'palace_east_portal', toId: 'gallery_mid', t: 0.55, role: 'lady', paletteIdx: 1 },
    { fromId: 'east_deck', toId: 'east_stair_top', t: 0.3, role: 'attendant', paletteIdx: 3 },
    { fromId: 'east_court_center', toId: 'east_stair_foot', t: 0.45, role: 'scholar', paletteIdx: 2 },
    { fromId: 'west_terrace_mid', toId: 'west_terrace_south', t: 0.4, role: 'lady', paletteIdx: 5 },
  ]);
  group.add(figureSystem.group);

  scene.add(group);

  const warmMarbleColor = new THREE.Color(0xd9cfbc);
  const winterMarbleColor = new THREE.Color(0xc1ccd8);
  const warmStepColor = new THREE.Color(0xc2b49c);
  const winterStepColor = new THREE.Color(0xa3b0bf);

  return {
    group,
    update: (elapsed: number, delta: number, season: InterpolatedSeason) => {
      snowSunUniform.value.set(...season.sunPosition).normalize();
      latticeMat.emissiveIntensity = 0.22 + season.lanternGlow * 0.72;
      lanternMat.emissiveIntensity = 0.36 + season.lanternGlow * 0.92;
      marbleMat.color.copy(warmMarbleColor).lerp(winterMarbleColor, season.snowAmount * 0.85);
      stoneStepMat.color.copy(warmStepColor).lerp(winterStepColor, season.snowAmount * 0.85);
      snowMat.opacity = season.snowAmount * 0.96;
      for (const sMesh of snowOverlays) {
        sMesh.visible = season.snowAmount > 0.02;
      }
      figureSystem.update(elapsed, delta);
    },
    dispose: () => {
      figureSystem.dispose();
      for (const g of disposables) g.dispose();
      blueRoofMat.dispose();
      greenRoofMat.dispose();
      eaveWoodMat.dispose();
      fasciaMat.dispose();
      vermilionMat.dispose();
      goldMat.dispose();
      latticeMat.dispose();
      friezeMat.dispose();
      marbleMat.dispose();
      stoneStepMat.dispose();
      lanternMat.dispose();
      snowMat.dispose();
    },
  };
}
