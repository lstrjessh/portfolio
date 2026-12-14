import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import * as THREE from '../scanner/node_modules/three/build/three.module.js';
import { mergeGeometries } from '../scanner/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFExporter } from '../scanner/node_modules/three/examples/jsm/exporters/GLTFExporter.js';
import { MeshoptSimplifier } from '../scanner/node_modules/meshoptimizer/index.js';
import { optimizeGlbBuffer } from './meshopt-glb.mjs';

// GLTFExporter uses FileReader for binary buffers; Node provides Blob.arrayBuffer().
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(data => { this.result = data; this.onloadend?.(); });
  }
};

function readSlice(buffer, offset, length, TypedArray) {
  const copy = new ArrayBuffer(length);
  new Uint8Array(copy).set(buffer.subarray(offset, offset + length));
  return new TypedArray(copy);
}

function quantizeColor(rgb, step) {
  if (!step || step <= 1) return rgb;
  return rgb.map(c => Math.min(255, Math.round(c / step) * step));
}

// Snap positions/normals to clean power-of-2 fractions (~0.008 mm precision) so
// gzip compresses trailing IEEE-754 mantissa noise dramatically without visible error.
function snapFloat(value, scale) {
  return Math.round(value * scale) / scale;
}

function compactAttributes(positions, normals, indices, remap, count, { posScale = 128 } = {}) {
  const outPos = new Float32Array(count * 3);
  const outNrm = new Float32Array(count * 3);
  for (let old = 0; old < remap.length; old++) {
    const dst = remap[old];
    if (dst === 0xffffffff) continue;
    const o3 = old * 3;
    const d3 = dst * 3;
    outPos[d3] = snapFloat(positions[o3], posScale);
    outPos[d3 + 1] = snapFloat(positions[o3 + 1], posScale);
    outPos[d3 + 2] = snapFloat(positions[o3 + 2], posScale);
    outNrm[d3] = normals[o3];
    outNrm[d3 + 1] = normals[o3 + 1];
    outNrm[d3 + 2] = normals[o3 + 2];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(outNrm, 3));
  const packedIndex = count <= 65535 ? new Uint16Array(indices) : indices;
  geometry.setIndex(new THREE.BufferAttribute(packedIndex, 1));
  return geometry;
}

function simplifyGeometry(geometry, { minTris, ratio, error }) {
  const indices = new Uint32Array(geometry.index.array);
  const triCount = indices.length / 3;
  if (triCount < minTris || ratio >= 0.999) {
    return geometry;
  }
  const positions = geometry.attributes.position.array;
  const normals = geometry.attributes.normal.array;
  const targetIndexCount = Math.max(12, Math.floor((indices.length * ratio) / 3) * 3);
  const [reduced] = MeshoptSimplifier.simplifyWithAttributes(
    indices,
    positions,
    3,
    normals,
    3,
    [0.5, 0.5, 0.5],
    null,
    targetIndexCount,
    error,
    ['Permissive'],
  );
  const [remap, count] = MeshoptSimplifier.compactMesh(reduced);
  const replacement = compactAttributes(positions, normals, reduced, remap, count);
  geometry.dispose();
  return replacement;
}

export function splitMeshByAxis(positions, normals, indices, axis, threshold) {
  const loIdx = [];
  const hiIdx = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    const avg = (positions[a * 3 + axis] + positions[b * 3 + axis] + positions[c * 3 + axis]) / 3;
    if (avg < threshold) loIdx.push(a, b, c);
    else hiIdx.push(a, b, c);
  }
  return [
    loIdx.length ? { positions, normals, indices: new Uint32Array(loIdx) } : null,
    hiIdx.length ? { positions, normals, indices: new Uint32Array(hiIdx) } : null,
  ];
}

export async function buildGlbFromManifest({
  cacheDir,
  outFile,
  modelName,
  yawDeg = 0,
  groundOffsetMm = 0,
  cotsColorQuantStep = 40,
  exclude = [],
  components: componentSpecs,
  materialFor,
  simplifyFor,
  splitComponent,
}) {
  const dir = path.resolve(cacheDir);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const bin = fs.readFileSync(path.join(dir, manifest.binary));

  await MeshoptSimplifier.ready;

  const root = new THREE.Group();
  root.name = modelName;
  root.rotation.x = -Math.PI / 2;

  const oriented = new THREE.Group();
  oriented.name = `${modelName} Assembly`;
  if (yawDeg) oriented.rotation.z = THREE.MathUtils.degToRad(yawDeg);
  root.add(oriented);

  const materialCache = new Map();
  const getMaterialSpec = (compName, rgb, isCots) => {
    const qrgb = isCots ? quantizeColor(rgb, cotsColorQuantStep) : rgb;
    const spec = materialFor(compName, qrgb);
    const key = JSON.stringify(spec);
    if (!materialCache.has(key)) {
      const color = Array.isArray(spec.color)
        ? new THREE.Color().setRGB(spec.color[0] / 255, spec.color[1] / 255, spec.color[2] / 255, THREE.SRGBColorSpace)
        : new THREE.Color(spec.color);
      materialCache.set(
        key,
        new THREE.MeshStandardMaterial({
          color,
          roughness: spec.roughness ?? 0.45,
          metalness: spec.metalness ?? 0.05,
          transparent: Boolean(spec.transparent),
          opacity: spec.opacity ?? 1,
          depthWrite: spec.transparent ? false : true,
          side: THREE.DoubleSide,
        }),
      );
    }
    return { key, material: materialCache.get(key) };
  };

  let beforeTris = 0;
  let afterTris = 0;
  let componentIndex = 0;
  let drawCalls = 0;

  const addGroup = (name, label, explode, rawMeshes, isCots) => {
    const group = new THREE.Group();
    group.name = label;
    group.userData.label = label;
    group.userData.component = componentIndex++;
    if (explode) group.userData.explode = explode;

    // Group sub-meshes by final material key so identical/nearby colors merge into one draw call.
    const byMat = new Map();
    for (const item of rawMeshes) {
      beforeTris += item.indices.length / 3;
      const compacted = new Uint32Array(item.indices);
      const [remap, count] = MeshoptSimplifier.compactMesh(compacted);
      const geom = compactAttributes(item.positions, item.normals, compacted, remap, count);
      const { key, material } = getMaterialSpec(item.sourceName ?? name, item.rgb, item.isCots ?? isCots);
      if (!byMat.has(key)) byMat.set(key, { material, geoms: [] });
      byMat.get(key).geoms.push(geom);
    }

    const simp = simplifyFor(name, isCots);
    for (const { material, geoms } of byMat.values()) {
      let merged = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false);
      if (geoms.length > 1) {
        for (const g of geoms) g.dispose();
        // Re-pack merged index buffer into Uint16 if vertex count stays <= 65535
        if (merged.attributes.position.count <= 65535 && merged.index.array instanceof Uint32Array) {
          merged.setIndex(new THREE.BufferAttribute(new Uint16Array(merged.index.array), 1));
        }
      }
      merged = simplifyGeometry(merged, simp);
      afterTris += merged.index.count / 3;
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = label;
      group.add(mesh);
      drawCalls++;
    }
    if (group.children.length > 0) oriented.add(group);
  };

  const excluded = new Set(exclude);
  const missing = [];
  const groupedBuckets = new Map();
  const orderedOps = [];

  for (const comp of manifest.components) {
    if (excluded.has(comp.name)) continue;
    const rawMeshes = comp.meshes.map(m => ({
      sourceName: comp.name,
      isCots: comp.isCots,
      rgb: m.rgb,
      positions: readSlice(bin, m.posOffset, m.posLength, Float32Array),
      normals: readSlice(bin, m.nrmOffset, m.nrmLength, Float32Array),
      indices: readSlice(bin, m.idxOffset, m.idxLength, Uint32Array),
    }));

    if (splitComponent) {
      const split = splitComponent(comp, rawMeshes);
      if (split) {
        for (const sub of split) {
          orderedOps.push(() => addGroup(sub.name, sub.label, sub.explode, sub.meshes, comp.isCots));
        }
        continue;
      }
    }

    const spec = componentSpecs[comp.name];
    if (!spec) {
      missing.push(comp.name);
      orderedOps.push(() => addGroup(comp.name, comp.name.replace(/^\d+[A-Z]?_/, '').replace(/_/g, ' '), [0, 0, 0], rawMeshes, comp.isCots));
    } else if (spec.group) {
      if (!groupedBuckets.has(spec.group)) {
        const bucket = {
          name: spec.group,
          label: spec.label,
          explode: spec.explode,
          isCots: comp.isCots,
          meshes: [],
        };
        groupedBuckets.set(spec.group, bucket);
        orderedOps.push(() => addGroup(bucket.name, bucket.label, bucket.explode, bucket.meshes, bucket.isCots));
      }
      const bucket = groupedBuckets.get(spec.group);
      if (spec.label && !bucket.label) bucket.label = spec.label;
      if (spec.explode && !bucket.explode) bucket.explode = spec.explode;
      bucket.meshes.push(...rawMeshes);
    } else {
      orderedOps.push(() => addGroup(comp.name, spec.label, spec.explode, rawMeshes, comp.isCots));
    }
  }
  for (const op of orderedOps) op();

  if (missing.length) {
    console.warn('Unmapped components:', missing);
  }

  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(root);
  const center = bounds.getCenter(new THREE.Vector3());
  root.position.set(-center.x, -bounds.min.y, -center.z).multiplyScalar(0.001);
  root.scale.setScalar(0.001);
  if (groundOffsetMm) root.userData.groundY = groundOffsetMm * 0.001;
  root.updateMatrixWorld(true);

  const data = await new GLTFExporter().parseAsync(root, { binary: true });
  const rawBuffer = await optimizeGlbBuffer(Buffer.from(data));
  const compressed = gzipSync(rawBuffer, { level: 9 });

  const destination = path.resolve(outFile);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, compressed);

  const sizeMm = bounds.getSize(new THREE.Vector3()).toArray().map(v => Number(v.toFixed(1)));
  console.log(
    JSON.stringify({
      model: modelName,
      components: componentIndex,
      drawCalls,
      materials: materialCache.size,
      sizeMm,
      beforeTris: Math.round(beforeTris),
      afterTris: Math.round(afterTris),
      rawMB: Number((rawBuffer.length / 1024 / 1024).toFixed(2)),
      gzipMB: Number((compressed.length / 1024 / 1024).toFixed(2)),
      outFile: destination,
    }, null, 2),
  );
}
