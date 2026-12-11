import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

let loader: GLTFLoader | null = null;
let roomTemplate: RoomEnvironment | null = null;

// Stagger direct WebGL context + PMREM creation by one frame per viewer so initial load stays jank-free
// while every viewer keeps its own native zero-copy hardware WebGL swapchain.
let slotChain: Promise<void> = Promise.resolve();

export function getSharedLoader(): GLTFLoader {
  if (!loader) {
    loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
  }
  return loader;
}

export function getSharedRoomTemplate(): RoomEnvironment {
  if (!roomTemplate) {
    roomTemplate = new RoomEnvironment();
  }
  return roomTemplate;
}

export function acquireInitSlot(signal: AbortSignal): Promise<void> {
  const next = slotChain.then(
    () =>
      new Promise<void>(resolve => {
        if (signal.aborted) {
          resolve();
          return;
        }
        requestAnimationFrame(() => resolve());
      }),
  );
  slotChain = next.catch(() => {});
  return next;
}
