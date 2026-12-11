import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import * as THREE from '../scanner/node_modules/three/build/three.module.js';
import { GLTFLoader } from '../scanner/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from '../scanner/node_modules/three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries } from '../scanner/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from '../scanner/node_modules/meshoptimizer/index.js';
import { optimizeGlbBuffer } from '../lib/meshopt-glb.mjs';

// GLTFExporter uses FileReader for binary buffers; Node provides Blob.arrayBuffer().
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(data => { this.result = data; this.onloadend?.(); });
  }
};

const inputPath = path.resolve(process.argv[2] || '.cache/scanner-v1/model-original.glb.gz');
const outputPath = path.resolve(process.argv[3] || 'public/scanner/model-v1.glb.gz');

function snapFloat(value, scale) {
  return Math.round(value * scale) / scale;
}

function cleanLabel(name) {
  const n = name.replace(/_/g, ' ');
  if (/Sharp IR/i.test(n)) return 'Infrared distance sensor';
  if (/LeadScrew Nut/i.test(n)) return 'Lead screw brass nut';
  if (/LeadScrew/i.test(n)) return 'T8 lead screw';
  if (/Motor/i.test(n)) return 'NEMA-17 stepper motor';
  if (/LM8UU/i.test(n)) return 'Linear bearing';
  if (/Ardi UNO/i.test(n)) return 'Arduino Uno';
  if (/A4988/i.test(n)) return 'A4988 stepper driver';
  if (/Platine/i.test(n)) return 'Prototype board';
  if (/^cat\b/i.test(n)) return 'Sample object';
  if (/Turntable/i.test(n)) return 'Turntable platter';
  return n.replace(/\s+v\d+$/i, '') || 'Component';
}

function styledMaterialSpec(rawName, origColor) {
  const groupName = rawName.replace(/_/g, ' ');
  // Top covers -> crisp satin titanium-silver
  if (/Cover/i.test(groupName)) {
    return { name: 'Titanium Cover', color: '#aab8b8', metalness: 0.24, roughness: 0.38 };
  }
  // Base housing sections -> clinical lab ceramic off-white
  if (/^Base (Back|Front|Middle)$/i.test(groupName)) {
    return { name: 'Lab Ceramic Base', color: '#cbd6d2', metalness: 0.04, roughness: 0.46 };
  }
  // Carriage & frame mount -> precision anodized lab sage-teal
  if (/Carriage|Frame Mount/i.test(groupName)) {
    return { name: 'Lab Sage-Teal', color: '#5c9589', metalness: 0.16, roughness: 0.36 };
  }
  // Turntable platter -> brushed satin aluminum
  if (/Turntable/i.test(groupName)) {
    return { name: 'Brushed Platter', color: '#c8d1d3', metalness: 0.4, roughness: 0.32 };
  }
  // Calibration sample object -> warm matte alabaster bisque
  if (/^cat\b/i.test(groupName)) {
    return { name: 'Alabaster Sample', color: '#cfc3ae', metalness: 0.02, roughness: 0.58 };
  }
  // Brass lead-screw nut
  if (/LeadScrew Nut/i.test(groupName)) {
    return { name: 'Brass Nut', color: '#c4a460', metalness: 0.84, roughness: 0.24 };
  }
  // Ground steel motion components
  if (/LeadScrew|LM8UU|Frame Rods|Coupling/i.test(groupName)) {
    return { name: 'Ground Steel', color: '#d0d9dd', metalness: 0.88, roughness: 0.2 };
  }
  // Stepper motors
  if (/Motor/i.test(groupName)) {
    const lum = origColor ? (origColor.r + origColor.g + origColor.b) / 3 : 0.2;
    return lum > 0.35
      ? { name: 'Motor Aluminum', color: '#c2cbd0', metalness: 0.82, roughness: 0.24 }
      : { name: 'Motor Stator', color: '#39434a', metalness: 0.32, roughness: 0.4 };
  }
  // Infrared sensor
  if (/Sharp/i.test(groupName)) {
    const lum = origColor ? (origColor.r + origColor.g + origColor.b) / 3 : 0.1;
    return lum > 0.4
      ? { name: 'Sensor Trim', color: '#9aa8b0', metalness: 0.65, roughness: 0.28 }
      : { name: 'Sensor Body', color: '#2b343a', metalness: 0.16, roughness: 0.4 };
  }
  // Electronics boards (Arduino, A4988, prototype boards)
  if (/Ardi/i.test(groupName)) {
    const lum = origColor ? (origColor.r + origColor.g + origColor.b) / 3 : 0.2;
    if (lum > 0.55) return { name: 'PCB Metal', color: '#cdd6da', metalness: 0.84, roughness: 0.22 };
    if (origColor && origColor.b > origColor.r + 0.05) return { name: 'Arduino Teal PCB', color: '#256c7a', metalness: 0.14, roughness: 0.38 };
    return { name: 'IC Slate', color: '#2a3339', metalness: 0.14, roughness: 0.4 };
  }
  if (/A4988/i.test(groupName)) {
    const lum = origColor ? (origColor.r + origColor.g + origColor.b) / 3 : 0.2;
    if (lum > 0.55) return { name: 'Heatsink Aluminum', color: '#cdd6da', metalness: 0.84, roughness: 0.22 };
    return { name: 'Driver PCB', color: '#8a3c3c', metalness: 0.14, roughness: 0.4 };
  }
  if (/Platine/i.test(groupName)) {
    return { name: 'Protoboard Emerald', color: '#2b6b56', metalness: 0.14, roughness: 0.42 };
  }
  return { name: 'Lab Ceramic', color: '#cbd6d2', metalness: 0.04, roughness: 0.46 };
}

function packOptimizedGeometry(geom, { minTris, ratio, error }) {
  const posAttr = geom.attributes.position;
  let nrmAttr = geom.attributes.normal;
  if (!nrmAttr) {
    geom.computeVertexNormals();
    nrmAttr = geom.attributes.normal;
  }
  const rawIdx = geom.index
    ? new Uint32Array(geom.index.array)
    : Uint32Array.from({ length: posAttr.count }, (_, i) => i);

  const [initRemap, initCount] = MeshoptSimplifier.compactMesh(rawIdx);
  const pos = new Float32Array(initCount * 3);
  const nrm = new Float32Array(initCount * 3);
  for (let old = 0; old < initRemap.length; old++) {
    const dst = initRemap[old];
    if (dst === 0xffffffff) continue;
    pos[dst * 3] = posAttr.array[old * 3];
    pos[dst * 3 + 1] = posAttr.array[old * 3 + 1];
    pos[dst * 3 + 2] = posAttr.array[old * 3 + 2];
    nrm[dst * 3] = nrmAttr.array[old * 3];
    nrm[dst * 3 + 1] = nrmAttr.array[old * 3 + 1];
    nrm[dst * 3 + 2] = nrmAttr.array[old * 3 + 2];
  }

  let finalIdx = rawIdx;
  let finalPos = pos;
  let finalNrm = nrm;
  let finalCount = initCount;

  const tris = rawIdx.length / 3;
  if (tris >= minTris && ratio < 0.999) {
    const [reduced] = MeshoptSimplifier.simplifyWithAttributes(
      rawIdx,
      pos, 3,
      nrm, 3,
      [0.5, 0.5, 0.5],
      null,
      Math.max(12, Math.floor((rawIdx.length * ratio) / 3) * 3),
      error,
      ['Permissive'],
    );
    const [remap, count] = MeshoptSimplifier.compactMesh(reduced);
    finalPos = new Float32Array(count * 3);
    finalNrm = new Float32Array(count * 3);
    for (let old = 0; old < remap.length; old++) {
      const dst = remap[old];
      if (dst === 0xffffffff) continue;
      finalPos[dst * 3] = pos[old * 3];
      finalPos[dst * 3 + 1] = pos[old * 3 + 1];
      finalPos[dst * 3 + 2] = pos[old * 3 + 2];
      finalNrm[dst * 3] = nrm[old * 3];
      finalNrm[dst * 3 + 1] = nrm[old * 3 + 1];
      finalNrm[dst * 3 + 2] = nrm[old * 3 + 2];
    }
    finalIdx = reduced;
    finalCount = count;
  }

  let maxAbs = 0;
  for (let i = 0; i < finalPos.length; i++) maxAbs = Math.max(maxAbs, Math.abs(finalPos[i]));
  const posScale = maxAbs > 5 ? 128 : 16384;
  for (let i = 0; i < finalPos.length; i++) finalPos[i] = snapFloat(finalPos[i], posScale);

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(finalPos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(finalNrm, 3));
  out.setIndex(new THREE.BufferAttribute(finalCount <= 65535 ? new Uint16Array(finalIdx) : finalIdx, 1));
  return out;
}

await MeshoptSimplifier.ready;

const rawBuf = gunzipSync(fs.readFileSync(inputPath));
const arrayBuffer = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
const gltf = await new GLTFLoader().parseAsync(arrayBuffer, '');
const srcRoot = gltf.scene.children[0];

const outRoot = new THREE.Group();
outRoot.name = '3D Scanner v1';
outRoot.position.copy(srcRoot.position);
outRoot.rotation.copy(srcRoot.rotation);
outRoot.scale.copy(srcRoot.scale);

const matCache = new Map();
function getMaterial(spec) {
  const key = JSON.stringify(spec);
  if (!matCache.has(key)) {
    matCache.set(
      key,
      new THREE.MeshStandardMaterial({
        name: spec.name,
        color: new THREE.Color(spec.color),
        metalness: spec.metalness,
        roughness: spec.roughness,
        side: THREE.DoubleSide,
      }),
    );
  }
  return { key, material: matCache.get(key) };
}

let beforeTris = 0;
let afterTris = 0;
let drawCalls = 0;

for (const comp of srcRoot.children) {
  const origName = comp.name;
  const label = cleanLabel(origName);
  const outComp = new THREE.Group();
  outComp.name = label;
  outComp.userData = { ...comp.userData, label };
  outComp.position.copy(comp.position);
  outComp.rotation.copy(comp.rotation);
  outComp.scale.copy(comp.scale);

  const isDense = /Ardi|Platine|A4988|Motor|cat|LeadScrew/i.test(origName);
  const simp = isDense
    ? { minTris: 600, ratio: 0.25, error: 0.003 }
    : { minTris: 3000, ratio: 0.55, error: 0.0008 };

  const byMat = new Map();
  comp.updateMatrixWorld(true);
  const invComp = comp.matrixWorld.clone().invert();

  comp.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const relMatrix = invComp.clone().multiply(obj.matrixWorld);
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    const spec = styledMaterialSpec(origName, mat?.color);
    const { key, material } = getMaterial(spec);

    const sub = obj.geometry.clone();
    sub.applyMatrix4(relMatrix);
    beforeTris += (sub.index ? sub.index.count : sub.attributes.position.count) / 3;
    const packed = packOptimizedGeometry(sub, simp);
    sub.dispose();

    if (!byMat.has(key)) byMat.set(key, { material, geoms: [] });
    byMat.get(key).geoms.push(packed);
  });

  for (const { material, geoms } of byMat.values()) {
    const merged = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false);
    if (geoms.length > 1) {
      for (const g of geoms) g.dispose();
      if (merged.attributes.position.count <= 65535 && merged.index.array instanceof Uint32Array) {
        merged.setIndex(new THREE.BufferAttribute(new Uint16Array(merged.index.array), 1));
      }
    }
    afterTris += merged.index.count / 3;
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = label;
    outComp.add(mesh);
    drawCalls++;
  }

  outRoot.add(outComp);
}

outRoot.updateMatrixWorld(true);
const exported = await new GLTFExporter().parseAsync(outRoot, { binary: true });
const rawOut = await optimizeGlbBuffer(Buffer.from(exported));
const compressed = gzipSync(rawOut, { level: 9 });
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, compressed);

console.log(JSON.stringify({
  model: '3D Scanner v1',
  drawCalls,
  materials: matCache.size,
  beforeTris: Math.round(beforeTris),
  afterTris: Math.round(afterTris),
  rawMB: Number((rawOut.length / 1024 / 1024).toFixed(2)),
  gzipMB: Number((compressed.length / 1024 / 1024).toFixed(2)),
  outputPath,
}, null, 2));
