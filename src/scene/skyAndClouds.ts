import * as THREE from 'three';
import type { InterpolatedSeason } from './seasons';

export interface SkyAndCloudSystem {
  group: THREE.Group;
  skyMaterial: THREE.ShaderMaterial;
  cloudMeshes: Array<{
    group: THREE.Group;
    basePos: THREE.Vector3;
    speed: number;
    phase: number;
    amplitude: number;
  }>;
  cloudMaterial: THREE.MeshStandardMaterial;
  cloudRimMaterial: THREE.MeshStandardMaterial;
  update: (elapsed: number, season: InterpolatedSeason) => void;
  dispose: () => void;
}

const SKY_VERTEX_SHADER = `
  varying vec3 vWorldDir;
  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SKY_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform vec3 uSkyZenith;
  uniform vec3 uSkyHorizon;
  uniform vec3 uCloudFill;
  uniform vec3 uCloudRim;
  uniform vec3 uCloudShadow;
  varying vec3 vWorldDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.82, -0.57, 0.57, 0.82);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.05;
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vWorldDir);
    float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
    float skyBand = smoothstep(0.32, 0.92, h);

    // Base antique-silk / seasonal gradient sky
    vec3 skyCol = mix(uSkyHorizon, uSkyZenith, pow(skyBand, 0.85));

    // Lower void mist warm glow below horizon
    float lowerGlow = smoothstep(0.45, 0.05, h);
    skyCol = mix(skyCol, uSkyHorizon * 0.88, lowerGlow * 0.65);

    // Spherical UV projection for scrolling classical auspicious clouds (祥云纹)
    float phi = atan(dir.z, dir.x);
    vec2 cloudUv = vec2(phi * 2.2 + uTime * 0.012, dir.y * 5.2);

    // Domain-warped swirling cloud scroll (模仿原画勾边卷云)
    vec2 warp = vec2(
      fbm(cloudUv * 1.4 + vec2(uTime * 0.018, 1.3)),
      fbm(cloudUv * 1.4 + vec2(4.7, -uTime * 0.014))
    );
    float n = fbm(cloudUv * 1.9 + warp * 1.35);

    // Concentrate classical clouds in upper sky bands and around lower floating base
    float upperMask = smoothstep(0.02, 0.24, dir.y) * smoothstep(0.88, 0.28, dir.y);
    float lowerMask = smoothstep(-0.04, -0.26, dir.y) * smoothstep(-0.72, -0.30, dir.y);
    float bandMask = clamp(upperMask + lowerMask * 0.8, 0.0, 1.0);

    float cloudDensity = n * (0.58 + 0.52 * bandMask);

    // Crisp classical painting cloud layers + painted outline contour (勾线效果)
    float bodyMask = smoothstep(0.54, 0.63, cloudDensity);
    float innerHighlight = smoothstep(0.64, 0.78, cloudDensity);
    float outlineMask = smoothstep(0.50, 0.545, cloudDensity) * (1.0 - smoothstep(0.555, 0.59, cloudDensity));

    // Secondary trailing silk cloud wisp
    float wispN = fbm(cloudUv * 3.1 - warp * 0.9 + vec2(9.2, 3.1));
    float wispMask = smoothstep(0.62, 0.72, wispN) * bandMask * 0.55;

    vec3 cloudShaded = mix(uCloudShadow, uCloudFill, innerHighlight);
    vec3 finalCol = mix(skyCol, cloudShaded, clamp(bodyMask * 0.9 + wispMask * 0.5, 0.0, 0.94));
    // Add crisp mineral/gold ink contour around the curling clouds
    finalCol = mix(finalCol, uCloudRim, outlineMask * 0.72 * bandMask);

    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

export function createSkyAndClouds(scene: THREE.Scene): SkyAndCloudSystem {
  const group = new THREE.Group();

  const skyGeo = new THREE.SphereGeometry(195, 48, 32);
  const skyMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSkyZenith: { value: new THREE.Color('#5695B8') },
      uSkyHorizon: { value: new THREE.Color('#F5D793') },
      uCloudFill: { value: new THREE.Color('#FFF9EA') },
      uCloudRim: { value: new THREE.Color('#E2B563') },
      uCloudShadow: { value: new THREE.Color('#D8B57C') },
    },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMaterial);
  skyDome.renderOrder = -10;
  group.add(skyDome);

  // Layered flat-sheet scalloped auspicious clouds (片状层叠祥云，白色带浅赭底边，独立面片不穿插建筑)
  const cloudMaterial = new THREE.MeshStandardMaterial({
    color: 0xfdf4de,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.06,
    transparent: true,
    opacity: 0.92,
  });
  const cloudRimMaterial = new THREE.MeshStandardMaterial({
    color: 0xc99c5a,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.05,
    transparent: true,
    opacity: 0.88,
  });

  const buildCloudPlateGeo = (seed: number, span: number, depth: number, thickness: number) => {
    const shape = new THREE.Shape();
    const lobes = 7;
    const hw = span * 0.5;
    shape.moveTo(-hw, 0);
    // Scalloped curling upper silhouette (祥云如意头)
    for (let i = 0; i < lobes; i++) {
      const t0 = i / lobes;
      const t1 = (i + 1) / lobes;
      const tm = (t0 + t1) * 0.5;
      const x1 = -hw + t1 * span;
      const xm = -hw + tm * span;
      const arch = (1 - Math.pow(tm * 2 - 1, 2)) * 0.65 + 0.35;
      const bump = depth * (0.58 + 0.35 * Math.sin(i * 1.9 + seed)) * arch;
      shape.quadraticCurveTo(xm, bump, x1, Math.max(0.05, bump * 0.28));
    }
    // Gentle undulating underside scroll
    for (let i = lobes - 1; i >= 0; i--) {
      const t0 = (i + 1) / lobes;
      const t1 = i / lobes;
      const tm = (t0 + t1) * 0.5;
      const x1 = -hw + t1 * span;
      const xm = -hw + tm * span;
      const sag = -depth * (0.16 + 0.08 * Math.cos(i * 2.1 + seed));
      shape.quadraticCurveTo(xm, sag, x1, i === 0 ? 0 : sag * 0.35);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thickness,
      bevelEnabled: true,
      bevelThickness: thickness * 0.34,
      bevelSize: 0.08,
      bevelSegments: 2,
      curveSegments: 7,
    });
    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  };

  const cloudPlateGeos = [
    buildCloudPlateGeo(1.1, 5.2, 1.55, 0.28),
    buildCloudPlateGeo(3.4, 4.4, 1.35, 0.25),
    buildCloudPlateGeo(6.2, 3.8, 1.22, 0.22),
  ];
  const cloudMeshes: SkyAndCloudSystem['cloudMeshes'] = [];

  const cloudAnchors: Array<{
    pos: [number, number, number];
    scale: number;
    speed: number;
    amp: number;
    rotY: number;
  }> = [
    // Upper mountain waist & behind palace spire (strictly behind Main Palace z < -9.5)
    { pos: [-7.2, 10.6, -10.8], scale: 1.08, speed: 0.14, amp: 1.1, rotY: 0.12 },
    { pos: [2.2, 11.4, -11.6], scale: 1.22, speed: 0.11, amp: 1.35, rotY: -0.08 },
    { pos: [-14.4, 14.8, -7.8], scale: 1.0, speed: 0.13, amp: 1.0, rotY: 0.28 },
    // Mid-depth gap between Main Palace & East Pavilion and eastern flank
    { pos: [2.9, 8.8, -8.2], scale: 0.9, speed: 0.15, amp: 0.9, rotY: -0.16 },
    { pos: [16.8, 10.4, -9.2], scale: 1.05, speed: 0.16, amp: 1.25, rotY: -0.34 },
    // Lower foreground & beneath-island rim mist layers
    { pos: [-16.8, -2.6, 11.4], scale: 1.12, speed: 0.14, amp: 1.2, rotY: 0.32 },
    { pos: [15.4, -3.8, 12.6], scale: 1.08, speed: 0.12, amp: 1.3, rotY: -0.28 },
    { pos: [0.6, -10.2, 11.8], scale: 1.32, speed: 0.1, amp: 1.45, rotY: 0.05 },
    { pos: [-10.4, -10.8, -11.4], scale: 1.25, speed: 0.13, amp: 1.2, rotY: 0.42 },
    { pos: [10.8, -10.2, -11.8], scale: 1.22, speed: 0.11, amp: 1.25, rotY: -0.4 },
  ];

  cloudAnchors.forEach((cfg, idx) => {
    const cGroup = new THREE.Group();
    const layers = 3;
    for (let i = 0; i < layers; i++) {
      const geo = cloudPlateGeos[(idx + i) % cloudPlateGeos.length];
      const plate = new THREE.Mesh(geo, cloudMaterial);
      const s = cfg.scale * (1.0 - i * 0.15);
      plate.scale.set(s, s, s * (0.94 + (i % 2) * 0.14));
      plate.position.set(
        (i - 1) * 1.42 * cfg.scale,
        i * 0.32 * cfg.scale,
        (i === 1 ? -0.36 : 0.24) * cfg.scale,
      );
      plate.rotation.z = (i - 1) * 0.035;
      cGroup.add(plate);

      // Distinct pale-ochre painted underside rim plate (浅赭底边)
      const rim = new THREE.Mesh(geo, cloudRimMaterial);
      rim.scale.set(s * 1.03, s * 0.84, s * 1.04);
      rim.position.set(
        plate.position.x,
        plate.position.y - 0.16 * cfg.scale,
        plate.position.z - 0.08,
      );
      rim.rotation.z = plate.rotation.z;
      cGroup.add(rim);
    }
    cGroup.position.set(...cfg.pos);
    cGroup.rotation.set(0.16, cfg.rotY, 0);
    group.add(cGroup);
    cloudMeshes.push({
      group: cGroup,
      basePos: new THREE.Vector3(...cfg.pos),
      speed: cfg.speed,
      phase: idx * 1.15,
      amplitude: cfg.amp,
    });
  });

  // Animated soaring cranes circling the peaks (echoing the cranes in the painting)
  const craneGroup = new THREE.Group();
  const craneBodyMat = new THREE.MeshStandardMaterial({
    color: 0xfbf7ee,
    roughness: 0.65,
  });
  const craneTipMat = new THREE.MeshStandardMaterial({
    color: 0x22262e,
    roughness: 0.75,
  });
  const bodyGeo = new THREE.ConeGeometry(0.1, 0.55, 6);
  bodyGeo.rotateX(Math.PI * 0.5);
  const neckGeo = new THREE.CylinderGeometry(0.025, 0.04, 0.36, 5);
  neckGeo.rotateX(Math.PI * 0.48);
  const wingGeo = new THREE.BoxGeometry(0.62, 0.025, 0.22);
  wingGeo.translate(0.31, 0, 0);

  const cranes: Array<{
    root: THREE.Group;
    leftWing: THREE.Group;
    rightWing: THREE.Group;
    radius: number;
    height: number;
    speed: number;
    phase: number;
  }> = [];

  for (let i = 0; i < 6; i++) {
    const root = new THREE.Group();
    const body = new THREE.Mesh(bodyGeo, craneBodyMat);
    const neck = new THREE.Mesh(neckGeo, craneBodyMat);
    neck.position.set(0, 0.04, 0.34);

    const leftWing = new THREE.Group();
    const lwMesh = new THREE.Mesh(wingGeo, craneBodyMat);
    const lwTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.024, 0.16), craneTipMat);
    lwTip.position.set(0.66, 0, -0.02);
    leftWing.add(lwMesh, lwTip);

    const rightWing = new THREE.Group();
    const rwMesh = new THREE.Mesh(wingGeo, craneBodyMat);
    rwMesh.scale.x = -1;
    const rwTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.024, 0.16), craneTipMat);
    rwTip.position.set(-0.66, 0, -0.02);
    rightWing.add(rwMesh, rwTip);

    root.add(body, neck, leftWing, rightWing);
    root.scale.setScalar(0.85 + (i % 3) * 0.14);
    craneGroup.add(root);

    cranes.push({
      root,
      leftWing,
      rightWing,
      radius: 10.5 + (i % 3) * 4.2,
      height: 13.5 + i * 1.15,
      speed: 0.18 + (i % 2) * 0.05,
      phase: i * 1.1,
    });
  }
  group.add(craneGroup);
  scene.add(group);

  return {
    group,
    skyMaterial,
    cloudMeshes,
    cloudMaterial,
    cloudRimMaterial,
    update: (elapsed: number, season: InterpolatedSeason) => {
      skyMaterial.uniforms.uTime.value = elapsed;
      skyMaterial.uniforms.uSkyZenith.value.setRGB(
        season.skyZenith.r,
        season.skyZenith.g,
        season.skyZenith.b,
      );
      skyMaterial.uniforms.uSkyHorizon.value.setRGB(
        season.skyHorizon.r,
        season.skyHorizon.g,
        season.skyHorizon.b,
      );
      skyMaterial.uniforms.uCloudFill.value.setRGB(
        season.cloudFill.r,
        season.cloudFill.g,
        season.cloudFill.b,
      );
      skyMaterial.uniforms.uCloudRim.value.setRGB(
        season.cloudRim.r,
        season.cloudRim.g,
        season.cloudRim.b,
      );
      skyMaterial.uniforms.uCloudShadow.value.setRGB(
        season.cloudShadow.r,
        season.cloudShadow.g,
        season.cloudShadow.b,
      );

      cloudMaterial.color.setRGB(
        season.cloudFill.r,
        season.cloudFill.g,
        season.cloudFill.b,
        THREE.SRGBColorSpace,
      );
      cloudRimMaterial.color.setRGB(
        season.cloudRim.r,
        season.cloudRim.g,
        season.cloudRim.b,
        THREE.SRGBColorSpace,
      );

      for (const c of cloudMeshes) {
        c.group.position.x =
          c.basePos.x + Math.sin(elapsed * c.speed + c.phase) * c.amplitude;
        c.group.position.y =
          c.basePos.y + Math.cos(elapsed * c.speed * 0.7 + c.phase) * 0.25;
      }

      for (const crane of cranes) {
        const ang = elapsed * crane.speed + crane.phase;
        const cx = -2.0 + Math.cos(ang) * crane.radius;
        const cz = -4.0 + Math.sin(ang) * crane.radius;
        const cy = crane.height + Math.sin(elapsed * 0.8 + crane.phase) * 0.65;
        crane.root.position.set(cx, cy, cz);
        // Tangent heading
        crane.root.rotation.y = -ang;
        const flap = Math.sin(elapsed * 5.2 + crane.phase * 2.0) * 0.42;
        crane.leftWing.rotation.z = flap;
        crane.rightWing.rotation.z = -flap;
      }
    },
    dispose: () => {
      skyGeo.dispose();
      skyMaterial.dispose();
      cloudPlateGeos.forEach((g) => g.dispose());
      cloudMaterial.dispose();
      cloudRimMaterial.dispose();
      bodyGeo.dispose();
      neckGeo.dispose();
      wingGeo.dispose();
      craneBodyMat.dispose();
      craneTipMat.dispose();
    },
  };
}
