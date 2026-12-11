import * as THREE from 'three';

export interface WalkNode {
  id: string;
  x: number;
  y: number;
  z: number;
  scenicPause?: boolean;
  lookYaw?: number;
}

export interface WalkEdge {
  from: string;
  to: string;
  archHeight?: number;
}

export interface WalkGraph {
  nodes: Map<string, WalkNode>;
  neighbors: Map<string, Array<{ to: string; archHeight: number }>>;
}

export function buildWalkGraph(nodeList: WalkNode[], edgeList: WalkEdge[]): WalkGraph {
  const nodes = new Map<string, WalkNode>();
  const neighbors = new Map<string, Array<{ to: string; archHeight: number }>>();

  for (const n of nodeList) {
    nodes.set(n.id, n);
    neighbors.set(n.id, []);
  }
  for (const e of edgeList) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
    const arch = e.archHeight ?? 0;
    neighbors.get(e.from)!.push({ to: e.to, archHeight: arch });
    neighbors.get(e.to)!.push({ to: e.from, archHeight: arch });
  }
  return { nodes, neighbors };
}

export function sampleEdgePosition(
  a: WalkNode,
  b: WalkNode,
  t: number,
  archHeight = 0,
): { x: number; y: number; z: number } {
  const clamped = Math.max(0, Math.min(1, t));
  const x = a.x + (b.x - a.x) * clamped;
  const z = a.z + (b.z - a.z) * clamped;
  const baseY = a.y + (b.y - a.y) * clamped;
  const archLift = archHeight > 0 ? Math.sin(clamped * Math.PI) * archHeight : 0;
  return { x, y: baseY + archLift, z };
}

export type FigureRole = 'scholar' | 'lady' | 'attendant';

interface WalkerRuntime {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  fromId: string;
  toId: string;
  prevId: string;
  archHeight: number;
  progress: number;
  speed: number;
  pauseTimer: number;
  walkPhase: number;
  yaw: number;
  idleSeed: number;
}

export interface FigureSystem {
  group: THREE.Group;
  update: (elapsed: number, delta: number) => void;
  dispose: () => void;
}

function shortestAngleDiff(current: number, target: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export function createWalkableFigures(
  nodeList: WalkNode[],
  edgeList: WalkEdge[],
  initialAssignments: Array<{ fromId: string; toId: string; t: number; role: FigureRole; paletteIdx: number }>,
): FigureSystem {
  const group = new THREE.Group();
  const disposables: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const registerGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const registerMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Calm Song-style mineral textile palette
  const palettes: Array<{ robe: number; trim: number; sash: number; shawl: number }> = [
    { robe: 0x325e84, trim: 0xdfd5be, sash: 0xba8f49, shawl: 0x9ab7cc }, // Azurite scholar blue
    { robe: 0xb85258, trim: 0xf0e5d2, sash: 0xc99c52, shawl: 0xe6b5bc }, // Rose-cinnabar silk
    { robe: 0x3b7660, trim: 0xe8dec8, sash: 0xb7904a, shawl: 0x9ac4b1 }, // Celadon jade
    { robe: 0xc28a3d, trim: 0xf2e7d4, sash: 0x6e2b24, shawl: 0xebd19b }, // Warm autumn amber
    { robe: 0x6c537e, trim: 0xebe1cf, sash: 0xc49c56, shawl: 0xbda8cc }, // Wisteria mist
    { robe: 0xd8cbb6, trim: 0x45697a, sash: 0x8f332c, shawl: 0xdfd6c7 }, // Crane ivory
  ];

  const skinMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0xf1cfb3, roughness: 0.78, metalness: 0.0, envMapIntensity: 0.04 }),
  );
  const hairMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x1e2028, roughness: 0.85, metalness: 0.0, envMapIntensity: 0.05 }),
  );
  const bootMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0x2a2421, roughness: 0.88, metalness: 0.0 }),
  );
  const goldPinMat = registerMat(
    new THREE.MeshStandardMaterial({ color: 0xc7a257, roughness: 0.68, metalness: 0.14 }),
  );

  const paletteMats = palettes.map((p) => ({
    robe: registerMat(new THREE.MeshStandardMaterial({ color: p.robe, roughness: 0.78, envMapIntensity: 0.05 })),
    trim: registerMat(new THREE.MeshStandardMaterial({ color: p.trim, roughness: 0.8, envMapIntensity: 0.05 })),
    sash: registerMat(new THREE.MeshStandardMaterial({ color: p.sash, roughness: 0.72, envMapIntensity: 0.06 })),
    shawl: registerMat(
      new THREE.MeshStandardMaterial({ color: p.shawl, roughness: 0.74, envMapIntensity: 0.05, side: THREE.DoubleSide }),
    ),
  }));

  // Shared refined anatomical geometries (~0.94m human height relative to 0.54m marble balustrades)
  const skirtGeo = registerGeo(new THREE.CylinderGeometry(0.105, 0.175, 0.44, 10));
  const tunicGeo = registerGeo(new THREE.CylinderGeometry(0.092, 0.108, 0.25, 10));
  const collarGeo = registerGeo(new THREE.TorusGeometry(0.072, 0.018, 6, 12));
  const sashGeo = registerGeo(new THREE.CylinderGeometry(0.112, 0.115, 0.055, 10));
  const neckGeo = registerGeo(new THREE.CylinderGeometry(0.032, 0.036, 0.05, 8));
  const headGeo = registerGeo(new THREE.SphereGeometry(0.078, 12, 10));
  const hairCapGeo = registerGeo(new THREE.SphereGeometry(0.081, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.56));
  const bunGeo = registerGeo(new THREE.SphereGeometry(0.034, 8, 6));
  const scholarCrownGeo = registerGeo(new THREE.CylinderGeometry(0.042, 0.048, 0.065, 8));
  const scholarWingGeo = registerGeo(new THREE.BoxGeometry(0.18, 0.014, 0.025));
  const sleeveGeo = registerGeo(new THREE.CylinderGeometry(0.036, 0.062, 0.24, 8));
  const handGeo = registerGeo(new THREE.SphereGeometry(0.026, 6, 5));
  const legGeo = registerGeo(new THREE.CylinderGeometry(0.032, 0.028, 0.26, 6));
  const footGeo = registerGeo(new THREE.BoxGeometry(0.046, 0.038, 0.085));

  const shawlCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.12, 0.46, 0.04),
    new THREE.Vector3(-0.13, 0.62, -0.04),
    new THREE.Vector3(0.0, 0.67, -0.095),
    new THREE.Vector3(0.13, 0.62, -0.04),
    new THREE.Vector3(0.12, 0.46, 0.04),
  ]);
  const shawlGeo = registerGeo(new THREE.TubeGeometry(shawlCurve, 14, 0.018, 6, false));

  const contactShadowMat = registerMat(
    new THREE.MeshBasicMaterial({
      color: 0x1e1a15,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  );
  const contactDiscGeo = registerGeo(new THREE.CircleGeometry(0.15, 12));
  contactDiscGeo.rotateX(-Math.PI / 2);

  const buildFigureMesh = (role: FigureRole, paletteIdx: number) => {
    const mats = paletteMats[paletteIdx % paletteMats.length];
    const root = new THREE.Group();
    // Subtle scale (1.06m figure height vs 0.52m balustrade) so head & shoulders sit naturally above railings
    root.scale.setScalar(1.06);
    const groundShadow = new THREE.Mesh(contactDiscGeo, contactShadowMat);
    groundShadow.position.y = 0.008;
    root.add(groundShadow);
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    // Lower robe / pleated skirt
    const skirt = new THREE.Mesh(skirtGeo, mats.robe);
    skirt.position.y = 0.3;
    skirt.castShadow = true;
    skirt.receiveShadow = true;
    bodyPivot.add(skirt);

    // Contrasting bottom hem trim
    const hemTrim = new THREE.Mesh(
      registerGeo(new THREE.CylinderGeometry(0.172, 0.178, 0.035, 10)),
      mats.trim,
    );
    hemTrim.position.y = 0.095;
    bodyPivot.add(hemTrim);

    // Upper fitted tunic & waist sash
    const tunic = new THREE.Mesh(tunicGeo, role === 'lady' ? mats.trim : mats.robe);
    tunic.position.y = 0.6;
    tunic.castShadow = true;
    bodyPivot.add(tunic);

    const sash = new THREE.Mesh(sashGeo, mats.sash);
    sash.position.y = role === 'lady' ? 0.56 : 0.5;
    bodyPivot.add(sash);

    const collar = new THREE.Mesh(collarGeo, mats.trim);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.y = 0.715;
    bodyPivot.add(collar);

    if (role === 'lady') {
      const shawl = new THREE.Mesh(shawlGeo, mats.shawl);
      bodyPivot.add(shawl);
    }

    // Articulated wide sleeves & hands
    const createArm = (side: -1 | 1) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.105, 0.685, 0);
      const sleeve = new THREE.Mesh(sleeveGeo, role === 'lady' ? mats.shawl : mats.robe);
      sleeve.position.y = -0.11;
      sleeve.rotation.z = side * 0.12;
      sleeve.castShadow = true;
      const hand = new THREE.Mesh(handGeo, skinMat);
      hand.position.set(side * 0.015, -0.23, 0.01);
      pivot.add(sleeve, hand);
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftArm = createArm(-1);
    const rightArm = createArm(1);

    // Articulated stepping legs & shoes
    const createLeg = (side: -1 | 1) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.05, 0.24, 0);
      const leg = new THREE.Mesh(legGeo, mats.trim);
      leg.position.y = -0.11;
      const foot = new THREE.Mesh(footGeo, bootMat);
      // Shoe bottom rests strictly flush on y = 0.000 (0.24 - 0.221 - 0.019 = 0)
      foot.position.set(0, -0.221, 0.022);
      pivot.add(leg, foot);
      bodyPivot.add(pivot);
      return pivot;
    };
    const leftLeg = createLeg(-1);
    const rightLeg = createLeg(1);

    // Head, neck & classical coiffure / hat
    const headGroup = new THREE.Group();
    headGroup.position.y = 0.74;
    const neck = new THREE.Mesh(neckGeo, skinMat);
    neck.position.y = 0.025;
    const head = new THREE.Mesh(headGeo, skinMat);
    head.position.y = 0.095;
    head.castShadow = true;
    const hair = new THREE.Mesh(hairCapGeo, hairMat);
    hair.position.y = 0.1;
    hair.rotation.x = -0.18;
    headGroup.add(neck, head, hair);

    if (role === 'lady') {
      const bunL = new THREE.Mesh(bunGeo, hairMat);
      bunL.position.set(-0.055, 0.17, -0.02);
      const bunR = new THREE.Mesh(bunGeo, hairMat);
      bunR.position.set(0.055, 0.17, -0.02);
      const hairpin = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(0.14, 0.01, 0.01)), goldPinMat);
      hairpin.position.set(0, 0.175, -0.02);
      headGroup.add(bunL, bunR, hairpin);
    } else if (role === 'scholar') {
      const crown = new THREE.Mesh(scholarCrownGeo, hairMat);
      crown.position.set(0, 0.185, -0.01);
      const wing = new THREE.Mesh(scholarWingGeo, hairMat);
      wing.position.set(0, 0.178, -0.02);
      const jadeBadge = new THREE.Mesh(registerGeo(new THREE.BoxGeometry(0.024, 0.024, 0.016)), goldPinMat);
      jadeBadge.position.set(0, 0.18, 0.038);
      headGroup.add(crown, wing, jadeBadge);
    } else {
      const cap = new THREE.Mesh(scholarCrownGeo, mats.robe);
      cap.scale.set(1.05, 0.72, 1.05);
      cap.position.set(0, 0.175, -0.01);
      headGroup.add(cap);
    }

    bodyPivot.add(headGroup);
    return { root, bodyPivot, headGroup, leftArm, rightArm, leftLeg, rightLeg };
  };

  const graph = buildWalkGraph(nodeList, edgeList);
  const walkers: WalkerRuntime[] = [];

  initialAssignments.forEach((assign, idx) => {
    const a = graph.nodes.get(assign.fromId);
    const b = graph.nodes.get(assign.toId);
    if (!a || !b) return;
    const edgeInfo = graph.neighbors.get(assign.fromId)?.find((n) => n.to === assign.toId);
    const archHeight = edgeInfo?.archHeight ?? 0;

    const rigged = buildFigureMesh(assign.role, assign.paletteIdx);
    const pos = sampleEdgePosition(a, b, assign.t, archHeight);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    rigged.root.position.set(pos.x, pos.y, pos.z);
    rigged.root.rotation.y = yaw;
    group.add(rigged.root);

    walkers.push({
      ...rigged,
      fromId: assign.fromId,
      toId: assign.toId,
      prevId: assign.fromId,
      archHeight,
      progress: assign.t,
      speed: 0.68 + ((idx * 37) % 10) * 0.024,
      pauseTimer: idx % 3 === 0 ? 1.4 + (idx % 4) * 0.6 : 0,
      walkPhase: idx * 1.3,
      yaw,
      idleSeed: idx * 1.9 + 0.5,
    });
  });

  return {
    group,
    update: (elapsed: number, delta: number) => {
      const dt = Math.min(delta, 0.08);
      for (const w of walkers) {
        const a = graph.nodes.get(w.fromId);
        const b = graph.nodes.get(w.toId);
        if (!a || !b) continue;

        if (w.pauseTimer > 0) {
          w.pauseTimer -= dt;
          // Gentle scenic appreciation head turn & relaxed sleeve posture
          const lookTarget = b.lookYaw ?? w.yaw;
          w.yaw += shortestAngleDiff(w.yaw, lookTarget) * Math.min(1, dt * 3.2);
          w.root.rotation.y = w.yaw;
          w.headGroup.rotation.y = Math.sin(elapsed * 0.9 + w.idleSeed) * 0.24;
          w.bodyPivot.position.y *= 1 - Math.min(1, dt * 8);
          w.leftArm.rotation.x *= 1 - Math.min(1, dt * 8);
          w.rightArm.rotation.x *= 1 - Math.min(1, dt * 8);
          w.leftLeg.rotation.x *= 1 - Math.min(1, dt * 8);
          w.rightLeg.rotation.x *= 1 - Math.min(1, dt * 8);

          if (w.pauseTimer <= 0) {
            const choices = graph.neighbors.get(w.toId) ?? [];
            const filtered = choices.length > 1 ? choices.filter((c) => c.to !== w.fromId) : choices;
            const pickIdx = Math.floor(((elapsed * 13.7 + w.idleSeed * 7.1) % 1) * filtered.length);
            const nextEdge = filtered[Math.max(0, Math.min(filtered.length - 1, pickIdx))];
            if (nextEdge) {
              w.prevId = w.fromId;
              w.fromId = w.toId;
              w.toId = nextEdge.to;
              w.archHeight = nextEdge.archHeight;
              w.progress = 0;
            }
          }
          continue;
        }

        const segLen = Math.max(0.2, Math.hypot(b.x - a.x, b.z - a.z));
        w.progress += (w.speed * dt) / segLen;

        if (w.progress >= 1) {
          w.progress = 1;
          const endPos = sampleEdgePosition(a, b, 1, w.archHeight);
          w.root.position.set(endPos.x, endPos.y, endPos.z);

          if (b.scenicPause) {
            w.pauseTimer = 2.4 + ((w.idleSeed * 1.7) % 2.4);
          } else {
            const choices = graph.neighbors.get(w.toId) ?? [];
            const filtered = choices.length > 1 ? choices.filter((c) => c.to !== w.fromId) : choices;
            const pickIdx = Math.floor(((elapsed * 11.3 + w.idleSeed * 5.3) % 1) * filtered.length);
            const nextEdge = filtered[Math.max(0, Math.min(filtered.length - 1, pickIdx))];
            if (nextEdge) {
              w.prevId = w.fromId;
              w.fromId = w.toId;
              w.toId = nextEdge.to;
              w.archHeight = nextEdge.archHeight;
              w.progress = 0;
            } else {
              w.fromId = w.toId;
              w.toId = w.prevId;
              w.progress = 0;
            }
          }
          continue;
        }

        const pos = sampleEdgePosition(a, b, w.progress, w.archHeight);
        w.root.position.set(pos.x, pos.y, pos.z);

        const targetYaw = Math.atan2(b.x - a.x, b.z - a.z);
        w.yaw += shortestAngleDiff(w.yaw, targetYaw) * Math.min(1, dt * 6.5);
        w.root.rotation.y = w.yaw;

        // Smooth articulated stride & sleeve swing
        w.walkPhase += dt * w.speed * 7.2;
        const swing = Math.sin(w.walkPhase);
        w.leftArm.rotation.x = swing * 0.34;
        w.rightArm.rotation.x = -swing * 0.34;
        w.leftLeg.rotation.x = -swing * 0.42;
        w.rightLeg.rotation.x = swing * 0.42;
        w.bodyPivot.position.y = Math.abs(swing) * 0.012;
        w.headGroup.rotation.y *= 1 - Math.min(1, dt * 6);
      }
    },
    dispose: () => {
      for (const g of disposables) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}
