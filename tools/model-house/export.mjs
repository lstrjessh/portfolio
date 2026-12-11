import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import * as THREE from '../scanner/node_modules/three/build/three.module.js';
import { mergeGeometries } from '../scanner/node_modules/three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFExporter } from '../scanner/node_modules/three/examples/jsm/exporters/GLTFExporter.js';
import { MeshoptSimplifier } from '../scanner/node_modules/meshoptimizer/index.js';
import { optimizeGlbBuffer } from '../lib/meshopt-glb.mjs';

// GLTFExporter uses FileReader for binary buffers; Node provides Blob.arrayBuffer().
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(data => { this.result = data; this.onloadend?.(); });
  }
};

function snapFloat(value, scale) {
  return Math.round(value * scale) / scale;
}

function packGeometry(positions, normals, indices, remap, count) {
  const outPos = new Float32Array(count * 3);
  const outNrm = new Float32Array(count * 3);
  for (let old = 0; old < remap.length; old++) {
    const dst = remap[old];
    if (dst === 0xffffffff) continue;
    const o3 = old * 3;
    const d3 = dst * 3;
    outPos[d3] = snapFloat(positions[o3], 128);
    outPos[d3 + 1] = snapFloat(positions[o3 + 1], 128);
    outPos[d3 + 2] = snapFloat(positions[o3 + 2], 128);
    outNrm[d3] = normals[o3];
    outNrm[d3 + 1] = normals[o3 + 1];
    outNrm[d3 + 2] = normals[o3 + 2];
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(outNrm, 3));
  geometry.setIndex(new THREE.BufferAttribute(count <= 65535 ? new Uint16Array(indices) : indices, 1));
  return geometry;
}

const input = path.resolve(process.argv[2] || '.cache/model-house/assembly.json');
const result = JSON.parse(fs.readFileSync(input, 'utf8'));
const appearances = JSON.parse(fs.readFileSync(path.join(path.dirname(input), 'colors.json'), 'utf8'));
if (!result.success || !result.meshes.length) throw new Error('No imported house geometry.');
const components = [
  { name: 'Toilet', ids: [0, 1] },
  { name: 'Bathroom sink', ids: [2] },
  ...Array.from({ length: 6 }, (_, panel) => ({ name: `Solar panel ${panel + 1}`, ids: Array.from({ length: 5 }, (_, part) => 3 + panel * 5 + part), offset: [0, 0, 34] })),
  { name: 'TV cabinet', ids: [33, 34, 35, 36] },
  { name: 'Ground-floor doors', ids: [37, 38, 39] },
  { name: 'Staircase', ids: [40] },
  { name: 'Upper-floor door', ids: [41], offset: [0, 0, 16] },
  { name: 'Roof', ids: [42], offset: [0, 0, 34] },
  { name: 'Side wall', ids: [43], offset: [-16, 0, 0] },
  { name: 'Ground-floor structure', ids: [44] },
  { name: 'Upper-floor structure', ids: [45], offset: [0, 0, 16] },
];
const used = components.flatMap(component => component.ids).sort((a, b) => a - b);
if (used.length !== result.meshes.length || used.some((id, i) => id !== i)) throw new Error('Source hierarchy changed; review component assignments.');
await MeshoptSimplifier.ready;
const model = new THREE.Group(); model.name = 'Model House'; model.rotation.x = -Math.PI / 2;
let before = 0, after = 0, drawCalls = 0;
const materialCache = new Map();
for (const [componentId, component] of components.entries()) {
  const group = new THREE.Group(); group.name = component.name;
  group.userData.label = component.name; group.userData.component = componentId;
  if (component.offset) group.userData.explode = component.offset;

  const byMat = new Map();
  for (const id of component.ids) {
    const source = result.meshes[id];
    const buckets = new Map();
    source.brep_faces.forEach((face, faceId) => {
      const rgb = appearances[id].faces[faceId];
      const key = rgb.join(',');
      if (!buckets.has(key)) buckets.set(key, { rgb, indices: [] });
      const indices = buckets.get(key).indices;
      for (let index = face.first * 3; index < (face.last + 1) * 3; index++) indices.push(source.index.array[index]);
    });
    if ([...buckets.values()].reduce((sum, bucket) => sum + bucket.indices.length, 0) !== source.index.array.length) throw new Error(`Face ranges do not cover source mesh ${id}`);
    for (const { rgb, indices } of buckets.values()) {
      const compactIndices = new Uint32Array(indices);
      const [initialRemap, initialCount] = MeshoptSimplifier.compactMesh(compactIndices);
      let posArr = new Float32Array(initialCount * 3);
      let nrmArr = new Float32Array(initialCount * 3);
      for (let old = 0; old < initialRemap.length; old++) {
        const dst = initialRemap[old];
        if (dst === 0xffffffff) continue;
        for (let axis = 0; axis < 3; axis++) {
          posArr[dst * 3 + axis] = source.attributes.position.array[old * 3 + axis];
          if (source.attributes.normal) nrmArr[dst * 3 + axis] = source.attributes.normal.array[old * 3 + axis];
        }
      }
      let geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
      if (source.attributes.normal) geometry.setAttribute('normal', new THREE.BufferAttribute(nrmArr, 3));
      geometry.setIndex(new THREE.BufferAttribute(compactIndices, 1));
      if (!source.attributes.normal) {
        geometry.computeVertexNormals();
        nrmArr = geometry.attributes.normal.array;
      }

      const triCount = compactIndices.length / 3;
      before += triCount;
      const solar = component.name.startsWith('Solar panel');
      const minTris = solar ? 300 : component.name === 'Toilet' ? 400 : 4000;
      const ratio = solar ? 0.08 : component.name === 'Toilet' ? 0.2 : 0.35;
      const err = solar ? 0.012 : component.name === 'Toilet' ? 0.006 : 0.001;

      if (triCount >= minTris) {
        const [reduced] = MeshoptSimplifier.simplifyWithAttributes(
          compactIndices,
          posArr, 3,
          nrmArr, 3,
          [0.5, 0.5, 0.5],
          null,
          Math.max(12, Math.floor((compactIndices.length * ratio) / 3) * 3),
          err,
          ['Permissive'],
        );
        const [remap, count] = MeshoptSimplifier.compactMesh(reduced);
        geometry.dispose();
        geometry = packGeometry(posArr, nrmArr, reduced, remap, count);
      } else {
        const identity = Uint32Array.from({ length: initialCount }, (_, i) => i);
        geometry.dispose();
        geometry = packGeometry(posArr, nrmArr, compactIndices, identity, initialCount);
      }

      const cellSurface = solar && (id - 3) % 5 === 4 && rgb.every((value, axis) => value === appearances[id].body[axis]);
      const glass = solar && !cellSurface && rgb[0] > .7 && rgb[0] < .95 && rgb[1] > .7 && rgb[2] > .8;
      const solarFrame = solar && !cellSurface && !glass && rgb[0] > .45 && rgb[0] < .75;
      const solarBacking = solar && !cellSurface && !glass && rgb[0] <= .2;

      let matSpec;
      if (solar) {
        if (cellSurface) matSpec = { color: '#24466b', roughness: .24, metalness: .3 };
        else if (glass) matSpec = { color: '#a8d4e6', roughness: .08, metalness: .1, transparent: true, opacity: .16 };
        else if (solarFrame) matSpec = { color: '#c4ced2', roughness: .28, metalness: .72 };
        else if (solarBacking) matSpec = { color: '#39444c', roughness: .46, metalness: .2 };
        else matSpec = { color: '#d0dade', roughness: .34, metalness: .3 };
      } else if (component.name === 'Roof') {
        matSpec = { color: '#8f9ea4', roughness: .46, metalness: .22 };
      } else if (component.name === 'Side wall') {
        matSpec = { color: '#bcc7c4', roughness: .66, metalness: .02 };
      } else if (component.name === 'Ground-floor structure') {
        matSpec = { color: '#d4ddd9', roughness: .68, metalness: 0 };
      } else if (component.name === 'Upper-floor structure') {
        matSpec = { color: '#e2e8e5', roughness: .64, metalness: 0 };
      } else if (component.name === 'Ground-floor doors' || component.name === 'Upper-floor door') {
        matSpec = { color: '#b49572', roughness: .54, metalness: .02 };
      } else if (component.name === 'Staircase') {
        matSpec = { color: '#c2a482', roughness: .54, metalness: .02 };
      } else if (component.name === 'TV cabinet') {
        matSpec = { color: '#7d6854', roughness: .5, metalness: .04 };
      } else if (component.name === 'Toilet') {
        matSpec = { color: '#e2e8ea', roughness: .16, metalness: .04 };
      } else if (component.name === 'Bathroom sink') {
        matSpec = { color: '#c6d6de', roughness: .22, metalness: .08 };
      } else {
        matSpec = { color: new THREE.Color().setRGB(...rgb, THREE.SRGBColorSpace).getStyle(), roughness: .65, metalness: 0 };
      }

      const key = JSON.stringify(matSpec);
      if (!materialCache.has(key)) {
        materialCache.set(key, new THREE.MeshStandardMaterial({
          color: new THREE.Color(matSpec.color),
          roughness: matSpec.roughness,
          metalness: matSpec.metalness,
          side: THREE.DoubleSide,
          transparent: Boolean(matSpec.transparent),
          opacity: matSpec.opacity ?? 1,
          depthWrite: !matSpec.transparent,
        }));
      }
      if (!byMat.has(key)) byMat.set(key, { material: materialCache.get(key), geoms: [] });
      byMat.get(key).geoms.push(geometry);
    }
  }

  for (const { material, geoms } of byMat.values()) {
    const merged = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false);
    if (geoms.length > 1) {
      for (const g of geoms) g.dispose();
      if (merged.attributes.position.count <= 65535 && merged.index.array instanceof Uint32Array) {
        merged.setIndex(new THREE.BufferAttribute(new Uint16Array(merged.index.array), 1));
      }
    }
    after += merged.index.count / 3;
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = component.name;
    group.add(mesh);
    drawCalls++;
  }
  model.add(group);
}
model.updateMatrixWorld(true);
const bounds = new THREE.Box3().setFromObject(model), center = bounds.getCenter(new THREE.Vector3());
model.position.set(-center.x, -bounds.min.y, -center.z).multiplyScalar(.001);
model.scale.setScalar(.001); model.updateMatrixWorld(true);
const data = await new GLTFExporter().parseAsync(model, { binary: true });
const optRaw = await optimizeGlbBuffer(Buffer.from(data));
const compressed = gzipSync(optRaw, { level: 9 });
const destination = path.resolve('public/model-house'); fs.mkdirSync(destination, { recursive: true });
fs.writeFileSync(path.join(destination, 'model.glb.gz'), compressed);
console.log(JSON.stringify({ components: components.length, drawCalls, materials: materialCache.size, before: Math.round(before), after: Math.round(after), rawMB: +(optRaw.length / 1024 / 1024).toFixed(2), gzipMB: +(compressed.length / 1024 / 1024).toFixed(2) }));
