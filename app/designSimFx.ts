import * as THREE from "three";

export type SimFxHandle = {
  group: THREE.Group;
  /** Optional extra framing corners (in world space) so Run mode smoothly includes wireless displays. */
  framingGroup?: THREE.Object3D;
  setActive: (active: boolean) => void;
  update: (sec: number, state: Record<string, number>) => void;
  dispose: () => void;
};

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function createDotTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.45, "rgba(215,255,236,0.92)");
  grad.addColorStop(1, "rgba(169,230,197,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function disposeTree(root: THREE.Object3D) {
  root.traverse(obj => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if ("map" in m && m.map instanceof THREE.Texture) m.map.dispose();
        m.dispose();
      }
    }
  });
}

// =============================================================================
// 1. 3D SCANNER LIVE SIMULATION (Specimen + ToF/IR Laser + Wireless Point Cloud)
// =============================================================================

/** Sculpted architectural fluted calibration totem profile (radius in meters for u in [0, 1]). */
function totemProfileRadius(u: number): number {
  // Stepped base pedestal -> graceful pinched waist -> shoulder dome -> finial collar
  if (u < 0.14) return 0.029 - u * 0.014;
  if (u < 0.22) return 0.027 - (u - 0.14) * 0.085;
  const body = (u - 0.22) / 0.62;
  if (u < 0.84) {
    return 0.0205 + 0.0115 * Math.sin(body * Math.PI) - 0.0025 * Math.cos(body * Math.PI * 2);
  }
  const neck = (u - 0.84) / 0.16;
  return 0.0185 * (1 - 0.45 * neck) + 0.003 * Math.sin(neck * Math.PI);
}

function totemRadius(u: number, theta: number): number {
  const fluteAmp = u > 0.16 && u < 0.84 ? 0.11 * Math.sin(((u - 0.16) / 0.68) * Math.PI) : 0;
  return totemProfileRadius(u) * (1 + fluteAmp * Math.cos(6 * theta));
}

function buildCalibrationTotem(height: number): THREE.Group {
  const group = new THREE.Group();
  const rings = 44;
  const segs = 60;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r++) {
    const u = r / rings;
    const y = u * height;
    for (let s = 0; s <= segs; s++) {
      const th = (s / segs) * Math.PI * 2;
      const rad = totemRadius(u, th);
      positions.push(Math.cos(th) * rad, y, Math.sin(th) * rad);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  // Top & bottom cap disks
  const topCap = new THREE.CircleGeometry(totemProfileRadius(1), 32);
  topCap.rotateX(-Math.PI / 2);
  topCap.translate(0, height, 0);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xd8e3df,
    roughness: 0.4,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const bodyMesh = new THREE.Mesh(geom, mat);
  const capMesh = new THREE.Mesh(topCap, mat);
  group.add(bodyMesh, capMesh);

  // Subtle geometric contour rings for CAD calibration aesthetic
  const wireMat = new THREE.LineBasicMaterial({ color: 0x629e8d, transparent: true, opacity: 0.24 });
  for (const frac of [0.22, 0.46, 0.7, 0.84]) {
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 48; s++) {
      const th = (s / 48) * Math.PI * 2;
      const rad = totemRadius(frac, th) + 0.00025;
      pts.push(new THREE.Vector3(Math.cos(th) * rad, frac * height, Math.sin(th) * rad));
    }
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
  }

  return group;
}

type SampledCloud = {
  positions: Float32Array;
  colors: Float32Array;
  count: number;
  targetMinY: number;
  targetHeight: number;
  sliceRadii: number[];
};

function sampleExistingMeshCloud(
  sampleObj: THREE.Object3D,
  platterPivot: THREE.Vector3,
  platterTopY: number,
  maxPoints = 1900,
): SampledCloud {
  sampleObj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(sampleObj);
  const targetMinY = Math.max(box.min.y, platterTopY);
  const targetHeight = Math.max(box.max.y - targetMinY, 0.04);

  const raw: { x: number; y: number; z: number; u: number; th: number; r: number }[] = [];
  const v = new THREE.Vector3();
  sampleObj.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const pos = obj.geometry.attributes.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / maxPoints));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      const dx = v.x - platterPivot.x;
      const dy = v.y - targetMinY;
      const dz = v.z - platterPivot.z;
      const u = Math.max(0, Math.min(1, dy / targetHeight));
      const r = Math.hypot(dx, dz);
      const th = Math.atan2(dz, dx);
      raw.push({ x: dx, y: dy, z: dz, u, th, r });
    }
  });

  const slices = 36;
  const sliceSums = new Float64Array(slices);
  const sliceCounts = new Uint32Array(slices);
  for (const p of raw) {
    const si = Math.min(slices - 1, Math.floor(p.u * slices));
    sliceSums[si] += p.r;
    sliceCounts[si]++;
  }
  const sliceRadii = Array.from({ length: slices }, (_, i) => (sliceCounts[i] ? sliceSums[i] / sliceCounts[i] : 0.018));

  // Bucket into horizontal rings and sort azimuthally so the point cloud builds slice-by-slice bottom-up!
  raw.sort((a, b) => {
    const sa = Math.floor(a.u * slices);
    const sb = Math.floor(b.u * slices);
    return sa !== sb ? sa - sb : a.th - b.th;
  });

  const count = Math.min(raw.length, maxPoints);
  const stride = raw.length / Math.max(count, 1);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const p = raw[Math.min(raw.length - 1, Math.floor(i * stride))];
    positions[i * 3] = p.x;
    positions[i * 3 + 1] = p.y - targetHeight * 0.5;
    positions[i * 3 + 2] = p.z;
    colors[i * 3] = 0.66;
    colors[i * 3 + 1] = 0.9;
    colors[i * 3 + 2] = 0.77;
  }

  return { positions, colors, count, targetMinY, targetHeight, sliceRadii };
}

function sampleTotemCloud(targetMinY: number, targetHeight: number): SampledCloud {
  const rings = 40;
  const perRing = 48;
  const count = rings * perRing;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sliceRadii: number[] = [];

  let idx = 0;
  for (let r = 0; r < rings; r++) {
    const u = (r + 0.5) / rings;
    const y = (u - 0.5) * targetHeight;
    sliceRadii.push(totemProfileRadius(u));
    for (let s = 0; s < perRing; s++) {
      const th = (s / perRing) * Math.PI * 2 + (r % 2) * (Math.PI / perRing);
      const rad = totemRadius(u, th);
      positions[idx * 3] = Math.cos(th) * rad;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = Math.sin(th) * rad;
      colors[idx * 3] = 0.66;
      colors[idx * 3 + 1] = 0.9;
      colors[idx * 3 + 2] = 0.77;
      idx++;
    }
  }
  return { positions, colors, count, targetMinY, targetHeight, sliceRadii };
}

export function createScannerSimFx(params: {
  platter: THREE.Object3D;
  sensor: THREE.Object3D;
  consoleObj?: THREE.Object3D;
  sampleObj?: THREE.Object3D;
  baseBox: THREE.Box3;
  platterPivot: THREE.Vector3;
}): SimFxHandle {
  const { platter, sensor, consoleObj, sampleObj, baseBox, platterPivot } = params;
  const group = new THREE.Group();
  group.name = "ScannerSimFX";
  group.visible = false;

  const baseSize = baseBox.getSize(new THREE.Vector3());
  const baseCenter = baseBox.getCenter(new THREE.Vector3());
  const baseSpan = Math.max(baseSize.x, baseSize.z, baseSize.y * 0.7);
  const platterBox = new THREE.Box3().setFromObject(platter);
  const platterTopY = platterBox.max.y;

  // 1. Specimen on turntable (synthetic calibration totem for v2; existing cat mesh for v1)
  const isSynthetic = !sampleObj;
  const synthHeight = 0.098;
  let syntheticSpecimen: THREE.Group | null = null;
  let cloudData: SampledCloud;

  if (isSynthetic) {
    syntheticSpecimen = buildCalibrationTotem(synthHeight);
    syntheticSpecimen.position.set(platterPivot.x, platterTopY + 0.0003, platterPivot.z);
    group.add(syntheticSpecimen);
    cloudData = sampleTotemCloud(platterTopY + 0.0003, synthHeight);
  } else {
    cloudData = sampleExistingMeshCloud(sampleObj, platterPivot, platterTopY);
  }

  // 2. Active ToF / IR laser scan beam + bright surface hit spot
  const beamCoreGeom = new THREE.CylinderGeometry(0.00065, 0.00065, 1, 8, 1, true);
  beamCoreGeom.rotateX(Math.PI / 2);
  beamCoreGeom.translate(0, 0, 0.5);
  const beamCoreMat = new THREE.MeshBasicMaterial({
    color: 0xcfffe5,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beamCore = new THREE.Mesh(beamCoreGeom, beamCoreMat);

  const beamHaloGeom = new THREE.CylinderGeometry(0.0022, 0.0022, 1, 8, 1, true);
  beamHaloGeom.rotateX(Math.PI / 2);
  beamHaloGeom.translate(0, 0, 0.5);
  const beamHaloMat = new THREE.MeshBasicMaterial({
    color: 0x56d9a8,
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const beamHalo = new THREE.Mesh(beamHaloGeom, beamHaloMat);

  const beamGroup = new THREE.Group();
  beamGroup.add(beamCore, beamHalo);
  group.add(beamGroup);

  const hitSpot = new THREE.Mesh(
    new THREE.SphereGeometry(0.0022, 12, 12),
    new THREE.MeshBasicMaterial({
      color: 0xeffff6,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const hitHalo = new THREE.Mesh(
    new THREE.SphereGeometry(0.0052, 12, 12),
    new THREE.MeshBasicMaterial({
      color: 0x62e8b6,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  hitSpot.add(hitHalo);
  group.add(hitSpot);

  // 3. Sleek wireless benchtop engineering monitor beside the scanner
  const monW = baseSpan * 0.62;
  const monH = baseSpan * 0.72;
  const monitor = new THREE.Group();
  // Position cleanly to screen-right of the scanner in the default iso view [1.1, 0.7, -1.4]
  // Camera right vector is roughly (-0.786, 0, -0.618).
  const camRight = new THREE.Vector3(-0.786, 0, -0.618).normalize();
  const camFwd = new THREE.Vector3(1.1, 0, -1.4).normalize();
  const monOrigin = new THREE.Vector3(
    baseCenter.x + camRight.x * (baseSpan * 0.78) - camFwd.x * (baseSpan * 0.06),
    baseBox.min.y,
    baseCenter.z + camRight.z * (baseSpan * 0.78) - camFwd.z * (baseSpan * 0.06),
  );
  monitor.position.copy(monOrigin);
  // Face the default iso camera with a clean benchtop ergonomics yaw
  monitor.rotation.y = Math.atan2(camFwd.x, camFwd.z);

  const standHeight = monH * 0.14;
  const screenCenterY = standHeight + monH * 0.5;
  const screenTilt = -0.14;

  // Minimal anodized aluminum foot & upright neck resting flush on floor grid
  const standMat = new THREE.MeshStandardMaterial({ color: 0x8ea0a6, metalness: 0.65, roughness: 0.32 });
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.56, 0.004, monW * 0.36), standMat);
  basePlate.position.set(0, 0.002, 0);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.12, standHeight + monH * 0.18, 0.008), standMat);
  neck.position.set(0, (standHeight + monH * 0.18) / 2, -0.012);
  monitor.add(basePlate, neck);

  // Tilted screen assembly
  const screenPivot = new THREE.Group();
  screenPivot.position.set(0, screenCenterY, 0);
  screenPivot.rotation.x = screenTilt;
  monitor.add(screenPivot);

  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x223036, metalness: 0.35, roughness: 0.38 });
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(monW + 0.01, monH + 0.01, 0.008), bezelMat);
  chassis.position.set(0, 0, -0.005);
  screenPivot.add(chassis);

  // Crisp hairline corner border around display
  const edgePts = [
    new THREE.Vector3(-monW / 2 - 0.005, -monH / 2 - 0.005, 0.0005),
    new THREE.Vector3(monW / 2 + 0.005, -monH / 2 - 0.005, 0.0005),
    new THREE.Vector3(monW / 2 + 0.005, monH / 2 + 0.005, 0.0005),
    new THREE.Vector3(-monW / 2 - 0.005, monH / 2 + 0.005, 0.0005),
    new THREE.Vector3(-monW / 2 - 0.005, -monH / 2 - 0.005, 0.0005),
  ];
  screenPivot.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(edgePts),
      new THREE.LineBasicMaterial({ color: 0x5c9684, transparent: true, opacity: 0.72 }),
    ),
  );

  // Live Canvas HUD behind the 3D point cloud
  const hudCanvas = document.createElement("canvas");
  hudCanvas.width = 512;
  hudCanvas.height = 592;
  const hudCtx = hudCanvas.getContext("2d")!;
  const hudTex = new THREE.CanvasTexture(hudCanvas);
  hudTex.colorSpace = THREE.SRGBColorSpace;
  const screenPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(monW, monH),
    new THREE.MeshBasicMaterial({ map: hudTex, side: THREE.FrontSide }),
  );
  screenPlane.position.set(0, 0, 0.0002);
  screenPivot.add(screenPlane);

  const drawHud = (ptsShown: number, totalPts: number, zMm: number, progress: number, complete: boolean) => {
    const w = hudCanvas.width;
    const h = hudCanvas.height;
    hudCtx.fillStyle = "#081115";
    hudCtx.fillRect(0, 0, w, h);

    // Subtle precision telemetry grid
    hudCtx.strokeStyle = "rgba(110, 175, 152, 0.12)";
    hudCtx.lineWidth = 1;
    for (let x = 32; x < w; x += 32) {
      hudCtx.beginPath(); hudCtx.moveTo(x, 62); hudCtx.lineTo(x, h - 76); hudCtx.stroke();
    }
    for (let y = 64; y < h - 76; y += 32) {
      hudCtx.beginPath(); hudCtx.moveTo(22, y); hudCtx.lineTo(w - 22, y); hudCtx.stroke();
    }
    // Center hairline axes
    hudCtx.strokeStyle = "rgba(169, 230, 197, 0.2)";
    hudCtx.beginPath(); hudCtx.moveTo(w / 2, 74); hudCtx.lineTo(w / 2, h - 88); hudCtx.stroke();
    hudCtx.beginPath(); hudCtx.moveTo(32, (h - 16) / 2); hudCtx.lineTo(w - 32, (h - 16) / 2); hudCtx.stroke();

    // Header divider & wireless status
    hudCtx.strokeStyle = "rgba(169, 230, 197, 0.26)";
    hudCtx.beginPath(); hudCtx.moveTo(22, 56); hudCtx.lineTo(w - 22, 56); hudCtx.stroke();
    hudCtx.fillStyle = "#a9e6c5";
    hudCtx.font = "600 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    hudCtx.textAlign = "left";
    hudCtx.fillText("LIVE POINT CLOUD", 24, 38);

    // Wireless RX dot + label
    hudCtx.fillStyle = complete ? "#6ee7b7" : "#a9e6c5";
    hudCtx.beginPath();
    hudCtx.arc(w - 118, 32, 5, 0, Math.PI * 2);
    hudCtx.fill();
    hudCtx.textAlign = "right";
    hudCtx.fillStyle = "#92c9b4";
    hudCtx.font = "500 16px ui-monospace, SFMono-Regular, Menlo, monospace";
    hudCtx.fillText(complete ? "SYNCED" : "BLE RX", w - 24, 38);

    // Footer telemetry readout + progress bar
    hudCtx.strokeStyle = "rgba(169, 230, 197, 0.24)";
    hudCtx.beginPath(); hudCtx.moveTo(22, h - 72); hudCtx.lineTo(w - 22, h - 72); hudCtx.stroke();
    hudCtx.textAlign = "left";
    hudCtx.fillStyle = "#8ab3a5";
    hudCtx.font = "500 15px ui-monospace, SFMono-Regular, Menlo, monospace";
    hudCtx.fillText(`PTS ${String(ptsShown).padStart(4, "0")}/${totalPts}`, 24, h - 42);
    hudCtx.textAlign = "center";
    hudCtx.fillText(`Z ${zMm.toFixed(1)} mm`, w * 0.54, h - 42);
    hudCtx.textAlign = "right";
    hudCtx.fillStyle = "#a9e6c5";
    hudCtx.fillText(`${Math.round(progress * 100)}%`, w - 24, h - 42);

    // Progress bar track
    const barX = 24, barY = h - 24, barW = w - 48, barH = 6;
    hudCtx.fillStyle = "rgba(169, 230, 197, 0.14)";
    hudCtx.fillRect(barX, barY, barW, barH);
    hudCtx.fillStyle = "#a9e6c5";
    hudCtx.fillRect(barX, barY, barW * Math.max(0, Math.min(1, progress)), barH);

    hudTex.needsUpdate = true;
  };
  drawHud(0, cloudData.count, 0, 0, false);

  // 4. Real 3D Point Cloud mounted in front of the wireless display viewport!
  const cloudHolder = new THREE.Group();
  cloudHolder.position.set(0, monH * 0.045, monW * 0.25);
  const cloudScale = (monH * 0.48) / cloudData.targetHeight;
  cloudHolder.scale.setScalar(cloudScale);
  screenPivot.add(cloudHolder);

  // Faint circular calibration turntable ring beneath the holographic point cloud
  const baseRingPts: THREE.Vector3[] = [];
  const ringR = Math.max(...cloudData.sliceRadii, 0.024) * 1.25;
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    baseRingPts.push(new THREE.Vector3(Math.cos(a) * ringR, -cloudData.targetHeight * 0.52, Math.sin(a) * ringR));
  }
  cloudHolder.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(baseRingPts),
      new THREE.LineBasicMaterial({ color: 0x569683, transparent: true, opacity: 0.45 }),
    ),
  );

  // Active scan-plane ring sweeping vertically up the point cloud
  const scanRingPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    scanRingPts.push(new THREE.Vector3(Math.cos(a) * ringR * 1.05, 0, Math.sin(a) * ringR * 1.05));
  }
  const scanRing = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(scanRingPts),
    new THREE.LineBasicMaterial({ color: 0xb9ffdc, transparent: true, opacity: 0.72 }),
  );
  cloudHolder.add(scanRing);

  const cloudGeom = new THREE.BufferGeometry();
  cloudGeom.setAttribute("position", new THREE.BufferAttribute(cloudData.positions, 3));
  cloudGeom.setAttribute("color", new THREE.BufferAttribute(cloudData.colors, 3));
  cloudGeom.setDrawRange(0, 0);

  const dotTex = createDotTexture();
  const cloudMat = new THREE.PointsMaterial({
    size: Math.max(baseSpan * 0.022, 0.0055),
    map: dotTex,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    alphaTest: 0.04,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const cloudPoints = new THREE.Points(cloudGeom, cloudMat);
  cloudHolder.add(cloudPoints);

  group.add(monitor);

  // 5. Wireless RF Telemetry Bridge (curved dashed link + 3 flying data pulses + antenna wave arcs)
  const txOrigin = consoleObj
    ? new THREE.Box3().setFromObject(consoleObj).getCenter(new THREE.Vector3()).add(new THREE.Vector3(0, 0.018, 0))
    : new THREE.Vector3(baseCenter.x, baseBox.min.y + baseSize.y * 0.25, baseCenter.z);
  monitor.updateMatrixWorld(true);
  const rxTarget = new THREE.Vector3(-monW * 0.38, screenCenterY + monH * 0.32, 0.008).applyMatrix4(monitor.matrixWorld);
  const midCtrl = txOrigin.clone().lerp(rxTarget, 0.5).add(new THREE.Vector3(0, baseSpan * 0.22, 0));
  const rfCurve = new THREE.QuadraticBezierCurve3(txOrigin, midCtrl, rxTarget);
  const rfLineGeom = new THREE.BufferGeometry().setFromPoints(rfCurve.getPoints(32));
  const rfLineMat = new THREE.LineDashedMaterial({
    color: 0x76cca9,
    dashSize: baseSpan * 0.025,
    gapSize: baseSpan * 0.022,
    transparent: true,
    opacity: 0.42,
  });
  const rfLine = new THREE.Line(rfLineGeom, rfLineMat);
  rfLine.computeLineDistances();
  group.add(rfLine);

  const pulseMeshes: THREE.Mesh[] = [];
  const pulseGeom = new THREE.SphereGeometry(baseSpan * 0.011, 10, 10);
  for (let i = 0; i < 3; i++) {
    const pm = new THREE.Mesh(
      pulseGeom,
      new THREE.MeshBasicMaterial({
        color: 0xc2ffe0,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(pm);
    pulseMeshes.push(pm);
  }

  // Concentric RF wave arcs above TX origin
  const rfArcs: THREE.Line[] = [];
  const txDir = rxTarget.clone().sub(txOrigin).normalize();
  const arcBaseQ = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(txDir.x, 0, txDir.z).normalize());
  for (let i = 0; i < 3; i++) {
    const r = baseSpan * (0.045 + i * 0.028);
    const pts: THREE.Vector3[] = [];
    for (let k = -10; k <= 10; k++) {
      const a = (k / 10) * 0.65;
      pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
    }
    const arc = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xa9e6c5, transparent: true, opacity: 0.6 }),
    );
    arc.position.copy(txOrigin);
    arc.quaternion.copy(arcBaseQ);
    group.add(arc);
    rfArcs.push(arc);
  }

  const sensorBox = new THREE.Box3();
  const sensorCenter = new THREE.Vector3();
  const targetPoint = new THREE.Vector3();
  let lastHudStamp = -1;
  let lastHighlightEnd = 0;

  return {
    group,
    framingGroup: monitor,
    setActive: (active: boolean) => {
      group.visible = active;
      if (!active) {
        cloudGeom.setDrawRange(0, 0);
        lastHudStamp = -1;
      }
    },
    update: (sec: number, state: Record<string, number>) => {
      const turntableAngle = state.turntableAngle ?? 0;
      const scanProgress = state.scanProgress ?? 0;
      const scanning = (state.scanning ?? 1) > 0.5;
      const complete = (state.complete ?? 0) > 0.5;

      if (syntheticSpecimen) {
        syntheticSpecimen.rotation.y = turntableAngle;
      }

      // Compute active ToF/IR beam from moving sensor straight to spinning specimen surface
      sensor.updateMatrixWorld(true);
      sensorBox.setFromObject(sensor);
      sensorBox.getCenter(sensorCenter);
      const beamY = sensorCenter.y;
      const u = (beamY - cloudData.targetMinY) / cloudData.targetHeight;
      const onTarget = scanning && u >= -0.02 && u <= 1.02;

      if (onTarget) {
        const clampedU = Math.max(0, Math.min(1, u));
        const dx = platterPivot.x - sensorCenter.x;
        const dz = platterPivot.z - sensorCenter.z;
        const distCenter = Math.hypot(dx, dz);
        const dirX = dx / (distCenter || 1);
        const dirZ = dz / (distCenter || 1);
        const hitAngle = Math.atan2(-dirZ, -dirX) - turntableAngle;
        const rad = isSynthetic
          ? totemRadius(clampedU, hitAngle)
          : cloudData.sliceRadii[Math.min(cloudData.sliceRadii.length - 1, Math.floor(clampedU * cloudData.sliceRadii.length))];
        const beamLen = Math.max(0.01, distCenter - rad);

        targetPoint.set(sensorCenter.x + dirX * beamLen, beamY, sensorCenter.z + dirZ * beamLen);
        beamGroup.visible = true;
        beamGroup.position.copy(sensorCenter);
        beamGroup.lookAt(targetPoint);
        beamGroup.scale.set(1, 1, beamLen);

        hitSpot.visible = true;
        hitSpot.position.copy(targetPoint);
        const pulse = 0.88 + 0.22 * Math.sin(sec * 24);
        hitHalo.scale.setScalar(pulse);
      } else {
        beamGroup.visible = false;
        hitSpot.visible = false;
      }

      // Update live 3D point cloud draw range + highlight active scanning ring
      const shownCount = Math.min(cloudData.count, Math.floor(scanProgress * cloudData.count));
      cloudGeom.setDrawRange(0, shownCount);
      cloudPoints.rotation.y = turntableAngle * 0.55;

      const ringHighlight = 56;
      const colorAttr = cloudGeom.attributes.color as THREE.BufferAttribute;
      if (shownCount !== lastHighlightEnd) {
        const prevStart = Math.max(0, lastHighlightEnd - ringHighlight);
        for (let i = prevStart; i < Math.min(cloudData.count, lastHighlightEnd); i++) {
          colorAttr.setXYZ(i, 0.58, 0.88, 0.74);
        }
        const curStart = Math.max(0, shownCount - ringHighlight);
        for (let i = curStart; i < shownCount; i++) {
          colorAttr.setXYZ(i, 0.92, 1.0, 0.96);
        }
        colorAttr.needsUpdate = true;
        lastHighlightEnd = shownCount;
      }

      scanRing.visible = scanning && scanProgress > 0.01 && scanProgress < 0.99;
      scanRing.position.y = (scanProgress - 0.5) * cloudData.targetHeight;

      // Animate wireless RF packets & wave arcs
      rfLineMat.opacity = scanning ? 0.45 : 0.22;
      for (let i = 0; i < pulseMeshes.length; i++) {
        const t = (sec * 0.85 + i / pulseMeshes.length) % 1;
        pulseMeshes[i].visible = scanning;
        pulseMeshes[i].position.copy(rfCurve.getPoint(t));
        const edgeFade = Math.sin(t * Math.PI);
        (pulseMeshes[i].material as THREE.MeshBasicMaterial).opacity = edgeFade * 0.9;
        pulseMeshes[i].scale.setScalar(0.75 + 0.35 * edgeFade);
      }
      for (let i = 0; i < rfArcs.length; i++) {
        const phase = (sec * 1.4 - i * 0.25) % 1;
        const p = phase < 0 ? phase + 1 : phase;
        rfArcs[i].visible = scanning;
        (rfArcs[i].material as THREE.LineBasicMaterial).opacity = Math.sin(p * Math.PI) * 0.7;
      }

      // Refresh monitor Canvas HUD cleanly at ~12 Hz
      if (Math.abs(sec - lastHudStamp) > 0.08) {
        lastHudStamp = sec;
        drawHud(shownCount, cloudData.count, scanProgress * cloudData.targetHeight * 1000, scanProgress, complete);
      }
    },
    dispose: () => disposeTree(group),
  };
}

// =============================================================================
// 2. PORTABLE SPECTROPHOTOMETER LIVE FX (Optical Beam + Live Spectrum Readout)
// =============================================================================
export function createSpectroSimFx(params: {
  cuvette: THREE.Object3D;
  baseBox: THREE.Box3;
}): SimFxHandle {
  const { cuvette, baseBox } = params;
  const group = new THREE.Group();
  group.name = "SpectroSimFX";
  group.visible = false;

  const baseSize = baseBox.getSize(new THREE.Vector3());
  const baseCenter = baseBox.getCenter(new THREE.Vector3());
  const baseSpan = Math.max(baseSize.x, baseSize.z);
  const cuvBox = new THREE.Box3().setFromObject(cuvette);
  const cuvCenter = cuvBox.getCenter(new THREE.Vector3());

  // Incident & attenuated transmitted optical beam passing horizontally through the cuvette
  const beamAxis = baseSize.x >= baseSize.z ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  const halfLen = baseSpan * 0.26;

  const makeRay = (color: number, opacity: number, radius: number) => {
    const g = new THREE.CylinderGeometry(radius, radius, halfLen, 10);
    if (beamAxis.x > 0.5) g.rotateZ(Math.PI / 2);
    else g.rotateX(Math.PI / 2);
    return new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
  };

  const incidentRay = makeRay(0xd9fff0, 0.85, 0.0022);
  incidentRay.position.copy(cuvCenter).addScaledVector(beamAxis, -halfLen * 0.52);
  const transmittedRay = makeRay(0x52c4a0, 0.42, 0.0018);
  transmittedRay.position.copy(cuvCenter).addScaledVector(beamAxis, halfLen * 0.52);
  const sampleGlow = new THREE.Mesh(
    new THREE.SphereGeometry(0.009, 12, 12),
    new THREE.MeshBasicMaterial({
      color: 0x7ef2c8,
      transparent: true,
      opacity: 0.32,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  sampleGlow.position.copy(cuvCenter);
  group.add(incidentRay, transmittedRay, sampleGlow);

  // Widescreen Spectral Analysis Platform monitor beside the instrument (Camera Feed + Real-time Absorbance Spectrum)
  const monW = baseSpan * 0.86;
  const monH = baseSpan * 0.52;
  const monitor = new THREE.Group();
  const camRight = new THREE.Vector3(-0.786, 0, -0.618).normalize();
  const camFwd = new THREE.Vector3(1.1, 0, -1.4).normalize();
  const standH = monH * 0.16;
  monitor.position.set(
    baseCenter.x + camRight.x * (baseSpan * 1.06) - camFwd.x * (baseSpan * 0.04),
    baseBox.min.y,
    baseCenter.z + camRight.z * (baseSpan * 1.06) - camFwd.z * (baseSpan * 0.04),
  );
  monitor.rotation.y = Math.atan2(camFwd.x, camFwd.z);

  const standMat = new THREE.MeshStandardMaterial({ color: 0x8ea0a6, metalness: 0.65, roughness: 0.32 });
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.42, 0.003, monW * 0.24), standMat);
  basePlate.position.set(0, 0.0015, 0);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.085, standH + monH * 0.18, 0.006), standMat);
  neck.position.set(0, (standH + monH * 0.18) / 2, -0.009);
  monitor.add(basePlate, neck);

  const screenPivot = new THREE.Group();
  screenPivot.position.set(0, standH + monH * 0.5, 0);
  screenPivot.rotation.x = -0.14;
  monitor.add(screenPivot);

  const hudCanvas = document.createElement("canvas");
  hudCanvas.width = 768;
  hudCanvas.height = 464;
  const ctx = hudCanvas.getContext("2d")!;
  const tex = new THREE.CanvasTexture(hudCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(monW, monH),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide }),
  );
  panel.position.z = 0.0004;
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(monW + 0.008, monH + 0.008, 0.006),
    new THREE.MeshStandardMaterial({ color: 0x223036, metalness: 0.35, roughness: 0.38 }),
  );
  frame.position.z = -0.0035;
  const borderPts = [
    new THREE.Vector3(-monW / 2 - 0.004, -monH / 2 - 0.004, 0.0006),
    new THREE.Vector3(monW / 2 + 0.004, -monH / 2 - 0.004, 0.0006),
    new THREE.Vector3(monW / 2 + 0.004, monH / 2 + 0.004, 0.0006),
    new THREE.Vector3(-monW / 2 - 0.004, monH / 2 + 0.004, 0.0006),
    new THREE.Vector3(-monW / 2 - 0.004, -monH / 2 - 0.004, 0.0006),
  ];
  screenPivot.add(
    frame,
    panel,
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(borderPts),
      new THREE.LineBasicMaterial({ color: 0x5c9684, transparent: true, opacity: 0.72 }),
    ),
  );
  group.add(monitor);

  // Subtle dashed telemetry link from spectrophotometer to Spectral Analysis Platform display
  const txPt = new THREE.Vector3(baseCenter.x, baseBox.max.y * 0.85, baseCenter.z);
  monitor.updateMatrixWorld(true);
  const rxPt = new THREE.Vector3(-monW * 0.45, standH + monH * 0.68, 0.005).applyMatrix4(monitor.matrixWorld);
  const midPt = txPt.clone().lerp(rxPt, 0.5).add(new THREE.Vector3(0, baseSpan * 0.16, 0));
  const rfCurve = new THREE.QuadraticBezierCurve3(txPt, midPt, rxPt);
  const rfLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(rfCurve.getPoints(24)),
    new THREE.LineDashedMaterial({ color: 0x76cca9, dashSize: 0.006, gapSize: 0.005, transparent: true, opacity: 0.42 }),
  );
  rfLine.computeLineDistances();
  group.add(rfLine);

  const rfPulses: THREE.Mesh[] = [];
  const rfPulseGeom = new THREE.SphereGeometry(0.0032, 8, 8);
  for (let i = 0; i < 3; i++) {
    const pm = new THREE.Mesh(
      rfPulseGeom,
      new THREE.MeshBasicMaterial({
        color: 0xc2ffe0,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(pm);
    rfPulses.push(pm);
  }

  // Realistic absorbance profile modeled after the Spectral Analysis Platform (350-850 nm, peak @ 600.67 nm, A = 0.2510)
  const evalAbsorbance = (wl: number, sampleStrength: number, sec: number) => {
    const base =
      0.048 * Math.exp(-Math.pow((wl - 378) / 52, 2)) -
      0.012 * Math.exp(-Math.pow((wl - 456) / 26, 2)) +
      0.244 * Math.exp(-Math.pow((wl - 596) / 56, 2)) +
      0.042 * Math.exp(-Math.pow((wl - 606) / 22, 2)) +
      0.024 * smoothstep((wl - 660) / 140);
    const jitter = 0.0035 * Math.sin(wl * 0.17 + sec * 7.5) * Math.cos(wl * 0.09 - sec * 4.2);
    return Math.max(-0.015, base * sampleStrength + jitter * (0.4 + 0.6 * sampleStrength));
  };

  const drawSpectrum = (sec: number, sampleStrength: number, measuring: boolean) => {
    const w = hudCanvas.width, h = hudCanvas.height;
    ctx.fillStyle = "#081115";
    ctx.fillRect(0, 0, w, h);

    // Top app title bar
    ctx.fillStyle = "#0d191f";
    ctx.fillRect(0, 0, w, 40);
    ctx.strokeStyle = "rgba(169,230,197,0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(0, 40); ctx.lineTo(w, 40); ctx.stroke();

    ctx.fillStyle = "#a9e6c5";
    ctx.font = "600 15px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.fillText("SPECTRAL ANALYSIS PLATFORM · CAPTURE", 16, 25);
    ctx.textAlign = "right";
    ctx.fillStyle = measuring ? "#a9e6c5" : "#80a398";
    ctx.fillText(measuring ? "● LIVE SPECTRUM" : "● LOADING CUVETTE", w - 16, 25);

    // ------------------------------------------------------------------
    // Left Column: Camera Feed (diffraction slit streak + green ROI box)
    // ------------------------------------------------------------------
    const camX = 16, camY = 56, camW = 248, camH = 294;
    ctx.fillStyle = "#04080a";
    ctx.fillRect(camX, camY, camW, camH);
    ctx.strokeStyle = "rgba(169,230,197,0.28)";
    ctx.strokeRect(camX, camY, camW, camH);

    // Camera Feed label pill
    ctx.fillStyle = "#162930";
    ctx.fillRect(camX, camY, 122, 22);
    ctx.fillStyle = "#a9e6c5";
    ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.fillText("CAMERA FEED", camX + 10, camY + 15);

    // ROI metadata top-left of sensor image
    ctx.fillStyle = "#5ae090";
    ctx.font = "500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("ROI: X=180-1120, Y=580-590", camX + 8, camY + 38);

    // Horizontal monochrome diffraction spectrum band (with subtle absorption dimming around 600 nm when sample seated!)
    const bandY = camY + 152;
    const bandX0 = camX + 20;
    const bandW = camW - 40;
    for (let i = 0; i < 64; i++) {
      const f = i / 63;
      const wl = 350 + f * 500;
      const lampEnv = Math.exp(-Math.pow((f - 0.48) / 0.27, 2));
      const absAtten = 1 - Math.min(0.62, Math.max(0, evalAbsorbance(wl, sampleStrength, sec)) * 1.85);
      const lum = Math.round(215 * lampEnv * absAtten);
      if (lum > 4) {
        const sx = bandX0 + f * bandW;
        const sw = bandW / 63 + 1;
        const grad = ctx.createLinearGradient(0, bandY - 26, 0, bandY + 26);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(0.28, `rgba(${lum},${Math.min(255, lum + 8)},${Math.min(255, lum + 4)},0.45)`);
        grad.addColorStop(0.5, `rgba(${Math.min(255, lum + 22)},${Math.min(255, lum + 28)},${Math.min(255, lum + 24)},0.92)`);
        grad.addColorStop(0.72, `rgba(${lum},${Math.min(255, lum + 8)},${Math.min(255, lum + 4)},0.45)`);
        grad.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(sx, bandY - 26, sw, 52);
      }
    }
    // Crisp green ROI integration slit box right across the diffraction streak
    ctx.strokeStyle = "#4ae88a";
    ctx.lineWidth = 1.4;
    ctx.strokeRect(bandX0 + 8, bandY - 4, bandW * 0.72, 8);

    // Camera settings mini-card below Camera Feed
    const setY = camY + camH + 12;
    ctx.fillStyle = "#0c171c";
    ctx.fillRect(camX, setY, camW, 86);
    ctx.strokeStyle = "rgba(169,230,197,0.2)";
    ctx.lineWidth = 1;
    ctx.strokeRect(camX, setY, camW, 86);
    ctx.fillStyle = "#8ab3a5";
    ctx.font = "500 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText("RES  1920×1080 · YUY2", camX + 10, setY + 24);
    ctx.fillText("FPS  5 fps  · EXP -3", camX + 10, setY + 46);
    ctx.fillStyle = "#6ee7b7";
    ctx.fillText("✓ Ref captured · Mean 114.4", camX + 10, setY + 70);

    // ------------------------------------------------------------------
    // Right Column: Live Spectrum Analysis (A = -log10(I/I0))
    // ------------------------------------------------------------------
    const px = 282, py = 56, pw = w - px - 16, ph = h - py - 16;
    ctx.fillStyle = "#0b151a";
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = "rgba(169,230,197,0.26)";
    ctx.strokeRect(px, py, pw, ph);

    // Chart title
    ctx.fillStyle = "#e8a566";
    ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText("Real-time Absorbance Spectrum (A = -log10(I/I0))", px + pw * 0.53, py + 24);

    // Plot bounds
    const gx0 = px + 52, gy0 = py + 38, gx1 = px + pw - 18, gy1 = py + ph - 52;
    const gw = gx1 - gx0, gh = gy1 - gy0;
    const wlMin = 350, wlMax = 850;
    const aMin = -0.05, aMax = 0.65;
    const xOfWl = (wl: number) => gx0 + ((wl - wlMin) / (wlMax - wlMin)) * gw;
    const yOfA = (a: number) => gy1 - ((a - aMin) / (aMax - aMin)) * gh;

    // Gridlines (Y: 0.0..0.6, X: 400..800 nm)
    ctx.strokeStyle = "rgba(169,230,197,0.12)";
    ctx.lineWidth = 1;
    ctx.font = "500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    for (let a = 0; a <= 0.601; a += 0.1) {
      const y = yOfA(a);
      ctx.beginPath(); ctx.moveTo(gx0, y); ctx.lineTo(gx1, y); ctx.stroke();
      ctx.fillStyle = "#88aba0";
      ctx.textAlign = "right";
      ctx.fillText(a === 0 ? "0" : a.toFixed(1), gx0 - 6, y + 3.5);
    }
    for (let wl = 400; wl <= 800; wl += 50) {
      const x = xOfWl(wl);
      ctx.beginPath(); ctx.moveTo(x, gy0); ctx.lineTo(x, gy1); ctx.stroke();
      if (wl % 100 === 0 || wl === 450 || wl === 550 || wl === 650 || wl === 750) {
        ctx.fillStyle = "#88aba0";
        ctx.textAlign = "center";
        ctx.fillText(String(wl), x, gy1 + 15);
      }
    }

    // Axes lines + labels
    ctx.strokeStyle = "rgba(169,230,197,0.42)";
    ctx.beginPath(); ctx.moveTo(gx0, gy0); ctx.lineTo(gx0, gy1); ctx.lineTo(gx1, gy1); ctx.stroke();
    ctx.fillStyle = "#8ab3a5";
    ctx.textAlign = "center";
    ctx.fillText("Wavelength (nm)", gx0 + gw / 2, gy1 + 34);

    // Rotated Y-axis label "Absorbance (AU)"
    ctx.save();
    ctx.translate(px + 16, gy0 + gh / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = "#e8a566";
    ctx.fillText("Absorbance (AU)", 0, 0);
    ctx.restore();

    // Shaded coral-amber absorbance spectrum curve (exact signature look of Spectral Analysis Platform!)
    const zeroY = yOfA(0);
    ctx.beginPath();
    ctx.moveTo(xOfWl(wlMin), zeroY);
    for (let i = 0; i <= 100; i++) {
      const wl = wlMin + (i / 100) * (wlMax - wlMin);
      ctx.lineTo(xOfWl(wl), yOfA(evalAbsorbance(wl, sampleStrength, sec)));
    }
    ctx.lineTo(xOfWl(wlMax), zeroY);
    ctx.closePath();
    ctx.fillStyle = "rgba(235, 134, 98, 0.28)";
    ctx.fill();

    ctx.beginPath();
    for (let i = 0; i <= 100; i++) {
      const wl = wlMin + (i / 100) * (wlMax - wlMin);
      const x = xOfWl(wl);
      const y = yOfA(evalAbsorbance(wl, sampleStrength, sec));
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "#eb8b68";
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Vertical dashed peak cursor + yellow/amber readout callout at 600.67 nm
    if (sampleStrength > 0.25) {
      const peakWl = 600.67;
      const peakA = evalAbsorbance(peakWl, sampleStrength, sec);
      const pxLine = xOfWl(peakWl);
      const pyPeak = yOfA(peakA);

      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = "#e26a5b";
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(pxLine, gy0); ctx.lineTo(pxLine, gy1); ctx.stroke();
      ctx.restore();

      // Peak readout pill (inspired directly by the yellow 600.67 nm / A = 0.2510 callout!)
      const bx = pxLine + 6;
      const by = Math.max(gy0 + 8, pyPeak - 38);
      ctx.fillStyle = "#f2df5c";
      ctx.fillRect(bx, by, 92, 34);
      ctx.fillStyle = "#11191d";
      ctx.font = "700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`${peakWl.toFixed(2)} nm`, bx + 6, by + 14);
      ctx.fillText(`A = ${peakA.toFixed(4)}`, bx + 6, by + 28);
    }

    tex.needsUpdate = true;
  };
  drawSpectrum(0, 1, true);

  let lastStamp = -1;
  return {
    group,
    framingGroup: monitor,
    setActive: (active: boolean) => {
      group.visible = active;
      if (!active) lastStamp = -1;
    },
    update: (sec: number, state: Record<string, number>) => {
      const cuvLift = state.cuvLift ?? 0;
      const cuvSeated = cuvLift < 0.1;
      const sampleStrength = smoothstep(1 - cuvLift / 0.35);

      const beamAlpha = cuvSeated ? 0.85 + 0.15 * Math.sin(sec * 16) : 0.22;
      incidentRay.visible = true;
      transmittedRay.visible = true;
      sampleGlow.visible = cuvSeated;
      (incidentRay.material as THREE.MeshBasicMaterial).opacity = beamAlpha * 0.85;
      (transmittedRay.material as THREE.MeshBasicMaterial).opacity = beamAlpha * (cuvSeated ? 0.42 : 0.72);
      (sampleGlow.material as THREE.MeshBasicMaterial).opacity = beamAlpha * 0.34;

      for (let i = 0; i < rfPulses.length; i++) {
        const t = (sec * 0.85 + i / rfPulses.length) % 1;
        rfPulses[i].position.copy(rfCurve.getPoint(t));
        (rfPulses[i].material as THREE.MeshBasicMaterial).opacity = Math.sin(t * Math.PI) * 0.9;
      }

      if (Math.abs(sec - lastStamp) > 0.07) {
        lastStamp = sec;
        drawSpectrum(sec, sampleStrength, cuvSeated);
      }
    },
    dispose: () => disposeTree(group),
  };
}

// =============================================================================
// 3. AUTO-SEALING SMARTBIN LIVE FX (ToF Scan + Bag Pinch + Heat-Seal + Vacuum + HUD)
// =============================================================================
export function createSmartBinSimFx(params: {
  armL: THREE.Object3D;
  armR: THREE.Object3D;
  bezel?: THREE.Object3D;
  baseBox: THREE.Box3;
}): SimFxHandle {
  const { armL, armR, bezel, baseBox } = params;
  const group = new THREE.Group();
  group.name = "SmartBinSimFX";
  group.visible = false;

  const baseSize = baseBox.getSize(new THREE.Vector3());
  const baseCenter = baseBox.getCenter(new THREE.Vector3());
  const baseSpan = Math.max(baseSize.x, baseSize.z, baseSize.y * 0.72);

  const boxL = new THREE.Box3().setFromObject(armL);
  const boxR = new THREE.Box3().setFromObject(armR);
  const seamCenter = boxL.getCenter(new THREE.Vector3()).add(boxR.getCenter(new THREE.Vector3())).multiplyScalar(0.5);
  const seamLen = (boxL.max.z - boxL.min.z) * 0.82;

  // 1. Proximity ToF trigger cone projecting from front ergonomic bezel
  const proxOrigin = bezel
    ? new THREE.Box3().setFromObject(bezel).getCenter(new THREE.Vector3()).add(new THREE.Vector3(-0.052, 0, -0.02))
    : new THREE.Vector3(baseCenter.x - 0.052, baseBox.max.y - 0.14, baseBox.min.z);
  const proxConeGeom = new THREE.ConeGeometry(0.085, 0.22, 20, 1, true);
  proxConeGeom.rotateX(-Math.PI / 2);
  proxConeGeom.translate(0, 0, -0.11);
  const proxCone = new THREE.Mesh(
    proxConeGeom,
    new THREE.MeshBasicMaterial({
      color: 0x9cf0cf,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  proxCone.position.copy(proxOrigin);
  group.add(proxCone);

  // 2. Dynamic cinching bag-neck sleeve inside the sealer mouth (pinches flat along X as arms close!)
  const bagNeckGeom = new THREE.CylinderGeometry(0.185, 0.21, 0.22, 24, 1, true);
  const bagNeck = new THREE.Mesh(
    bagNeckGeom,
    new THREE.MeshStandardMaterial({
      color: 0x8ad4bd,
      roughness: 0.36,
      metalness: 0.04,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  bagNeck.position.set(seamCenter.x, seamCenter.y - 0.02, seamCenter.z);
  group.add(bagNeck);

  // 3. Warm nichrome impulse heat-seal glow bar along X = 0 seam + rising thermal shimmer inside collar mouth
  const sealCore = new THREE.Mesh(
    new THREE.BoxGeometry(0.014, 0.02, seamLen),
    new THREE.MeshBasicMaterial({
      color: 0xffc670,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  sealCore.position.set(seamCenter.x, seamCenter.y + 0.014, seamCenter.z);
  const sealHalo = new THREE.Mesh(
    new THREE.BoxGeometry(0.048, 0.088, seamLen * 1.04),
    new THREE.MeshBasicMaterial({
      color: 0xff822e,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  sealHalo.position.set(seamCenter.x, seamCenter.y + 0.048, seamCenter.z);
  group.add(sealCore, sealHalo);

  // 4. Downward negative-pressure vacuum-reload airflow streaks inside the bin chamber
  const vacStreaks: { mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number }[] = [];
  const streakGeom = new THREE.CylinderGeometry(0.004, 0.004, 0.15, 6);
  const chamberTop = seamCenter.y + 0.02;
  const chamberBot = baseBox.min.y + 0.26;
  const offsets: [number, number][] = [
    [-0.12, -0.1], [0.12, -0.1], [-0.12, 0.1], [0.12, 0.1],
    [0, -0.14], [0, 0.14], [-0.15, 0], [0.15, 0],
  ];
  for (let i = 0; i < offsets.length; i++) {
    const m = new THREE.Mesh(
      streakGeom,
      new THREE.MeshBasicMaterial({
        color: 0x9cf0cf,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(m);
    vacStreaks.push({
      mesh: m,
      baseX: seamCenter.x + offsets[i][0],
      baseZ: seamCenter.z + offsets[i][1],
      phase: i / offsets.length,
    });
  }

  // 5. Sleek wireless companion status console beside the SmartBin (plus open-lid headroom framing!)
  const monW = baseSpan * 0.64;
  const monH = baseSpan * 0.76;
  const monitor = new THREE.Group();
  const camRight = new THREE.Vector3(-0.786, 0, -0.618).normalize();
  const camFwd = new THREE.Vector3(1.1, 0, -1.4).normalize();
  monitor.position.set(
    baseCenter.x + camRight.x * (baseSpan * 0.88) - camFwd.x * (baseSpan * 0.06),
    baseBox.min.y,
    baseCenter.z + camRight.z * (baseSpan * 0.88) - camFwd.z * (baseSpan * 0.06),
  );
  monitor.rotation.y = Math.atan2(camFwd.x, camFwd.z);

  const standHeight = monH * 0.14;
  const screenCenterY = standHeight + monH * 0.5;
  const standMat = new THREE.MeshStandardMaterial({ color: 0x8ea0a6, metalness: 0.65, roughness: 0.32 });
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.52, 0.014, monW * 0.34), standMat);
  basePlate.position.set(0, 0.007, 0);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.12, standHeight + monH * 0.18, 0.024), standMat);
  neck.position.set(0, (standHeight + monH * 0.18) / 2, -0.03);
  monitor.add(basePlate, neck);

  const screenPivot = new THREE.Group();
  screenPivot.position.set(0, screenCenterY, 0);
  screenPivot.rotation.x = -0.12;
  monitor.add(screenPivot);

  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(monW + 0.028, monH + 0.028, 0.024),
    new THREE.MeshStandardMaterial({ color: 0x223036, metalness: 0.35, roughness: 0.38 }),
  );
  chassis.position.z = -0.014;
  screenPivot.add(chassis);

  const edgePts = [
    new THREE.Vector3(-monW / 2 - 0.014, -monH / 2 - 0.014, 0.002),
    new THREE.Vector3(monW / 2 + 0.014, -monH / 2 - 0.014, 0.002),
    new THREE.Vector3(monW / 2 + 0.014, monH / 2 + 0.014, 0.002),
    new THREE.Vector3(-monW / 2 - 0.014, monH / 2 + 0.014, 0.002),
    new THREE.Vector3(-monW / 2 - 0.014, -monH / 2 - 0.014, 0.002),
  ];
  screenPivot.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(edgePts),
      new THREE.LineBasicMaterial({ color: 0x5c9684, transparent: true, opacity: 0.72 }),
    ),
  );

  const hudCanvas = document.createElement("canvas");
  hudCanvas.width = 512;
  hudCanvas.height = 608;
  const ctx = hudCanvas.getContext("2d")!;
  const hudTex = new THREE.CanvasTexture(hudCanvas);
  hudTex.colorSpace = THREE.SRGBColorSpace;
  const screenPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(monW, monH),
    new THREE.MeshBasicMaterial({ map: hudTex, side: THREE.FrontSide }),
  );
  screenPlane.position.z = 0.001;
  screenPivot.add(screenPlane);

  // Framing anchor container (includes monitor + open-lid clearance so lid never clips top edge)
  const framingAnchor = new THREE.Group();
  framingAnchor.add(monitor);
  const lidHeadroom = new THREE.Mesh(
    new THREE.BoxGeometry(0.02, 0.02, 0.02),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  lidHeadroom.position.set(baseCenter.x, baseBox.max.y + 0.56, baseCenter.z + 0.2);
  framingAnchor.add(lidHeadroom);
  group.add(framingAnchor);

  // Dashed wireless telemetry bridge from SmartBin collar to companion console
  const txOrigin = new THREE.Vector3(baseCenter.x - 0.24, baseBox.max.y - 0.16, baseCenter.z);
  monitor.updateMatrixWorld(true);
  const rxTarget = new THREE.Vector3(-monW * 0.42, screenCenterY + monH * 0.28, 0.02).applyMatrix4(monitor.matrixWorld);
  const midCtrl = txOrigin.clone().lerp(rxTarget, 0.5).add(new THREE.Vector3(0, 0.22, 0));
  const rfCurve = new THREE.QuadraticBezierCurve3(txOrigin, midCtrl, rxTarget);
  const rfLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(rfCurve.getPoints(28)),
    new THREE.LineDashedMaterial({ color: 0x76cca9, dashSize: 0.028, gapSize: 0.022, transparent: true, opacity: 0.44 }),
  );
  rfLine.computeLineDistances();
  group.add(rfLine);

  const rfPulses: THREE.Mesh[] = [];
  const pulseGeom = new THREE.SphereGeometry(0.012, 10, 10);
  for (let i = 0; i < 3; i++) {
    const pm = new THREE.Mesh(
      pulseGeom,
      new THREE.MeshBasicMaterial({
        color: 0xc2ffe0,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(pm);
    rfPulses.push(pm);
  }

  const drawHud = (p: number, sealClose: number, heat: number, vacActive: number) => {
    const w = hudCanvas.width, h = hudCanvas.height;
    ctx.fillStyle = "#081115";
    ctx.fillRect(0, 0, w, h);

    // Subtle background grid
    ctx.strokeStyle = "rgba(110,175,152,0.1)";
    ctx.lineWidth = 1;
    for (let x = 32; x < w; x += 32) {
      ctx.beginPath(); ctx.moveTo(x, 62); ctx.lineTo(x, h - 24); ctx.stroke();
    }
    for (let y = 64; y < h - 24; y += 32) {
      ctx.beginPath(); ctx.moveTo(22, y); ctx.lineTo(w - 22, y); ctx.stroke();
    }

    // Header
    ctx.strokeStyle = "rgba(169,230,197,0.26)";
    ctx.beginPath(); ctx.moveTo(24, 58); ctx.lineTo(w - 24, 58); ctx.stroke();
    ctx.fillStyle = "#a9e6c5";
    ctx.font = "600 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.fillText("SMARTBIN // AUTO-SEAL", 24, 38);
    ctx.textAlign = "right";
    ctx.fillStyle = heat > 0.2 ? "#ffb35c" : "#8ecbb5";
    ctx.fillText(heat > 0.2 ? "● SEALING" : vacActive > 0.1 ? "● VACUUM" : "● ESP32-S3", w - 24, 38);

    // 4-Stage Cycle State Pipeline
    const stageIdx = p < 0.18 ? 0 : p < 0.54 ? 1 : p < 0.84 ? 2 : 3;
    const stages = [
      ["01", "TOF FILL SCAN", "96% FULL · TRIGGER"],
      ["02", "IMPULSE HEAT-SEAL", "DUAL ARM + NICHROME"],
      ["03", "VACUUM RELOAD", "12V BLOWER · NEW BAG"],
      ["04", "LID SEAL & READY", "LINER LOADED · 0%"],
    ];
    for (let i = 0; i < stages.length; i++) {
      const y = 80 + i * 74;
      const active = i === stageIdx;
      const done = i < stageIdx;
      ctx.fillStyle = active ? (i === 1 && heat > 0.2 ? "rgba(255,158,74,0.16)" : "rgba(169,230,197,0.14)") : "rgba(13,22,27,0.75)";
      ctx.fillRect(24, y, w - 48, 60);
      ctx.strokeStyle = active ? (i === 1 && heat > 0.2 ? "#ffb35c" : "#a9e6c5") : done ? "rgba(169,230,197,0.38)" : "rgba(169,230,197,0.16)";
      ctx.lineWidth = active ? 2 : 1;
      ctx.strokeRect(24, y, w - 48, 60);

      ctx.fillStyle = active ? (i === 1 && heat > 0.2 ? "#ffc278" : "#a9e6c5") : "#6f9287";
      ctx.font = "600 16px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText(`${stages[i][0]}  ${stages[i][1]}`, 40, y + 26);
      ctx.fillStyle = active ? "#d6ebe2" : "#5e7c73";
      ctx.font = "400 13px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(stages[i][2], 40, y + 48);

      ctx.textAlign = "right";
      ctx.fillStyle = active ? (i === 1 && heat > 0.2 ? "#ffb35c" : "#a9e6c5") : done ? "#6db398" : "#49635b";
      ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(active ? "ACTIVE" : done ? "DONE" : "WAIT", w - 38, y + 36);
    }

    // Live Telemetry Bars: Fill Level, Heater Temp, Vacuum Pressure
    const fillPct = p < 0.56 ? 96 : p < 0.78 ? Math.round(96 * (1 - (p - 0.56) / 0.22)) : 0;
    const tempC = Math.round(24 + heat * 172 + sealClose * 18);
    const vacKpa = Number((vacActive * 4.8).toFixed(1));

    const drawBar = (y: number, label: string, val: string, frac: number, color: string) => {
      ctx.fillStyle = "#8ab3a5";
      ctx.font = "500 14px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText(label, 24, y);
      ctx.textAlign = "right";
      ctx.fillStyle = color;
      ctx.fillText(val, w - 24, y);
      ctx.fillStyle = "rgba(169,230,197,0.12)";
      ctx.fillRect(24, y + 10, w - 48, 8);
      ctx.fillStyle = color;
      ctx.fillRect(24, y + 10, (w - 48) * Math.max(0, Math.min(1, frac)), 8);
    };

    ctx.strokeStyle = "rgba(169,230,197,0.22)";
    ctx.beginPath(); ctx.moveTo(24, 392); ctx.lineTo(w - 24, 392); ctx.stroke();
    drawBar(424, "TOF FILL LEVEL", `${fillPct}%`, fillPct / 100, fillPct > 80 ? "#ffb35c" : "#a9e6c5");
    drawBar(484, "IMPULSE HEATER", `${tempC} °C`, (tempC - 20) / 200, tempC > 90 ? "#ffb35c" : "#a9e6c5");
    drawBar(544, "VACUUM BLOWER", `-${vacKpa.toFixed(1)} kPa`, vacKpa / 5.0, "#8ce0c4");

    hudTex.needsUpdate = true;
  };
  drawHud(0, 0, 0, 0);

  let lastHud = -1;
  return {
    group,
    framingGroup: framingAnchor,
    setActive: (active: boolean) => {
      group.visible = active;
      if (!active) lastHud = -1;
    },
    update: (sec: number, state: Record<string, number>) => {
      const sealClose = state.sealClose ?? 0;
      const p = state.cycleP ?? 0;

      // 1. Front Proximity ToF pulse at start of cycle
      const proxAlpha = p < 0.16 ? Math.sin((p / 0.16) * Math.PI) * 0.42 : 0;
      proxCone.visible = proxAlpha > 0.01;
      (proxCone.material as THREE.MeshBasicMaterial).opacity = proxAlpha;

      // 2. Bag neck pinches cleanly flat along X as dual sealer arms close
      const pinchX = 1 - sealClose * 0.9;
      bagNeck.scale.set(pinchX, 1, 1);
      bagNeck.visible = p < 0.62;
      (bagNeck.material as THREE.MeshStandardMaterial).opacity = p < 0.54 ? 0.48 : Math.max(0, 0.48 * (1 - (p - 0.54) / 0.08));

      // 3. Ignite warm impulse heat-seal glow while jaws are pinched at center
      const heat = sealClose > 0.88 ? smoothstep((sealClose - 0.88) / 0.12) * (0.85 + 0.15 * Math.sin(sec * 28)) : 0;
      sealCore.visible = heat > 0.01;
      sealHalo.visible = heat > 0.01;
      (sealCore.material as THREE.MeshBasicMaterial).opacity = heat * 0.95;
      (sealHalo.material as THREE.MeshBasicMaterial).opacity = heat * 0.46;

      // 4. Vacuum-reload suction airflow streaks while arms retract & fresh liner draws down
      const vacActive = p > 0.54 && p < 0.86 ? Math.sin(((p - 0.54) / 0.32) * Math.PI) : 0;
      for (const st of vacStreaks) {
        st.mesh.visible = vacActive > 0.02;
        if (vacActive > 0.02) {
          const t = (sec * 1.45 + st.phase) % 1;
          st.mesh.position.set(st.baseX, chamberTop - t * (chamberTop - chamberBot), st.baseZ);
          (st.mesh.material as THREE.MeshBasicMaterial).opacity = Math.sin(t * Math.PI) * vacActive * 0.68;
        }
      }

      // 5. Wireless RF packets from ESP32-S3 to companion status monitor
      for (let i = 0; i < rfPulses.length; i++) {
        const t = (sec * 0.85 + i / rfPulses.length) % 1;
        rfPulses[i].position.copy(rfCurve.getPoint(t));
        const fade = Math.sin(t * Math.PI);
        (rfPulses[i].material as THREE.MeshBasicMaterial).opacity = fade * 0.9;
        (rfPulses[i].material as THREE.MeshBasicMaterial).color.setHex(heat > 0.2 ? 0xffc670 : 0xc2ffe0);
      }

      if (Math.abs(sec - lastHud) > 0.08) {
        lastHud = sec;
        drawHud(p, sealClose, heat, vacActive);
      }
    },
    dispose: () => disposeTree(group),
  };
}

// =============================================================================
// 4. GEOSAFE MONITORING NODE LIVE FX (Seismic Waves + Trunk Data + Telemetry Console)
// =============================================================================
export function createGeoSafeSimFx(params: {
  tiltmeter?: THREE.Object3D;
  piezometer?: THREE.Object3D;
  rpi?: THREE.Object3D;
  solar?: THREE.Object3D;
  controller?: THREE.Object3D;
  enclosure: THREE.Object3D;
  baseBox: THREE.Box3;
  groundY: number;
}): SimFxHandle {
  const { tiltmeter, piezometer, rpi, solar, controller, enclosure, baseBox, groundY } = params;
  const group = new THREE.Group();
  group.name = "GeoSafeSimFX";
  group.visible = false;

  const baseSize = baseBox.getSize(new THREE.Vector3());
  const baseCenter = baseBox.getCenter(new THREE.Vector3());
  const baseSpan = Math.max(baseSize.x, baseSize.z);

  const rings: { mesh: THREE.Mesh; phase: number; maxScale: number }[] = [];
  const makePulseRing = (center: THREE.Vector3, baseR: number, maxScale: number, phase: number) => {
    const g = new THREE.RingGeometry(baseR * 0.84, baseR, 40);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({
        color: 0x9cf0cf,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    m.position.copy(center);
    group.add(m);
    rings.push({ mesh: m, phase, maxScale });
  };

  const encBox = new THREE.Box3().setFromObject(enclosure);
  const encCenter = encBox.getCenter(new THREE.Vector3());
  const rpiCenter = rpi ? new THREE.Box3().setFromObject(rpi).getCenter(new THREE.Vector3()) : encCenter;

  if (tiltmeter) {
    const tb = new THREE.Box3().setFromObject(tiltmeter).getCenter(new THREE.Vector3());
    makePulseRing(tb, 0.14, 2.5, 0);
    makePulseRing(tb, 0.14, 2.5, 0.5);
  }
  if (piezometer) {
    const pb = new THREE.Box3().setFromObject(piezometer);
    const tip = new THREE.Vector3((pb.min.x + pb.max.x) / 2, pb.min.y + 0.05, (pb.min.z + pb.max.z) / 2);
    makePulseRing(tip, 0.07, 3.0, 0.25);
  }

  // Telemetry data pulses streaming up the armored sensor trunk into Raspberry Pi 4
  const startPt = tiltmeter
    ? new THREE.Box3().setFromObject(tiltmeter).getCenter(new THREE.Vector3())
    : encCenter.clone().add(new THREE.Vector3(0, -0.7, 0));
  const midPt = startPt.clone().lerp(rpiCenter, 0.5).add(new THREE.Vector3(-0.08, 0, -0.1));
  const cableCurve = new THREE.QuadraticBezierCurve3(startPt, midPt, rpiCenter);
  const dataBeads: THREE.Mesh[] = [];
  const beadGeom = new THREE.SphereGeometry(0.018, 10, 10);
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Mesh(
      beadGeom,
      new THREE.MeshBasicMaterial({
        color: 0xc2ffe0,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(b);
    dataBeads.push(b);
  }

  // Subtle solar charge beads flowing from solar array to MPPT charge controller
  const solarStart = solar
    ? new THREE.Box3().setFromObject(solar).getCenter(new THREE.Vector3()).add(new THREE.Vector3(0, -0.06, 0))
    : encCenter.clone().add(new THREE.Vector3(0, 0.45, 0));
  const mpptTarget = controller
    ? new THREE.Box3().setFromObject(controller).getCenter(new THREE.Vector3())
    : encCenter;
  const solarCurve = new THREE.QuadraticBezierCurve3(
    solarStart,
    solarStart.clone().lerp(mpptTarget, 0.5).add(new THREE.Vector3(0.08, 0.06, 0.08)),
    mpptTarget,
  );
  const solarBeads: THREE.Mesh[] = [];
  const solarBeadGeom = new THREE.SphereGeometry(0.013, 8, 8);
  for (let i = 0; i < 2; i++) {
    const sb = new THREE.Mesh(
      solarBeadGeom,
      new THREE.MeshBasicMaterial({
        color: 0xffe08a,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(sb);
    solarBeads.push(sb);
  }

  // Live Wireless Geohazard Telemetry Console resting cleanly on ground plane beside the station
  const monW = baseSpan * 0.62;
  const monH = baseSpan * 0.72;
  const monitor = new THREE.Group();
  const camRight = new THREE.Vector3(-0.786, 0, -0.618).normalize();
  const camFwd = new THREE.Vector3(1.1, 0, -1.4).normalize();
  monitor.position.set(
    baseCenter.x + camRight.x * (baseSpan * 0.96) - camFwd.x * (baseSpan * 0.05),
    groundY,
    baseCenter.z + camRight.z * (baseSpan * 0.96) - camFwd.z * (baseSpan * 0.05),
  );
  monitor.rotation.y = Math.atan2(camFwd.x, camFwd.z);

  const standHeight = monH * 0.14;
  const screenCenterY = standHeight + monH * 0.5;
  const standMat = new THREE.MeshStandardMaterial({ color: 0x8ea0a6, metalness: 0.65, roughness: 0.32 });
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.5, 0.022, monW * 0.32), standMat);
  basePlate.position.set(0, 0.011, 0);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(monW * 0.11, standHeight + monH * 0.18, 0.036), standMat);
  neck.position.set(0, (standHeight + monH * 0.18) / 2, -0.042);
  monitor.add(basePlate, neck);

  const screenPivot = new THREE.Group();
  screenPivot.position.set(0, screenCenterY, 0);
  screenPivot.rotation.x = -0.1;
  monitor.add(screenPivot);

  const chassis = new THREE.Mesh(
    new THREE.BoxGeometry(monW + 0.04, monH + 0.04, 0.034),
    new THREE.MeshStandardMaterial({ color: 0x223036, metalness: 0.35, roughness: 0.38 }),
  );
  chassis.position.z = -0.02;
  screenPivot.add(chassis);

  const edgePts = [
    new THREE.Vector3(-monW / 2 - 0.02, -monH / 2 - 0.02, 0.003),
    new THREE.Vector3(monW / 2 + 0.02, -monH / 2 - 0.02, 0.003),
    new THREE.Vector3(monW / 2 + 0.02, monH / 2 + 0.02, 0.003),
    new THREE.Vector3(-monW / 2 - 0.02, monH / 2 + 0.02, 0.003),
    new THREE.Vector3(-monW / 2 - 0.02, -monH / 2 - 0.02, 0.003),
  ];
  screenPivot.add(
    new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(edgePts),
      new THREE.LineBasicMaterial({ color: 0x5c9684, transparent: true, opacity: 0.72 }),
    ),
  );

  const hudCanvas = document.createElement("canvas");
  hudCanvas.width = 512;
  hudCanvas.height = 592;
  const ctx = hudCanvas.getContext("2d")!;
  const hudTex = new THREE.CanvasTexture(hudCanvas);
  hudTex.colorSpace = THREE.SRGBColorSpace;
  const screenPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(monW, monH),
    new THREE.MeshBasicMaterial({ map: hudTex, side: THREE.FrontSide }),
  );
  screenPlane.position.z = 0.002;
  screenPivot.add(screenPlane);
  group.add(monitor);

  // Curved LoRa / 4G wireless bridge from enclosure to GeoSafe Telemetry Console
  const uplinkOrigin = new THREE.Vector3(encCenter.x, encBox.max.y + 0.05, encCenter.z);
  monitor.updateMatrixWorld(true);
  const rxTarget = new THREE.Vector3(-monW * 0.42, screenCenterY + monH * 0.3, 0.02).applyMatrix4(monitor.matrixWorld);
  const rfMid = uplinkOrigin.clone().lerp(rxTarget, 0.5).add(new THREE.Vector3(0, 0.36, 0));
  const rfCurve = new THREE.QuadraticBezierCurve3(uplinkOrigin, rfMid, rxTarget);
  const rfLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(rfCurve.getPoints(30)),
    new THREE.LineDashedMaterial({ color: 0x76cca9, dashSize: 0.045, gapSize: 0.036, transparent: true, opacity: 0.46 }),
  );
  rfLine.computeLineDistances();
  group.add(rfLine);

  const rfPulses: THREE.Mesh[] = [];
  const rfPulseGeom = new THREE.SphereGeometry(0.02, 10, 10);
  for (let i = 0; i < 3; i++) {
    const pm = new THREE.Mesh(
      rfPulseGeom,
      new THREE.MeshBasicMaterial({
        color: 0xc2ffe0,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(pm);
    rfPulses.push(pm);
  }

  // Concentric RF uplink arcs above enclosure
  const uplinkRings: THREE.Line[] = [];
  for (let i = 0; i < 3; i++) {
    const r = 0.09 + i * 0.07;
    const pts: THREE.Vector3[] = [];
    for (let k = -12; k <= 12; k++) {
      const a = (k / 12) * 0.85;
      pts.push(new THREE.Vector3(Math.sin(a) * r, Math.cos(a) * r, 0));
    }
    const ln = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xa9e6c5, transparent: true, opacity: 0.55 }),
    );
    ln.position.copy(uplinkOrigin);
    ln.rotation.y = Math.atan2(1.1, -1.4);
    group.add(ln);
    uplinkRings.push(ln);
  }

  const evalSeismic = (t: number) => {
    // Periodic P-wave + S-wave burst every 6.8 s
    const cyc = ((t % 6.8) + 6.8) % 6.8;
    const envP = Math.exp(-Math.pow((cyc - 2.3) / 0.35, 2)) * 0.45;
    const envS = Math.exp(-Math.pow((cyc - 3.3) / 0.65, 2)) * 1.0;
    const env = Math.max(envP, envS);
    return env * Math.sin(t * 26) * Math.cos(t * 7.3) + 0.05 * Math.sin(t * 11);
  };

  const drawHud = (sec: number, tremorLevel: number) => {
    const w = hudCanvas.width, h = hudCanvas.height;
    ctx.fillStyle = "#081115";
    ctx.fillRect(0, 0, w, h);

    const alert = tremorLevel > 0.35;
    const accent = alert ? "#ffb35c" : "#a9e6c5";

    // Header
    ctx.strokeStyle = "rgba(169,230,197,0.26)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(24, 58); ctx.lineTo(w - 24, 58); ctx.stroke();
    ctx.fillStyle = "#a9e6c5";
    ctx.font = "600 18px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.fillText("GEOSAFE TELEMETRY", 24, 38);
    ctx.textAlign = "right";
    ctx.fillStyle = accent;
    ctx.fillText(alert ? "▲ TREMOR EVENT" : "● LORA NOMINAL", w - 24, 38);

    // Channel 1: Scrolling Seismic Accelerometer Trace
    const ch1Y = 82, ch1H = 148;
    ctx.fillStyle = "rgba(13,22,27,0.85)";
    ctx.fillRect(24, ch1Y, w - 48, ch1H);
    ctx.strokeStyle = "rgba(169,230,197,0.18)";
    ctx.strokeRect(24, ch1Y, w - 48, ch1H);
    ctx.beginPath(); ctx.moveTo(24, ch1Y + ch1H / 2); ctx.lineTo(w - 24, ch1Y + ch1H / 2); ctx.stroke();

    const curG = Math.abs(evalSeismic(sec)) * 0.42;
    ctx.fillStyle = "#8ab3a5";
    ctx.font = "500 14px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.fillText("CH1 · SEISMIC ACCEL", 34, ch1Y + 22);
    ctx.textAlign = "right";
    ctx.fillStyle = accent;
    ctx.fillText(`${curG.toFixed(3)} g`, w - 34, ch1Y + 22);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    const nPts = 110;
    for (let i = 0; i <= nPts; i++) {
      const frac = i / nPts;
      const sampleT = sec - (1 - frac) * 4.5;
      const x = 32 + frac * (w - 64);
      const y = ch1Y + ch1H * 0.56 - evalSeismic(sampleT) * 48;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Channel 2: Ground Tilt Inclinometer Trace
    const ch2Y = 250, ch2H = 120;
    ctx.fillStyle = "rgba(13,22,27,0.85)";
    ctx.fillRect(24, ch2Y, w - 48, ch2H);
    ctx.strokeStyle = "rgba(169,230,197,0.18)";
    ctx.lineWidth = 1;
    ctx.strokeRect(24, ch2Y, w - 48, ch2H);

    const evalTilt = (t: number) => {
      const cyc = ((t % 6.8) + 6.8) % 6.8;
      return 0.14 + 1.28 * Math.exp(-Math.pow((cyc - 3.6) / 1.35, 2));
    };
    const curTilt = evalTilt(sec);
    ctx.fillStyle = "#8ab3a5";
    ctx.textAlign = "left";
    ctx.fillText("CH2 · SLOPE TILTMETER", 34, ch2Y + 22);
    ctx.textAlign = "right";
    ctx.fillStyle = curTilt > 0.7 ? "#ffb35c" : "#a9e6c5";
    ctx.fillText(`+${curTilt.toFixed(2)}°`, w - 34, ch2Y + 22);

    ctx.strokeStyle = "#8ce0c4";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i <= 80; i++) {
      const frac = i / 80;
      const sampleT = sec - (1 - frac) * 4.5;
      const x = 32 + frac * (w - 64);
      const y = ch2Y + ch2H - 18 - (evalTilt(sampleT) / 1.65) * 68;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Footer subsurface & power gauges
    const poreKpa = 13.8 + tremorLevel * 4.6 + Math.sin(sec * 0.9) * 0.4;
    const moisturePct = Math.round(67 + Math.sin(sec * 0.5) * 2 + tremorLevel * 4);
    const drawBar = (y: number, label: string, val: string, frac: number, color: string) => {
      ctx.fillStyle = "#8ab3a5";
      ctx.font = "500 14px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText(label, 24, y);
      ctx.textAlign = "right";
      ctx.fillStyle = color;
      ctx.fillText(val, w - 24, y);
      ctx.fillStyle = "rgba(169,230,197,0.12)";
      ctx.fillRect(24, y + 10, w - 48, 8);
      ctx.fillStyle = color;
      ctx.fillRect(24, y + 10, (w - 48) * Math.max(0, Math.min(1, frac)), 8);
    };

    drawBar(414, "CH3 · BOREHOLE PIEZOMETER", `${poreKpa.toFixed(1)} kPa`, poreKpa / 24, poreKpa > 16.5 ? "#ffb35c" : "#a9e6c5");
    drawBar(476, "CH4 · SOIL MOISTURE", `${moisturePct}% VWC`, moisturePct / 100, "#8ce0c4");
    drawBar(538, "SOLAR MPPT · 12V 150Ah", "13.8 V · CHG", 0.88, "#a9e6c5");

    hudTex.needsUpdate = true;
  };
  drawHud(0, 0);

  let lastHud = -1;
  return {
    group,
    framingGroup: monitor,
    setActive: (active: boolean) => {
      group.visible = active;
      if (!active) lastHud = -1;
    },
    update: (sec: number) => {
      const cyc = ((sec % 6.8) + 6.8) % 6.8;
      const tremor = Math.exp(-Math.pow((cyc - 3.2) / 0.85, 2));
      const ringHex = tremor > 0.35 ? 0xffb35c : 0x9cf0cf;

      for (const r of rings) {
        const speed = 0.55 + tremor * 0.45;
        const t = (sec * speed + r.phase) % 1;
        r.mesh.scale.setScalar(0.55 + t * r.maxScale);
        const mat = r.mesh.material as THREE.MeshBasicMaterial;
        mat.color.setHex(ringHex);
        mat.opacity = (1 - t) * Math.sin(t * Math.PI) * (0.68 + tremor * 0.25);
      }
      for (let i = 0; i < dataBeads.length; i++) {
        const t = (sec * 0.72 + i / dataBeads.length) % 1;
        dataBeads[i].position.copy(cableCurve.getPoint(t));
        const mat = dataBeads[i].material as THREE.MeshBasicMaterial;
        mat.color.setHex(tremor > 0.35 ? 0xffc670 : 0xc2ffe0);
        mat.opacity = Math.sin(t * Math.PI) * 0.94;
      }
      for (let i = 0; i < solarBeads.length; i++) {
        const t = (sec * 0.55 + i / solarBeads.length) % 1;
        solarBeads[i].position.copy(solarCurve.getPoint(t));
        (solarBeads[i].material as THREE.MeshBasicMaterial).opacity = Math.sin(t * Math.PI) * 0.85;
      }
      for (let i = 0; i < rfPulses.length; i++) {
        const t = (sec * 0.82 + i / rfPulses.length) % 1;
        rfPulses[i].position.copy(rfCurve.getPoint(t));
        const mat = rfPulses[i].material as THREE.MeshBasicMaterial;
        mat.color.setHex(tremor > 0.35 ? 0xffc670 : 0xc2ffe0);
        mat.opacity = Math.sin(t * Math.PI) * 0.92;
      }
      for (let i = 0; i < uplinkRings.length; i++) {
        const t = (sec * 0.9 - i * 0.24) % 1;
        const p = t < 0 ? t + 1 : t;
        const mat = uplinkRings[i].material as THREE.LineBasicMaterial;
        mat.color.setHex(ringHex);
        mat.opacity = Math.sin(p * Math.PI) * 0.7;
      }

      if (Math.abs(sec - lastHud) > 0.065) {
        lastHud = sec;
        drawHud(sec, tremor);
      }
    },
    dispose: () => disposeTree(group),
  };
}
