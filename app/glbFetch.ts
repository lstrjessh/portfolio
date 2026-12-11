const MAX_CACHE_ENTRIES = 6;
const cache = new Map<string, Promise<ArrayBuffer>>();

function touch(src: string, entry: Promise<ArrayBuffer>) {
  cache.delete(src);
  cache.set(src, entry);
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

async function downloadAndDecompress(src: string): Promise<ArrayBuffer> {
  const response = await fetch(src);
  if (!response.ok || !response.body) throw new Error("The model could not load.");
  if (typeof DecompressionStream === "undefined") throw new Error("The 3D model is not supported in this browser.");
  return await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

export function prefetchGlb(src: string): Promise<ArrayBuffer> {
  const existing = cache.get(src);
  if (existing) {
    touch(src, existing);
    return existing;
  }
  const promise = downloadAndDecompress(src).catch(error => {
    if (cache.get(src) === promise) cache.delete(src);
    throw error;
  });
  touch(src, promise);
  return promise;
}

export async function fetchDecompressedGlb(src: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const data = await prefetchGlb(src);
  signal?.throwIfAborted();
  return data;
}
