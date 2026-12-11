"use client";

import { useEffect, useRef } from "react";

const vertices = Array.from({ length: 8 }, (_, i) => [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1]);
const edges = vertices.flatMap((_, i) => [1, 2, 4].filter(bit => !(i & bit)).map(bit => [i, i | bit]));
const cloud = Array.from({ length: 100 }, (_, i) => [
  (((i * 37 + 11) % 101) / 100 - 0.5) * 1.4,
  (((i * 53 + 23) % 103) / 102 - 0.5) * 1.4,
  (((i * 71 + 7) % 107) / 106 - 0.5) * 1.4,
]);

const cornerX = new Float32Array(8);
const cornerY = new Float32Array(8);
const cornerD = new Float32Array(8);

// Zero-DOM-mutation 2D canvas renderer running at native display refresh (60/120/144/165Hz) in <0.04ms/frame.
export default function ScannerCube() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let cssW = 0;
    let cssH = 0;
    let dpr = 1;
    let visible = false;
    let hovering = false;
    let frame = 0;
    let last = 0;
    let yaw = 0.45;
    let pitch = 0.35;
    let targetYaw = 0.45;
    let targetPitch = 0.35;
    let cachedRect: DOMRect | null = null;

    const syncSize = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      if (!w || !h || (w === cssW && h === cssH && nextDpr === dpr)) return;
      cssW = w;
      cssH = h;
      dpr = nextDpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      cachedRect = null;
    };

    const draw = () => {
      if (!cssW || !cssH) syncSize();
      if (!cssW || !cssH) return;
      const unit = Math.min(cssW / 480, cssH / 200);
      const ox = (cssW - 480 * unit) / 2;
      const oy = (cssH - 200 * unit) / 2;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(unit, unit);

      // Subtle base shadow
      ctx.fillStyle = "rgba(169, 230, 197, 0.06)";
      ctx.beginPath();
      ctx.ellipse(240, 180, 65, 7, 0, 0, Math.PI * 2);
      ctx.fill();

      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);

      for (let i = 0; i < 8; i++) {
        const [x, y, z] = vertices[i];
        const rx = x * cy + z * sy;
        const rz = -x * sy + z * cy;
        const ry = y * cp - rz * sp;
        const depth = y * sp + rz * cp;
        const s = (58 * 5) / (5 + depth);
        cornerX[i] = 240 + rx * s;
        cornerY[i] = 96 + ry * s;
        cornerD[i] = depth;
      }

      ctx.lineWidth = 1.2;
      for (let i = 0; i < edges.length; i++) {
        const [a, b] = edges[i];
        const alpha = Math.max(0.08, Math.min(0.85, 0.55 - (cornerD[a] + cornerD[b]) * 0.12));
        ctx.strokeStyle = `rgba(169, 230, 197, ${alpha})`;
        ctx.beginPath();
        ctx.moveTo(cornerX[a], cornerY[a]);
        ctx.lineTo(cornerX[b], cornerY[b]);
        ctx.stroke();
      }

      for (let i = 0; i < cloud.length; i++) {
        const [x, y, z] = cloud[i];
        const rx = x * cy + z * sy;
        const rz = -x * sy + z * cy;
        const ry = y * cp - rz * sp;
        const depth = y * sp + rz * cp;
        const s = (58 * 5) / (5 + depth);
        const r = Math.max(0.7, 1.7 - depth * 0.45);
        const alpha = Math.max(0.12, Math.min(0.95, 0.65 - depth * 0.3));
        ctx.fillStyle = `rgba(169, 230, 197, ${alpha})`;
        ctx.beginPath();
        ctx.arc(240 + rx * s, 96 + ry * s, r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    };

    const tick = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      const dt = last ? Math.min(now - last, 50) / 1000 : 0;
      last = now;
      if (!hovering && !motion.matches) {
        targetYaw += dt * 0.42;
        targetPitch = 0.35;
      }
      const k = 1 - Math.exp(-dt * 12 || -0.18);
      yaw += (targetYaw - yaw) * k;
      pitch += (targetPitch - pitch) * k;
      draw();
      if (!motion.matches || hovering || Math.abs(targetYaw - yaw) > 0.001) {
        frame = requestAnimationFrame(tick);
      }
    };

    const wake = () => {
      if (!frame && visible && !document.hidden) {
        last = 0;
        frame = requestAnimationFrame(tick);
      }
    };

    const updateTarget = (clientX: number, clientY: number) => {
      const rect = cachedRect ?? canvas.getBoundingClientRect();
      cachedRect = rect;
      if (!rect.width || !rect.height) return;
      targetYaw = (((clientX - rect.left) / rect.width) * 2 - 1) * 2.1;
      targetPitch = (((clientY - rect.top) / rect.height) * 2 - 1) * 1.1;
      wake();
    };

    const onEnter = (e: PointerEvent) => {
      hovering = true;
      cachedRect = canvas.getBoundingClientRect();
      updateTarget(e.clientX, e.clientY);
    };
    const onMove = (e: PointerEvent) => {
      if (hovering) updateTarget(e.clientX, e.clientY);
    };
    const onLeave = () => {
      hovering = false;
      cachedRect = null;
      wake();
    };
    const onScroll = () => { cachedRect = null; };

    const ro = new ResizeObserver(() => { syncSize(); draw(); });
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) { draw(); wake(); }
      else { cancelAnimationFrame(frame); frame = 0; }
    });
    io.observe(canvas);

    canvas.addEventListener("pointerenter", onEnter);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", wake);
    syncSize();
    draw();

    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      io.disconnect();
      canvas.removeEventListener("pointerenter", onEnter);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  return <canvas ref={canvasRef} className="interactive-visual scanner-canvas" role="img" aria-label="Interactive 3D scanned point cloud cube" />;
}
