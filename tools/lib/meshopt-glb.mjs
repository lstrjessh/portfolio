import { MeshoptEncoder } from '../scanner/node_modules/meshoptimizer/index.js';

const COMPONENT_SIZES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COUNTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

function pad4(n) {
  return (n + 3) & ~3;
}

function readAccessor(json, bin, accessorIndex) {
  const acc = json.accessors[accessorIndex];
  const bv = json.bufferViews[acc.bufferView];
  const compSize = COMPONENT_SIZES[acc.componentType];
  const numComps = TYPE_COUNTS[acc.type];
  const elemSize = compSize * numComps;
  const stride = bv.byteStride || elemSize;
  const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);

  const Typed = {
    5120: Int8Array,
    5121: Uint8Array,
    5122: Int16Array,
    5123: Uint16Array,
    5125: Uint32Array,
    5126: Float32Array,
  }[acc.componentType];

  const out = new Typed(acc.count * numComps);
  if (stride === elemSize) {
    const copy = new Uint8Array(out.buffer);
    copy.set(bin.subarray(start, start + acc.count * elemSize));
  } else {
    const outBytes = new Uint8Array(out.buffer);
    for (let i = 0; i < acc.count; i++) {
      outBytes.set(bin.subarray(start + i * stride, start + i * stride + elemSize), i * elemSize);
    }
  }
  return { acc, data: out };
}

function addExtension(list, name) {
  if (!list.includes(name)) list.push(name);
}

/**
 * Post-process a standard GLB buffer into a KHR_mesh_quantization + EXT_meshopt_compression GLB.
 * Preserves all node names, userData/extras (labels, explode vectors, component IDs), materials, and hierarchy.
 */
export async function optimizeGlbBuffer(rawGlb, { posBits = 14, normalBits = 8 } = {}) {
  await MeshoptEncoder.ready;

  const buf = Buffer.isBuffer(rawGlb) ? rawGlb : Buffer.from(rawGlb);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('Not a GLB file');

  let offset = 12;
  let json = null;
  let bin = null;
  while (offset < buf.length) {
    const chunkLen = buf.readUInt32LE(offset);
    const chunkType = buf.readUInt32LE(offset + 4);
    const chunkData = buf.subarray(offset + 8, offset + 8 + chunkLen);
    if (chunkType === 0x4e4f534a) json = JSON.parse(chunkData.toString('utf8'));
    else if (chunkType === 0x004e4942) bin = chunkData;
    offset += 8 + chunkLen;
  }
  if (!json || !bin) throw new Error('GLB missing JSON or BIN chunk');

  const newBinChunks = [];
  let binOffset = 0;
  const newBufferViews = [];
  const newAccessors = [];
  let maxFallbackBytes = 0;

  const appendBin = (bytes) => {
    const start = binOffset;
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    newBinChunks.push(u8);
    binOffset += u8.byteLength;
    const pad = pad4(binOffset) - binOffset;
    if (pad > 0) {
      newBinChunks.push(new Uint8Array(pad));
      binOffset += pad;
    }
    return { byteOffset: start, byteLength: u8.byteLength };
  };

  const addCompressedView = (encodedBytes, count, byteStride, mode, target, filter) => {
    const { byteOffset, byteLength } = appendBin(encodedBytes);
    const uncompressedSize = count * byteStride;
    if (uncompressedSize > maxFallbackBytes) maxFallbackBytes = uncompressedSize;
    const ext = {
      buffer: 0,
      byteOffset,
      byteLength,
      byteStride,
      count,
      mode,
    };
    if (filter) ext.filter = filter;
    const bv = {
      buffer: 1,
      byteLength: uncompressedSize,
      extensions: { EXT_meshopt_compression: ext },
    };
    if (target) bv.target = target;
    if (mode === 'ATTRIBUTES') bv.byteStride = byteStride;
    const index = newBufferViews.length;
    newBufferViews.push(bv);
    return index;
  };

  const copyRawAccessor = (oldAccessorIdx, target) => {
    const { acc, data } = readAccessor(json, bin, oldAccessorIdx);
    const u8 = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const { byteOffset, byteLength } = appendBin(u8);
    const bvIndex = newBufferViews.length;
    const bv = { buffer: 0, byteOffset, byteLength };
    if (target) bv.target = target;
    newBufferViews.push(bv);
    const newAcc = {
      ...acc,
      bufferView: bvIndex,
      byteOffset: 0,
    };
    const index = newAccessors.length;
    newAccessors.push(newAcc);
    return index;
  };

  const maxQ = (1 << posBits) - 1;
  const meshTransforms = new Map(); // meshIndex -> { origin: [x,y,z], scale }

  // Pass 1: compute unified quantization box per mesh and encode primitives.
  const meshes = json.meshes || [];
  for (let mIdx = 0; mIdx < meshes.length; mIdx++) {
    const mesh = meshes[mIdx];
    let canQuantizeMesh = mesh.primitives.length > 0;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];

    const primReads = mesh.primitives.map(prim => {
      if ((prim.mode !== undefined && prim.mode !== 4) || prim.attributes?.POSITION === undefined) {
        canQuantizeMesh = false;
        return null;
      }
      const pos = readAccessor(json, bin, prim.attributes.POSITION);
      if (pos.acc.componentType !== 5126 || pos.acc.type !== 'VEC3') {
        canQuantizeMesh = false;
        return null;
      }
      for (let i = 0; i < pos.data.length; i += 3) {
        const x = pos.data[i], y = pos.data[i + 1], z = pos.data[i + 2];
        if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x;
        if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y;
        if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z;
      }
      const nrm = prim.attributes.NORMAL !== undefined ? readAccessor(json, bin, prim.attributes.NORMAL) : null;
      const idx = prim.indices !== undefined ? readAccessor(json, bin, prim.indices) : null;
      return { prim, pos, nrm, idx };
    });

    const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
    if (!canQuantizeMesh || !Number.isFinite(extent)) {
      // Fallback: copy accessors raw
      for (const prim of mesh.primitives) {
        for (const [attr, oldIdx] of Object.entries(prim.attributes)) {
          prim.attributes[attr] = copyRawAccessor(oldIdx, 34962);
        }
        if (prim.indices !== undefined) prim.indices = copyRawAccessor(prim.indices, 34963);
      }
      continue;
    }

    const scale = extent > 0 ? extent / maxQ : 1;
    const invScale = extent > 0 ? maxQ / extent : 0;
    meshTransforms.set(mIdx, { origin: [min[0], min[1], min[2]], scale });

    for (const entry of primReads) {
      const { prim, pos, nrm, idx } = entry;
      let vertCount = pos.acc.count;
      let posF32 = pos.data;
      let nrmF32 = nrm && nrm.acc.componentType === 5126 && nrm.acc.type === 'VEC3' ? nrm.data : null;
      let indicesU32 = idx ? new Uint32Array(idx.data) : null;
      let remap = null;

      // Optimize vertex & triangle order for meshopt compression + GPU vertex cache.
      if (indicesU32 && indicesU32.length > 0 && indicesU32.length % 3 === 0) {
        const [vRemap, uniqueCount] = MeshoptEncoder.reorderMesh(indicesU32, true, true);
        remap = vRemap;
        const newPos = new Float32Array(uniqueCount * 3);
        const newNrm = nrmF32 ? new Float32Array(uniqueCount * 3) : null;
        for (let oldV = 0; oldV < vertCount; oldV++) {
          const newV = vRemap[oldV];
          if (newV === 0xffffffff) continue;
          const o3 = oldV * 3, n3 = newV * 3;
          newPos[n3] = posF32[o3];
          newPos[n3 + 1] = posF32[o3 + 1];
          newPos[n3 + 2] = posF32[o3 + 2];
          if (newNrm) {
            newNrm[n3] = nrmF32[o3];
            newNrm[n3 + 1] = nrmF32[o3 + 1];
            newNrm[n3 + 2] = nrmF32[o3 + 2];
          }
        }
        posF32 = newPos;
        nrmF32 = newNrm;
        vertCount = uniqueCount;
      }

      // Quantize POSITION to UNSIGNED_SHORT VEC3 padded to 8-byte stride (4 x Uint16).
      const qPos = new Uint16Array(vertCount * 4);
      const qMin = [maxQ, maxQ, maxQ];
      const qMax = [0, 0, 0];
      for (let v = 0; v < vertCount; v++) {
        const s3 = v * 3, d4 = v * 4;
        const qx = Math.min(maxQ, Math.max(0, Math.round((posF32[s3] - min[0]) * invScale)));
        const qy = Math.min(maxQ, Math.max(0, Math.round((posF32[s3 + 1] - min[1]) * invScale)));
        const qz = Math.min(maxQ, Math.max(0, Math.round((posF32[s3 + 2] - min[2]) * invScale)));
        qPos[d4] = qx; qPos[d4 + 1] = qy; qPos[d4 + 2] = qz; qPos[d4 + 3] = 0;
        if (qx < qMin[0]) qMin[0] = qx; if (qx > qMax[0]) qMax[0] = qx;
        if (qy < qMin[1]) qMin[1] = qy; if (qy > qMax[1]) qMax[1] = qy;
        if (qz < qMin[2]) qMin[2] = qz; if (qz > qMax[2]) qMax[2] = qz;
      }
      const posEncoded = MeshoptEncoder.encodeGltfBuffer(
        new Uint8Array(qPos.buffer),
        vertCount,
        8,
        'ATTRIBUTES',
      );
      const posBvIdx = addCompressedView(posEncoded, vertCount, 8, 'ATTRIBUTES', 34962);
      const posAccIdx = newAccessors.length;
      newAccessors.push({
        bufferView: posBvIdx,
        componentType: 5123, // UNSIGNED_SHORT
        count: vertCount,
        type: 'VEC3',
        min: qMin,
        max: qMax,
      });

      const newAttrs = { POSITION: posAccIdx };

      // Quantize NORMAL via octahedral filter (4-byte stride, signed BYTE normalized).
      if (nrmF32) {
        const paddedNrm = new Float32Array(vertCount * 4);
        for (let v = 0; v < vertCount; v++) {
          const s3 = v * 3, d4 = v * 4;
          paddedNrm[d4] = nrmF32[s3];
          paddedNrm[d4 + 1] = nrmF32[s3 + 1];
          paddedNrm[d4 + 2] = nrmF32[s3 + 2];
          paddedNrm[d4 + 3] = 0;
        }
        const octBytes = MeshoptEncoder.encodeFilterOct(paddedNrm, vertCount, 4, normalBits);
        const nrmEncoded = MeshoptEncoder.encodeGltfBuffer(octBytes, vertCount, 4, 'ATTRIBUTES');
        const nrmBvIdx = addCompressedView(nrmEncoded, vertCount, 4, 'ATTRIBUTES', 34962, 'OCTAHEDRAL');
        const nrmAccIdx = newAccessors.length;
        newAccessors.push({
          bufferView: nrmBvIdx,
          componentType: 5120, // BYTE
          normalized: true,
          count: vertCount,
          type: 'VEC3',
        });
        newAttrs.NORMAL = nrmAccIdx;
      }

      // Preserve any other attributes if present (e.g. TEXCOORD_0) remapped to match reorderMesh.
      for (const [attr, oldIdx] of Object.entries(prim.attributes)) {
        if (attr === 'POSITION' || attr === 'NORMAL') continue;
        if (!remap) {
          newAttrs[attr] = copyRawAccessor(oldIdx, 34962);
        } else {
          const other = readAccessor(json, bin, oldIdx);
          const numComps = TYPE_COUNTS[other.acc.type];
          const remapped = new other.data.constructor(vertCount * numComps);
          for (let oldV = 0; oldV < other.acc.count; oldV++) {
            const newV = remap[oldV];
            if (newV === 0xffffffff) continue;
            for (let c = 0; c < numComps; c++) {
              remapped[newV * numComps + c] = other.data[oldV * numComps + c];
            }
          }
          const u8 = new Uint8Array(remapped.buffer);
          const { byteOffset, byteLength } = appendBin(u8);
          const bvIndex = newBufferViews.length;
          newBufferViews.push({ buffer: 0, byteOffset, byteLength, target: 34962 });
          const accIndex = newAccessors.length;
          newAccessors.push({ ...other.acc, bufferView: bvIndex, byteOffset: 0, count: vertCount });
          newAttrs[attr] = accIndex;
        }
      }
      prim.attributes = newAttrs;

      // Compress indices with EXT_meshopt_compression TRIANGLES mode.
      if (indicesU32) {
        const useU16 = vertCount <= 65535;
        const idxTyped = useU16 ? new Uint16Array(indicesU32) : indicesU32;
        const idxStride = useU16 ? 2 : 4;
        const idxEncoded = MeshoptEncoder.encodeGltfBuffer(
          new Uint8Array(idxTyped.buffer),
          idxTyped.length,
          idxStride,
          'TRIANGLES',
        );
        const idxBvIdx = addCompressedView(idxEncoded, idxTyped.length, idxStride, 'TRIANGLES', 34963);
        const idxAccIdx = newAccessors.length;
        newAccessors.push({
          bufferView: idxBvIdx,
          componentType: useU16 ? 5123 : 5125,
          count: idxTyped.length,
          type: 'SCALAR',
        });
        prim.indices = idxAccIdx;
      }
    }
  }

  // Copy any image/non-mesh bufferViews if present.
  if (json.images) {
    for (const img of json.images) {
      if (img.bufferView !== undefined) {
        const oldBv = json.bufferViews[img.bufferView];
        const rawBytes = bin.subarray(oldBv.byteOffset || 0, (oldBv.byteOffset || 0) + oldBv.byteLength);
        const { byteOffset, byteLength } = appendBin(rawBytes);
        img.bufferView = newBufferViews.length;
        newBufferViews.push({ buffer: 0, byteOffset, byteLength });
      }
    }
  }

  // Pass 2: attach dequantization transform (origin + uniform scale) to nodes referencing quantized meshes.
  // Inserting a lightweight child mesh node guarantees parent node transforms & userData.explode remain untouched.
  const nodes = json.nodes || [];
  const originalNodeCount = nodes.length;
  for (let nIdx = 0; nIdx < originalNodeCount; nIdx++) {
    const node = nodes[nIdx];
    if (node.mesh === undefined || !meshTransforms.has(node.mesh)) continue;
    const { origin, scale } = meshTransforms.get(node.mesh);
    const hasCustomTransform = Boolean(node.translation || node.rotation || node.scale || node.matrix);
    const hasExtras = Boolean(node.extras && Object.keys(node.extras).length > 0);
    if (!hasCustomTransform && !hasExtras && !node.children?.length) {
      node.translation = origin;
      node.scale = [scale, scale, scale];
    } else {
      const childIdx = nodes.length;
      nodes.push({
        mesh: node.mesh,
        translation: origin,
        scale: [scale, scale, scale],
      });
      delete node.mesh;
      node.children = node.children ? [...node.children, childIdx] : [childIdx];
    }
  }

  json.bufferViews = newBufferViews;
  json.accessors = newAccessors;
  json.buffers = [
    { byteLength: binOffset },
    ...(maxFallbackBytes > 0
      ? [{ byteLength: maxFallbackBytes, extensions: { EXT_meshopt_compression: { fallback: true } } }]
      : []),
  ];
  json.extensionsUsed = json.extensionsUsed || [];
  json.extensionsRequired = json.extensionsRequired || [];
  if (meshTransforms.size > 0) {
    addExtension(json.extensionsUsed, 'KHR_mesh_quantization');
    addExtension(json.extensionsRequired, 'KHR_mesh_quantization');
  }
  if (maxFallbackBytes > 0) {
    addExtension(json.extensionsUsed, 'EXT_meshopt_compression');
    addExtension(json.extensionsRequired, 'EXT_meshopt_compression');
  }

  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = pad4(jsonBytes.length) - jsonBytes.length;
  const jsonChunk = jsonPad > 0 ? Buffer.concat([jsonBytes, Buffer.alloc(jsonPad, 0x20)]) : jsonBytes;
  const binBuf = Buffer.concat(newBinChunks);

  const totalLength = 12 + 8 + jsonChunk.length + 8 + binBuf.length;
  const out = Buffer.allocUnsafe(totalLength);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLength, 8);
  out.writeUInt32LE(jsonChunk.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonChunk.copy(out, 20);
  const binHeader = 20 + jsonChunk.length;
  out.writeUInt32LE(binBuf.length, binHeader);
  out.writeUInt32LE(0x004e4942, binHeader + 4);
  binBuf.copy(out, binHeader + 8);
  return out;
}
