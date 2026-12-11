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

const inputPath = path.resolve(process.argv[2] || '.cache/spectrophotometer/model-original.glb.gz');
const outputPath = path.resolve(process.argv[3] || 'public/spectrophotometer/model.glb.gz');

function snapFloat(value, scale) {
  return Math.round(value * scale) / scale;
}

function styledMaterialSpec(componentLabel, origName) {
  const glass = /^(Glass|Clear)/.test(origName);
  const metal = /Steel|Stainless/.test(origName);

  if (componentLabel === 'Enclosure base') {
    return { name: 'Lab Ceramic Base', color: '#bfccc9', metalness: 0.06, roughness: 0.44 };
  }
  if (componentLabel === 'Electronics cover') {
    return { name: 'Porcelain Lab Cover', color: '#dae3e0', metalness: 0.04, roughness: 0.44 };
  }
  if (componentLabel === 'Vented cover') {
    return { name: 'Anodized Optical Sage-Teal Lid', color: '#78aca2', metalness: 0.16, roughness: 0.36 };
  }
  if (componentLabel === 'Cuvette holder') {
    return { name: 'Satin Titanium Cuvette Rack', color: '#9aaab0', metalness: 0.24, roughness: 0.36 };
  }
  if (componentLabel === 'Sample cap') {
    return { name: 'Anodized Slate Turret Cap', color: '#2b343b', metalness: 0.44, roughness: 0.28 };
  }
  if (componentLabel === 'Sample cuvette' || componentLabel === 'Spare cuvettes') {
    if (glass) {
      return { name: 'Fused Silica Quartz Glass', color: '#b4dfe6', alpha: 0.3, metalness: 0.08, roughness: 0.08, transparent: true };
    }
    return { name: 'Brushed Stainless Stopper', color: '#cfd8dc', metalness: 0.86, roughness: 0.2 };
  }
  if (componentLabel === 'Optical assembly') {
    if (glass) {
      return { name: 'Optical Crown Glass', color: '#a2dce8', alpha: 0.36, metalness: 0.06, roughness: 0.06, transparent: true };
    }
    if (metal) {
      return { name: 'Ground Optical Steel', color: '#cdd6da', metalness: 0.88, roughness: 0.2 };
    }
    if (/160,218,169/.test(origName)) {
      return { name: 'Photodiode PCB Emerald', color: '#2b6b56', metalness: 0.14, roughness: 0.38 };
    }
    if (/Powder_Coat|39,39,39/.test(origName)) {
      return { name: 'Optical Light-Trap Baffle', color: '#2b333a', metalness: 0.28, roughness: 0.36 };
    }
    if (/Smooth_-_White/.test(origName)) {
      return { name: 'Satin Optical Mount', color: '#8fa0a6', metalness: 0.26, roughness: 0.36 };
    }
    return { name: 'Machined Aluminum Optical Bench', color: '#b6c2c7', metalness: 0.56, roughness: 0.3 };
  }
  if (componentLabel === 'Electronics assembly') {
    if (metal) {
      return { name: 'Brushed RF Shield Metal', color: '#cfd7db', metalness: 0.86, roughness: 0.2 };
    }
    if (/39,39,39/.test(origName)) {
      return { name: 'IC Package Charcoal', color: '#2a3238', metalness: 0.12, roughness: 0.38 };
    }
    return { name: 'Controller PCB Sapphire', color: '#2a567d', metalness: 0.14, roughness: 0.38 };
  }
  return { name: origName || 'Default', color: '#c4d0ce', metalness: 0.06, roughness: 0.46 };
}

function packOptimizedGeometry(geom, { minTris, ratio, error }) {
  // Strip unused UV channels to cut buffer size (no textures are used).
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

  // Snap to ~0.008 mm in mm coordinates (or 0.06 mm if meter coordinates)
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
outRoot.name = srcRoot.name || 'Portable Spectrophotometer';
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
        transparent: Boolean(spec.transparent),
        opacity: spec.alpha ?? 1,
        depthWrite: !spec.transparent,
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
  const label = comp.userData.label || comp.name;
  const outComp = new THREE.Group();
  outComp.name = label;
  outComp.userData = { ...comp.userData };
  outComp.position.copy(comp.position);
  outComp.rotation.copy(comp.rotation);
  outComp.scale.copy(comp.scale);

  const simp =
    label === 'Optical assembly' || label === 'Electronics assembly'
      ? { minTris: 600, ratio: 0.3, error: 0.003 }
      : label === 'Vented cover'
        ? { minTris: 3000, ratio: 0.52, error: 0.0014 }
        : { minTris: 6000, ratio: 0.65, error: 0.0008 };

  const byMat = new Map();
  comp.updateMatrixWorld(true);
  const invComp = comp.matrixWorld.clone().invert();

  comp.traverse(obj => {
    if (!(obj instanceof THREE.Mesh)) return;
    const relMatrix = invComp.clone().multiply(obj.matrixWorld);
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const groups = obj.geometry.groups.length
      ? obj.geometry.groups
      : [{ start: 0, count: obj.geometry.index ? obj.geometry.index.count : obj.geometry.attributes.position.count, materialIndex: 0 }];

    for (const g of groups) {
      const mat = mats[g.materialIndex] || mats[0];
      const spec = styledMaterialSpec(label, mat?.name || '');
      const { key, material } = getMaterial(spec);

      // Slice primitive if multi-group
      const sub = obj.geometry.clone();
      if (obj.geometry.groups.length > 1) {
        const idx = obj.geometry.index
          ? obj.geometry.index.array.slice(g.start, g.start + g.count)
          : Uint32Array.from({ length: g.count }, (_, i) => g.start + i);
        sub.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
        sub.clearGroups();
      }
      sub.applyMatrix4(relMatrix);
      beforeTris += (sub.index ? sub.index.count : sub.attributes.position.count) / 3;
      const packed = packOptimizedGeometry(sub, simp);
      sub.dispose();

      if (!byMat.has(key)) byMat.set(key, { material, geoms: [] });
      byMat.get(key).geoms.push(packed);
    }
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
  model: 'Portable Spectrophotometer',
  drawCalls,
  materials: matCache.size,
  beforeTris: Math.round(beforeTris),
  afterTris: Math.round(afterTris),
  rawMB: Number((rawOut.length / 1024 / 1024).toFixed(2)),
  gzipMB: Number((compressed.length / 1024 / 1024).toFixed(2)),
  outputPath,
}, null, 2));
