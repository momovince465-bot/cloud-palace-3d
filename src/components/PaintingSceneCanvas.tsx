import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createSceneTextures } from '../scene/textures';
import { createSkyAndClouds } from '../scene/skyAndClouds';
import { createArchitecture } from '../scene/architecture';
import { createLandscape } from '../scene/landscape';
import {
  SEASON_ORDER,
  type SeasonId,
  normalizeCycleProgress,
  sampleSeasonState,
  shortestSeasonDelta,
} from '../scene/seasons';
import { CAMERA_PRESETS } from '../scene/terrainMath';

export interface PaintingSceneCanvasProps {
  targetSeason: SeasonId;
  seasonJumpNonce: number;
  autoCycle: boolean;
  cycleSpeed: number;
  autoRotate: boolean;
  activePresetId: string;
  presetNonce: number;
  onSeasonChange: (season: SeasonId, progress: number) => void;
}

// Pre-allocated zero-GC scratch vectors
const _goalCamPos = new THREE.Vector3();
const _goalTarget = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export function PaintingSceneCanvas({
  targetSeason,
  seasonJumpNonce,
  autoCycle,
  cycleSpeed,
  autoRotate,
  activePresetId,
  presetNonce,
  onSeasonChange,
}: PaintingSceneCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  // Store reactive props in refs so WebGLRenderer mounts once and never resets
  const autoCycleRef = useRef(autoCycle);
  autoCycleRef.current = autoCycle;

  const cycleSpeedRef = useRef(cycleSpeed);
  cycleSpeedRef.current = cycleSpeed;

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  const onSeasonChangeRef = useRef(onSeasonChange);
  onSeasonChangeRef.current = onSeasonChange;

  const seasonGoalRef = useRef<number | null>(null);
  const cameraTransitionRef = useRef<{
    active: boolean;
    pos: [number, number, number];
    target: [number, number, number];
  }>({
    active: false,
    pos: CAMERA_PRESETS[0].position,
    target: CAMERA_PRESETS[0].target,
  });

  // Trigger smooth season jump when user picks a season
  useEffect(() => {
    if (seasonJumpNonce === 0) return;
    const idx = SEASON_ORDER.indexOf(targetSeason);
    if (idx >= 0) {
      seasonGoalRef.current = idx;
    }
  }, [targetSeason, seasonJumpNonce]);

  // Trigger smooth camera preset flight
  useEffect(() => {
    if (presetNonce === 0) return;
    const preset = CAMERA_PRESETS.find((p) => p.id === activePresetId);
    if (preset) {
      cameraTransitionRef.current = {
        active: true,
        pos: preset.position,
        target: preset.target,
      };
    }
  }, [activePresetId, presetNonce]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('当前浏览器环境暂不支持 WebGL 三维渲染。');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('data-testid', 'painting-3d-canvas');
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('三维渲染上下文已暂停，正在恢复…');
    };
    const handleContextRestored = () => {
      setWebglError(null);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0xe2bf79, 0.0032);

    // Mandatory studio environment reflection map on every device
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.25, 360);
    const initialPreset = CAMERA_PRESETS[0];
    camera.position.set(...initialPreset.position);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...initialPreset.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.055;
    controls.enableRotate = true;
    controls.enableZoom = true;
    controls.enablePan = true;
    controls.minDistance = 10;
    controls.maxDistance = 78;
    controls.minPolarAngle = 0.14;
    controls.maxPolarAngle = Math.PI * 0.84;
    controls.autoRotate = false;
    controls.update();

    // Cancel scripted camera preset flight when user interacts manually
    const onControlsStart = () => {
      cameraTransitionRef.current.active = false;
    };
    controls.addEventListener('start', onControlsStart);

    // Three-point warm/cool lighting rig (1 shadow caster with tight orthographic bounds)
    const keyLight = new THREE.DirectionalLight(0xffe8ba, 1.48);
    keyLight.position.set(26, 34, 24);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    const d = 24;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.camera.near = 4;
    keyLight.shadow.camera.far = 95;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const hemiLight = new THREE.HemisphereLight(0xa6cbe0, 0x8c6738, 0.56);
    scene.add(hemiLight);

    const fillLight = new THREE.DirectionalLight(0x8cbad6, 0.42);
    fillLight.position.set(-26, 16, -20);
    scene.add(fillLight);

    // Build all modular 3D layers
    const textures = createSceneTextures(renderer);
    const skyAndClouds = createSkyAndClouds(scene);
    const architecture = createArchitecture(scene, textures, isSoftwareGl);
    const landscape = createLandscape(scene, textures);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const handleResize = () => {
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    // Animation state
    let frameId = 0;
    let disposed = false;
    let cycleProgress = 0.0; // Starts in luminous Spring
    let lastHudSyncTime = -1;
    let lastReportedSeason: SeasonId = 'spring';
    document.body.dataset.season = 'spring';

    const startTimeMs = performance.now();
    let prevTimeMs = startTimeMs;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function tick() {
      if (disposed) return;

      const nowMs = performance.now();
      const delta = Math.min((nowMs - prevTimeMs) * 0.001, 0.1);
      const elapsed = (nowMs - startTimeMs) * 0.001;
      prevTimeMs = nowMs;

      // Advance or glide seasonal cycle
      if (seasonGoalRef.current !== null) {
        const diff = shortestSeasonDelta(cycleProgress, seasonGoalRef.current);
        if (Math.abs(diff) < 0.01) {
          cycleProgress = normalizeCycleProgress(seasonGoalRef.current);
          seasonGoalRef.current = null;
        } else {
          const step = diff * (1 - Math.exp(-5.5 * delta));
          cycleProgress = normalizeCycleProgress(cycleProgress + step);
        }
      } else if (autoCycleRef.current) {
        // Gentle museum pace (~16s per season, ~64s full cycle)
        cycleProgress = normalizeCycleProgress(
          cycleProgress + delta * 0.062 * cycleSpeedRef.current,
        );
      }

      const season = sampleSeasonState(cycleProgress);

      // Update atmosphere, fog, and lighting rig (with SRGBColorSpace)
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setRGB(
          season.fogColor.r,
          season.fogColor.g,
          season.fogColor.b,
          THREE.SRGBColorSpace,
        );
        scene.fog.density = season.fogDensity;
      }

      keyLight.color.setRGB(
        season.sunColor.r,
        season.sunColor.g,
        season.sunColor.b,
        THREE.SRGBColorSpace,
      );
      keyLight.intensity = season.sunIntensity;
      keyLight.position.set(...season.sunPosition);

      hemiLight.color.setRGB(
        season.hemiSky.r,
        season.hemiSky.g,
        season.hemiSky.b,
        THREE.SRGBColorSpace,
      );
      hemiLight.groundColor.setRGB(
        season.hemiGround.r,
        season.hemiGround.g,
        season.hemiGround.b,
        THREE.SRGBColorSpace,
      );
      hemiLight.intensity = season.hemiIntensity;

      fillLight.color.setRGB(
        season.fillColor.r,
        season.fillColor.g,
        season.fillColor.b,
        THREE.SRGBColorSpace,
      );
      fillLight.intensity = season.fillIntensity;

      // Update 3D world modules
      skyAndClouds.update(elapsed, season);
      architecture.update(elapsed, delta, season);
      landscape.update(elapsed, delta, season);

      // Smoothly interpolate camera presets
      if (cameraTransitionRef.current.active) {
        _goalCamPos.set(...cameraTransitionRef.current.pos);
        _goalTarget.set(...cameraTransitionRef.current.target);
        const lambda = 4.2;
        camera.position.x = THREE.MathUtils.damp(
          camera.position.x,
          _goalCamPos.x,
          lambda,
          delta,
        );
        camera.position.y = THREE.MathUtils.damp(
          camera.position.y,
          _goalCamPos.y,
          lambda,
          delta,
        );
        camera.position.z = THREE.MathUtils.damp(
          camera.position.z,
          _goalCamPos.z,
          lambda,
          delta,
        );
        controls.target.x = THREE.MathUtils.damp(
          controls.target.x,
          _goalTarget.x,
          lambda,
          delta,
        );
        controls.target.y = THREE.MathUtils.damp(
          controls.target.y,
          _goalTarget.y,
          lambda,
          delta,
        );
        controls.target.z = THREE.MathUtils.damp(
          controls.target.z,
          _goalTarget.z,
          lambda,
          delta,
        );

        if (
          camera.position.distanceTo(_goalCamPos) < 0.08 &&
          controls.target.distanceTo(_goalTarget) < 0.08
        ) {
          cameraTransitionRef.current.active = false;
        }
      } else if (autoRotateRef.current) {
        // Gentle orbital turntable around target without fighting software WebGL
        const offset = camera.position.clone().sub(controls.target);
        const angle = delta * 0.14;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const nx = offset.x * cosA - offset.z * sinA;
        const nz = offset.x * sinA + offset.z * cosA;
        offset.x = nx;
        offset.z = nz;
        camera.position.copy(controls.target).add(offset);
      }

      controls.update();
      renderer.render(scene, camera);

      // Throttle React HUD updates (<= 6Hz or on season transition)
      if (
        season.primarySeason !== lastReportedSeason ||
        elapsed - lastHudSyncTime > 0.18
      ) {
        lastReportedSeason = season.primarySeason;
        lastHudSyncTime = elapsed;
        document.body.dataset.season = season.primarySeason;
        onSeasonChangeRef.current(season.primarySeason, cycleProgress);
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    // Draw initial frame and start loop
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      controls.removeEventListener('start', onControlsStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      skyAndClouds.dispose();
      architecture.dispose();
      landscape.dispose();
      textures.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (webglError) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#181C22] p-8 text-center text-[#F5EFE4]">
        <div className="max-w-md space-y-3 border border-[#D4AF6A]/30 bg-[#1F242C] p-6 rounded-xl">
          <h2 className="font-editorial text-xl font-semibold">仙山楼阁三维展陈</h2>
          <p className="text-sm text-[#C9C1B2]">{webglError}</p>
        </div>
      </div>
    );
  }

  return <div ref={mountRef} className="absolute inset-0 h-full w-full" />;
}
