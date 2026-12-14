"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { fetchDecompressedGlb } from "./glbFetch";
import { acquireInitSlot, getSharedLoader, getSharedRoomTemplate } from "./sharedThree";
import {
  createGeoSafeSimFx,
  createScannerSimFx,
  createSmartBinSimFx,
  createSpectroSimFx,
  type SimFxHandle,
} from "./designSimFx";

type ViewPreset = "iso" | "front" | "top" | "side";

const VIEW_DIRECTIONS: Record<ViewPreset, [number, number, number]> = {
  iso: [1.1, 0.7, -1.4],
  front: [0, 0.08, -1],
  top: [0.001, 1, -0.06],
  side: [1, 0.08, 0],
};

type Props = {
  src: string;
  label: string;
  filename: string;
  title: string;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onReady: (loadedSrc: string) => void;
  onError: (failedSrc: string) => void;
};

type EngineHandle = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  container: HTMLDivElement;
  loadModel: (nextSrc: string, nextLabel: string) => void;
  syncFullscreen: () => void;
  dispose: () => void;
};

function partName(object: THREE.Object3D) {
  if (object.userData.label) return String(object.userData.label);
  const name = object.name.replace(/_/g, " ");
  if (/Sharp IR/i.test(name)) return "Infrared sensor";
  if (/LeadScrew Nut/i.test(name)) return "Lead screw nut";
  if (/LeadScrew/i.test(name)) return "Lead screw";
  if (/Motor/i.test(name)) return "Stepper motor";
  if (/LM8UU/i.test(name)) return "Linear bearing";
  if (/Ardi UNO/i.test(name)) return "Arduino Uno";
  if (/A4988/i.test(name)) return "Stepper driver";
  if (/Platine/i.test(name)) return "Prototype board";
  if (/^cat\b/i.test(name)) return "Sample object";
  return name.replace(/\s+v\d+$/i, "") || "Component";
}

function disposeObjectTree(root: THREE.Object3D) {
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh) && !(object instanceof THREE.LineSegments)) return;
    object.geometry.dispose();
    (Array.isArray(object.material) ? object.material : [object.material]).forEach(material => material.dispose());
  });
}

function createInfiniteCadGrid(baseSpan: number, initialOpacity: number): THREE.Mesh {
  const unit = Math.max(baseSpan / 28, 0.002);
  const planeSize = baseSpan * 36;
  const geom = new THREE.PlaneGeometry(planeSize, planeSize);
  geom.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uStep: { value: unit },
      uFadeStart: { value: baseSpan * 1.8 },
      uFadeEnd: { value: baseSpan * 12.0 },
      uOpacity: { value: initialOpacity },
      uMinorColor: { value: new THREE.Color(0x2d4c4d) },
      uMajorColor: { value: new THREE.Color(0x4a7f70) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      varying vec3 vWorld;
      void main() {
        vLocal = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uStep;
      uniform float uFadeStart;
      uniform float uFadeEnd;
      uniform float uOpacity;
      uniform vec3 uMinorColor;
      uniform vec3 uMajorColor;
      varying vec3 vLocal;
      varying vec3 vWorld;

      float gridFactor(vec2 coord, float scale) {
        vec2 p = coord / scale;
        vec2 grid = abs(fract(p - 0.5) - 0.5) / max(fwidth(p), vec2(1e-4));
        float line = min(grid.x, grid.y);
        return 1.0 - min(line, 1.0);
      }

      void main() {
        float minor = gridFactor(vLocal.xz, uStep);
        float major = gridFactor(vLocal.xz, uStep * 5.0);

        float dist = length(vLocal.xz);
        float radialFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, dist);
        vec3 viewDir = normalize(cameraPosition - vWorld);
        float angleFade = smoothstep(0.02, 0.24, abs(viewDir.y));
        float fade = radialFade * angleFade;

        vec3 color = mix(uMinorColor, uMajorColor, major);
        float alpha = max(minor * 0.44, major * 0.78) * uOpacity * fade;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}

export default function DesignModel({ src, label, filename, title, fullscreen, onToggleFullscreen, onReady, onError }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const engineRef = useRef<EngineHandle | null>(null);
  const resetView = useRef<(() => void) | null>(null);
  const setCameraPreset = useRef<((preset: ViewPreset) => void) | null>(null);
  const toggleAssembly = useRef<(() => void) | null>(null);
  const toggleSimulate = useRef<(() => void) | null>(null);
  const toggleWireframe = useRef<(() => void) | null>(null);
  const fullscreenRef = useRef(fullscreen);
  const pendingRunRef = useRef(false);
  const latestTargetRef = useRef({ src, label });
  const callbacksRef = useRef({ onReady, onError });

  const [exploded, setExploded] = useState(false);
  const [canExplode, setCanExplode] = useState(false);
  const [canSimulate, setCanSimulate] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [activeView, setActiveView] = useState<ViewPreset | "">("iso");
  const [status, setStatus] = useState("Loading the assembly…");
  const [failed, setFailed] = useState(false);
  const [selectedPart, setSelectedPart] = useState("");
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    callbacksRef.current = { onReady, onError };
  }, [onReady, onError]);

  useEffect(() => {
    fullscreenRef.current = fullscreen;
    const frame = requestAnimationFrame(() => {
      engineRef.current?.syncFullscreen();
      if (fullscreen && pendingRunRef.current) {
        pendingRunRef.current = false;
        toggleSimulate.current?.();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [fullscreen]);

  const handleRunClick = useCallback(() => {
    if (!fullscreen && !simulating) {
      pendingRunRef.current = true;
      onToggleFullscreen();
      return;
    }
    toggleSimulate.current?.();
  }, [fullscreen, onToggleFullscreen, simulating]);

  const downloadModel = useCallback(async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const data = await fetchDecompressedGlb(src);
      const url = URL.createObjectURL(new Blob([data], { type: "model/gltf-binary" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setDownloading(false);
    }
  }, [downloading, filename, src]);

  // Persistent direct-swapchain WebGLRenderer: created once per viewer, reused across v2 <-> v1 switches.
  useEffect(() => {
    const container = host.current;
    if (!container) return;

    const mountController = new AbortController();
    let disposed = false;
    let renderer: THREE.WebGLRenderer | undefined;
    let environment: THREE.Texture | undefined;
    let controls: OrbitControls | undefined;
    let scene: THREE.Scene | undefined;
    let resizeObserver: ResizeObserver | undefined;
    let viewportObserver: IntersectionObserver | undefined;

    let modelController: AbortController | null = null;
    let currentRoot: THREE.Object3D | null = null;
    let currentGrid: THREE.Mesh | null = null;
    let currentSimFx: SimFxHandle | null = null;
    let simFramingMeshes: { mesh: THREE.Mesh; corners: THREE.Vector3[] }[] = [];
    let camTween: {
      start: number;
      duration: number;
      fromPos: THREE.Vector3;
      toPos: THREE.Vector3;
      fromTarget: THREE.Vector3;
      toTarget: THREE.Vector3;
      endMin: number;
      endMax: number;
    } | null = null;

    let animation = 0;
    let simFrame = 0;
    let dampFrame = 0;
    let hoverFrame = 0;
    let renderFrame = 0;

    let inViewport = true;
    let isInteracting = false;
    let programmaticMove = false;
    let isWireframe = false;
    let isSimulating = false;
    let simElapsed = 0;
    let simLast = 0;
    let amount = 0;
    let expanded = false;
    let currentPreset: ViewPreset = "iso";
    let fitted = false;
    let activeSrc = "";

    const highlightedMaterials = new Map<THREE.Material, THREE.Material>();
    const modelMaterials = new Set<THREE.MeshStandardMaterial>();
    let parts: { object: THREE.Object3D; position: THREE.Vector3; offset: THREE.Vector3 }[] = [];
    let componentObjects = new Set<THREE.Object3D>();
    let pickables: { group: THREE.Object3D; box: THREE.Box3; meshes: THREE.Mesh[] }[] = [];
    let framingMeshes: { mesh: THREE.Mesh; corners: THREE.Vector3[] }[] = [];
    let applyKinematics: ((sec: number) => void) | null = null;
    let resetKinematics: (() => void) | null = null;
    let selected: THREE.Object3D | null = null;
    const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();

    const startEngine = async () => {
      // Overlap first GLB download while waiting for our staggered 1-frame GPU init slot.
      void fetchDecompressedGlb(latestTargetRef.current.src).catch(() => {});
      await acquireInitSlot(mountController.signal);
      if (disposed) return;

      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.2;
      renderer.domElement.tabIndex = 0;
      container.appendChild(renderer.domElement);

      scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      environment = pmrem.fromScene(getSharedRoomTemplate(), 0.04).texture;
      pmrem.dispose();
      scene.environment = environment;
      scene.environmentIntensity = 0.7;
      scene.add(new THREE.HemisphereLight(0xe6f0eb, 0x344741, 1));
      const key = new THREE.DirectionalLight(0xedf6f0, 3.4); key.position.set(-1, 2, 1); scene.add(key);
      const rim = new THREE.DirectionalLight(0xa9d3c9, 2.2); rim.position.set(1, 1, -1); scene.add(rim);

      const camera = new THREE.PerspectiveCamera(38, 1, 0.001, 80);
      const canvas = renderer.domElement;
      controls = new OrbitControls(camera, canvas);
      // Demand-driven inertial damping: buttery-smooth CAD orbit & screen-space pan at native display Hz, 0% CPU when settled.
      controls.enableDamping = true;
      controls.dampingFactor = 0.16;
      controls.rotateSpeed = 0.88;
      controls.panSpeed = 1.0;
      controls.zoomSpeed = 0.95;
      controls.screenSpacePanning = true;
      controls.enableZoom = fullscreenRef.current;
      controls.enablePan = true;
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN,
      };
      controls.listenToKeyEvents(canvas);

      const isActiveView = () => !document.hidden && (inViewport || fullscreenRef.current || isInteracting);

      const drawNow = () => {
        if (disposed || !renderer || !scene) return;
        renderer.render(scene, camera);
      };

      const render = () => {
        if (disposed || renderFrame || dampFrame || simFrame || !isActiveView()) return;
        renderFrame = requestAnimationFrame(() => {
          renderFrame = 0;
          if (!disposed && isActiveView()) drawNow();
        });
      };

      // Self-terminating dt-normalized damping state: identical feel at 60/120/144/165Hz, 0% CPU once settled.
      let dampingActive = false;
      let dampLast = 0;
      const lastCamPos = new THREE.Vector3();
      const lastTargetPos = new THREE.Vector3();
      const stepControlsDamping = (dt = 0.016) => {
        if (!controls) return false;
        controls.dampingFactor = 1 - Math.exp(-dt * 14);
        programmaticMove = true;
        controls.update();
        programmaticMove = false;
        const moved =
          camera.position.distanceToSquared(lastCamPos) > 1e-11 ||
          controls.target.distanceToSquared(lastTargetPos) > 1e-11;
        lastCamPos.copy(camera.position);
        lastTargetPos.copy(controls.target);
        dampingActive = isInteracting || moved;
        return dampingActive;
      };

      const startDampingLoop = () => {
        if (disposed || !controls) return;
        dampingActive = true;
        lastCamPos.copy(camera.position);
        lastTargetPos.copy(controls.target);
        if (dampFrame || isSimulating) return;
        dampLast = 0;
        const stepDamp = (now: number) => {
          dampFrame = 0;
          if (disposed || !controls || isSimulating || !isActiveView()) return;
          const dt = dampLast ? Math.min((now - dampLast) / 1000, 0.05) : 0.016;
          dampLast = now;
          const keepGoing = stepControlsDamping(dt);
          drawNow();
          if (keepGoing) {
            dampFrame = requestAnimationFrame(stepDamp);
          } else {
            dampLast = 0;
          }
        };
        dampFrame = requestAnimationFrame(stepDamp);
      };

      controls.addEventListener("start", () => {
        inViewport = true;
        isInteracting = true;
        cancelAnimationFrame(animation);
        setActiveView("");
        startDampingLoop();
      });
      controls.addEventListener("end", () => {
        isInteracting = false;
        startDampingLoop();
      });
      controls.addEventListener("change", () => {
        if (!programmaticMove) {
          inViewport = true;
          setActiveView("");
          if (!dampFrame) startDampingLoop();
        }
      });

      viewportObserver = new IntersectionObserver(([entry]) => {
        inViewport = entry.isIntersecting || fullscreenRef.current;
        if (inViewport) render();
      });
      viewportObserver.observe(container);
      document.addEventListener("visibilitychange", render, { signal: mountController.signal });

      const updatePickBounds = () => {
        if (!currentRoot) return;
        currentRoot.updateMatrixWorld(true);
        for (const item of pickables) item.box.setFromObject(item.group);
      };

      const applyWireframe = (next: boolean) => {
        isWireframe = next;
        modelMaterials.forEach(mat => { mat.wireframe = next; });
        highlightedMaterials.forEach(mat => {
          if (mat instanceof THREE.MeshStandardMaterial) mat.wireframe = next;
        });
        setWireframe(next);
        render();
      };

      const highlight = (object: THREE.Object3D | null) => {
        if (object === selected) return;
        for (const [mesh, material] of originals) mesh.material = material;
        originals.clear();
        selected = object;
        object?.traverse(child => {
          if (!(child instanceof THREE.Mesh)) return;
          originals.set(child, child.material);
          const tint = (material: THREE.Material) => {
            if (!highlightedMaterials.has(material)) {
              const clone = material.clone();
              if (clone instanceof THREE.MeshStandardMaterial) {
                clone.color.set("#3aaf7a");
                clone.emissive.set("#3fd28f");
                clone.emissiveIntensity = 0.4;
                clone.metalness = Math.min(clone.metalness, 0.15);
                clone.roughness = 0.45;
                clone.wireframe = isWireframe;
              }
              highlightedMaterials.set(material, clone);
            }
            return highlightedMaterials.get(material)!;
          };
          child.material = Array.isArray(child.material) ? child.material.map(tint) : tint(child.material);
        });
        setSelectedPart(object ? partName(object) : "");
        render();
      };

      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      const candidateMeshes: THREE.Mesh[] = [];
      let lastPickX = -1e9, lastPickY = -1e9;
      let cachedCanvasRect: DOMRect | null = null;

      const pick = (x: number, y: number, force = false) => {
        if (!currentRoot || (!force && (isInteracting || dampFrame || Math.hypot(x - lastPickX, y - lastPickY) < 2))) return;
        lastPickX = x; lastPickY = y;
        const bounds = cachedCanvasRect ?? canvas.getBoundingClientRect();
        cachedCanvasRect = bounds;
        if (!bounds.width || !bounds.height) return;
        pointer.set(((x - bounds.left) / bounds.width) * 2 - 1, -((y - bounds.top) / bounds.height) * 2 + 1);
        raycaster.setFromCamera(pointer, camera);
        candidateMeshes.length = 0;
        for (const item of pickables) {
          if (raycaster.ray.intersectsBox(item.box)) {
            for (const mesh of item.meshes) candidateMeshes.push(mesh);
          }
        }
        let object: THREE.Object3D | null = candidateMeshes.length
          ? raycaster.intersectObjects(candidateMeshes, false)[0]?.object ?? null
          : null;
        if (componentObjects.size) while (object && !componentObjects.has(object)) object = object.parent;
        highlight(object);
      };

      const activePointers = new Set<number>();
      let down: { x: number; y: number; id: number } | null = null;
      const eventOptions = { signal: mountController.signal };
      window.addEventListener("scroll", () => { cachedCanvasRect = null; }, { ...eventOptions, passive: true });
      window.addEventListener("blur", () => {
        isInteracting = false;
        activePointers.clear();
        down = null;
      }, eventOptions);
      canvas.addEventListener("contextmenu", event => { event.preventDefault(); }, eventOptions);
      canvas.addEventListener("mousedown", event => {
        if (event.button === 1) event.preventDefault();
      }, eventOptions);
      canvas.addEventListener("pointerenter", () => { cachedCanvasRect = canvas.getBoundingClientRect(); }, eventOptions);
      canvas.addEventListener("pointerdown", event => {
        inViewport = true;
        camTween = null;
        cancelAnimationFrame(hoverFrame);
        activePointers.add(event.pointerId);
        down = activePointers.size === 1 && event.button === 0 ? { x: event.clientX, y: event.clientY, id: event.pointerId } : null;
        highlight(null);
        canvas.focus({ preventScroll: true });
      }, eventOptions);
      canvas.addEventListener("pointermove", event => {
        if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 6) down = null;
        if (event.pointerType !== "mouse" || event.buttons || activePointers.size || isInteracting) return;
        cancelAnimationFrame(hoverFrame);
        hoverFrame = requestAnimationFrame(() => pick(event.clientX, event.clientY));
      }, eventOptions);
      canvas.addEventListener("pointerup", event => {
        if (down?.id === event.pointerId && Math.hypot(event.clientX - down.x, event.clientY - down.y) <= 6) {
          cachedCanvasRect = canvas.getBoundingClientRect();
          pick(event.clientX, event.clientY, true);
        }
        activePointers.delete(event.pointerId);
        down = null;
      }, eventOptions);
      canvas.addEventListener("pointercancel", event => {
        activePointers.delete(event.pointerId);
        isInteracting = false;
        down = null;
      }, eventOptions);
      canvas.addEventListener("lostpointercapture", event => {
        activePointers.delete(event.pointerId);
        if (activePointers.size === 0) isInteracting = false;
      }, eventOptions);
      canvas.addEventListener("pointerleave", event => {
        cancelAnimationFrame(hoverFrame);
        lastPickX = -1e9; lastPickY = -1e9;
        cachedCanvasRect = null;
        if (event.pointerType === "mouse") highlight(null);
      }, eventOptions);
      canvas.addEventListener("keydown", event => {
        inViewport = true;
        if (event.key === "Escape") highlight(null);
      }, eventOptions);
      canvas.addEventListener("wheel", () => {
        if (!controls?.enableZoom) return;
        inViewport = true;
        highlight(null);
        startDampingLoop();
      }, { ...eventOptions, passive: true });

      const direction = new THREE.Vector3();
      const right = new THREE.Vector3();
      const up = new THREE.Vector3();
      const boundsBox = new THREE.Box3();
      const scratchSize = new THREE.Vector3();
      const scratchCorner = new THREE.Vector3();
      const scratchShift = new THREE.Vector3();
      const projected = new THREE.Vector3();
      const projection = new THREE.Matrix4();
      const viewProj = new THREE.Matrix4();

      const computeFit = (isExpanded: boolean, preset: ViewPreset = currentPreset, includeSimFraming = isSimulating) => {
        if (!currentRoot) return { center: new THREE.Vector3(), position: new THREE.Vector3(0, 0, 1), minDistance: 0.1, maxDistance: 10 };
        direction.set(...VIEW_DIRECTIONS[preset]).normalize();
        right.crossVectors(camera.up, direction).normalize();
        up.crossVectors(direction, right).normalize();
        currentRoot.updateMatrixWorld(true);
        boundsBox.setFromObject(currentRoot);
        const extraFraming = includeSimFraming && currentSimFx?.framingGroup ? simFramingMeshes : [];
        if (includeSimFraming && currentSimFx?.framingGroup) {
          currentSimFx.framingGroup.updateMatrixWorld(true);
          boundsBox.union(new THREE.Box3().setFromObject(currentSimFx.framingGroup));
        }
        const center = boundsBox.getCenter(new THREE.Vector3());
        boundsBox.getSize(scratchSize);
        const length = Math.max(scratchSize.x, scratchSize.y, scratchSize.z);
        const tangent = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        let distance = 0;
        for (let i = 0; i < 8; i++) {
          scratchCorner.set(i & 1 ? boundsBox.max.x : boundsBox.min.x, i & 2 ? boundsBox.max.y : boundsBox.min.y, i & 4 ? boundsBox.max.z : boundsBox.min.z).sub(center);
          distance = Math.max(distance, Math.abs(scratchCorner.dot(right)) / (tangent * camera.aspect) + scratchCorner.dot(direction), Math.abs(scratchCorner.dot(up)) / tangent + scratchCorner.dot(direction));
        }
        distance *= isExpanded ? (fullscreenRef.current ? 1.06 : 1.15) : (fullscreenRef.current ? 0.96 : 1.08);
        const savedPos = camera.position.clone();
        const savedQuat = camera.quaternion.clone();
        camera.position.copy(center).addScaledVector(direction, distance);
        camera.lookAt(center);
        const allFraming = extraFraming.length ? [...framingMeshes, ...extraFraming] : framingMeshes;
        for (let iteration = 0; iteration < 4; iteration++) {
          camera.updateMatrixWorld(true);
          viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
          let left = Infinity, rightEdge = -Infinity, bottom = Infinity, top = -Infinity;
          for (const { mesh, corners } of allFraming) {
            projection.multiplyMatrices(viewProj, mesh.matrixWorld);
            for (const corner of corners) {
              projected.copy(corner).applyMatrix4(projection);
              left = Math.min(left, projected.x); rightEdge = Math.max(rightEdge, projected.x);
              bottom = Math.min(bottom, projected.y); top = Math.max(top, projected.y);
            }
          }
          scratchShift.copy(right).multiplyScalar(((left + rightEdge) / 2) * distance * tangent * camera.aspect)
            .addScaledVector(up, ((bottom + top) / 2) * distance * tangent);
          center.add(scratchShift);
          camera.position.add(scratchShift);
        }
        const position = camera.position.clone();
        camera.position.copy(savedPos);
        camera.quaternion.copy(savedQuat);
        return { center, position, minDistance: length * 0.3, maxDistance: length * 7 };
      };

      const snapControlsTo = (position: THREE.Vector3, target: THREE.Vector3) => {
        if (!controls) return;
        cancelAnimationFrame(dampFrame);
        dampFrame = 0;
        dampLast = 0;
        dampingActive = false;
        const prevDamp = controls.enableDamping;
        controls.enableDamping = false;
        programmaticMove = true;
        // Flush any lingering _panOffset / _sphericalDelta before snapping so residual velocity never shifts target.
        controls.update();
        camera.position.copy(position);
        controls.target.copy(target);
        controls.update();
        programmaticMove = false;
        controls.enableDamping = prevDamp;
      };

      const fit = (immediate = false, preset: ViewPreset = currentPreset) => {
        if (!controls || !currentRoot) return;
        currentPreset = preset;
        setActiveView(preset);
        const next = computeFit(expanded, preset);
        controls.minDistance = next.minDistance;
        controls.maxDistance = next.maxDistance;
        snapControlsTo(next.position, next.center);
        updatePickBounds();
        if (immediate) drawNow();
        else render();
      };

      const stopSimulation = (restoreRest = true, refitOnStop = false) => {
        if (!isSimulating) return;
        isSimulating = false;
        camTween = null;
        cancelAnimationFrame(simFrame);
        simFrame = 0;
        simLast = 0;
        setSimulating(false);
        const hadExtraFraming = Boolean(currentSimFx?.framingGroup);
        currentSimFx?.setActive(false);
        if (restoreRest && resetKinematics) {
          resetKinematics();
          updatePickBounds();
          if (refitOnStop && hadExtraFraming) {
            animateCameraTo(currentPreset);
          } else {
            render();
          }
        }
        if (dampingActive) startDampingLoop();
      };

      const startSimulation = () => {
        if (!applyKinematics || isSimulating) return;
        highlight(null);
        cancelAnimationFrame(animation);
        cancelAnimationFrame(dampFrame);
        dampFrame = 0;
        if (expanded || amount > 0) {
          expanded = false;
          amount = 0;
          setExploded(false);
          for (const part of parts) part.object.position.copy(part.position);
          fit(false, currentPreset);
        }
        isSimulating = true;
        simElapsed = 0;
        simLast = performance.now();
        setSimulating(true);
        currentSimFx?.setActive(true);
        applyKinematics(0);
        if (currentSimFx?.framingGroup && controls) {
          const endFit = computeFit(false, currentPreset, true);
          const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
          if (reduced) {
            controls.minDistance = endFit.minDistance;
            controls.maxDistance = endFit.maxDistance;
            snapControlsTo(endFit.position, endFit.center);
          } else {
            controls.minDistance = Math.min(controls.minDistance, endFit.minDistance);
            controls.maxDistance = Math.max(controls.maxDistance, endFit.maxDistance);
            camTween = {
              start: simLast,
              duration: 380,
              fromPos: camera.position.clone(),
              toPos: endFit.position,
              fromTarget: controls.target.clone(),
              toTarget: endFit.center,
              endMin: endFit.minDistance,
              endMax: endFit.maxDistance,
            };
          }
        }
        const tweenPos = new THREE.Vector3();
        const tweenTarget = new THREE.Vector3();
        const stepSim = (now: number) => {
          if (disposed || !isSimulating) return;
          const dt = Math.min((now - simLast) / 1000, 0.05);
          simLast = now;
          if (isActiveView()) {
            simElapsed += dt;
            if (camTween && controls) {
              const t = Math.min((now - camTween.start) / camTween.duration, 1);
              const ease = (1 - Math.cos(t * Math.PI)) / 2;
              tweenPos.lerpVectors(camTween.fromPos, camTween.toPos, ease);
              tweenTarget.lerpVectors(camTween.fromTarget, camTween.toTarget, ease);
              snapControlsTo(tweenPos, tweenTarget);
              if (t >= 1) {
                controls.minDistance = camTween.endMin;
                controls.maxDistance = camTween.endMax;
                camTween = null;
              }
            } else if (dampingActive) {
              stepControlsDamping(dt);
            }
            applyKinematics?.(simElapsed);
            drawNow();
          }
          simFrame = requestAnimationFrame(stepSim);
        };
        simFrame = requestAnimationFrame(stepSim);
      };

      const animateCameraTo = (preset: ViewPreset) => {
        if (!controls || !currentRoot) return;
        highlight(null);
        dampingActive = false;
        cancelAnimationFrame(animation);
        cancelAnimationFrame(dampFrame);
        dampFrame = 0;
        currentPreset = preset;
        setActiveView(preset);
        const endFit = computeFit(expanded, preset);
        const startPos = camera.position.clone();
        const startTarget = controls.target.clone();
        controls.minDistance = Math.min(controls.minDistance, endFit.minDistance);
        controls.maxDistance = Math.max(controls.maxDistance, endFit.maxDistance);
        const start = performance.now();
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
        const tick = (now: number) => {
          if (disposed || !controls) return;
          const t = reduced ? 1 : Math.min((now - start) / 340, 1);
          const ease = (1 - Math.cos(t * Math.PI)) / 2;
          snapControlsTo(
             new THREE.Vector3().lerpVectors(startPos, endFit.position, ease),
            new THREE.Vector3().lerpVectors(startTarget, endFit.center, ease),
          );
          drawNow();
          if (t < 1) {
            animation = requestAnimationFrame(tick);
          } else {
            controls.minDistance = endFit.minDistance;
            controls.maxDistance = endFit.maxDistance;
            updatePickBounds();
          }
        };
        animation = requestAnimationFrame(tick);
      };

      resetView.current = () => {
        stopSimulation(true);
        highlight(null);
        cancelAnimationFrame(animation);
        fit(true, "iso");
      };
      setCameraPreset.current = (preset: ViewPreset) => animateCameraTo(preset);
      toggleWireframe.current = () => applyWireframe(!isWireframe);
      toggleSimulate.current = () => {
        if (isSimulating) stopSimulation(true, true);
        else startSimulation();
      };
      toggleAssembly.current = () => {
        if (!controls || !currentRoot) return;
        dampingActive = false;
        stopSimulation(true);
        highlight(null);
        cancelAnimationFrame(animation);
        cancelAnimationFrame(dampFrame);
        dampFrame = 0;
        expanded = !expanded;
        setExploded(expanded);
        const from = amount, to = expanded ? 1 : 0;
        for (const part of parts) part.object.position.copy(part.position).addScaledVector(part.offset, to);
        const endFit = computeFit(expanded, currentPreset);
        for (const part of parts) part.object.position.copy(part.position).addScaledVector(part.offset, from);
        const startPos = camera.position.clone();
        const startTarget = controls.target.clone();
        controls.minDistance = Math.min(controls.minDistance, endFit.minDistance);
        controls.maxDistance = Math.max(controls.maxDistance, endFit.maxDistance);
        const start = performance.now();
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
        const curPos = new THREE.Vector3();
        const curTarget = new THREE.Vector3();
        const tick = (now: number) => {
          if (disposed || !controls) return;
          const t = reduced ? 1 : Math.min((now - start) / 560, 1);
          const ease = (1 - Math.cos(t * Math.PI)) / 2;
          amount = from + (to - from) * ease;
          for (const part of parts) part.object.position.copy(part.position).addScaledVector(part.offset, amount);
          curPos.lerpVectors(startPos, endFit.position, ease);
          curTarget.lerpVectors(startTarget, endFit.center, ease);
          snapControlsTo(curPos, curTarget);
          drawNow();
          if (t < 1) {
            animation = requestAnimationFrame(tick);
          } else {
            controls.minDistance = endFit.minDistance;
            controls.maxDistance = endFit.maxDistance;
            updatePickBounds();
          }
        };
        animation = requestAnimationFrame(tick);
      };

      let previousWidth = 0, previousHeight = 0;
      let previousFullscreen = fullscreenRef.current;
      const resize = (forceFit = false) => {
        if (!renderer) return;
        const width = container.clientWidth, height = container.clientHeight;
        const fsChanged = previousFullscreen !== fullscreenRef.current;
        if (!width || !height) return;
        if (!forceFit && !fsChanged && (isInteracting || (width === previousWidth && height === previousHeight))) return;
        previousWidth = width; previousHeight = height;
        previousFullscreen = fullscreenRef.current;
        if (fullscreenRef.current) inViewport = true;
        cachedCanvasRect = null;
        if (controls) controls.enableZoom = fullscreenRef.current;
        if (currentGrid && currentGrid.material instanceof THREE.ShaderMaterial) {
          currentGrid.material.uniforms.uOpacity.value = fullscreenRef.current ? 0.72 : 0.58;
        }
        if (!fullscreenRef.current && isWireframe) applyWireframe(false);
        if (!fullscreenRef.current && isSimulating) stopSimulation(true, false);
        const previousAspect = camera.aspect;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        if (!currentRoot) return;
        if (!fitted || forceFit || fsChanged) {
          fit(!fitted || forceFit, fsChanged && !fullscreenRef.current ? "iso" : currentPreset);
          if (!fitted) {
            fitted = true;
            setStatus("");
            callbacksRef.current.onReady(activeSrc);
          }
        } else if (controls) {
          const offset = camera.position.clone().sub(controls.target);
          offset.multiplyScalar(Math.min(previousAspect, 1) / Math.min(camera.aspect, 1));
          snapControlsTo(controls.target.clone().add(offset), controls.target);
          render();
        }
      };

      const clearLoadedModel = () => {
        dampingActive = false;
        stopSimulation(false);
        cancelAnimationFrame(animation);
        cancelAnimationFrame(dampFrame);
        dampFrame = 0;
        highlight(null);
        highlightedMaterials.forEach(mat => mat.dispose());
        highlightedMaterials.clear();
        modelMaterials.clear();
        if (currentRoot && scene) {
          scene.remove(currentRoot);
          disposeObjectTree(currentRoot);
          currentRoot = null;
        }
        if (currentGrid && scene) {
          scene.remove(currentGrid);
          disposeObjectTree(currentGrid);
          currentGrid = null;
        }
        if (currentSimFx && scene) {
          scene.remove(currentSimFx.group);
          currentSimFx.dispose();
          currentSimFx = null;
        }
        simFramingMeshes = [];
        camTween = null;
        parts = [];
        componentObjects = new Set();
        pickables = [];
        framingMeshes = [];
        applyKinematics = null;
        resetKinematics = null;
        amount = 0;
        expanded = false;
        isWireframe = false;
        simElapsed = 0;
        currentPreset = "iso";
        fitted = false;
        setExploded(false);
        setWireframe(false);
        setSimulating(false);
        setCanExplode(false);
        setCanSimulate(false);
      };

      const loadModel = async (nextSrc: string, nextLabel: string) => {
        modelController?.abort();
        const ctrl = new AbortController();
        modelController = ctrl;
        activeSrc = nextSrc;
        canvas.setAttribute("aria-label", `${nextLabel}. Drag to rotate, arrow keys to pan, and scroll or pinch to zoom.`);
        setFailed(false);
        if (!currentRoot) setStatus("Loading the assembly…");

        try {
          const data = await fetchDecompressedGlb(nextSrc, ctrl.signal);
          if (disposed || ctrl.signal.aborted) return;
          const gltf = await getSharedLoader().parseAsync(data, "");
          if (disposed || ctrl.signal.aborted || !scene) {
            disposeObjectTree(gltf.scene);
            return;
          }

          clearLoadedModel();
          currentRoot = gltf.scene;
          scene.add(currentRoot);

          currentRoot.updateMatrixWorld(true);
          const baseBox = new THREE.Box3().setFromObject(currentRoot);
          const baseSize = baseBox.getSize(new THREE.Vector3());
          const baseCenter = baseBox.getCenter(new THREE.Vector3());
          const baseSpan = Math.max(baseSize.x, baseSize.z, baseSize.y * 0.7);
          const grid = createInfiniteCadGrid(baseSpan, fullscreenRef.current ? 0.72 : 0.58);
          const customGround =
            typeof currentRoot.userData.groundY === "number"
              ? currentRoot.userData.groundY
              : typeof currentRoot.children[0]?.userData?.groundY === "number"
                ? (currentRoot.children[0].userData.groundY as number)
                : null;
          const groundY = customGround !== null ? baseBox.min.y + customGround : baseBox.min.y - 0.0004;
          grid.position.set(baseCenter.x, groundY, baseCenter.z);
          scene.add(grid);
          currentGrid = grid;

          const labeledObjects = new Map<string, THREE.Object3D[]>();
          currentRoot.traverse(object => {
            if (object.userData.component !== undefined || Array.isArray(object.userData.explode)) {
              componentObjects.add(object);
              const lbl = partName(object);
              const list = labeledObjects.get(lbl) ?? [];
              list.push(object);
              labeledObjects.set(lbl, list);
            }
            if (Array.isArray(object.userData.explode)) {
              parts.push({
                object,
                position: object.position.clone(),
                offset: new THREE.Vector3(...(object.userData.explode as [number, number, number])),
              });
            }
            if (object instanceof THREE.Mesh) {
              for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
                if (mat instanceof THREE.MeshStandardMaterial) modelMaterials.add(mat);
              }
              object.geometry.computeBoundingBox();
              const box = object.geometry.boundingBox;
              if (box) {
                framingMeshes.push({
                  mesh: object,
                  corners: Array.from({ length: 8 }, (_, i) => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)),
                });
              }
            }
          });

          const pickRoots = componentObjects.size ? [...componentObjects] : [currentRoot];
          for (const group of pickRoots) {
            const meshes: THREE.Mesh[] = [];
            group.traverse(child => {
              if (child instanceof THREE.Mesh) meshes.push(child);
            });
            if (meshes.length) pickables.push({ group, box: new THREE.Box3(), meshes });
          }
          setCanExplode(parts.length > 0);

          type KinSpin = { object: THREE.Object3D; basePos: THREE.Vector3; baseQuat: THREE.Quaternion; pivotLocal: THREE.Vector3; axisLocal: THREE.Vector3 };
          type KinSlide = { object: THREE.Object3D; basePos: THREE.Vector3; axisLocal: THREE.Vector3; sideLocal: THREE.Vector3; rightLocal: THREE.Vector3; invScale: number };

          const makeSpin = (object: THREE.Object3D, pivotWorld: THREE.Vector3, axisWorld = new THREE.Vector3(0, 1, 0)): KinSpin | null => {
            const parent = object.parent;
            if (!parent) return null;
            parent.updateMatrixWorld(true);
            const inv = parent.matrixWorld.clone().invert();
            return {
              object,
              basePos: object.position.clone(),
              baseQuat: object.quaternion.clone(),
              pivotLocal: pivotWorld.clone().applyMatrix4(inv),
              axisLocal: axisWorld.clone().transformDirection(inv).normalize(),
            };
          };

          const makeSlide = (object: THREE.Object3D): KinSlide | null => {
            const parent = object.parent;
            if (!parent) return null;
            parent.updateMatrixWorld(true);
            const inv = parent.matrixWorld.clone().invert();
            const worldScale = new THREE.Vector3();
            parent.getWorldScale(worldScale);
            return {
              object,
              basePos: object.position.clone(),
              axisLocal: new THREE.Vector3(0, 1, 0).transformDirection(inv).normalize(),
              sideLocal: new THREE.Vector3(0, 0, 1).transformDirection(inv).normalize(),
              rightLocal: new THREE.Vector3(1, 0, 0).transformDirection(inv).normalize(),
              invScale: 1 / (worldScale.y || 1),
            };
          };

          const worldCenterOf = (object: THREE.Object3D) => new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
          const findAll = (...names: string[]) => names.flatMap(n => labeledObjects.get(n) ?? []);
          const spinQ = new THREE.Quaternion();
          const applySpin = (s: KinSpin, angle: number) => {
            spinQ.setFromAxisAngle(s.axisLocal, angle);
            s.object.quaternion.copy(spinQ).multiply(s.baseQuat);
            s.object.position.copy(s.basePos).sub(s.pivotLocal).applyQuaternion(spinQ).add(s.pivotLocal);
          };

          const attachSimFx = (fx: SimFxHandle) => {
            currentSimFx = fx;
            scene?.add(fx.group);
            if (fx.framingGroup) {
              fx.framingGroup.updateMatrixWorld(true);
              fx.framingGroup.traverse(obj => {
                if (!(obj instanceof THREE.Mesh)) return;
                obj.geometry.computeBoundingBox();
                const b = obj.geometry.boundingBox;
                if (!b) return;
                simFramingMeshes.push({
                  mesh: obj,
                  corners: Array.from({ length: 8 }, (_, i) => new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z)),
                });
              });
            }
          };

          const platter = labeledObjects.get("Turntable platter")?.[0];
          const screw = labeledObjects.get("T8 lead screw")?.[0];
          if (platter && screw) {
            const platterPivot = worldCenterOf(platter);
            const screwPivot = worldCenterOf(screw);
            const isV2 = labeledObjects.has("Z-axis carriage");
            const sampleObj = findAll("Sample object")[0];
            const sensorObj = findAll("VL53L1X ToF sensor", "Infrared distance sensor")[0] ?? findAll("Z-axis carriage", "Carriage")[0];
            const consoleObj = findAll("Console bezel", "Controller PCB (ESP32 + TMC2208)", "Arduino Uno")[0];
            const platterSpins = [platter, ...findAll("Sample object")].map(o => makeSpin(o, platterPivot)).filter((x): x is KinSpin => Boolean(x));
            const screwSpins = [screw, ...findAll("Flexible shaft coupler", "Coupling")].map(o => makeSpin(o, screwPivot)).filter((x): x is KinSpin => Boolean(x));
            const carriageSlides = findAll(
              "Z-axis carriage",
              "VL53L1X ToF sensor",
              "Carriage",
              "Infrared distance sensor",
              "Lead screw brass nut",
              "Linear bearing (left)",
              "Linear bearing (right)",
              "Linear bearing",
            ).map(makeSlide).filter((x): x is KinSlide => Boolean(x));

            const scannerFx = sensorObj
              ? createScannerSimFx({ platter, sensor: sensorObj, consoleObj, sampleObj, baseBox, platterPivot })
              : null;
            if (scannerFx) attachSimFx(scannerFx);

            const zMin = isV2 ? -0.046 : 0;
            const zMax = isV2 ? 0.068 : 0.082;
            const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : (1 - Math.cos(t * Math.PI)) / 2);
            const cycleSec = 7.6;
            applyKinematics = (sec: number) => {
              const turntableAngle = sec * 1.85;
              const p = (sec % cycleSec) / cycleSec;
              const scanning = p < 0.72;
              const complete = p >= 0.72 && p < 0.88;
              const scanProgress = scanning ? p / 0.72 : complete ? 1 : 0;
              const zFrac = scanning ? p / 0.72 : complete ? 1 : 1 - smooth((p - 0.88) / 0.12);
              const zMeters = zMin + (zMax - zMin) * zFrac;
              const screwAngle = (zMeters / 0.008) * Math.PI * 2;
              for (const s of platterSpins) applySpin(s, turntableAngle);
              for (const s of screwSpins) applySpin(s, screwAngle);
              for (const sl of carriageSlides) {
                sl.object.position.copy(sl.basePos).addScaledVector(sl.axisLocal, zMeters * sl.invScale);
              }
              scannerFx?.update(sec, {
                turntableAngle,
                scanProgress,
                scanning: scanning ? 1 : 0,
                complete: complete ? 1 : 0,
              });
            };
            resetKinematics = () => {
              for (const s of [...platterSpins, ...screwSpins]) {
                s.object.position.copy(s.basePos);
                s.object.quaternion.copy(s.baseQuat);
              }
              for (const sl of carriageSlides) sl.object.position.copy(sl.basePos);
            };
          } else if (labeledObjects.has("Sample cap") && labeledObjects.has("Sample cuvette")) {
            const cap = makeSlide(labeledObjects.get("Sample cap")![0]);
            const cuvetteObj = labeledObjects.get("Sample cuvette")![0];
            const cuvette = makeSlide(cuvetteObj);
            if (cap && cuvette) {
              const spectroFx = createSpectroSimFx({ cuvette: cuvetteObj, baseBox });
              attachSimFx(spectroFx);
              const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : (1 - Math.cos(t * Math.PI)) / 2);
              applyKinematics = (sec: number) => {
                const p = (sec % 5.4) / 5.4;
                const capLift = p < 0.18 ? smooth(p / 0.18) : p < 0.74 ? 1 : 1 - smooth((p - 0.74) / 0.14);
                const capSlide = p < 0.12 ? 0 : p < 0.24 ? smooth((p - 0.12) / 0.12) : p < 0.68 ? 1 : p < 0.78 ? 1 - smooth((p - 0.68) / 0.1) : 0;
                const cuvLift = p < 0.22 ? 0 : p < 0.42 ? smooth((p - 0.22) / 0.2) : p < 0.50 ? 1 : p < 0.68 ? 1 - smooth((p - 0.50) / 0.18) : 0;
                cap.object.position.copy(cap.basePos)
                  .addScaledVector(cap.axisLocal, capLift * 0.028 * cap.invScale)
                  .addScaledVector(cap.sideLocal, capSlide * 0.022 * cap.invScale);
                cuvette.object.position.copy(cuvette.basePos)
                  .addScaledVector(cuvette.axisLocal, cuvLift * 0.036 * cuvette.invScale);
                spectroFx.update(sec, { cycleP: p, cuvLift });
              };
              resetKinematics = () => {
                cap.object.position.copy(cap.basePos);
                cuvette.object.position.copy(cuvette.basePos);
              };
            }
          } else if (
            labeledObjects.has("Motorized top lid") &&
            labeledObjects.has("Left sealer arm (heater)") &&
            labeledObjects.has("Right sealer arm (anvil)")
          ) {
            const lidObj = labeledObjects.get("Motorized top lid")![0];
            const lidBox = new THREE.Box3().setFromObject(lidObj);
            const lidCenter = lidBox.getCenter(new THREE.Vector3());
            // Rear external hinge pin sits 11 mm above clevis bottom and 8 mm forward of clevis rear face.
            const lidPivot = new THREE.Vector3(lidCenter.x, lidBox.min.y + 0.011, lidBox.max.z - 0.008);
            const hingeAxis = new THREE.Vector3(1, 0, 0);
            const lidSpins = [lidObj, ...findAll("Fill-level VL53L1X ToF sensor")]
              .map(o => makeSpin(o, lidPivot, hingeAxis))
              .filter((x): x is KinSpin => Boolean(x));
            const armLObj = labeledObjects.get("Left sealer arm (heater)")![0];
            const armRObj = labeledObjects.get("Right sealer arm (anvil)")![0];
            const armL = makeSlide(armLObj);
            const armR = makeSlide(armRObj);
            if (lidSpins.length && armL && armR) {
              const binFx = createSmartBinSimFx({
                armL: armLObj,
                armR: armRObj,
                bezel: findAll('1.3" OLED & proximity ToF')[0],
                baseBox,
              });
              attachSimFx(binFx);
              const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : (1 - Math.cos(t * Math.PI)) / 2);
              const maxLidAngle = 1.08;
              const armStroke = 0.211;
              applyKinematics = (sec: number) => {
                const p = (sec % 7.2) / 7.2;
                const lidOpen = p < 0.08 ? 0 : p < 0.22 ? smooth((p - 0.08) / 0.14) : p < 0.80 ? 1 : p < 0.94 ? 1 - smooth((p - 0.80) / 0.14) : 0;
                const sealClose = p < 0.22 ? 0 : p < 0.38 ? smooth((p - 0.22) / 0.16) : p < 0.54 ? 1 : p < 0.70 ? 1 - smooth((p - 0.54) / 0.16) : 0;
                for (const s of lidSpins) applySpin(s, lidOpen * maxLidAngle);
                armL.object.position.copy(armL.basePos).addScaledVector(armL.rightLocal, sealClose * armStroke * armL.invScale);
                armR.object.position.copy(armR.basePos).addScaledVector(armR.rightLocal, -sealClose * armStroke * armR.invScale);
                binFx.update(sec, { sealClose, cycleP: p });
              };
              resetKinematics = () => {
                for (const s of lidSpins) {
                  s.object.position.copy(s.basePos);
                  s.object.quaternion.copy(s.baseQuat);
                }
                armL.object.position.copy(armL.basePos);
                armR.object.position.copy(armR.basePos);
              };
            }
          } else if (
            labeledObjects.has("Weatherproof control enclosure") &&
            labeledObjects.has("Hinged enclosure door")
          ) {
            const boxObj = labeledObjects.get("Weatherproof control enclosure")![0];
            const doorObj = labeledObjects.get("Hinged enclosure door")![0];
            const boxBounds = new THREE.Box3().setFromObject(boxObj);
            const boxCenter = boxBounds.getCenter(new THREE.Vector3());
            // Vertical hinge pin sits at the -X, -Z front corner of the enclosure body.
            const doorPivot = new THREE.Vector3(boxBounds.min.x + 0.009, boxCenter.y, boxBounds.min.z + 0.0425);
            const doorSpin = makeSpin(doorObj, doorPivot, new THREE.Vector3(0, 1, 0));
            if (doorSpin) {
              const geoFx = createGeoSafeSimFx({
                tiltmeter: findAll("Subsurface borehole tiltmeter")[0],
                piezometer: findAll("OMEGA PX409 borehole piezometer")[0],
                rpi: findAll("Raspberry Pi 4 telemetry MCU")[0],
                solar: findAll("Dual 220W solar array")[0],
                controller: findAll("MPPT solar charge controller")[0],
                enclosure: boxObj,
                baseBox,
                groundY,
              });
              attachSimFx(geoFx);
              const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : (1 - Math.cos(t * Math.PI)) / 2);
              const closeAngle = -1.944;
              applyKinematics = (sec: number) => {
                const p = (sec % 6.8) / 6.8;
                // Keep enclosure open during telemetry burst so Pi 4 & charge controller stay visible, then cycle door
                const closed = p < 0.64 ? 0 : p < 0.76 ? smooth((p - 0.64) / 0.12) : p < 0.86 ? 1 : p < 0.98 ? 1 - smooth((p - 0.86) / 0.12) : 0;
                applySpin(doorSpin, closed * closeAngle);
                geoFx.update(sec, { cycleP: p });
              };
              resetKinematics = () => {
                doorSpin.object.position.copy(doorSpin.basePos);
                doorSpin.object.quaternion.copy(doorSpin.baseQuat);
              };
            }
          }
          setCanSimulate(Boolean(applyKinematics));
          resize(true);
        } catch (error) {
          if (!disposed && !ctrl.signal.aborted) {
            setFailed(true);
            setStatus(error instanceof Error ? error.message : "The 3D viewer could not start.");
            callbacksRef.current.onError(nextSrc);
          }
        }
      };

      resizeObserver = new ResizeObserver(() => resize());
      resizeObserver.observe(container);
      resize();

      engineRef.current = {
        renderer,
        scene,
        camera,
        controls,
        container,
        loadModel: (s, l) => { void loadModel(s, l); },
        syncFullscreen: () => resize(true),
        dispose: () => clearLoadedModel(),
      };

      void loadModel(latestTargetRef.current.src, latestTargetRef.current.label);
    };

    void startEngine();

    return () => {
      disposed = true;
      mountController.abort();
      modelController?.abort();
      cancelAnimationFrame(animation);
      cancelAnimationFrame(simFrame);
      cancelAnimationFrame(dampFrame);
      cancelAnimationFrame(hoverFrame);
      cancelAnimationFrame(renderFrame);
      resizeObserver?.disconnect();
      viewportObserver?.disconnect();
      controls?.dispose();
      engineRef.current?.dispose();
      engineRef.current = null;
      environment?.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
      renderer?.domElement.remove();
      resetView.current = null;
      setCameraPreset.current = null;
      toggleAssembly.current = null;
      toggleSimulate.current = null;
      toggleWireframe.current = null;
    };
    // Engine stays alive for the lifetime of this viewer card; src swaps run via the lightweight effect below.
  }, []);

  // Swap models inside the existing warm WebGL context when carousel switches v2 <-> v1.
  const firstRunRef = useRef(true);
  useEffect(() => {
    latestTargetRef.current = { src, label };
    if (firstRunRef.current) {
      firstRunRef.current = false;
      return;
    }
    engineRef.current?.loadModel(src, label);
  }, [src, label]);

  return <>
    <div ref={host} className="design-model-canvas" />
    {status && <p className="design-model-status" role={failed ? "alert" : "status"}>{status}</p>}
    {!status && <>
      <div className="design-model-controls">
        {canExplode && <button onClick={() => toggleAssembly.current?.()} aria-pressed={exploded}>{exploded ? "Assemble" : "Explode"}</button>}
        {canSimulate && <button type="button" onClick={handleRunClick} aria-pressed={simulating} className={simulating ? "is-active" : undefined}>{simulating ? "Stop" : "Run"}</button>}
        {fullscreen && <button type="button" onClick={() => toggleWireframe.current?.()} aria-pressed={wireframe} className={wireframe ? "is-active" : undefined}>Wire</button>}
        <button onClick={() => resetView.current?.()}>Reset view ↺</button>
        <button type="button" className="design-model-download" onClick={downloadModel} disabled={downloading} title="Download GLB" aria-label="Download 3D model as GLB">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5" /></svg>
        </button>
        <button type="button" className="design-model-download design-model-fullscreen" onClick={onToggleFullscreen} aria-pressed={fullscreen} title={fullscreen ? "Exit fullscreen" : "Fullscreen"} aria-label={fullscreen ? `Exit ${title} fullscreen` : `Inspect ${title} fullscreen`}>
          {fullscreen
            ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            : <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>}
        </button>
      </div>
      {fullscreen && <div className="design-cad-views" role="group" aria-label="CAD camera views">
        {(["iso", "front", "top", "side"] as const).map(view => (
          <button key={view} type="button" className={activeView === view ? "is-active" : undefined} onClick={() => setCameraPreset.current?.(view)} aria-pressed={activeView === view}>{view}</button>
        ))}
      </div>}
      {selectedPart && <span className="design-model-part" role="status">{selectedPart}</span>}
    </>}
  </>;
}
