import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SceneTextureBundle } from './textures';
import type { InterpolatedSeason } from './seasons';
import {
  groundHeightAt,
  isClearForPlant,
  isInRiverChannel,
  islandRadiusAt,
  pushMountainOutsidePalace,
  riverCenterXAt,
  riverHalfWidthAt,
  sampleRidgeSpine,
  smoothNoise2D,
  type RidgeStation,
} from './terrainMath';

export interface LandscapeSystem {
  group: THREE.Group;
  update: (elapsed: number, delta: number, season: InterpolatedSeason) => void;
  dispose: () => void;
}

interface MineralUniforms {
  uMalachite: { value: THREE.Color };
  uAzurite: { value: THREE.Color };
  uOchre: { value: THREE.Color };
  uGrass: { value: THREE.Color };
  uSnowAmount: { value: number };
}

interface LayeredFoliageUniforms {
  uLightColor: { value: THREE.Color };
  uMidColor: { value: THREE.Color };
  uShadowColor: { value: THREE.Color };
  uSunDir: { value: THREE.Vector3 };
  uSnowAmount: { value: number };
  uSnowTintStrength: number;
}

/**
 * Creates a matte Song-dynasty layered foliage material:
 * - Sunlit / upper facets shift toward mineral malachite (石绿)
 * - Midtone body holds rich ink-green or seasonal pigment (墨绿/花色)
 * - Shadowed undersides deepen into dark ink-green / grey-green (深墨绿)
 * - Zero metallic/specular glare for a semi-realistic painted finish
 */
function createLayeredFoliageMaterial(
  uniforms: LayeredFoliageUniforms,
  options: {
    roughness?: number;
    flatShading?: boolean;
    envMapIntensity?: number;
    bumpMap?: THREE.Texture;
    bumpScale?: number;
    side?: THREE.Side;
    transparent?: boolean;
    opacity?: number;
  } = {},
): THREE.MeshStandardMaterial {
  const matParams: THREE.MeshStandardMaterialParameters = {
    color: 0xffffff,
    roughness: options.roughness ?? 0.95,
    metalness: 0.0,
    envMapIntensity: options.envMapIntensity ?? 0.04,
    flatShading: options.flatShading ?? true,
    side: options.side ?? THREE.FrontSide,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1.0,
  };
  if (options.bumpMap) {
    matParams.bumpMap = options.bumpMap;
    matParams.bumpScale = options.bumpScale ?? 0.03;
  }
  const mat = new THREE.MeshStandardMaterial(matParams);

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLightColor = uniforms.uLightColor;
    shader.uniforms.uMidColor = uniforms.uMidColor;
    shader.uniforms.uShadowColor = uniforms.uShadowColor;
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uSnowAmount = uniforms.uSnowAmount;
    shader.uniforms.uSnowTintStrength = { value: uniforms.uSnowTintStrength };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vWorldNormalFol;
         varying vec3 vWorldPosFol;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
         vWorldNormalFol = normalize(mat3(modelMatrix) * objectNormal);`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vWorldPosFol = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uLightColor;
         uniform vec3 uMidColor;
         uniform vec3 uShadowColor;
         uniform vec3 uSunDir;
         uniform float uSnowAmount;
         uniform float uSnowTintStrength;
         varying vec3 vWorldNormalFol;
         varying vec3 vWorldPosFol;

         float folHash(vec2 p) {
           return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
         }
         float folNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           vec2 u = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(folHash(i), folHash(i + vec2(1.0, 0.0)), u.x),
             mix(folHash(i + vec2(0.0, 1.0)), folHash(i + vec2(1.0, 1.0)), u.x),
             u.y
           );
         }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 nW = normalize(vWorldNormalFol);
         vec3 sDir = normalize(uSunDir);
         float sunDot = dot(nW, sDir);
         float upward = nW.y;
         float speck = folNoise(vWorldPosFol.xz * 2.6 + vec2(vWorldPosFol.y * 2.0)) - 0.5;

         float directional = sunDot * 0.50 + upward * 0.36 + speck * 0.22;
         float litMask = smoothstep(0.16, 0.72, directional);
         float shadowMask = smoothstep(0.24, -0.34, sunDot * 0.44 + upward * 0.56 - speck * 0.16);

         vec3 baseShade = mix(uMidColor, uLightColor, litMask);
         baseShade = mix(baseShade, uShadowColor, shadowMask * 0.92);
         baseShade *= (0.93 + speck * 0.14);

         // Subtle pale-blue frosted snow dust on upward foliage planes in winter
         float frost = smoothstep(0.38, 0.86, upward) * uSnowAmount * uSnowTintStrength;
         vec3 snowFrost = mix(vec3(0.78, 0.87, 0.95), vec3(0.95, 0.98, 1.0), smoothstep(0.5, 0.95, upward));
         baseShade = mix(baseShade, snowFrost, frost);

         diffuseColor.rgb *= baseShade;`,
      );
  };

  return mat;
}

/**
 * Layered volumetric winter snow material with subtle pale-blue underside/slope
 * shadows (积雪有层次，带微弱淡蓝阴影，不是纯白薄贴片).
 */
function createLayeredSnowMaterial(
  sunDirUniform: { value: THREE.Vector3 },
  flatShading = false,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.93,
    metalness: 0.0,
    envMapIntensity: 0.06,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    flatShading,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSnowSun = sunDirUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vSnowN;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
         vSnowN = normalize(mat3(modelMatrix) * objectNormal);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uSnowSun;
         varying vec3 vSnowN;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec3 nW = normalize(vSnowN);
         float lit = clamp(dot(nW, normalize(uSnowSun)) * 0.52 + nW.y * 0.48, 0.0, 1.0);
         vec3 coolBlueShadow = vec3(0.74, 0.84, 0.94);
         vec3 crispSnowTop = vec3(0.97, 0.985, 1.0);
         diffuseColor.rgb *= mix(coolBlueShadow, crispSnowTop, smoothstep(0.16, 0.78, lit));`,
      );
  };

  return mat;
}

/**
 * Generates an angular, terraced, low-poly multi-lobe foliage mass geometry
 * (not a smooth marshmallow ball and not uniform spheres).
 */
function buildIrregularClusterGeo(
  seed: number,
  detail: number,
  flatY: number,
  jaggedAmp: number,
  lobeScallop = 0.12,
): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1.0, detail);
  raw.deleteAttribute('normal');
  raw.deleteAttribute('uv');
  const geo = mergeVertices(raw, 1e-4);
  raw.dispose();

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const scallop =
      lobeScallop > 0
        ? Math.sin(ang * 3.0 + seed * 1.7) * lobeScallop +
          Math.cos(ang * 5.0 - seed * 2.3) * (lobeScallop * 0.55)
        : 0;
    const n1 = smoothNoise2D(x * 2.1 + seed, z * 2.1 + y * 1.8);
    const n2 = smoothNoise2D(y * 2.9 - seed, x * 2.3 + z * 2.3);
    const radScale = 0.78 + n1 * jaggedAmp + (n2 - 0.5) * 0.24 + scallop;
    x *= radScale;
    z *= radScale * (0.82 + n2 * 0.3);
    // Flatten underside distinctly so clusters sit in layered painterly shelves rather than spheres
    y *= flatY * (0.82 + n1 * 0.38);
    if (y < 0) y *= 0.48;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a puffy, cushioned snow cap geometry that drapes over the upper
 * silhouette of a tree cluster and expands outward slightly (雪层轮廓微微蓬松外扩).
 */
function buildSnowCapGeo(seed: number, flatY: number): THREE.BufferGeometry {
  const raw = new THREE.IcosahedronGeometry(1.0, 1);
  raw.deleteAttribute('normal');
  raw.deleteAttribute('uv');
  const geo = mergeVertices(raw, 1e-4);
  raw.dispose();

  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const n1 = smoothNoise2D(x * 2.2 + seed, z * 2.2 + y * 1.6);
    const puff = 1.04 + 0.1 * Math.sin(ang * 4.0 + seed) + (n1 - 0.5) * 0.14;
    x *= puff;
    z *= puff * 0.94;
    if (y >= 0) {
      y = y * flatY * (0.85 + n1 * 0.32) + 0.14;
    } else {
      // Soft thick pillow rim overhanging the top edge without dropping far down
      y = y * flatY * 0.24 + 0.04;
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Matte Song-dynasty mineral pigment PBR material with chiseled brushstroke
 * striations (斧劈皴) and pale-blue shadowed winter slope snow accumulation.
 */
function createMineralMaterial(
  rockBumpMap: THREE.Texture,
  uniforms: MineralUniforms,
  options: {
    roughness?: number;
    bumpScale?: number;
    flatShading?: boolean;
    side?: THREE.Side;
    envMapIntensity?: number;
  } = {},
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    bumpMap: rockBumpMap,
    bumpScale: options.bumpScale ?? 0.14,
    roughness: options.roughness ?? 0.96,
    metalness: 0.0,
    envMapIntensity: options.envMapIntensity ?? 0.06,
    vertexColors: true,
    flatShading: options.flatShading ?? false,
    side: options.side ?? THREE.FrontSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMalachite = uniforms.uMalachite;
    shader.uniforms.uAzurite = uniforms.uAzurite;
    shader.uniforms.uOchre = uniforms.uOchre;
    shader.uniforms.uGrass = uniforms.uGrass;
    shader.uniforms.uSnowAmount = uniforms.uSnowAmount;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vWorldNormalMineral;
         varying vec3 vWorldPosMineral;
         varying vec3 vViewDirMineral;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
         vWorldNormalMineral = normalize(mat3(modelMatrix) * objectNormal);`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vec4 worldPosM = modelMatrix * vec4(transformed, 1.0);
         vWorldPosMineral = worldPosM.xyz;
         vViewDirMineral = normalize(cameraPosition - worldPosM.xyz);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform vec3 uMalachite;
         uniform vec3 uAzurite;
         uniform vec3 uOchre;
         uniform vec3 uGrass;
         uniform float uSnowAmount;
         varying vec3 vWorldNormalMineral;
         varying vec3 vWorldPosMineral;
         varying vec3 vViewDirMineral;

         float rockHash(vec2 p) {
           return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
         }
         float rockNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           vec2 u = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(rockHash(i), rockHash(i + vec2(1.0, 0.0)), u.x),
             mix(rockHash(i + vec2(0.0, 1.0)), rockHash(i + vec2(1.0, 1.0)), u.x),
             u.y
           );
         }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float wOchre = diffuseColor.r;
         float wGreen = diffuseColor.g;
         float wBlue  = diffuseColor.b;
         float sumW = max(0.001, wOchre + wGreen + wBlue);

         vec3 nW = normalize(vWorldNormalMineral);
         float upward = clamp(nW.y, 0.0, 1.0);
         float cliffFactor = smoothstep(0.66, 0.14, upward);

         // Directional Chinese axe-cut strata & domain-warped rock cleavage (斧劈皴斜向岩理，无等高线环纹)
         vec2 strataCoord = vec2(
           (vWorldPosMineral.x * 0.72 + vWorldPosMineral.z * 0.68) * 0.48,
           vWorldPosMineral.y * 0.42 + (vWorldPosMineral.x - vWorldPosMineral.z) * 0.26
         );
         float grainA = rockNoise(strataCoord);
         float grainB = rockNoise(vec2(vWorldPosMineral.x - vWorldPosMineral.z, vWorldPosMineral.y * 1.1) * 0.74);
         float cleft = smoothstep(0.24, 0.78, grainA * 0.58 + grainB * 0.42);

         // Non-repeating diagonal ink-mineral fissures & cleavage seams (岩隙皴纹)
         float warpCrease = rockNoise(strataCoord * 1.65 + vec2(grainA * 1.1, grainB * 0.9));
         float ridgeWave = abs(warpCrease - 0.5) * 2.0;
         float fissure = (1.0 - smoothstep(0.0, 0.14, ridgeWave)) * smoothstep(0.25, 0.72, grainB) * (0.25 + 0.65 * cliffFactor);

         // Painterly moss patina on gentler mid-to-lower rock shelves (点苔苔痕)
         float mossNoise = rockNoise(vWorldPosMineral.xz * 1.25 + vec2(3.7, -2.1));
         float mossBand = smoothstep(0.46, 0.84, upward) * smoothstep(13.5, 2.2, vWorldPosMineral.y);
         float mossMask = smoothstep(0.54, 0.84, mossNoise) * mossBand * (1.0 - uSnowAmount * 0.9);

         vec3 earthCol = mix(uOchre, uGrass, smoothstep(0.24, 0.72, wGreen));
         vec3 rockGreen = mix(uMalachite, uAzurite, cliffFactor * 0.46);
         vec3 mineralCol = (
           earthCol * wOchre +
           rockGreen * wGreen +
           uAzurite * wBlue
         ) / sumW;

         float strataShade = mix(0.80, 1.08, cleft);
         float underShade = mix(0.68, 1.0, smoothstep(-0.55, 0.48, nW.y));
         mineralCol *= strataShade * underShade;
         vec3 mossTint = mix(uGrass, vec3(0.18, 0.36, 0.21), 0.45);
         mineralCol = mix(mineralCol, mossTint, mossMask * 0.44);
         mineralCol = mix(mineralCol, mineralCol * vec3(0.48, 0.54, 0.64), fissure * 0.22);

         // Crisp Chinese ink-bone grazing contour on cliff ridges (山体硬朗轮廓勾勒)
         float rimEdge = pow(1.0 - clamp(abs(dot(nW, normalize(vViewDirMineral))), 0.0, 1.0), 2.3);
         mineralCol = mix(mineralCol, mineralCol * vec3(0.52, 0.58, 0.66), rimEdge * (0.28 + cliffFactor * 0.26) * (1.0 - uSnowAmount * 0.5));

         // Natural snow accumulation logic:
         // - Gentle benches, saddles & ridges gather sculpted snow drifts
         // - Steep cliff walls stay exposed dark azurite rock with scattered snow pockets only on upward shelves
         float snowDriftNoise = rockNoise(vWorldPosMineral.xz * 0.42 + vec2(vWorldPosMineral.y * 0.14));
         float snowPocketNoise = rockNoise(vWorldPosMineral.xz * 0.68 + vec2(vWorldPosMineral.y * 0.20, -vWorldPosMineral.x * 0.12));
         float shelfSnow = smoothstep(0.52, 0.84, snowPocketNoise * 0.65 + snowDriftNoise * 0.35) * smoothstep(0.36, 0.62, upward);
         float slopeSnow = smoothstep(0.48, 0.74, upward + (snowDriftNoise - 0.5) * 0.18);
         float heightBoost = smoothstep(3.0, 14.0, vWorldPosMineral.y) * 0.16;
         float snowMask = clamp(max(slopeSnow + heightBoost * upward, shelfSnow * 0.78), 0.0, 1.0) * uSnowAmount;
         vec3 snowCol = mix(vec3(0.74, 0.84, 0.94), vec3(0.96, 0.985, 1.0), smoothstep(0.52, 0.90, upward));
         diffuseColor.rgb = mix(mineralCol, snowCol, snowMask * 0.92);`,
      );
  };

  return mat;
}

/**
 * Builds the top surface mesh of the floating island from polar rings matching
 * islandRadiusAt(angle) and groundHeightAt(x, z), with natural shore mudflat transitions.
 */
function buildIslandTopGeometry(): THREE.BufferGeometry {
  const radialSegs = 84;
  const ringSegs = 34;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let ir = 0; ir <= ringSegs; ir++) {
    const rf = ir / ringSegs;
    for (let ia = 0; ia <= radialSegs; ia++) {
      const af = ia / radialSegs;
      const angle = af * Math.PI * 2;
      const r = rf * islandRadiusAt(angle);
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const y = groundHeightAt(x, z);
      positions.push(x, y, z);
      uvs.push(x * 0.08 + 0.5, z * 0.08 + 0.5);

      const inRiver = isInRiverChannel(x, z);
      const cx = riverCenterXAt(z);
      const hw = riverHalfWidthAt(z);
      const nearShore = z > -4.5 && z < 19.5 && Math.abs(x - cx) < hw + 1.9;
      const slopeApprox = Math.max(
        Math.abs(groundHeightAt(x + 0.45, z) - y),
        Math.abs(groundHeightAt(x, z + 0.45) - y),
      );
      const rockNoise = smoothNoise2D(x * 0.36 + 1.2, z * 0.36 - 0.8);

      let wOchre = 0.82;
      let wGreen = 0.16;
      let wBlue = 0.04;

      if (inRiver) {
        wOchre = 0.72;
        wGreen = 0.12;
        wBlue = 0.28;
      } else if (nearShore) {
        // Warm ochre-sand mudflat transition along the water shore (泥土滩涂自然过渡)
        wOchre = 0.84 - rockNoise * 0.1;
        wGreen = 0.16 + rockNoise * 0.14;
        wBlue = 0.06;
      } else if (slopeApprox > 0.26 || rf > 0.88) {
        wOchre = 0.1;
        wGreen = 0.48 + rockNoise * 0.32;
        wBlue = 0.46 + (1 - rockNoise) * 0.34;
      } else if (y > 2.35 && Math.hypot(x + 3.2, z + 1.8) > 5.8) {
        wOchre = 0.2;
        wGreen = 0.68;
        wBlue = 0.2;
      } else {
        const inCourtyard = Math.hypot((x + 2.2) / 6.2, (z - 3.6) / 4.2) < 1.0;
        if (inCourtyard) {
          wOchre = 0.88 - rockNoise * 0.12;
          wGreen = 0.12 + rockNoise * 0.1;
          wBlue = 0.03;
        } else {
          wOchre = 0.56 - rockNoise * 0.18;
          wGreen = 0.4 + rockNoise * 0.22;
          wBlue = 0.08;
        }
      }

      colors.push(wOchre, wGreen, wBlue);
    }
  }

  const stride = radialSegs + 1;
  for (let ir = 0; ir < ringSegs; ir++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = ir * stride + ia;
      const b = a + 1;
      const c = (ir + 1) * stride + ia;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Watertight solid stratified underside for the floating island base.
 */
function buildIslandUndersideGeometry(): THREE.BufferGeometry {
  const radialSegs = 84;
  const depthRings = 16;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const keelCenterX = -2.4;
  const keelCenterZ = -1.6;

  for (let ir = 0; ir <= depthRings; ir++) {
    const t = ir / depthRings;

    let radiusScale: number;
    if (ir === 0) {
      radiusScale = 1.0;
    } else if (t < 0.14) {
      radiusScale = 1.0 - t * 0.32;
    } else if (t < 0.55) {
      const st = (t - 0.14) / 0.41;
      radiusScale = 0.955 - Math.pow(st, 0.92) * 0.42;
    } else {
      const bt = (t - 0.55) / 0.45;
      radiusScale = 0.535 * Math.pow(1 - bt * 0.96, 0.85);
    }

    for (let ia = 0; ia <= radialSegs; ia++) {
      const af = ia / radialSegs;
      const angle = af * Math.PI * 2;
      const topR = islandRadiusAt(angle);
      const topX = Math.cos(angle) * topR;
      const topZ = Math.sin(angle) * topR;
      const topY = groundHeightAt(topX, topZ);

      let x: number;
      let y: number;
      let z: number;

      if (ir === 0) {
        // Exact geometric lock with islandTop perimeter for a watertight, zero-overhang rim
        x = topX;
        y = topY;
        z = topZ;
      } else {
        const ribWave =
          0.9 * Math.sin(angle * 6.0 + 0.6) +
          0.6 * Math.cos(angle * 11.0 - t * 2.8) +
          0.38 * Math.sin(angle * 17.0 + t * 4.5);
        const rockFbm =
          (smoothNoise2D(Math.cos(angle) * 3.2 + t * 3.5, Math.sin(angle) * 3.2 - t * 2.1) - 0.5) *
          2.2;

        const jagAmp = Math.sin(t * Math.PI);
        const radialJag = (ribWave * 0.8 + rockFbm) * jagAmp * (1.0 - t * 0.45);
        const r = Math.max(0.2, topR * radiusScale + radialJag);

        const centerBlend = Math.pow(t, 1.35);
        x = keelCenterX * centerBlend + Math.cos(angle) * r;
        z = keelCenterZ * centerBlend + Math.sin(angle) * r;

        const dropDepth = 13.8 + 2.2 * Math.sin(angle * 3.0 + 0.5);
        const shelfStep = Math.sin(t * Math.PI * 6.0) * 0.2 * jagAmp;
        y =
          topY * (1 - t) -
          Math.pow(t, 0.98) * dropDepth +
          shelfStep +
          rockFbm * 0.32 * jagAmp;
      }

      positions.push(x, y, z);
      uvs.push(af * 6.0, t * 3.0);

      // Match islandTop's outer rim mineral pigments at t=0 and feather smoothly downward
      const rockNoiseRim = smoothNoise2D(topX * 0.36 + 1.2, topZ * 0.36 - 0.8);
      const topRimOchre = 0.1;
      const topRimGreen = 0.48 + rockNoiseRim * 0.32;
      const topRimBlue = 0.46 + (1 - rockNoiseRim) * 0.34;

      const deepOchre = 0.16;
      const deepGreen = 0.34 * (1 - t * 0.48);
      const deepBlue = 0.52 + t * 0.3;

      const rimBand = Math.max(0, 1 - t * 3.6);
      const wOchre = topRimOchre * rimBand + deepOchre * (1 - rimBand);
      const wGreen = topRimGreen * rimBand + deepGreen * (1 - rimBand);
      const wBlue = topRimBlue * rimBand + deepBlue * (1 - rimBand);
      colors.push(wOchre, wGreen, wBlue);
    }
  }

  const stride = radialSegs + 1;
  for (let ir = 0; ir < depthRings; ir++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = ir * stride + ia;
      const b = a + 1;
      const c = (ir + 1) * stride + ia;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const apexIndex = positions.length / 3;
  positions.push(keelCenterX, -15.6, keelCenterZ);
  colors.push(0.18, 0.24, 0.68);
  uvs.push(0.5, 1.0);

  const lastRingStart = depthRings * stride;
  for (let ia = 0; ia < radialSegs; ia++) {
    const a = lastRingStart + ia;
    const b = a + 1;
    indices.push(a, b, apexIndex);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildUndersideRockSpurGeometry(
  rx: number,
  rz: number,
  depth: number,
  seed: number,
): THREE.BufferGeometry {
  const radialSegs = 16;
  const depthSegs = 8;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= depthSegs; iy++) {
    const t = iy / depthSegs;
    const taper = Math.pow(1 - t * 0.92, 0.72);
    const y = -t * depth;
    for (let ia = 0; ia <= radialSegs; ia++) {
      const af = ia / radialSegs;
      const ang = af * Math.PI * 2;
      const jag =
        1.0 +
        0.24 * Math.sin(ang * 3.0 + seed) +
        0.16 * Math.cos(ang * 5.0 - t * 4.0 + seed * 1.4);
      const x = Math.cos(ang) * rx * taper * jag;
      const z = Math.sin(ang) * rz * taper * jag;
      positions.push(x, y, z);
      uvs.push(af * 2.0, t * 2.0);
      colors.push(0.16, 0.34 * (1 - t * 0.4), 0.56 + t * 0.28);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < depthSegs; iy++) {
    for (let ia = 0; ia < radialSegs; ia++) {
      const a = iy * stride + ia;
      const b = a + 1;
      const c = (iy + 1) * stride + ia;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const apexIdx = positions.length / 3;
  positions.push(0, -depth * 1.05, 0);
  colors.push(0.15, 0.22, 0.72);
  uvs.push(0.5, 1.0);
  const lastRow = depthSegs * stride;
  for (let ia = 0; ia < radialSegs; ia++) {
    indices.push(lastRow + ia, lastRow + ia + 1, apexIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpts a continuous, asymmetric Chinese Qinglv ridge massif (`次峰 — 主峰 — 山脊`)
 * from chiseled cliff walls, terraced benches, and beveled rocky crests—with
 * zero conical tips and zero noisy random triangles.
 */
function buildRidgeMassifGeometry(options: {
  stations: RidgeStation[];
  steepSide: 1 | -1;
  seed: number;
  azuriteDominant?: boolean;
  stepsU?: number;
}): THREE.BufferGeometry {
  const { stations, steepSide, seed, azuriteDominant = false, stepsU = 30 } = options;

  // Structured geological cross-section profile from steep cliff foot (-1) -> crest (0) -> gentle terraced foot (+1)
  // Using ordered structural benches creates long planar rock slabs (`斧劈皴块面`) rather than random triangle facets.
  const profile: Array<{ isSteep: boolean; spanFrac: number; hFrac: number; crestSign: number }> = [
    { isSteep: true, spanFrac: 1.12, hFrac: 0.0, crestSign: 0 },
    { isSteep: true, spanFrac: 0.86, hFrac: 0.16, crestSign: 0 },
    { isSteep: true, spanFrac: 0.68, hFrac: 0.42, crestSign: 0 },
    { isSteep: true, spanFrac: 0.42, hFrac: 0.54, crestSign: 0 }, // Horizontal cliff rock shelf
    { isSteep: true, spanFrac: 0.24, hFrac: 0.85, crestSign: 0 }, // Steep upper escarpment
    { isSteep: true, spanFrac: 0.0, hFrac: 0.97, crestSign: 1 }, // Chiseled steep crest edge
    { isSteep: false, spanFrac: 0.0, hFrac: 1.0, crestSign: -1 }, // Chiseled gentle crest edge
    { isSteep: false, spanFrac: 0.24, hFrac: 0.78, crestSign: 0 }, // Upper back shoulder
    { isSteep: false, spanFrac: 0.52, hFrac: 0.54, crestSign: 0 }, // Mid terraced mountain bench
    { isSteep: false, spanFrac: 0.78, hFrac: 0.25, crestSign: 0 }, // Lower terraced slope
    { isSteep: false, spanFrac: 0.98, hFrac: 0.09, crestSign: 0 }, // Smooth foothill apron
    { isSteep: false, spanFrac: 1.14, hFrac: 0.0, crestSign: 0 },
  ];
  // Re-order cross-section continuously along +normal so triangle winding stays strictly outward
  const orderedProfile = steepSide === 1 ? [...profile].reverse() : profile;
  const colsPerRow = orderedProfile.length;

  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iu = 0; iu <= stepsU; iu++) {
    const u = iu / stepsU;
    const sp = sampleRidgeSpine(stations, u);

    // Smoothly taper ridge ends deeply into island ground so joints & foothills interlock seamlessly
    const endRamp = Math.min(u / 0.24, (1 - u) / 0.24, 1.0);
    const endElevFactor = Math.pow(Math.sin(endRamp * Math.PI * 0.5), 0.85);
    const spanTaper = 0.44 + 0.56 * endElevFactor;

    // Gentle low-frequency axial geological fold (keeps planar rock continuity without crumpled triangles)
    const axialFold = Math.sin(u * Math.PI * 4.5 + seed) * 0.05;
    const widthWave = 1.0 + 0.12 * Math.sin(u * Math.PI * 5.0 + seed * 1.4);

    for (let j = 0; j < colsPerRow; j++) {
      const p = orderedProfile[j];
      const sideSign = p.isSteep ? steepSide : -steepSide;

      const lateralDist =
        p.crestSign !== 0
          ? p.crestSign * steepSide * sp.crestHalfWidth * (0.65 + 0.35 * endElevFactor)
          : sideSign * (p.isSteep ? sp.steepSpan : sp.gentleSpan) * p.spanFrac * spanTaper * widthWave;

      let wx = sp.x + sp.nx * lateralDist;
      let wz = sp.z + sp.nz * lateralDist;

      // Subtle strike-aligned rock facet shift along spine
      if (p.hFrac > 0.08 && p.hFrac < 0.95) {
        const rockShift = (smoothNoise2D(u * 4.2 + seed, j * 1.3 - seed) - 0.5) * 0.38;
        wx += sp.nx * rockShift;
        wz += sp.nz * rockShift;
      }

      // Enforce clear breathing gap behind Main Palace, wings, East Pavilion & covered gallery
      [wx, wz] = pushMountainOutsidePalace(wx, wz, sp.x, sp.z, 1.85);

      // Clamp gently inside island perimeter without vertical wall pinch
      const rFromOrigin = Math.hypot(wx, wz);
      const maxIslandR = islandRadiusAt(Math.atan2(wz, wx)) * 0.96;
      if (rFromOrigin > maxIslandR) {
        const clampScale = maxIslandR / rFromOrigin;
        wx *= clampScale;
        wz *= clampScale;
      }

      const baseGroundY = groundHeightAt(wx, wz) - 2.45;
      const localH = Math.max(0, Math.min(1.06, p.hFrac + (p.hFrac > 0.12 && p.hFrac < 0.95 ? axialFold : 0)));
      const effectiveCrestY = baseGroundY * (1 - endElevFactor) + sp.y * endElevFactor;
      const wy = baseGroundY + (effectiveCrestY - baseGroundY) * localH;

      positions.push(wx, wy, wz);
      uvs.push(u * 4.0, j / (colsPerRow - 1));

      const n = smoothNoise2D(u * 3.4 + seed, j * 1.1);
      const footBlend = Math.min(1, Math.max(0, (localH - 0.08) / 0.26)) * Math.min(1, endElevFactor / 0.45);
      const footOchre = 0.14;
      const footGreen = 0.55 + n * 0.14;
      const footBlue = 0.34 + (1 - n) * 0.14;

      let targetOchre = 0.09 + (1 - localH) * 0.14;
      let targetGreen = 0.44 + localH * 0.34 + n * 0.16;
      let targetBlue = 0.47 - localH * 0.06 + (1 - n) * 0.18;

      if (azuriteDominant) {
        const azMix = Math.min(1, Math.max(0, (localH - 0.16) / 0.46)) * Math.min(1, endElevFactor / 0.5);
        targetOchre = targetOchre * (1 - azMix) + 0.04 * azMix;
        targetGreen = targetGreen * (1 - azMix) + (0.18 + localH * 0.14 + n * 0.08) * azMix;
        targetBlue = targetBlue * (1 - azMix) + (0.82 + (1 - n) * 0.16) * azMix;
      }

      colors.push(
        footOchre * (1 - footBlend) + targetOchre * footBlend,
        footGreen * (1 - footBlend) + targetGreen * footBlend,
        footBlue * (1 - footBlend) + targetBlue * footBlend,
      );
    }
  }

  for (let iu = 0; iu < stepsU; iu++) {
    for (let j = 0; j < colsPerRow - 1; j++) {
      const a = iu * colsPerRow + j;
      const b = (iu + 1) * colsPerRow + j;
      const c = iu * colsPerRow + j + 1;
      const d = (iu + 1) * colsPerRow + j + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Craggy faceted multi-part Qinglv scholar rock / cliff outcrop with dedicated top
 * winter snow caps (冬天石头顶部加积雪).
 */
function buildCraggyRockCluster(
  seed: number,
  sx: number,
  sy: number,
  sz: number,
  rockMat: THREE.Material,
  snowMat: THREE.Material,
  snowHolders: THREE.Mesh[],
  disposables: THREE.BufferGeometry[],
): THREE.Group {
  const cluster = new THREE.Group();

  const makeShardGeo = (shardSeed: number) => {
    const geo = new THREE.DodecahedronGeometry(1.0, 0);
    const pos = geo.attributes.position;
    const cols = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      let vx = pos.getX(i);
      let vy = pos.getY(i);
      let vz = pos.getZ(i);

      const n = smoothNoise2D(vx * 2.4 + shardSeed, vz * 2.4 + vy * 1.9);
      vx *= 0.8 + n * 0.55;
      vz *= 0.82 + (1 - n) * 0.45;
      if (vy > 0.15) {
        vy *= 1.18 + n * 0.28;
        vx *= 0.78;
        vz *= 0.78;
      } else if (vy < -0.2) {
        vy *= 0.68;
      }
      pos.setXYZ(i, vx, vy, vz);

      const ny = Math.max(0, Math.min(1, vy * 0.5 + 0.5));
      cols[i * 3] = 0.08 + (1 - ny) * 0.1;
      cols[i * 3 + 1] = 0.36 + ny * 0.54;
      cols[i * 3 + 2] = 0.58 - ny * 0.18;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    disposables.push(geo);
    return geo;
  };

  const mainMesh = new THREE.Mesh(makeShardGeo(seed), rockMat);
  mainMesh.scale.set(sx * 0.76, sy * 0.82, sz * 0.74);
  mainMesh.position.set(0, sy * 0.25, 0);
  mainMesh.rotation.set(0.08 * Math.sin(seed), seed * 0.7, 0.12 * Math.cos(seed));
  mainMesh.castShadow = true;
  mainMesh.receiveShadow = true;
  cluster.add(mainMesh);

  // Top boulder snow crest
  const topSnow = new THREE.Mesh(buildSnowCapGeo(seed + 1.1, 0.46), snowMat);
  topSnow.position.set(0, sy * 0.86, 0);
  topSnow.scale.set(sx * 0.52, sy * 0.24, sz * 0.48);
  topSnow.rotation.y = seed * 0.7;
  cluster.add(topSnow);
  snowHolders.push(topSnow);

  const sideMesh = new THREE.Mesh(makeShardGeo(seed + 4.3), rockMat);
  sideMesh.scale.set(sx * 0.58, sy * 0.62, sz * 0.56);
  sideMesh.position.set(sx * 0.48, sy * 0.14, sz * 0.22);
  sideMesh.rotation.set(-0.12, seed + 1.4, 0.18);
  sideMesh.castShadow = true;
  sideMesh.receiveShadow = true;
  cluster.add(sideMesh);

  const sideSnow = new THREE.Mesh(buildSnowCapGeo(seed + 5.1, 0.42), snowMat);
  sideSnow.position.set(sx * 0.48, sy * 0.62, sz * 0.22);
  sideSnow.scale.set(sx * 0.4, sy * 0.18, sz * 0.36);
  sideSnow.rotation.y = seed + 1.4;
  cluster.add(sideSnow);
  snowHolders.push(sideSnow);

  const lowMesh = new THREE.Mesh(makeShardGeo(seed + 8.7), rockMat);
  lowMesh.scale.set(sx * 0.52, sy * 0.42, sz * 0.58);
  lowMesh.position.set(-sx * 0.44, sy * 0.06, -sz * 0.18);
  lowMesh.rotation.set(0.14, seed - 0.9, -0.15);
  lowMesh.castShadow = true;
  lowMesh.receiveShadow = true;
  cluster.add(lowMesh);

  return cluster;
}

type PineStyle = 'umbrella' | 'slanting' | 'towering';

interface DeciduousFadeGroup {
  mat: THREE.MeshStandardMaterial;
  threshold: number;
}

interface DroopBranchSpec {
  pivot: THREE.Group;
  axis: 'x' | 'z';
  sign: number;
  maxRad: number;
}

/**
 * Stamps a compound multi-scale foliage cluster (主团 + 次团 + 小团) around a branch
 * tip, optionally pairing puffy slightly-expanded snow caps atop evergreen pine crowns.
 */
function appendCompoundFoliageMass(options: {
  parent: THREE.Object3D;
  center: THREE.Vector3;
  baseScale: number;
  seed: number;
  azimuth: number;
  tilt: number;
  geos: THREE.BufferGeometry[];
  matPrimary: THREE.Material;
  matSecondary?: THREE.Material;
  snowMat?: THREE.Material;
  snowCapGeos?: THREE.BufferGeometry[];
  snowHolders?: THREE.Mesh[];
  castShadow?: boolean;
}) {
  const {
    parent,
    center,
    baseScale,
    seed,
    azimuth,
    tilt,
    geos,
    matPrimary,
    matSecondary = matPrimary,
    snowMat,
    snowCapGeos,
    snowHolders,
    castShadow = true,
  } = options;

  const subParts: Array<[number, number, number, number, number]> = [
    [0.0, 0.04, 0.0, 1.0, 1.0],
    [0.46, -0.05, 0.24, 0.68, 0.9],
    [-0.42, -0.04, -0.22, 0.64, 0.88],
    [0.18, 0.12, -0.34, 0.46, 0.85],
    [-0.2, 0.1, 0.34, 0.42, 0.82],
  ];

  subParts.forEach(([ox, oy, oz, sizeFactor, flatRatio], idx) => {
    const geo = geos[(idx + Math.floor(seed * 7)) % geos.length];
    const m = new THREE.Mesh(geo, idx === 0 || idx === 3 ? matPrimary : matSecondary);
    const r = baseScale * sizeFactor;
    m.position.set(
      center.x + ox * baseScale,
      center.y + oy * baseScale,
      center.z + oz * baseScale,
    );
    m.scale.set(r * 1.12, r * flatRatio * 0.88, r * 0.96);
    m.rotation.set(
      tilt * (idx % 2 === 0 ? 1 : -0.7),
      azimuth + idx * 1.18 + seed * 0.4,
      tilt * 0.75,
    );
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);

    // Evergreen puffy snow caps layered atop primary & secondary tufts (轮廓微微蓬松外扩)
    if (idx <= 2 && snowMat && snowCapGeos && snowHolders) {
      const capGeo = snowCapGeos[(idx + Math.floor(seed * 5)) % snowCapGeos.length];
      const snowCap = new THREE.Mesh(capGeo, snowMat);
      snowCap.position.set(
        m.position.x,
        m.position.y + r * flatRatio * 0.34,
        m.position.z,
      );
      snowCap.scale.set(r * 1.18, r * flatRatio * 0.68, r * 1.04);
      snowCap.rotation.copy(m.rotation);
      parent.add(snowCap);
      snowHolders.push(snowCap);
    }
  });
}


/**
 * Class 2 — Midground Framing Ancient Pine (中景框景松 / 古画松姿):
 * Fixed crooked trunk + fixed branch joint pivots with restrained winter snow droop
 * (`<= 0.045 rad`), full compound foliage retained 100% unscaled, and puffed layered snow caps.
 */
function buildFramingPineTree(options: {
  style: PineStyle;
  seed: number;
  scale: number;
  leanX: number;
  leanZ: number;
  barkMat: THREE.Material;
  needleMat: THREE.Material;
  snowMat: THREE.Material;
  padGeos: THREE.BufferGeometry[];
  snowCapGeos: THREE.BufferGeometry[];
  snowHolders: THREE.Mesh[];
  droopBranches: DroopBranchSpec[];
  disposables: THREE.BufferGeometry[];
}): THREE.Group {
  const {
    style,
    seed,
    scale,
    leanX,
    leanZ,
    barkMat,
    needleMat,
    snowMat,
    padGeos,
    snowCapGeos,
    snowHolders,
    droopBranches,
    disposables,
  } = options;

  const tree = new THREE.Group();
  const rnd = (offset: number) => smoothNoise2D(seed * 3.1 + offset, offset * 2.7) - 0.5;

  let trunkPts: THREE.Vector3[];
  if (style === 'towering') {
    trunkPts = [
      new THREE.Vector3(0, -1.15, 0),
      new THREE.Vector3(leanX * 0.22 + rnd(1) * 0.26 * scale, 1.55 * scale, leanZ * 0.2 + rnd(2) * 0.22 * scale),
      new THREE.Vector3(leanX * 0.56 + rnd(3) * 0.32 * scale, 3.2 * scale, leanZ * 0.36 - rnd(4) * 0.22 * scale),
      new THREE.Vector3(leanX * 0.82, 4.55 * scale, leanZ * 0.52),
    ];
  } else if (style === 'slanting') {
    trunkPts = [
      new THREE.Vector3(0, -1.15, 0),
      new THREE.Vector3(leanX * 0.56, 0.78 * scale, leanZ * 0.44),
      new THREE.Vector3(leanX * 1.54 + rnd(1) * 0.28 * scale, 1.82 * scale, leanZ * 1.08 + rnd(2) * 0.22 * scale),
      new THREE.Vector3(leanX * 2.18, 2.72 * scale, leanZ * 1.44),
    ];
  } else {
    trunkPts = [
      new THREE.Vector3(0, -1.15, 0),
      new THREE.Vector3(leanX * 0.24 + rnd(1) * 0.34 * scale, 1.12 * scale, leanZ * 0.22 + rnd(2) * 0.28 * scale),
      new THREE.Vector3(leanX * 0.58 - rnd(3) * 0.26 * scale, 2.2 * scale, leanZ * 0.42),
      new THREE.Vector3(leanX * 0.82, 3.18 * scale, leanZ * 0.58),
    ];
  }

  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
  const baseRadius = (style === 'towering' ? 0.165 : style === 'slanting' ? 0.155 : 0.152) * scale;
  const trunkGeo = new THREE.TubeGeometry(trunkCurve, 14, baseRadius, 7, false);
  disposables.push(trunkGeo);
  const trunk = new THREE.Mesh(trunkGeo, barkMat);
  trunk.castShadow = true;
  tree.add(trunk);

  for (let rIdx = 0; rIdx < 3; rIdx++) {
    const rAng = rIdx * ((Math.PI * 2) / 3) + seed * 0.9;
    const rootCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(rAng) * 0.1 * scale, 0.36 * scale, Math.sin(rAng) * 0.1 * scale),
      new THREE.Vector3(Math.cos(rAng) * 0.58 * scale, -0.34 * scale, Math.sin(rAng) * 0.58 * scale),
    ]);
    const rootGeo = new THREE.TubeGeometry(rootCurve, 5, 0.078 * scale, 5, false);
    disposables.push(rootGeo);
    tree.add(new THREE.Mesh(rootGeo, barkMat));
  }

  const aimAz = Math.atan2(leanZ || 0.01, leanX || 0.01);
  const addDroopArm = (
    start: THREE.Vector3,
    az: number,
    reach: number,
    midRise: number,
    endRise: number,
    r: number,
    padScale: number,
    includeMidPad: boolean,
    idx: number,
  ) => {
    const pivot = new THREE.Group();
    pivot.position.copy(start);
    tree.add(pivot);

    const relMid = new THREE.Vector3(Math.cos(az) * reach * 0.54, midRise, Math.sin(az) * reach * 0.54);
    const relEnd = new THREE.Vector3(Math.cos(az) * reach, endRise, Math.sin(az) * reach);
    const lCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), relMid, relEnd]);
    const lGeo = new THREE.TubeGeometry(lCurve, 8, r, 6, false);
    disposables.push(lGeo);
    const lMesh = new THREE.Mesh(lGeo, barkMat);
    lMesh.castShadow = true;
    pivot.add(lMesh);

    // Subtle snow strip along the upper bough bark (枝条顶面叠加积雪)
    const boughSnow = new THREE.Mesh(snowCapGeos[idx % snowCapGeos.length], snowMat);
    boughSnow.position.set(relMid.x * 0.85, relMid.y + r * 1.15, relMid.z * 0.85);
    boughSnow.scale.set(reach * 0.24, r * 1.4, r * 2.2);
    boughSnow.rotation.y = -az;
    pivot.add(boughSnow);
    snowHolders.push(boughSnow);

    appendCompoundFoliageMass({
      parent: pivot,
      center: relEnd,
      baseScale: padScale,
      seed: seed + idx * 1.3,
      azimuth: az,
      tilt: 0.08,
      geos: padGeos,
      matPrimary: needleMat,
      snowMat,
      snowCapGeos,
      snowHolders,
      castShadow: true,
    });

    if (includeMidPad) {
      appendCompoundFoliageMass({
        parent: pivot,
        center: relMid.clone().add(new THREE.Vector3(0, 0.14 * scale, 0)),
        baseScale: padScale * 0.72,
        seed: seed + idx * 2.1 + 0.7,
        azimuth: az + 1.0,
        tilt: -0.05,
        geos: padGeos,
        matPrimary: needleMat,
        snowMat,
        snowCapGeos,
        snowHolders,
        castShadow: true,
      });
    }

    // Restrained winter snow-weight bough droop around the fixed trunk joint
    droopBranches.push({
      pivot,
      axis: Math.abs(Math.cos(az)) >= Math.abs(Math.sin(az)) ? 'z' : 'x',
      sign: Math.abs(Math.cos(az)) >= Math.abs(Math.sin(az)) ? -Math.sign(Math.cos(az) || 1) : Math.sign(Math.sin(az) || 1),
      maxRad: 0.042,
    });
  };

  if (style === 'umbrella') {
    const armAngles = [0.0, 1.35, -1.45, 2.75];
    for (let i = 0; i < armAngles.length; i++) {
      const start = trunkCurve.getPoint(0.45 + i * 0.12);
      const az = aimAz + armAngles[i] + rnd(i + 5) * 0.35;
      const reach = (i === 0 ? 1.95 : 1.48 + (i % 2) * 0.32) * scale;
      addDroopArm(start, az, reach, 0.32 * scale, (0.24 + (i % 2) * 0.2) * scale, (0.075 - i * 0.008) * scale, (0.88 + (i % 2) * 0.14) * scale, true, i);
    }
  } else if (style === 'slanting') {
    const armAngles = [0.08, -0.78, 0.96, 2.65];
    for (let i = 0; i < armAngles.length; i++) {
      const start = trunkCurve.getPoint(0.35 + i * 0.16);
      const az = aimAz + armAngles[i];
      const reach = (i === 0 ? 1.95 : i === 3 ? 1.08 : 1.48) * scale;
      const dropY = i === 0 ? -0.22 * scale : i === 3 ? 0.38 * scale : 0.16 * scale;
      addDroopArm(start, az, reach, 0.18 * scale, dropY, (0.076 - i * 0.008) * scale, (i === 0 ? 0.94 : 0.8) * scale, true, i);
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const start = trunkCurve.getPoint(0.52 + i * 0.095);
      const az = aimAz + (i % 2 === 0 ? 0.45 : -0.65) + i * 1.18 + rnd(i + 4) * 0.3;
      const reach = (1.35 - i * 0.1) * scale;
      addDroopArm(start, az, reach, 0.2 * scale, 0.3 * scale, (0.07 - i * 0.006) * scale, (0.86 - i * 0.06) * scale, false, i);
    }
  }

  // Crown apex fixed directly on trunk top
  const crownTop = trunkPts[3].clone();
  appendCompoundFoliageMass({
    parent: tree,
    center: crownTop.clone().add(new THREE.Vector3(0, 0.2 * scale, 0)),
    baseScale: (style === 'umbrella' ? 1.08 : 0.98) * scale,
    seed: seed + 5.3,
    azimuth: seed,
    tilt: 0.05,
    geos: padGeos,
    matPrimary: needleMat,
    snowMat,
    snowCapGeos,
    snowHolders,
    castShadow: true,
  });

  return tree;
}

/**
 * Class 3 — Foreground Refined Accent / Blossom Tree (近景点缀树 · 落叶花树/阔叶):
 * Complete multi-forked crooked branch skeleton + layered fade-bucket leaf clusters
 * (partial clusters shed softly via opacity in winter while full branch skeleton &
 * local branch-fork snow tufts remain 100% unscaled).
 */
function buildForegroundAccentTree(options: {
  seed: number;
  scale: number;
  leanX: number;
  leanZ: number;
  barkMat: THREE.Material;
  fadeMaterials: Array<{ primary: THREE.Material; secondary: THREE.Material; threshold: number }>;
  snowMat: THREE.Material;
  clusterGeos: THREE.BufferGeometry[];
  snowCapGeos: THREE.BufferGeometry[];
  snowHolders: THREE.Mesh[];
  disposables: THREE.BufferGeometry[];
}): THREE.Group {
  const {
    seed,
    scale,
    leanX,
    leanZ,
    barkMat,
    fadeMaterials,
    snowMat,
    clusterGeos,
    snowCapGeos,
    snowHolders,
    disposables,
  } = options;
  const tree = new THREE.Group();
  const rnd = (o: number) => smoothNoise2D(seed * 4.1 + o, o * 3.3) - 0.5;

  const trunkPts = [
    new THREE.Vector3(0, -0.25, 0),
    new THREE.Vector3((leanX * 0.42 + rnd(1) * 0.18) * scale, 0.65 * scale, (leanZ * 0.42 + rnd(2) * 0.18) * scale),
    new THREE.Vector3((leanX * 0.82 - rnd(3) * 0.15) * scale, 1.38 * scale, (leanZ * 0.82 + rnd(4) * 0.15) * scale),
  ];
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
  const trunkGeo = new THREE.TubeGeometry(trunkCurve, 10, 0.088 * scale, 6, false);
  disposables.push(trunkGeo);
  const trunk = new THREE.Mesh(trunkGeo, barkMat);
  trunk.castShadow = true;
  tree.add(trunk);

  const aimAz = Math.atan2(leanZ || 0.01, leanX || 0.01);
  const branchSpecs = [
    { t: 0.48, az: aimAz + 0.18, reach: 0.82 * scale, rise: 0.48 * scale, s: 0.5 * scale },
    { t: 0.65, az: aimAz - 1.1, reach: 0.68 * scale, rise: 0.44 * scale, s: 0.44 * scale },
    { t: 0.78, az: aimAz + 1.15, reach: 0.64 * scale, rise: 0.5 * scale, s: 0.42 * scale },
    { t: 0.9, az: aimAz - 2.3, reach: 0.48 * scale, rise: 0.42 * scale, s: 0.38 * scale },
    { t: 0.98, az: aimAz + 0.08, reach: 0.34 * scale, rise: 0.36 * scale, s: 0.52 * scale },
  ];

  branchSpecs.forEach((bs, bi) => {
    const start = trunkCurve.getPoint(bs.t);
    const mid = start
      .clone()
      .add(new THREE.Vector3(Math.cos(bs.az) * bs.reach * 0.52, bs.rise * 0.58, Math.sin(bs.az) * bs.reach * 0.52));
    const end = start
      .clone()
      .add(new THREE.Vector3(Math.cos(bs.az) * bs.reach, bs.rise, Math.sin(bs.az) * bs.reach));
    const bGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([start, mid, end]), 6, (0.046 - bi * 0.004) * scale, 5, false);
    disposables.push(bGeo);
    const bMesh = new THREE.Mesh(bGeo, barkMat);
    bMesh.castShadow = true;
    tree.add(bMesh);

    // Secondary forked twigs so winter bare skeleton reads rich & intricate (保留完整枝干骨架)
    for (const forkSign of [-1, 1]) {
      const fAz = bs.az + forkSign * 0.62;
      const twigEnd = mid
        .clone()
        .add(new THREE.Vector3(Math.cos(fAz) * bs.reach * 0.48, bs.rise * 0.42, Math.sin(fAz) * bs.reach * 0.48));
      const tGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([mid, twigEnd]), 4, 0.022 * scale, 4, false);
      disposables.push(tGeo);
      tree.add(new THREE.Mesh(tGeo, barkMat));
    }

    // Local snow tuft perched right in the branch crotch / upper fork (枝杈上局部堆积积雪)
    const forkSnow = new THREE.Mesh(snowCapGeos[(bi + 1) % snowCapGeos.length], snowMat);
    forkSnow.position.set(mid.x, mid.y + 0.055 * scale, mid.z);
    forkSnow.scale.set(0.24 * scale, 0.14 * scale, 0.2 * scale);
    forkSnow.rotation.y = bs.az;
    tree.add(forkSnow);
    snowHolders.push(forkSnow);

    const bucket = fadeMaterials[bi % fadeMaterials.length];
    appendCompoundFoliageMass({
      parent: tree,
      center: end,
      baseScale: bs.s,
      seed: seed + bi * 2.1,
      azimuth: bs.az,
      tilt: 0.12,
      geos: clusterGeos,
      matPrimary: bucket.primary,
      matSecondary: bucket.secondary,
      castShadow: true,
    });
  });

  return tree;
}

/**
 * Class 4 — Mountain & Cliff Seam Masking Tree (遮障过渡树):
 * Lush multi-stem broadleaf mound with complete crooked branch skeleton, staggered
 * winter partial-leaf dissolve (zero crown shrink!), and branch-fork snow tufts.
 */
function buildMountainMaskTree(options: {
  seed: number;
  scale: number;
  leanX: number;
  leanZ: number;
  barkMat: THREE.Material;
  fadeMaterials: Array<{ primary: THREE.Material; secondary: THREE.Material; threshold: number }>;
  snowMat: THREE.Material;
  clusterGeos: THREE.BufferGeometry[];
  snowCapGeos: THREE.BufferGeometry[];
  snowHolders: THREE.Mesh[];
  disposables: THREE.BufferGeometry[];
}): THREE.Group {
  const {
    seed,
    scale,
    leanX,
    leanZ,
    barkMat,
    fadeMaterials,
    snowMat,
    clusterGeos,
    snowCapGeos,
    snowHolders,
    disposables,
  } = options;
  const tree = new THREE.Group();
  const rnd = (o: number) => smoothNoise2D(seed * 4.5 + o, o * 2.7) - 0.5;

  const stemCount = 2;
  let clusterIdx = 0;
  for (let s = 0; s < stemCount; s++) {
    const dir = s === 0 ? 1 : -1;
    const tx = (leanX * 0.45 + dir * (0.34 + rnd(s + 1) * 0.2)) * scale;
    const tz = (leanZ * 0.45 + rnd(s + 3) * 0.32) * scale;
    const topY = (1.65 + s * 0.34) * scale;

    const pts = [
      new THREE.Vector3(dir * 0.05 * scale, -0.25, 0),
      new THREE.Vector3(tx * 0.52, topY * 0.5, tz * 0.5),
      new THREE.Vector3(tx, topY, tz),
    ];
    const tGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 7, (0.095 - s * 0.014) * scale, 6, false);
    disposables.push(tGeo);
    const tMesh = new THREE.Mesh(tGeo, barkMat);
    tMesh.castShadow = true;
    tree.add(tMesh);

    for (let b = 0; b < 3; b++) {
      const ang = seed * 1.3 + s * 2.1 + b * 1.95;
      const reach = (0.62 + (b % 2) * 0.24) * scale;
      const bStart = pts[1].clone().lerp(pts[2], 0.45);
      const bEnd = new THREE.Vector3(
        tx + Math.cos(ang) * reach,
        topY + (0.2 + (b % 2) * 0.24) * scale,
        tz + Math.sin(ang) * reach,
      );
      const bGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([bStart, bEnd]), 5, 0.048 * scale, 5, false);
      disposables.push(bGeo);
      tree.add(new THREE.Mesh(bGeo, barkMat));

      // Twig fork & snow tuft on branch
      const twigEnd = bEnd.clone().add(new THREE.Vector3(Math.cos(ang + 0.55) * 0.28 * scale, 0.2 * scale, Math.sin(ang + 0.55) * 0.28 * scale));
      const twGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([bStart.clone().lerp(bEnd, 0.55), twigEnd]), 4, 0.025 * scale, 4, false);
      disposables.push(twGeo);
      tree.add(new THREE.Mesh(twGeo, barkMat));

      const forkSnow = new THREE.Mesh(snowCapGeos[(s + b) % snowCapGeos.length], snowMat);
      forkSnow.position.set(bEnd.x * 0.7 + bStart.x * 0.3, bEnd.y * 0.7 + bStart.y * 0.3 + 0.06 * scale, bEnd.z * 0.7 + bStart.z * 0.3);
      forkSnow.scale.set(0.28 * scale, 0.16 * scale, 0.24 * scale);
      tree.add(forkSnow);
      snowHolders.push(forkSnow);

      const bucket = fadeMaterials[clusterIdx % fadeMaterials.length];
      clusterIdx++;
      appendCompoundFoliageMass({
        parent: tree,
        center: bEnd,
        baseScale: (0.58 + (b % 2) * 0.14) * scale,
        seed: seed + s * 3.1 + b * 1.7,
        azimuth: ang,
        tilt: 0.1,
        geos: clusterGeos,
        matPrimary: bucket.primary,
        matSecondary: bucket.secondary,
        castShadow: true,
      });
    }
  }

  // Persistent dense lower skirt mass (uses bucket 0 so base masking keeps continuity)
  const lowerBucket = fadeMaterials[0];
  appendCompoundFoliageMass({
    parent: tree,
    center: new THREE.Vector3(leanX * 0.2 * scale, 1.25 * scale, leanZ * 0.2 * scale),
    baseScale: 0.74 * scale,
    seed: seed + 5.7,
    azimuth: seed,
    tilt: 0.06,
    geos: clusterGeos,
    matPrimary: lowerBucket.secondary,
    matSecondary: lowerBucket.primary,
    snowMat,
    snowCapGeos,
    snowHolders,
    castShadow: true,
  });

  return tree;
}

/**
 * Low-poly aquatic lotus leaf cluster & seasonal blossom buds (水生荷叶小品).
 */
function buildLotusPondCluster(options: {
  seed: number;
  scale: number;
  padMat: THREE.Material;
  bloomMat: THREE.Material;
  bloomMeshes: THREE.Mesh[];
  disposables: THREE.BufferGeometry[];
}): THREE.Group {
  const { seed, scale, padMat, bloomMat, bloomMeshes, disposables } = options;
  const g = new THREE.Group();
  const padGeo = new THREE.CylinderGeometry(0.32, 0.28, 0.028, 9);
  const budGeo = new THREE.ConeGeometry(0.085, 0.18, 6);
  disposables.push(padGeo, budGeo);

  const count = 5;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + seed;
    const dist = i === 0 ? 0 : (0.28 + (i % 2) * 0.22) * scale;
    const ps = (i === 0 ? 1.05 : 0.72 + (i % 2) * 0.2) * scale;
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.set(Math.cos(ang) * dist, 0.014, Math.sin(ang) * dist);
    pad.scale.set(ps, 1.0, ps * 0.92);
    pad.rotation.y = ang;
    pad.receiveShadow = true;
    g.add(pad);

    if (i === 0 || i === 2) {
      const bloom = new THREE.Mesh(budGeo, bloomMat);
      bloom.position.set(pad.position.x + 0.04, 0.14 * scale, pad.position.z);
      bloom.scale.setScalar(scale);
      g.add(bloom);
      bloomMeshes.push(bloom);
    }
  }
  return g;
}

function buildShrubCluster(
  seed: number,
  scale: number,
  shrubMat: THREE.Material,
  snowMat: THREE.Material,
  tuftGeos: THREE.BufferGeometry[],
  snowCapGeos: THREE.BufferGeometry[],
  snowHolders: THREE.Mesh[],
): THREE.Group {
  const shrub = new THREE.Group();
  const count = 5;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + seed;
    const dist = i === 0 ? 0 : (0.18 + (i % 2) * 0.14) * scale;
    const ts = (i === 0 ? 0.34 : 0.24 + (i % 2) * 0.06) * scale;
    const tuft = new THREE.Mesh(tuftGeos[(i + Math.floor(seed * 3)) % tuftGeos.length], shrubMat);
    tuft.position.set(Math.cos(ang) * dist, ts * 0.35, Math.sin(ang) * dist);
    tuft.scale.set(ts * 1.12, ts * 0.9, ts * 1.04);
    tuft.rotation.set(0.12 * Math.sin(seed + i), ang, 0.1 * Math.cos(seed + i));
    tuft.castShadow = true;
    tuft.receiveShadow = true;
    shrub.add(tuft);

    if (i <= 1) {
      const sCap = new THREE.Mesh(snowCapGeos[i % snowCapGeos.length], snowMat);
      sCap.position.set(tuft.position.x, tuft.position.y + ts * 0.38, tuft.position.z);
      sCap.scale.set(ts * 1.15, ts * 0.65, ts * 1.06);
      sCap.rotation.copy(tuft.rotation);
      shrub.add(sCap);
      snowHolders.push(sCap);
    }
  }
  return shrub;
}

export function createLandscape(
  scene: THREE.Scene,
  textures: SceneTextureBundle,
): LandscapeSystem {
  const group = new THREE.Group();
  const disposables: THREE.BufferGeometry[] = [];

  const mineralUniforms: MineralUniforms = {
    uMalachite: { value: new THREE.Color('#2B9462') },
    uAzurite: { value: new THREE.Color('#1C5A8C') },
    uOchre: { value: new THREE.Color('#C79148') },
    uGrass: { value: new THREE.Color('#5B9952') },
    uSnowAmount: { value: 0.0 },
  };

  // Matte low-poly chiseled mineral stone materials (flatShading: true across island & ridges for unified 斧劈皴块面感)
  const mineralTerrainMat = createMineralMaterial(textures.rockBumpMap, mineralUniforms, {
    roughness: 0.96,
    bumpScale: 0.16,
    flatShading: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.05,
  });
  const mineralPeakMat = createMineralMaterial(textures.rockBumpMap, mineralUniforms, {
    roughness: 0.97,
    bumpScale: 0.22,
    flatShading: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.05,
  });
  const mineralCragMat = createMineralMaterial(textures.rockBumpMap, mineralUniforms, {
    roughness: 0.94,
    bumpScale: 0.16,
    flatShading: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.06,
  });
  const mineralUndersideMat = createMineralMaterial(textures.rockBumpMap, mineralUniforms, {
    roughness: 0.96,
    bumpScale: 0.22,
    flatShading: true,
    side: THREE.DoubleSide,
    envMapIntensity: 0.05,
  });

  // 1. Solid Watertight Floating Mountain-Island Landmass
  const islandTopGeo = buildIslandTopGeometry();
  const islandBottomGeo = buildIslandUndersideGeometry();
  disposables.push(islandTopGeo, islandBottomGeo);

  const islandTop = new THREE.Mesh(islandTopGeo, mineralTerrainMat);
  islandTop.receiveShadow = true;
  islandTop.castShadow = true;
  group.add(islandTop);

  const islandBottom = new THREE.Mesh(islandBottomGeo, mineralUndersideMat);
  islandBottom.receiveShadow = true;
  islandBottom.castShadow = true;
  group.add(islandBottom);

  const undersideSpurs: Array<{ x: number; y: number; z: number; rx: number; rz: number; d: number; seed: number }> = [
    { x: -7.2, y: -4.2, z: -4.8, rx: 4.8, rz: 4.4, d: 8.6, seed: 1.2 },
    { x: 7.4, y: -3.6, z: -2.2, rx: 4.2, rz: 3.8, d: 7.4, seed: 3.7 },
    { x: -3.6, y: -3.8, z: 6.4, rx: 4.4, rz: 4.0, d: 6.8, seed: 5.9 },
    { x: 4.2, y: -3.4, z: 7.2, rx: 3.6, rz: 3.4, d: 6.2, seed: 7.4 },
  ];
  for (const sp of undersideSpurs) {
    const spurGeo = buildUndersideRockSpurGeometry(sp.rx, sp.rz, sp.d, sp.seed);
    disposables.push(spurGeo);
    const spur = new THREE.Mesh(spurGeo, mineralUndersideMat);
    spur.position.set(sp.x, sp.y, sp.z);
    group.add(spur);
  }

  // 2. Sculpted Asymmetric Song-Style Qinglv Ridge Massifs (次峰 — 主峰 — 山脊节奏，山麓自然互锁衔接)
  const westMainRidgeGeo = buildRidgeMassifGeometry({
    steepSide: 1,
    seed: 1.7,
    stepsU: 34,
    stations: [
      { x: -15.2, z: -9.6, y: 7.4, steepSpan: 2.5, gentleSpan: 3.4, crestHalfWidth: 0.58 },
      { x: -13.4, z: -9.4, y: 16.2, steepSpan: 3.3, gentleSpan: 4.5, crestHalfWidth: 0.92 }, // 西北次峰
      { x: -11.3, z: -10.3, y: 14.0, steepSpan: 3.1, gentleSpan: 4.3, crestHalfWidth: 0.85 }, // 脊间山鞍
      { x: -8.6, z: -11.5, y: 19.4, steepSpan: 3.5, gentleSpan: 4.8, crestHalfWidth: 1.05 }, // 前山主峰
      { x: -4.2, z: -12.0, y: 11.4, steepSpan: 2.8, gentleSpan: 3.8, crestHalfWidth: 0.78 }, // 东延山脊
      { x: -0.6, z: -11.2, y: 5.4, steepSpan: 2.0, gentleSpan: 2.8, crestHalfWidth: 0.55 },
    ],
  });

  // Distant deeper azurite massif nested cleanly behind the main ridge and bridging seamlessly toward east gorge
  const azuriteRearRidgeGeo = buildRidgeMassifGeometry({
    steepSide: 1,
    seed: 4.3,
    azuriteDominant: true,
    stepsU: 32,
    stations: [
      { x: -12.2, z: -10.8, y: 9.2, steepSpan: 2.4, gentleSpan: 3.1, crestHalfWidth: 0.62 },
      { x: -7.5, z: -12.2, y: 22.0, steepSpan: 3.2, gentleSpan: 3.6, crestHalfWidth: 0.95 }, // 远景青蓝主峰
      { x: -3.6, z: -12.0, y: 17.4, steepSpan: 2.9, gentleSpan: 3.4, crestHalfWidth: 0.82 }, // 远景东次峰
      { x: 0.4, z: -11.4, y: 10.2, steepSpan: 2.4, gentleSpan: 3.0, crestHalfWidth: 0.65 }, // 衔接鞍部
      { x: 4.6, z: -9.8, y: 5.6, steepSpan: 2.0, gentleSpan: 2.7, crestHalfWidth: 0.52 }, // 衔接东山麓
    ],
  });

  // Left flanking spur & broad pine-terrace shoulder (中景左侧山肩与古松台地，与主脊西北峰自然融合)
  const westShoulderRidgeGeo = buildRidgeMassifGeometry({
    steepSide: -1,
    seed: 6.1,
    stepsU: 32,
    stations: [
      { x: -13.6, z: -9.0, y: 11.6, steepSpan: 2.8, gentleSpan: 3.8, crestHalfWidth: 0.8 },
      { x: -13.1, z: -5.6, y: 6.8, steepSpan: 3.0, gentleSpan: 4.1, crestHalfWidth: 1.1 }, // 古松所依平缓山肩台地
      { x: -14.1, z: -3.3, y: 10.6, steepSpan: 2.7, gentleSpan: 3.7, crestHalfWidth: 0.82 }, // 左翼次峰
      { x: -14.2, z: 0.2, y: 3.4, steepSpan: 2.1, gentleSpan: 2.9, crestHalfWidth: 0.54 },
    ],
  });

  // East waterfall gorge twin-peak ridge (东岸次峰 — 瀑布山鞍 — 东主峰 — 东麓山脊，山麓厚实相连)
  const eastGorgeRidgeGeo = buildRidgeMassifGeometry({
    steepSide: 1,
    seed: 8.4,
    stepsU: 32,
    stations: [
      { x: 3.4, z: -9.8, y: 6.0, steepSpan: 2.4, gentleSpan: 3.6, crestHalfWidth: 0.65 },
      { x: 6.2, z: -9.2, y: 10.6, steepSpan: 2.9, gentleSpan: 4.2, crestHalfWidth: 0.92 }, // 峡左次峰
      { x: 9.0, z: -8.2, y: 8.4, steepSpan: 2.7, gentleSpan: 4.0, crestHalfWidth: 0.85 }, // 飞瀑山鞍（抬高连脊）
      { x: 12.4, z: -6.2, y: 13.4, steepSpan: 3.2, gentleSpan: 4.6, crestHalfWidth: 1.05 }, // 东岸主峰
      { x: 13.7, z: -2.6, y: 7.4, steepSpan: 2.5, gentleSpan: 3.7, crestHalfWidth: 0.72 }, // 东翼岩肩
      { x: 14.0, z: 0.6, y: 3.2, steepSpan: 1.9, gentleSpan: 2.9, crestHalfWidth: 0.52 },
    ],
  });

  disposables.push(westMainRidgeGeo, azuriteRearRidgeGeo, westShoulderRidgeGeo, eastGorgeRidgeGeo);

  const terrainSurfaceMeshes: THREE.Mesh[] = [islandTop];
  const addPeakMesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    terrainSurfaceMeshes.push(m);
  };

  addPeakMesh(westMainRidgeGeo, mineralPeakMat);
  addPeakMesh(azuriteRearRidgeGeo, mineralPeakMat);
  addPeakMesh(westShoulderRidgeGeo, mineralPeakMat);
  addPeakMesh(eastGorgeRidgeGeo, mineralPeakMat);

  group.updateMatrixWorld(true);
  const surfaceRaycaster = new THREE.Raycaster();
  const rayOrigin = new THREE.Vector3();
  const rayDir = new THREE.Vector3(0, -1, 0);
  const sampleTerrainSurfaceY = (x: number, z: number): number => {
    rayOrigin.set(x, 32, z);
    surfaceRaycaster.set(rayOrigin, rayDir);
    const hits = surfaceRaycaster.intersectObjects(terrainSurfaceMeshes, false);
    if (hits.length > 0) return hits[0].point.y;
    return groundHeightAt(x, z);
  };
  const sampleSlopeGroundedY = (x: number, z: number, radius = 0.55): number => {
    const centerY = sampleTerrainSurfaceY(x, z);
    const minRingY = Math.min(
      sampleTerrainSurfaceY(x - radius, z),
      sampleTerrainSurfaceY(x + radius, z),
      sampleTerrainSurfaceY(x, z - radius),
      sampleTerrainSurfaceY(x, z + radius),
    );
    return Math.max(centerY - 1.5, Math.min(centerY - 0.55, minRingY + 0.05));
  };

  // Shared sun direction & layered pale-blue-shaded snow material for nature props/trees
  const sharedSunDir = new THREE.Vector3(26, 34, 24).normalize();
  const sunDirUniform = { value: sharedSunDir };
  const treeSnowMat = createLayeredSnowMaterial(sunDirUniform, true);
  const snowHolders: THREE.Mesh[] = [];

  const snowCapGeos = [
    buildSnowCapGeo(1.7, 0.52),
    buildSnowCapGeo(4.3, 0.56),
    buildSnowCapGeo(8.1, 0.48),
  ];
  disposables.push(...snowCapGeos);

  // 3. Foreground Sculpted Multi-Part Azurite-Malachite Crags (前景斧劈奇石 + 冬季石顶积雪)
  const boulderClusters: Array<{
    x: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    ry: number;
    seed: number;
  }> = [
    { x: -12.8, z: 8.4, sx: 1.9, sy: 2.6, sz: 1.7, ry: 0.4, seed: 1.1 },
    { x: -11.4, z: 11.4, sx: 1.45, sy: 1.85, sz: 1.4, ry: 1.2, seed: 2.5 },
    { x: -14.4, z: 5.2, sx: 1.75, sy: 2.35, sz: 1.6, ry: 2.1, seed: 3.9 },
    { x: -9.8, z: 14.2, sx: 1.4, sy: 1.35, sz: 1.35, ry: 0.7, seed: 4.8 },
    { x: 11.2, z: 9.8, sx: 1.95, sy: 2.45, sz: 1.75, ry: -0.5, seed: 5.6 },
    { x: 13.0, z: 7.0, sx: 1.7, sy: 2.1, sz: 1.5, ry: 0.8, seed: 6.3 },
    { x: 8.8, z: 12.6, sx: 1.45, sy: 1.55, sz: 1.35, ry: 1.9, seed: 7.7 },
    { x: 14.4, z: 2.8, sx: 1.85, sy: 2.75, sz: 1.75, ry: -1.1, seed: 8.4 },
    { x: 4.9, z: -6.8, sx: 1.25, sy: 1.75, sz: 1.15, ry: 0.3, seed: 9.2 },
    { x: 12.4, z: -2.6, sx: 1.45, sy: 2.05, sz: 1.3, ry: 1.5, seed: 10.6 },
  ];

  for (const b of boulderClusters) {
    const cluster = buildCraggyRockCluster(
      b.seed,
      b.sx,
      b.sy,
      b.sz,
      mineralCragMat,
      treeSnowMat,
      snowHolders,
      disposables,
    );
    const gy = groundHeightAt(b.x, b.z);
    cluster.position.set(b.x, gy - 0.16, b.z);
    cluster.rotation.y = b.ry;
    group.add(cluster);
  }

  // 4. Calm Qinglv Immortal Lake-Stream, Soft Misty Waterfall, Shore Ice, Lotus & Duckweed
  const waterShaderMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWaterColor: { value: new THREE.Color('#3A798E') },
      uDeepColor: { value: new THREE.Color('#1F546A') },
      uSkyColor: { value: new THREE.Color('#AFC5CC') },
      uMountainTint: { value: new THREE.Color('#2D5B6B') },
      uFoamColor: { value: new THREE.Color('#D8E2DE') },
      uSunDir: { value: sharedSunDir },
      uSnowAmount: { value: 0.0 },
      uIsWaterfall: { value: 0.0 },
    },
    vertexShader: `
      attribute float aWaterDepth;
      varying vec2 vUv;
      varying float vDepth;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;
      void main() {
        vUv = uv;
        vDepth = aWaterDepth;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uWaterColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSkyColor;
      uniform vec3 uMountainTint;
      uniform vec3 uFoamColor;
      uniform vec3 uSunDir;
      uniform float uSnowAmount;
      uniform float uIsWaterfall;
      varying vec2 vUv;
      varying float vDepth;
      varying vec3 vWorldPos;
      varying vec3 vNormalW;

      float wHash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      vec2 wHash2(vec2 p) {
        return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
      }
      float wNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(wHash(i), wHash(i + vec2(1.0, 0.0)), u.x),
          mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float voronoiEdge(vec2 p) {
        vec2 n = floor(p);
        vec2 f = fract(p);
        float d1 = 8.0;
        float d2 = 8.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = wHash2(n + g);
            vec2 r = g + o - f;
            float d = dot(r, r);
            if (d < d1) {
              d2 = d1;
              d1 = d;
            } else if (d < d2) {
              d2 = d;
            }
          }
        }
        return sqrt(d2) - sqrt(d1);
      }

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 sDir = normalize(uSunDir);

        if (uIsWaterfall > 0.5) {
          float flow = vUv.y * 3.8 - uTime * 1.45;
          float silkA = wNoise(vec2(vUv.x * 7.0, flow * 1.6));
          float silkB = wNoise(vec2(vUv.x * 13.0 + 2.3, flow * 2.4));
          float mistStreak = smoothstep(0.42, 0.88, silkA * 0.6 + silkB * 0.4);
          float edgeFade = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
          float topBottomFade = smoothstep(0.0, 0.25, vUv.y / 3.0) * smoothstep(3.0, 2.55, vUv.y);
          vec3 wfCol = mix(uWaterColor, uFoamColor, mistStreak * 0.42 + 0.14);
          wfCol = mix(wfCol, vec3(0.76, 0.85, 0.92), uSnowAmount * 0.38);
          float wfAlpha = (0.48 + mistStreak * 0.28) * edgeFade * mix(0.65, 1.0, topBottomFade);
          gl_FragColor = vec4(wfCol, wfAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        }

        // 1. Natural shoreline feathering & clear shallow transparency (近岸清透；河道中心实深0.48m)
        if (vDepth <= 0.004) discard;
        float shoreFeather = smoothstep(0.004, 0.11, vDepth);
        float shallowMask = 1.0 - smoothstep(0.02, 0.25, vDepth);
        float deepMask = smoothstep(0.14, 0.44, vDepth);
        float farDist = smoothstep(6.0, 30.0, length(cameraPosition - vWorldPos));

        // 2. Slow along-channel gentle swells + delicate fine ripples (顺着河道方向的舒缓波纹与细碎涟漪)
        vec2 wp = vWorldPos.xz;
        float meander = sin(vUv.y * 1.45 + wNoise(wp * 0.36) * 1.8) * 0.24;
        float flowPhase = vUv.y * 3.6 - uTime * 0.13;
        float nChannelWave = wNoise(vec2(vUv.x * 2.6 + meander, flowPhase));
        float swellBand = sin((flowPhase * 1.35 + nChannelWave * 1.75 + vUv.x * 1.1) * 3.14159) * 0.5 + 0.5;
        float nFineA = wNoise(vec2(vUv.x * 10.5 + nChannelWave * 0.9, vUv.y * 7.8 - uTime * 0.18));
        float nFineB = wNoise(vec2(vUv.x * 15.0 - uTime * 0.04, vUv.y * 11.2 - uTime * 0.22) + wp * 0.28);

        float waveGradX = (nChannelWave - 0.5) * 0.62 + (nFineA - 0.5) * 0.42 + (nFineB - 0.5) * 0.26;
        float waveGradZ = (swellBand - 0.5) * 0.85 + (nFineB - 0.5) * 0.38;

        // Winter shoreline thin ice belt & delicate frost cracks (冬季岸边薄冰，中心留出冷灰蓝水面)
        float iceNoise = wNoise(wp * 1.25) * 0.09 + wNoise(wp * 2.9) * 0.045;
        float iceEdgeDist = vDepth + iceNoise - 0.035;
        float iceMask = smoothstep(0.22, 0.075, iceEdgeDist) * uSnowAmount;
        float iceInnerRim = smoothstep(0.05, 0.11, iceEdgeDist) * smoothstep(0.24, 0.14, iceEdgeDist) * uSnowAmount;
        float rippleDamp = (1.0 - iceMask * 0.94) * smoothstep(0.02, 0.15, vDepth);

        vec3 rippleN = normalize(vec3(waveGradX * 0.09 * rippleDamp, 1.0, waveGradZ * 0.09 * rippleDamp));

        // 3. Linear-calibrated blue-cyan Qinglv lake palette (蓝青湖蓝色调) + clear shallow edge + winter cold grey-blue
        vec3 cyanLake = vec3(0.032, 0.175, 0.265);
        vec3 deepAzureLake = vec3(0.012, 0.088, 0.155);
        vec3 lakeMid = mix(uWaterColor, cyanLake, 0.48);
        vec3 lakeDeep = mix(uDeepColor, deepAzureLake, 0.52);
        vec3 baseWater = mix(lakeMid, lakeDeep, clamp(deepMask * 0.68 + farDist * 0.32, 0.0, 1.0));

        // Clear translucent near-shore mineral tint (近岸清透水色)
        vec3 shallowClearTint = mix(vec3(0.11, 0.27, 0.27), vec3(0.14, 0.22, 0.28), uSnowAmount);
        baseWater = mix(baseWater, shallowClearTint, shallowMask * 0.46 * (1.0 - iceMask * 0.72));

        // Winter cold grey-blue open stream (冬季偏冷灰蓝)
        vec3 winterGreyBlue = mix(vec3(0.068, 0.140, 0.210), vec3(0.042, 0.095, 0.155), deepMask);
        baseWater = mix(baseWater, winterGreyBlue, uSnowAmount * 0.78);

        // 4. Painterly along-channel slow wave rhythm & fine ripple shading (舒缓顺流波纹与细碎涟漪)
        float diff = 0.86 + 0.14 * clamp(dot(rippleN, sDir), 0.0, 1.0);
        float swellShade = mix(0.84, 1.18, smoothstep(0.18, 0.84, swellBand));
        float fineRipple = 1.0 + (nFineA * 0.6 + nFineB * 0.4 - 0.5) * 0.22;
        float rippleContrast = mix(1.0, swellShade * fineRipple, rippleDamp);
        baseWater *= diff * rippleContrast;

        // 5. Blurred faint reflections of broad mountains & pavilion silhouettes only (倒影模糊弱化，只映出山体和楼阁大轮廓)
        float fresnel = pow(1.0 - clamp(dot(rippleN, viewDir), 0.0, 1.0), 2.4);
        vec2 reflWarp = wp + vec2(waveGradX * 0.95, waveGradZ * 0.95);
        float westMtnMask = smoothstep(9.0, -3.0, reflWarp.y + reflWarp.x * 0.24);
        float eastMtnMask = exp(-pow((reflWarp.x - 8.2) / 5.2, 2.0)) * smoothstep(7.5, -2.5, reflWarp.y);
        float mountainReflMask = clamp(max(westMtnMask, eastMtnMask), 0.0, 1.0);
        float mainPalaceRefl = exp(-dot((reflWarp - vec2(-0.5, 2.2)) / vec2(4.4, 3.6), (reflWarp - vec2(-0.5, 2.2)) / vec2(4.4, 3.6)));
        float eastPalaceRefl = exp(-dot((reflWarp - vec2(7.5, 2.0)) / vec2(3.0, 3.0), (reflWarp - vec2(7.5, 2.0)) / vec2(3.0, 3.0)));
        float pavilionWarmMask = clamp(mainPalaceRefl + eastPalaceRefl * 0.85, 0.0, 1.0);

        vec3 calmSkyRefl = mix(uSkyColor * 0.48, vec3(0.10, 0.24, 0.32), 0.65 * (1.0 - uSnowAmount));
        vec3 deepMtnRefl = uMountainTint * 0.55;
        vec3 blurredSilhouetteRefl = mix(calmSkyRefl, deepMtnRefl, mountainReflMask * 0.78);
        blurredSilhouetteRefl = mix(blurredSilhouetteRefl, vec3(0.22, 0.11, 0.09), pavilionWarmMask * 0.28);
        float reflMix = (0.14 + 0.20 * fresnel) * (1.0 - shallowMask * 0.55) * (1.0 - iceMask * 0.68);
        vec3 col = mix(baseWater, blurredSilhouetteRefl, reflMix);

        // 6. Restrained, sparse, soft wave glints along ripple crests (克制的波光高光，稀疏柔和、不刺眼)
        float glintCellA = wNoise(vec2(vUv.x * 5.8 + waveGradX * 0.9, vUv.y * 4.4 - uTime * 0.15));
        float glintCellB = wNoise(vec2(vUv.x * 11.2 - 1.7, vUv.y * 8.6 - uTime * 0.21));
        float sparsePocket = smoothstep(0.62, 0.86, glintCellA * 0.58 + glintCellB * 0.42);
        float crestBand = smoothstep(0.54, 0.88, swellBand * 0.58 + nFineA * 0.42);
        float midChannel = smoothstep(0.06, 0.22, vDepth) * (1.0 - iceMask);
        vec3 halfVec = normalize(sDir + viewDir);
        float specAlign = pow(max(dot(rippleN, halfVec), 0.0), 10.0);
        float softGlint = sparsePocket * crestBand * midChannel * (0.16 + 0.22 * specAlign) * (1.0 - uSnowAmount * 0.55);
        float broadSheen = pow(max(dot(rippleN, halfVec), 0.0), 8.0) * 0.065 * (1.0 - uSnowAmount * 0.60);
        vec3 glintCol = mix(uFoamColor * 0.65, vec3(0.68, 0.84, 0.86), 0.55);
        col += glintCol * softGlint + calmSkyRefl * broadSheen;

        // 7. Apply winter thin shore ice shelf & delicate frost cracks (冬季岸边薄冰)
        if (iceMask > 0.01 || iceInnerRim > 0.01) {
          float crackDist = voronoiEdge(wp * 1.85 + vec2(nChannelWave * 0.4, nFineA * 0.4));
          float faintCrack = (1.0 - smoothstep(0.015, 0.065, crackDist)) * smoothstep(0.15, 0.72, iceMask);
          vec3 iceCol = mix(vec3(0.32, 0.48, 0.60), vec3(0.60, 0.74, 0.84), 0.35 + fresnel * 0.30 + iceNoise * 1.4);
          iceCol = mix(iceCol, vec3(0.16, 0.28, 0.38), faintCrack * 0.48);
          float iceBlend = clamp(iceMask * 0.86 + iceInnerRim * 0.34, 0.0, 0.92);
          col = mix(col, iceCol, iceBlend);
        }

        float baseAlpha = mix(0.28, 0.94, smoothstep(0.015, 0.28, vDepth));
        float iceAlpha = mix(baseAlpha, 0.88, iceMask * 0.80);
        float finalAlpha = iceAlpha * shoreFeather;

        gl_FragColor = vec4(col, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const waterfallMat = waterShaderMat.clone();
  waterfallMat.uniforms.uIsWaterfall.value = 1.0;

  const waterSurfaceYAt = (z: number) => groundHeightAt(riverCenterXAt(z), z) + 0.48;

  const riverSteps = 56;
  const acrossSteps = 8;
  const riverPos: number[] = [];
  const riverUv: number[] = [];
  const riverDepths: number[] = [];
  const riverIdx: number[] = [];
  const colsAcross = acrossSteps + 1;

  for (let i = 0; i <= riverSteps; i++) {
    const t = i / riverSteps;
    const z = -4.2 + t * 21.8;
    const cx = riverCenterXAt(z);
    const hw = riverHalfWidthAt(z) * 1.38;
    const baseY = waterSurfaceYAt(z);
    const rimCascade = z > 16.7 ? Math.pow((z - 16.7) / 1.1, 2) * 1.9 : 0;
    const wy = baseY - rimCascade;

    for (let j = 0; j <= acrossSteps; j++) {
      const u = j / acrossSteps;
      const wx = cx + (u * 2 - 1) * hw;
      const bedY = groundHeightAt(wx, z);
      const depth = z > 16.5 ? Math.max(wy - bedY, 0.32) : wy - bedY;

      riverPos.push(wx, wy, z);
      riverUv.push(u, t * 5.0);
      riverDepths.push(depth);
    }

    if (i < riverSteps) {
      const rowA = i * colsAcross;
      const rowB = (i + 1) * colsAcross;
      for (let j = 0; j < acrossSteps; j++) {
        const a = rowA + j;
        const b = a + 1;
        const c = rowB + j;
        const d = c + 1;
        riverIdx.push(a, c, b, b, c, d);
      }
    }
  }
  const riverGeo = new THREE.BufferGeometry();
  riverGeo.setAttribute('position', new THREE.Float32BufferAttribute(riverPos, 3));
  riverGeo.setAttribute('uv', new THREE.Float32BufferAttribute(riverUv, 2));
  riverGeo.setAttribute('aWaterDepth', new THREE.Float32BufferAttribute(riverDepths, 1));
  riverGeo.setIndex(riverIdx);
  riverGeo.computeVertexNormals();
  disposables.push(riverGeo);

  const riverMesh = new THREE.Mesh(riverGeo, waterShaderMat);
  riverMesh.renderOrder = 2;
  group.add(riverMesh);

  // Waterfall ribbon emerging naturally out of the rocky gorge cleft
  const gorgeOriginY = Math.min(groundHeightAt(9.4, -6.1) + 2.4, sampleTerrainSurfaceY(9.4, -6.1) + 0.15);
  const gorgeMidY = groundHeightAt(9.0, -4.9) + 1.45;
  const riverHeadX = riverCenterXAt(-4.0);
  const riverHeadY = groundHeightAt(riverHeadX, -4.0) + 0.5;
  const wfCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(9.4, gorgeOriginY, -6.15),
    new THREE.Vector3(9.0, gorgeMidY, -4.9),
    new THREE.Vector3(riverHeadX, riverHeadY, -3.95),
  ]);
  const wfSteps = 18;
  const wfPos: number[] = [];
  const wfUv: number[] = [];
  const wfDepths: number[] = [];
  const wfIdx: number[] = [];
  for (let i = 0; i <= wfSteps; i++) {
    const t = i / wfSteps;
    const pt = wfCurve.getPoint(t);
    const halfW = 0.54 + t * 0.4;
    wfPos.push(pt.x - halfW, pt.y, pt.z);
    wfPos.push(pt.x + halfW, pt.y, pt.z);
    wfUv.push(0, t * 3.0);
    wfUv.push(1, t * 3.0);
    wfDepths.push(0.45, 0.45);
    if (i < wfSteps) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      wfIdx.push(a, c, b, b, c, d);
    }
  }
  const wfGeo = new THREE.BufferGeometry();
  wfGeo.setAttribute('position', new THREE.Float32BufferAttribute(wfPos, 3));
  wfGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wfUv, 2));
  wfGeo.setAttribute('aWaterDepth', new THREE.Float32BufferAttribute(wfDepths, 1));
  wfGeo.setIndex(wfIdx);
  wfGeo.computeVertexNormals();
  disposables.push(wfGeo);
  const waterfallMesh = new THREE.Mesh(wfGeo, waterfallMat);
  waterfallMesh.renderOrder = 3;
  group.add(waterfallMesh);

  // Sparse aquatic lotus leaves & quiet-cove spring/summer duckweed (春夏少量荷叶与浮萍)
  const lotusPadMat = new THREE.MeshStandardMaterial({
    color: 0x3b6e49,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.04,
    flatShading: true,
    transparent: true,
    opacity: 0.92,
  });
  const lotusBloomMat = new THREE.MeshStandardMaterial({
    color: 0xe3a8b8,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.04,
    flatShading: true,
    transparent: true,
    opacity: 1.0,
  });
  const lotusBlooms: THREE.Mesh[] = [];
  const lotusConfigs: Array<{ z: number; offsetFrac: number; scale: number; seed: number }> = [
    { z: 2.4, offsetFrac: -0.44, scale: 0.98, seed: 1.2 },
    { z: 7.8, offsetFrac: -0.48, scale: 1.06, seed: 3.7 },
    { z: 10.6, offsetFrac: 0.46, scale: 1.08, seed: 4.9 },
    { z: 13.4, offsetFrac: -0.4, scale: 0.96, seed: 6.1 },
  ];
  for (const lc of lotusConfigs) {
    const cx = riverCenterXAt(lc.z);
    const hw = riverHalfWidthAt(lc.z);
    const lotus = buildLotusPondCluster({
      seed: lc.seed,
      scale: lc.scale,
      padMat: lotusPadMat,
      bloomMat: lotusBloomMat,
      bloomMeshes: lotusBlooms,
      disposables,
    });
    lotus.position.set(cx + hw * lc.offsetFrac, waterSurfaceYAt(lc.z), lc.z);
    group.add(lotus);
  }

  // Tiny flat floating duckweed clusters in calm cove margins (spring/summer only)
  const duckweedGeo = new THREE.CylinderGeometry(0.068, 0.062, 0.01, 6);
  disposables.push(duckweedGeo);
  const duckweedMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.04,
    flatShading: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const duckweedCoves = [
    { z: 2.1, offsetFrac: -0.58, count: 14 },
    { z: 4.2, offsetFrac: 0.56, count: 12 },
    { z: 8.1, offsetFrac: -0.62, count: 14 },
    { z: 11.2, offsetFrac: 0.58, count: 14 },
  ];
  const duckweedTotal = duckweedCoves.reduce((acc, c) => acc + c.count, 0);
  const duckweedMesh = new THREE.InstancedMesh(duckweedGeo, duckweedMat, duckweedTotal);
  duckweedMesh.renderOrder = 3;
  const duckweedSeeds: Array<{ baseX: number; baseY: number; baseZ: number; scale: number; phase: number }> = [];
  const duckweedPalette = [
    new THREE.Color('#4A7B48'),
    new THREE.Color('#5E8F52'),
    new THREE.Color('#3B663D'),
  ];
  const dwDummy = new THREE.Object3D();
  let dwIdx = 0;
  for (let ci = 0; ci < duckweedCoves.length; ci++) {
    const cove = duckweedCoves[ci];
    const cx = riverCenterXAt(cove.z) + riverHalfWidthAt(cove.z) * cove.offsetFrac;
    const wy = waterSurfaceYAt(cove.z) + 0.011;
    for (let k = 0; k < cove.count; k++) {
      const ang = k * 2.39996 + ci * 1.4;
      const rad = 0.08 + Math.sqrt(k / cove.count) * 0.42;
      const dx = cx + Math.cos(ang) * rad;
      const dz = cove.z + Math.sin(ang) * rad * 1.15;
      const sc = 0.65 + (k % 4) * 0.22;
      duckweedSeeds.push({ baseX: dx, baseY: wy, baseZ: dz, scale: sc, phase: ang });
      dwDummy.position.set(dx, wy, dz);
      dwDummy.scale.set(sc, 1.0, sc * 0.9);
      dwDummy.rotation.y = ang;
      dwDummy.updateMatrix();
      duckweedMesh.setMatrixAt(dwIdx, dwDummy.matrix);
      duckweedMesh.setColorAt(dwIdx, duckweedPalette[(ci + k) % duckweedPalette.length]);
      dwIdx++;
    }
  }
  if (duckweedMesh.instanceColor) duckweedMesh.instanceColor.needsUpdate = true;
  duckweedMesh.instanceMatrix.needsUpdate = true;
  group.add(duckweedMesh);

  // 5. Four-Class Semi-Realistic Low-Poly Tree System + Strict No-Scale Winter Logic
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x52473f,
    bumpMap: textures.rockBumpMap,
    bumpScale: 0.06,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.04,
  });


  // Class 2: Framing Ancient Pines — evergreen, stone-green lit / ink-green mid / deep shadow
  const pineUniforms: LayeredFoliageUniforms = {
    uLightColor: { value: new THREE.Color('#2E6E4D') },
    uMidColor: { value: new THREE.Color('#143B27') },
    uShadowColor: { value: new THREE.Color('#14241C') },
    uSunDir: sunDirUniform,
    uSnowAmount: { value: 0.0 },
    uSnowTintStrength: 0.24,
  };
  const pineNeedleMat = createLayeredFoliageMaterial(pineUniforms, {
    roughness: 0.95,
    flatShading: true,
    envMapIntensity: 0.04,
    bumpMap: textures.rockBumpMap,
    bumpScale: 0.03,
  });

  // Class 3 & 4: Deciduous Fade Buckets (ZERO crown scaling in winter — dissolve outer tufts by opacity!)
  const makeDeciduousFadeBuckets = (
    uLight: string,
    uMid: string,
    uShadow: string,
    thresholds: number[],
  ) => {
    const uniforms: LayeredFoliageUniforms = {
      uLightColor: { value: new THREE.Color(uLight) },
      uMidColor: { value: new THREE.Color(uMid) },
      uShadowColor: { value: new THREE.Color(uShadow) },
      uSunDir: sunDirUniform,
      uSnowAmount: { value: 0.0 },
      uSnowTintStrength: 0.36,
    };
    const buckets = thresholds.map((threshold) => {
      const matA = createLayeredFoliageMaterial(uniforms, {
        roughness: 0.94,
        flatShading: true,
        envMapIntensity: 0.04,
        transparent: true,
        opacity: 1.0,
      });
      const matB = createLayeredFoliageMaterial(uniforms, {
        roughness: 0.94,
        flatShading: true,
        envMapIntensity: 0.04,
        transparent: true,
        opacity: 1.0,
      });
      return { primary: matA, secondary: matB, threshold };
    });
    return { uniforms, buckets };
  };

  const blossomBuckets = makeDeciduousFadeBuckets('#F0CBD6', '#CF95A7', '#8A5B6B', [0.05, 0.3, 0.55, 0.8]);
  const accentGreenBuckets = makeDeciduousFadeBuckets('#5E9456', '#335E38', '#1C3623', [0.08, 0.34, 0.58, 0.82]);
  const maskBuckets = makeDeciduousFadeBuckets('#457D4E', '#1F4B2D', '#102618', [0.02, 0.28, 0.54, 0.82]);

  const allDeciduousFadeEntries: DeciduousFadeGroup[] = [
    ...blossomBuckets.buckets.flatMap((b) => [
      { mat: b.primary as THREE.MeshStandardMaterial, threshold: b.threshold },
      { mat: b.secondary as THREE.MeshStandardMaterial, threshold: b.threshold },
    ]),
    ...accentGreenBuckets.buckets.flatMap((b) => [
      { mat: b.primary as THREE.MeshStandardMaterial, threshold: b.threshold },
      { mat: b.secondary as THREE.MeshStandardMaterial, threshold: b.threshold },
    ]),
    ...maskBuckets.buckets.flatMap((b) => [
      { mat: b.primary as THREE.MeshStandardMaterial, threshold: b.threshold },
      { mat: b.secondary as THREE.MeshStandardMaterial, threshold: b.threshold },
    ]),
  ];

  // Terraced angular low-poly cluster geometries (flatShading: true + terraced undersides = crisp low-poly craft)
  const pinePadGeos = [
    buildIrregularClusterGeo(1.1, 1, 0.54, 0.44, 0.14),
    buildIrregularClusterGeo(3.4, 1, 0.58, 0.48, 0.16),
    buildIrregularClusterGeo(6.7, 1, 0.5, 0.42, 0.13),
  ];
  const leafClusterGeos = [
    buildIrregularClusterGeo(2.3, 1, 0.68, 0.42, 0.11),
    buildIrregularClusterGeo(5.1, 1, 0.65, 0.46, 0.1),
    buildIrregularClusterGeo(8.9, 1, 0.72, 0.4, 0.1),
  ];
  disposables.push(...pinePadGeos, ...leafClusterGeos);

  const droopBranches: DroopBranchSpec[] = [];

  // Zones 1, 2, 3: Midground Framing Ancient Pines (中景框景松 — 山肩台地与山麓古松，严禁遮挡回廊与楼阁檐角)
  const framingPinePlacements: Array<{
    x: number;
    z: number;
    scale: number;
    lx: number;
    lz: number;
    style: PineStyle;
    seed: number;
    onMountain?: boolean;
  }> = [
    { x: -13.2, z: -2.0, scale: 0.9, lx: 0.42, lz: 0.24, style: 'slanting', seed: 1.1 },
    { x: -12.6, z: -0.4, scale: 0.94, lx: 0.44, lz: 0.26, style: 'umbrella', seed: 2.4 },
    { x: -12.2, z: 0.9, scale: 0.96, lx: 0.48, lz: 0.3, style: 'towering', seed: 4.5 },
    { x: -12.0, z: 3.4, scale: 0.94, lx: 0.52, lz: 0.24, style: 'umbrella', seed: 5.9 },
    { x: -12.4, z: 5.0, scale: 0.88, lx: 0.48, lz: 0.3, style: 'slanting', seed: 6.3 },
    { x: 2.8, z: -7.4, scale: 0.84, lx: -0.34, lz: 0.28, style: 'umbrella', seed: 7.2 },
    { x: 13.6, z: -0.8, scale: 0.94, lx: -0.68, lz: 0.24, style: 'towering', seed: 8.1 },
    { x: 13.2, z: 3.1, scale: 0.86, lx: -0.58, lz: 0.3, style: 'slanting', seed: 9.4 },
  ];

  for (const p of framingPinePlacements) {
    if (!p.onMountain && !isClearForPlant(p.x, p.z, 1.25)) continue;
    const pine = buildFramingPineTree({
      style: p.style,
      seed: p.seed,
      scale: p.scale,
      leanX: p.lx,
      leanZ: p.lz,
      barkMat,
      needleMat: pineNeedleMat,
      snowMat: treeSnowMat,
      padGeos: pinePadGeos,
      snowCapGeos,
      snowHolders,
      droopBranches,
      disposables,
    });
    const y = p.onMountain
      ? sampleSlopeGroundedY(p.x, p.z, 0.65)
      : groundHeightAt(p.x, p.z) - 0.24;
    pine.position.set(p.x, y, p.z);
    group.add(pine);
  }

  // Zone 6: Mountain & Seam Masking Trees (遮障过渡树 — 全部扎根山脚与平缓坡面，远离走廊与建筑)
  const mountainMaskPlacements: Array<{
    x: number;
    z: number;
    scale: number;
    lx: number;
    lz: number;
    seed: number;
    onMountain?: boolean;
  }> = [
    { x: -13.2, z: 3.6, scale: 0.96, lx: 0.4, lz: 0.25, seed: 1.6 },
    { x: -13.8, z: 5.1, scale: 0.92, lx: 0.44, lz: 0.3, seed: 2.8 },
    { x: -12.0, z: 2.2, scale: 0.88, lx: 0.34, lz: 0.25, seed: 3.9 },
    { x: 14.2, z: -1.7, scale: 0.94, lx: -0.38, lz: 0.24, seed: 4.7 },
    { x: 13.6, z: 1.4, scale: 0.96, lx: -0.45, lz: 0.22, seed: 5.8 },
    { x: 11.8, z: 5.6, scale: 0.9, lx: -0.42, lz: 0.18, seed: 6.9 },
    { x: -12.6, z: 6.9, scale: 0.88, lx: 0.4, lz: 0.2, seed: 7.5 },
    { x: 9.0, z: 11.2, scale: 0.86, lx: -0.38, lz: -0.2, seed: 8.6 },
  ];

  for (const mk of mountainMaskPlacements) {
    if (!mk.onMountain && !isClearForPlant(mk.x, mk.z, 1.25)) continue;
    const mt = buildMountainMaskTree({
      seed: mk.seed,
      scale: mk.scale,
      leanX: mk.lx,
      leanZ: mk.lz,
      barkMat,
      fadeMaterials: maskBuckets.buckets,
      snowMat: treeSnowMat,
      clusterGeos: leafClusterGeos,
      snowCapGeos,
      snowHolders,
      disposables,
    });
    const y = (mk.onMountain ? sampleTerrainSurfaceY(mk.x, mk.z) - 0.52 : groundHeightAt(mk.x, mk.z) - 0.18);
    mt.position.set(mk.x, y, mk.z);
    group.add(mt);
  }

  // Zone 4: Foreground Refined Accent / Blossom Trees (近景点缀树，严格不穿栏杆与回廊)
  const foregroundAccentPlacements: Array<{
    x: number;
    z: number;
    scale: number;
    lx: number;
    lz: number;
    seed: number;
    isBlossom: boolean;
  }> = [
    { x: -11.3, z: 7.5, scale: 0.88, lx: 0.36, lz: 0.22, seed: 1.4, isBlossom: true },
    { x: -12.6, z: 11.8, scale: 0.82, lx: 0.34, lz: 0.16, seed: 2.7, isBlossom: false },
    { x: -3.6, z: 11.2, scale: 0.9, lx: 0.42, lz: -0.14, seed: 3.8, isBlossom: true },
    { x: 11.4, z: 5.2, scale: 0.84, lx: -0.38, lz: 0.24, seed: 5.1, isBlossom: false },
    { x: 9.2, z: 9.8, scale: 0.9, lx: -0.44, lz: -0.18, seed: 6.4, isBlossom: true },
  ];

  for (const fa of foregroundAccentPlacements) {
    if (!isClearForPlant(fa.x, fa.z, 1.25)) continue;
    const at = buildForegroundAccentTree({
      seed: fa.seed,
      scale: fa.scale,
      leanX: fa.lx,
      leanZ: fa.lz,
      barkMat,
      fadeMaterials: fa.isBlossom ? blossomBuckets.buckets : accentGreenBuckets.buckets,
      snowMat: treeSnowMat,
      clusterGeos: leafClusterGeos,
      snowCapGeos,
      snowHolders,
      disposables,
    });
    at.position.set(fa.x, groundHeightAt(fa.x, fa.z) - 0.14, fa.z);
    group.add(at);
  }

  // 6. Rock-Hugging & Bank-Side Foreground Shrub Clusters (石畔灌木与苔丛)
  const tuftGeos = [
    buildIrregularClusterGeo(9.4, 1, 0.48, 0.44, 0.12),
    buildIrregularClusterGeo(12.2, 1, 0.44, 0.42, 0.14),
  ];
  disposables.push(...tuftGeos);
  const shrubUniforms: LayeredFoliageUniforms = {
    uLightColor: { value: new THREE.Color('#477E48') },
    uMidColor: { value: new THREE.Color('#244C2D') },
    uShadowColor: { value: new THREE.Color('#102617') },
    uSunDir: sunDirUniform,
    uSnowAmount: { value: 0.0 },
    uSnowTintStrength: 0.72,
  };
  const tuftMat = createLayeredFoliageMaterial(shrubUniforms, {
    roughness: 0.95,
    flatShading: true,
    envMapIntensity: 0.04,
  });

  const shrubPlacements: Array<{ x: number; z: number; scale: number; seed: number }> = [
    { x: -11.6, z: 8.8, scale: 1.05, seed: 1.2 },
    { x: -11.2, z: 10.2, scale: 0.9, seed: 2.3 },
    { x: -10.4, z: 12.2, scale: 0.98, seed: 3.4 },
    { x: -13.1, z: 5.9, scale: 1.02, seed: 4.5 },
    { x: -9.8, z: 13.8, scale: 0.85, seed: 5.6 },
    { x: 10.6, z: 8.6, scale: 1.02, seed: 6.7 },
    { x: 11.8, z: 8.1, scale: 0.96, seed: 7.8 },
    { x: 12.2, z: 6.2, scale: 0.88, seed: 8.9 },
    { x: 8.6, z: 12.6, scale: 0.94, seed: 9.1 },
    { x: 7.6, z: 10.4, scale: 0.84, seed: 10.2 },
    { x: -3.2, z: 12.6, scale: 0.88, seed: 11.3 },
    { x: -2.2, z: 8.4, scale: 0.82, seed: 12.4 },
    { x: 12.8, z: 2.9, scale: 1.02, seed: 13.5 },
  ];

  for (const sh of shrubPlacements) {
    if (!isClearForPlant(sh.x, sh.z, 1.25)) continue;
    const shrub = buildShrubCluster(sh.seed, sh.scale, tuftMat, treeSnowMat, tuftGeos, snowCapGeos, snowHolders);
    shrub.position.set(sh.x, groundHeightAt(sh.x, sh.z) - 0.08, sh.z);
    group.add(shrub);
  }

  // 7. Four Distinct Seasonal Falling Elements (春落唯美花瓣、夏飘萤火微尘、秋落红黄枫叶、冬飘六出瑞雪)
  const makePetalGeometry = () => {
    const geo = new THREE.PlaneGeometry(0.11, 0.16, 2, 3);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const ny = py / 0.08; // -1..1
      // Taper base and round tip like a sakura/peach blossom petal + gentle cup curve
      const widthScale = ny > 0.3 ? 1.0 - (ny - 0.3) * 0.45 : 0.45 + (ny + 1.0) * 0.42;
      const notch = ny > 0.85 && Math.abs(px) < 0.015 ? -0.016 : 0;
      const cupZ = -(px * px * 2.2 + py * py * 1.1);
      pos.setXYZ(i, px * widthScale, py + notch, cupZ);
    }
    geo.computeVertexNormals();
    disposables.push(geo);
    return geo;
  };

  const makeLeafGeometry = () => {
    const geo = new THREE.PlaneGeometry(0.15, 0.18, 2, 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const ny = py / 0.09;
      // Crisp angular maple/broadleaf silhouette with gentle curl
      const taper = 1.0 - Math.abs(ny) * 0.65;
      const curlZ = Math.sin(ny * 2.1) * 0.022 - px * px * 1.6;
      pos.setXYZ(i, px * taper, py, curlZ);
    }
    geo.computeVertexNormals();
    disposables.push(geo);
    return geo;
  };

  const petalCount = 170;
  const petalGeo = makePetalGeometry();
  const petalMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.0,
    envMapIntensity: 0.08,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const petalMesh = new THREE.InstancedMesh(petalGeo, petalMat, petalCount);
  petalMesh.frustumCulled = false;

  const leafCount = 170;
  const leafGeo = makeLeafGeometry();
  const leafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 0.06,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, leafCount);
  leafMesh.frustumCulled = false;

  const petalPalette = [
    new THREE.Color('#FFAEBF'),
    new THREE.Color('#FFD5E0'),
    new THREE.Color('#F58DA8'),
    new THREE.Color('#FFE5EC'),
  ];
  const leafPalette = [
    new THREE.Color('#C93A27'),
    new THREE.Color('#E37224'),
    new THREE.Color('#E8B135'),
    new THREE.Color('#A82E22'),
  ];

  interface TumbleParticleState {
    x: number;
    y: number;
    z: number;
    rx: number;
    ry: number;
    rz: number;
    speed: number;
    swayAmp: number;
    seed: number;
    scale: number;
  }
  const petalStates: TumbleParticleState[] = [];
  const leafStates: TumbleParticleState[] = [];
  for (let i = 0; i < petalCount; i++) {
    petalStates.push({
      x: (Math.random() - 0.5) * 36,
      y: Math.random() * 23 - 1,
      z: (Math.random() - 0.5) * 34,
      rx: Math.random() * Math.PI * 2,
      ry: Math.random() * Math.PI * 2,
      rz: Math.random() * Math.PI * 2,
      speed: 0.65 + (i % 7) * 0.11,
      swayAmp: 0.9 + (i % 5) * 0.25,
      seed: Math.random() * Math.PI * 2,
      scale: 0.78 + (i % 4) * 0.18,
    });
    petalMesh.setColorAt(i, petalPalette[i % petalPalette.length]);

    leafStates.push({
      x: (Math.random() - 0.5) * 36,
      y: Math.random() * 23 - 1,
      z: (Math.random() - 0.5) * 34,
      rx: Math.random() * Math.PI * 2,
      ry: Math.random() * Math.PI * 2,
      rz: Math.random() * Math.PI * 2,
      speed: 0.95 + (i % 6) * 0.14,
      swayAmp: 1.15 + (i % 5) * 0.28,
      seed: Math.random() * Math.PI * 2,
      scale: 0.85 + (i % 4) * 0.2,
    });
    leafMesh.setColorAt(i, leafPalette[i % leafPalette.length]);
  }
  if (petalMesh.instanceColor) petalMesh.instanceColor.needsUpdate = true;
  if (leafMesh.instanceColor) leafMesh.instanceColor.needsUpdate = true;
  group.add(petalMesh, leafMesh);

  // Winter Crystalline Snowflakes (冬季六出雪花)
  const snowCount = 420;
  const sPositions = new Float32Array(snowCount * 3);
  const sSeeds = new Float32Array(snowCount);
  for (let i = 0; i < snowCount; i++) {
    sPositions[i * 3] = (Math.random() - 0.5) * 40;
    sPositions[i * 3 + 1] = Math.random() * 24 - 2;
    sPositions[i * 3 + 2] = (Math.random() - 0.5) * 38;
    sSeeds[i] = Math.random() * Math.PI * 2;
  }
  const snowFlakeGeo = new THREE.BufferGeometry();
  snowFlakeGeo.setAttribute('position', new THREE.BufferAttribute(sPositions, 3));
  disposables.push(snowFlakeGeo);
  const snowFlakeMat = new THREE.PointsMaterial({
    size: 0.42,
    map: textures.snowflakeMap,
    color: 0xf4faff,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const snowFlakePoints = new THREE.Points(snowFlakeGeo, snowFlakeMat);
  snowFlakePoints.frustumCulled = false;
  group.add(snowFlakePoints);

  // Summer Fireflies / Golden Mist Motes (夏日萤火微岚)
  const summerCount = 90;
  const mPositions = new Float32Array(summerCount * 3);
  const mColors = new Float32Array(summerCount * 3);
  const mSeeds = new Float32Array(summerCount);
  for (let i = 0; i < summerCount; i++) {
    mPositions[i * 3] = (Math.random() - 0.5) * 32;
    mPositions[i * 3 + 1] = Math.random() * 14 + 0.5;
    mPositions[i * 3 + 2] = (Math.random() - 0.5) * 30;
    mSeeds[i] = Math.random() * Math.PI * 2;
    const isGold = i % 2 === 0;
    mColors[i * 3] = isGold ? 1.0 : 0.58;
    mColors[i * 3 + 1] = isGold ? 0.92 : 0.96;
    mColors[i * 3 + 2] = isGold ? 0.56 : 0.72;
  }
  const summerMoteGeo = new THREE.BufferGeometry();
  summerMoteGeo.setAttribute('position', new THREE.BufferAttribute(mPositions, 3));
  summerMoteGeo.setAttribute('color', new THREE.BufferAttribute(mColors, 3));
  disposables.push(summerMoteGeo);
  const summerMoteMat = new THREE.PointsMaterial({
    size: 0.34,
    map: textures.particleMap,
    vertexColors: true,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const summerMotePoints = new THREE.Points(summerMoteGeo, summerMoteMat);
  summerMotePoints.frustumCulled = false;
  group.add(summerMotePoints);

  const particleDummy = new THREE.Object3D();

  scene.add(group);

  const winterSlateMid = new THREE.Color('#7B93A3');
  const winterSlateLight = new THREE.Color('#C9DAE6');

  return {
    group,
    update: (elapsed: number, delta: number, season: InterpolatedSeason) => {
      mineralUniforms.uMalachite.value.setRGB(
        season.mountainMalachite.r,
        season.mountainMalachite.g,
        season.mountainMalachite.b,
        THREE.SRGBColorSpace,
      );
      mineralUniforms.uAzurite.value.setRGB(
        season.mountainAzurite.r,
        season.mountainAzurite.g,
        season.mountainAzurite.b,
        THREE.SRGBColorSpace,
      );
      mineralUniforms.uOchre.value.setRGB(
        season.mountainOchre.r,
        season.mountainOchre.g,
        season.mountainOchre.b,
        THREE.SRGBColorSpace,
      );
      mineralUniforms.uGrass.value.setRGB(
        season.grassTint.r,
        season.grassTint.g,
        season.grassTint.b,
        THREE.SRGBColorSpace,
      );
      mineralUniforms.uSnowAmount.value = season.snowAmount;

      waterShaderMat.uniforms.uTime.value = elapsed;
      waterShaderMat.uniforms.uWaterColor.value.setRGB(
        season.waterColor.r,
        season.waterColor.g,
        season.waterColor.b,
        THREE.SRGBColorSpace,
      );
      waterShaderMat.uniforms.uDeepColor.value
        .copy(waterShaderMat.uniforms.uWaterColor.value)
        .multiplyScalar(0.58);
      waterShaderMat.uniforms.uSkyColor.value
        .setRGB(season.skyHorizon.r, season.skyHorizon.g, season.skyHorizon.b, THREE.SRGBColorSpace)
        .lerp(
          new THREE.Color().setRGB(
            season.skyZenith.r,
            season.skyZenith.g,
            season.skyZenith.b,
            THREE.SRGBColorSpace,
          ),
          0.52,
        );
      waterShaderMat.uniforms.uMountainTint.value
        .copy(mineralUniforms.uAzurite.value)
        .lerp(mineralUniforms.uMalachite.value, 0.35);
      waterShaderMat.uniforms.uFoamColor.value.setRGB(
        season.waterFoam.r,
        season.waterFoam.g,
        season.waterFoam.b,
        THREE.SRGBColorSpace,
      );
      waterShaderMat.uniforms.uSnowAmount.value = season.snowAmount;

      waterfallMat.uniforms.uTime.value = elapsed;
      waterfallMat.uniforms.uWaterColor.value.copy(waterShaderMat.uniforms.uWaterColor.value);
      waterfallMat.uniforms.uFoamColor.value.copy(waterShaderMat.uniforms.uFoamColor.value);
      waterfallMat.uniforms.uSnowAmount.value = season.snowAmount;

      sharedSunDir.set(...season.sunPosition).normalize();

      // Sparse spring/summer lotus pads & duckweed fading away smoothly in autumn/winter
      const springSummerFlora = Math.max(
        0,
        Math.min(1, 1.0 - season.snowAmount * 1.4 - season.leafAmount * 0.72),
      );
      lotusPadMat.color
        .setRGB(0.18, 0.42, 0.25, THREE.SRGBColorSpace)
        .lerp(mineralUniforms.uGrass.value, 0.28);
      lotusPadMat.opacity = 0.92 * springSummerFlora;
      lotusBloomMat.opacity = Math.max(0, 1.0 - season.snowAmount * 1.5 - season.leafAmount * 0.95);
      for (const b of lotusBlooms) {
        b.visible = lotusBloomMat.opacity > 0.05;
      }

      duckweedMat.opacity = 0.88 * Math.max(0, 1.0 - season.snowAmount * 1.6 - season.leafAmount * 1.15);
      duckweedMesh.visible = duckweedMat.opacity > 0.04;
      if (duckweedMesh.visible) {
        for (let i = 0; i < duckweedTotal; i++) {
          const ds = duckweedSeeds[i];
          dwDummy.position.set(
            ds.baseX + Math.sin(elapsed * 0.45 + ds.phase) * 0.025,
            ds.baseY,
            ds.baseZ + Math.cos(elapsed * 0.38 + ds.phase) * 0.025,
          );
          dwDummy.rotation.y = ds.phase + Math.sin(elapsed * 0.25 + ds.phase) * 0.08;
          dwDummy.scale.set(ds.scale, 1.0, ds.scale * 0.9);
          dwDummy.updateMatrix();
          duckweedMesh.setMatrixAt(i, dwDummy.matrix);
        }
        duckweedMesh.instanceMatrix.needsUpdate = true;
      }

      const winterMix = season.snowAmount;

      // Class 2: Framing Ancient Pines (full volume preserved, gentle bough droop + fluffy snow caps)
      pineUniforms.uMidColor.value
        .setRGB(season.pineCanopy.r, season.pineCanopy.g, season.pineCanopy.b, THREE.SRGBColorSpace)
        .multiplyScalar(0.54);
      pineUniforms.uLightColor.value
        .setRGB(
          season.mountainMalachite.r,
          season.mountainMalachite.g,
          season.mountainMalachite.b,
          THREE.SRGBColorSpace,
        )
        .lerp(pineUniforms.uMidColor.value, 0.42);
      pineUniforms.uShadowColor.value
        .copy(pineUniforms.uMidColor.value)
        .lerp(winterSlateMid, 0.18)
        .multiplyScalar(0.36);
      pineUniforms.uSnowAmount.value = season.snowAmount;

      for (const db of droopBranches) {
        const angle = db.sign * db.maxRad * season.snowAmount;
        if (db.axis === 'z') db.pivot.rotation.z = angle;
        else db.pivot.rotation.x = angle;
      }

      // Snow cushions on trees, rocks & shrubs smoothly fade in (ZERO crown scaling!)
      treeSnowMat.opacity = season.snowAmount * 0.94;
      for (const sh of snowHolders) {
        sh.visible = season.snowAmount > 0.02;
      }

      // Class 3 & 4 Deciduous colors & smooth leaf-shedding dissolve (no geometry scaling!)
      const midBroadR = season.grassTint.r * 0.55 + 0.08;
      const midBroadG = season.grassTint.g * 0.64 + 0.09;
      const midBroadB = season.grassTint.b * 0.52 + 0.07;

      accentGreenBuckets.uniforms.uMidColor.value
        .setRGB(midBroadR, midBroadG, midBroadB, THREE.SRGBColorSpace)
        .lerp(winterSlateMid, winterMix * 0.45);
      accentGreenBuckets.uniforms.uLightColor.value
        .setRGB(Math.min(1, midBroadR + 0.13), Math.min(1, midBroadG + 0.15), Math.min(1, midBroadB + 0.08), THREE.SRGBColorSpace)
        .lerp(winterSlateLight, winterMix * 0.45);
      accentGreenBuckets.uniforms.uShadowColor.value.copy(accentGreenBuckets.uniforms.uMidColor.value).multiplyScalar(0.45);
      accentGreenBuckets.uniforms.uSnowAmount.value = season.snowAmount;

      maskBuckets.uniforms.uMidColor.value
        .setRGB(0.11, 0.28, 0.17, THREE.SRGBColorSpace)
        .lerp(accentGreenBuckets.uniforms.uMidColor.value, 0.35);
      maskBuckets.uniforms.uLightColor.value
        .setRGB(0.24, 0.46, 0.29, THREE.SRGBColorSpace)
        .lerp(accentGreenBuckets.uniforms.uLightColor.value, 0.35);
      maskBuckets.uniforms.uShadowColor.value.copy(maskBuckets.uniforms.uMidColor.value).multiplyScalar(0.42);
      maskBuckets.uniforms.uSnowAmount.value = season.snowAmount;

      blossomBuckets.uniforms.uMidColor.value.setRGB(
        season.blossomCanopy.r,
        season.blossomCanopy.g,
        season.blossomCanopy.b,
        THREE.SRGBColorSpace,
      );
      blossomBuckets.uniforms.uLightColor.value
        .setRGB(season.blossomSecondary.r, season.blossomSecondary.g, season.blossomSecondary.b, THREE.SRGBColorSpace);
      blossomBuckets.uniforms.uShadowColor.value.copy(blossomBuckets.uniforms.uMidColor.value).multiplyScalar(0.52);
      blossomBuckets.uniforms.uSnowAmount.value = season.snowAmount;

      // Progressive leaf fade across fade buckets as leafRetention drops toward winter (0.28)
      const ret = season.leafRetention;
      for (const entry of allDeciduousFadeEntries) {
        const op = Math.max(0, Math.min(1, (ret - (1 - entry.threshold) * 0.68) / 0.34));
        entry.mat.opacity = op;
        entry.mat.visible = op > 0.04;
      }

      shrubUniforms.uMidColor.value
        .setRGB(0.14, 0.3, 0.18, THREE.SRGBColorSpace)
        .lerp(accentGreenBuckets.uniforms.uMidColor.value, 0.35);
      shrubUniforms.uLightColor.value
        .setRGB(0.28, 0.49, 0.28, THREE.SRGBColorSpace)
        .lerp(accentGreenBuckets.uniforms.uLightColor.value, 0.35);
      shrubUniforms.uShadowColor.value.copy(shrubUniforms.uMidColor.value).multiplyScalar(0.42);
      shrubUniforms.uSnowAmount.value = season.snowAmount;

      const dt = Math.min(delta, 0.06);

      // Update Spring Petals (唯美飞花)
      petalMesh.visible = season.petalAmount > 0.02;
      petalMat.opacity = season.petalAmount * 0.94;
      if (petalMesh.visible) {
        for (let i = 0; i < petalCount; i++) {
          const st = petalStates[i];
          st.y -= st.speed * dt;
          st.x += (Math.sin(elapsed * 1.1 + st.seed) * st.swayAmp + 0.35) * dt;
          st.z += Math.cos(elapsed * 0.85 + st.seed * 1.3) * st.swayAmp * 0.55 * dt;
          st.rx += dt * (1.2 + (i % 3) * 0.4);
          st.ry += dt * (1.5 + (i % 4) * 0.35);
          st.rz += dt * 0.9;
          if (st.y < -3.5) {
            st.y = 21.5;
            st.x = ((i * 17.3) % 36) - 18;
            st.z = ((i * 23.7) % 34) - 17;
          }
          particleDummy.position.set(st.x, st.y, st.z);
          particleDummy.rotation.set(st.rx, st.ry, st.rz);
          particleDummy.scale.setScalar(st.scale);
          particleDummy.updateMatrix();
          petalMesh.setMatrixAt(i, particleDummy.matrix);
        }
        petalMesh.instanceMatrix.needsUpdate = true;
      }

      // Update Autumn Leaves (秋林落叶)
      leafMesh.visible = season.leafAmount > 0.02;
      leafMat.opacity = season.leafAmount * 0.96;
      if (leafMesh.visible) {
        for (let i = 0; i < leafCount; i++) {
          const st = leafStates[i];
          st.y -= st.speed * dt;
          st.x += (Math.sin(elapsed * 1.35 + st.seed) * st.swayAmp - 0.25) * dt;
          st.z += Math.cos(elapsed * 1.05 + st.seed * 1.7) * st.swayAmp * 0.65 * dt;
          st.rx += dt * (1.6 + (i % 3) * 0.5);
          st.ry += dt * (1.9 + (i % 4) * 0.4);
          st.rz += dt * 1.25;
          if (st.y < -3.5) {
            st.y = 21.5;
            st.x = ((i * 19.7) % 36) - 18;
            st.z = ((i * 29.3) % 34) - 17;
          }
          particleDummy.position.set(st.x, st.y, st.z);
          particleDummy.rotation.set(st.rx, st.ry, st.rz);
          particleDummy.scale.setScalar(st.scale);
          particleDummy.updateMatrix();
          leafMesh.setMatrixAt(i, particleDummy.matrix);
        }
        leafMesh.instanceMatrix.needsUpdate = true;
      }

      // Update Winter Snowflakes (瑞雪纷飞)
      snowFlakePoints.visible = season.snowFallAmount > 0.02;
      snowFlakeMat.opacity = season.snowFallAmount * 0.9;
      if (snowFlakePoints.visible) {
        const sAttr = snowFlakeGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < snowCount; i++) {
          let px = sAttr.getX(i);
          let py = sAttr.getY(i);
          let pz = sAttr.getZ(i);
          const seed = sSeeds[i];
          py -= (1.35 + (i % 5) * 0.16) * dt;
          px += Math.sin(elapsed * 0.75 + seed) * 0.6 * dt;
          pz += Math.cos(elapsed * 0.6 + seed * 1.4) * 0.45 * dt;
          if (py < -4.0) {
            py = 22.0;
            px = ((i * 17.3) % 38) - 19;
            pz = ((i * 23.7) % 36) - 18;
          }
          sAttr.setXYZ(i, px, py, pz);
        }
        sAttr.needsUpdate = true;
      }

      // Update Summer Motes (夏岚萤辉)
      summerMotePoints.visible = season.summerMoteAmount > 0.02;
      summerMoteMat.opacity = season.summerMoteAmount * 0.76;
      if (summerMotePoints.visible) {
        const mAttr = summerMoteGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < summerCount; i++) {
          let px = mAttr.getX(i);
          let py = mAttr.getY(i);
          let pz = mAttr.getZ(i);
          const seed = mSeeds[i];
          py += Math.sin(elapsed * 0.9 + seed) * 0.28 * dt;
          px += Math.cos(elapsed * 0.55 + seed * 1.2) * 0.35 * dt;
          pz += Math.sin(elapsed * 0.65 + seed * 0.8) * 0.35 * dt;
          mAttr.setXYZ(i, px, py, pz);
        }
        mAttr.needsUpdate = true;
      }
    },
    dispose: () => {
      for (const g of disposables) g.dispose();
      mineralTerrainMat.dispose();
      mineralPeakMat.dispose();
      mineralCragMat.dispose();
      mineralUndersideMat.dispose();
      waterShaderMat.dispose();
      waterfallMat.dispose();
      lotusPadMat.dispose();
      lotusBloomMat.dispose();
      duckweedMat.dispose();
      barkMat.dispose();
      pineNeedleMat.dispose();
      for (const entry of allDeciduousFadeEntries) entry.mat.dispose();
      treeSnowMat.dispose();
      tuftMat.dispose();
      petalMat.dispose();
      leafMat.dispose();
      snowFlakeMat.dispose();
      summerMoteMat.dispose();
    },
  };
}
