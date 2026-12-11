"use client";

import { useEffect, useMemo, useRef, useState } from "react";

/* -------------------------------------------------------------------------- */
/* 02 / Portable Spectrophotometer — native-Hz Beer-Lambert spectrum scrub    */
/* -------------------------------------------------------------------------- */

const SPEC_X0 = 45;
const SPEC_X1 = 440;
const SPEC_Y_BASE = 165;
const SPEC_Y_TOP = 35;
const LAMBDA_MIN = 380;
const LAMBDA_MAX = 760;

const PEAKS = [
  { label: "λ₁", nm: 472, amp: 0.78, sigma: 18 },
  { label: "λ₂", nm: 606, amp: 0.94, sigma: 22 },
  { label: "λ₃", nm: 682, amp: 0.56, sigma: 16 },
];

function evalAbsorbance(nm: number): number {
  let a = 0.04;
  for (const p of PEAKS) {
    const d = (nm - p.nm) / p.sigma;
    a += p.amp * Math.exp(-0.5 * d * d);
  }
  return Math.min(1, a);
}

function nmToX(nm: number) {
  return SPEC_X0 + ((nm - LAMBDA_MIN) / (LAMBDA_MAX - LAMBDA_MIN)) * (SPEC_X1 - SPEC_X0);
}

function absToY(a: number) {
  return SPEC_Y_BASE - a * (SPEC_Y_BASE - SPEC_Y_TOP);
}

export function SpectroSimulator() {
  const svgRef = useRef<SVGSVGElement>(null);
  const vLineRef = useRef<SVGLineElement>(null);
  const hLineRef = useRef<SVGLineElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const readoutRef = useRef<SVGTextElement>(null);
  const peakRefs = useRef<(SVGGElement | null)[]>([]);
  const hoveringRef = useRef(false);
  const cachedRect = useRef<DOMRect | null>(null);

  const { linePath, fillPath } = useMemo(() => {
    const pts: string[] = [];
    for (let i = 0; i <= 96; i++) {
      const w = LAMBDA_MIN + (i / 96) * (LAMBDA_MAX - LAMBDA_MIN);
      pts.push(`${nmToX(w).toFixed(1)} ${absToY(evalAbsorbance(w)).toFixed(1)}`);
    }
    const line = `M${pts[0]}L${pts.slice(1).join(" ")}`;
    return {
      linePath: line,
      fillPath: `${line}L${SPEC_X1} ${SPEC_Y_BASE}H${SPEC_X0}Z`,
    };
  }, []);

  const paintNm = (nm: number, hovered: boolean) => {
    const a = evalAbsorbance(nm);
    const x = nmToX(nm).toFixed(1);
    const y = absToY(a).toFixed(1);
    if (vLineRef.current) {
      vLineRef.current.setAttribute("x1", x);
      vLineRef.current.setAttribute("x2", x);
      vLineRef.current.setAttribute("opacity", hovered ? "0.65" : "0.3");
      if (hovered) vLineRef.current.removeAttribute("stroke-dasharray");
      else vLineRef.current.setAttribute("stroke-dasharray", "3 3");
    }
    if (hLineRef.current) {
      hLineRef.current.setAttribute("y1", y);
      hLineRef.current.setAttribute("x2", x);
      hLineRef.current.setAttribute("y2", y);
      hLineRef.current.setAttribute("opacity", hovered ? "0.35" : "0.14");
    }
    if (dotRef.current) {
      dotRef.current.setAttribute("cx", x);
      dotRef.current.setAttribute("cy", y);
      dotRef.current.setAttribute("r", hovered ? "4.2" : "3");
    }
    if (readoutRef.current) {
      readoutRef.current.textContent = `λ ${Math.round(nm)} NM · A ${a.toFixed(2)}`;
      readoutRef.current.setAttribute("opacity", hovered ? "0.95" : "0.55");
    }
    for (let i = 0; i < PEAKS.length; i++) {
      const g = peakRefs.current[i];
      if (g) g.setAttribute("opacity", Math.abs(nm - PEAKS[i].nm) < 10 ? "1" : "0.45");
    }
  };

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    const host = svgRef.current;
    if (!host) return;
    let visible = false;
    let frame = 0;
    const start = performance.now();

    const tick = (now: number) => {
      frame = 0;
      if (!visible || document.hidden || hoveringRef.current) return;
      const phase = ((now - start) / 7000) % 1;
      const tri = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      paintNm(LAMBDA_MIN + 20 + tri * (LAMBDA_MAX - LAMBDA_MIN - 40), false);
      frame = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (!frame && visible && !document.hidden && !hoveringRef.current) frame = requestAnimationFrame(tick);
    };

    const obs = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) wake();
      else { cancelAnimationFrame(frame); frame = 0; }
    });
    obs.observe(host);
    const onScroll = () => { cachedRect.current = null; };
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", wake);
    const onLeave = () => { cachedRect.current = null; wake(); };
    host.addEventListener("pointerleave", onLeave);

    return () => {
      obs.disconnect();
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", wake);
      host.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(frame);
    };
  }, []);

  const updateFromClientX = (clientX: number) => {
    const rect = cachedRect.current ?? svgRef.current?.getBoundingClientRect() ?? null;
    cachedRect.current = rect;
    if (!rect || !rect.width) return;
    const svgX = ((clientX - rect.left) / rect.width) * 480;
    const t = Math.max(0, Math.min(1, (svgX - SPEC_X0) / (SPEC_X1 - SPEC_X0)));
    let nextNm = LAMBDA_MIN + t * (LAMBDA_MAX - LAMBDA_MIN);
    for (const p of PEAKS) {
      if (Math.abs(nextNm - p.nm) < 8) { nextNm = p.nm; break; }
    }
    paintNm(nextNm, true);
  };

  const initA = evalAbsorbance(606);
  const initX = Number(nmToX(606).toFixed(1));
  const initY = Number(absToY(initA).toFixed(1));

  return <svg
    ref={svgRef}
    className="interactive-visual"
    viewBox="0 0 480 200"
    fill="none"
    preserveAspectRatio="xMidYMid meet"
    role="img"
    aria-label="Interactive absorbance spectrum. Move across wavelength to inspect absorbance peaks."
    onPointerEnter={e => { hoveringRef.current = true; cachedRect.current = svgRef.current?.getBoundingClientRect() ?? null; updateFromClientX(e.clientX); }}
    onPointerMove={e => updateFromClientX(e.clientX)}
    onPointerLeave={() => { hoveringRef.current = false; }}
  >
    <g stroke="currentColor" strokeWidth="1.2">
      <path className="chart-grid" d="M45 35V165H440M45 120H440M45 75H440M140 35V165M240 35V165M340 35V165" />
      <path d={fillPath} stroke="none" fill="currentColor" opacity=".08" />
      <path d={linePath} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" opacity=".88" />
      {PEAKS.map((p, idx) => {
        const px = Number(nmToX(p.nm).toFixed(1));
        const py = Number(absToY(evalAbsorbance(p.nm)).toFixed(1));
        return <g key={p.label} ref={el => { peakRefs.current[idx] = el; }} opacity={p.nm === 606 ? 1 : 0.45}>
          <path strokeDasharray="2 5" opacity=".35" d={`M${px} ${py}V165`} />
          <circle cx={px} cy={py} r="2.8" fill="currentColor" />
          <text x={px} y={py - 10} textAnchor="middle">{p.label}</text>
        </g>;
      })}
      <line ref={vLineRef} x1={initX} y1={SPEC_Y_TOP} x2={initX} y2={SPEC_Y_BASE} opacity="0.3" strokeDasharray="3 3" />
      <line ref={hLineRef} x1={SPEC_X0} y1={initY} x2={initX} y2={initY} opacity="0.14" strokeDasharray="2 3" />
      <circle ref={dotRef} cx={initX} cy={initY} r="3" fill="currentColor" />
      <text x="45" y="25">ABSORBANCE</text>
      <text ref={readoutRef} x="440" y="25" textAnchor="end" opacity="0.55">
        {`λ 606 NM · A ${initA.toFixed(2)}`}
      </text>
      <text x="440" y="185" textAnchor="end">WAVELENGTH →</text>
    </g>
  </svg>;
}

/* -------------------------------------------------------------------------- */
/* 04 / 3D Shape Classifier — native-Hz 2D canvas cloud + SVG PointNet bars   */
/* -------------------------------------------------------------------------- */

type ShapeKind = "SPHERE" | "CUBE" | "CYLINDER";
const SHAPES: ShapeKind[] = ["SPHERE", "CUBE", "CYLINDER"];
const CLOUD_N = 64;

function generateCloud(kind: ShapeKind, n = CLOUD_N): Float32Array {
  const pts = new Float32Array(n * 3);
  if (kind === "SPHERE") {
    for (let i = 0; i < n; i++) {
      const y = 1 - (2 * (i + 0.5)) / n;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const th = i * 2.399963;
      pts[i * 3] = Math.cos(th) * r;
      pts[i * 3 + 1] = y;
      pts[i * 3 + 2] = Math.sin(th) * r;
    }
  } else if (kind === "CUBE") {
    const grid = [-0.78, -0.26, 0.26, 0.78];
    for (let i = 0; i < n; i++) {
      const face = i % 6;
      const cell = Math.floor(i / 6) % 16;
      const u = grid[cell % 4];
      const v = grid[Math.floor(cell / 4)];
      const s = 0.82;
      const p: [number, number, number] =
        face === 0 ? [s, u, v] :
        face === 1 ? [-s, u, v] :
        face === 2 ? [u, s, v] :
        face === 3 ? [u, -s, v] :
        face === 4 ? [u, v, s] : [u, v, -s];
      pts[i * 3] = p[0]; pts[i * 3 + 1] = p[1]; pts[i * 3 + 2] = p[2];
    }
  } else {
    for (let i = 0; i < n; i++) {
      if (i < 48) {
        const ring = Math.floor(i / 12);
        const y = -0.82 + (ring / 3) * 1.64;
        const th = ((i % 12) / 12) * Math.PI * 2 + ring * 0.25;
        pts[i * 3] = Math.cos(th) * 0.72;
        pts[i * 3 + 1] = y;
        pts[i * 3 + 2] = Math.sin(th) * 0.72;
      } else {
        const k = i - 48;
        const y = k < 8 ? -0.82 : 0.82;
        const th = ((k % 8) / 8) * Math.PI * 2;
        pts[i * 3] = Math.cos(th) * 0.42;
        pts[i * 3 + 1] = y;
        pts[i * 3 + 2] = Math.sin(th) * 0.42;
      }
    }
  }
  return pts;
}

const SHAPE_CLOUDS: Record<ShapeKind, Float32Array> = {
  SPHERE: generateCloud("SPHERE"),
  CUBE: generateCloud("CUBE"),
  CYLINDER: generateCloud("CYLINDER"),
};

const SHAPE_SCORES: Record<ShapeKind, Record<ShapeKind, number>> = {
  SPHERE: { SPHERE: 0.94, CUBE: 0.04, CYLINDER: 0.02 },
  CUBE: { SPHERE: 0.03, CUBE: 0.93, CYLINDER: 0.04 },
  CYLINDER: { SPHERE: 0.05, CUBE: 0.06, CYLINDER: 0.89 },
};

export function PointNetSimulator() {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shapeIdx, setShapeIdx] = useState(0);
  const [hovering, setHovering] = useState(false);
  const shapeIdxRef = useRef(0);
  const hoveringRef = useRef(false);
  const targetRot = useRef({ yaw: 0.4, pitch: 0.28 });
  const wakeRef = useRef<(() => void) | null>(null);
  const cachedRect = useRef<DOMRect | null>(null);

  useEffect(() => {
    shapeIdxRef.current = shapeIdx;
    wakeRef.current?.();
  }, [shapeIdx]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const curPts = new Float32Array(SHAPE_CLOUDS.SPHERE);
    let cssW = 0, cssH = 0, dpr = 1;
    let visible = false;
    let frame = 0;
    let last = 0;
    let yaw = 0.4;
    let pitch = 0.28;

    const syncSize = () => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      if (!w || !h || (w === cssW && h === cssH && nextDpr === dpr)) return;
      cssW = w; cssH = h; dpr = nextDpr;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      cachedRect.current = null;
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

      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);

      for (let i = 0; i < CLOUD_N; i++) {
        const x = curPts[i * 3];
        const y = curPts[i * 3 + 1];
        const z = curPts[i * 3 + 2];
        const rx = x * cy + z * sy;
        const rz = -x * sy + z * cy;
        const ry = y * cp - rz * sp;
        const depth = y * sp + rz * cp;
        const scale = 47 * (3.6 / (3.6 + depth));
        const r = Math.max(0.9, 1.9 - depth * 0.45);
        const alpha = Math.max(0.18, Math.min(0.95, 0.58 - depth * 0.28));
        ctx.fillStyle = `rgba(169, 230, 197, ${alpha})`;
        ctx.beginPath();
        ctx.arc(122 + rx * scale, 100 + ry * scale, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const tick = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      const dt = last ? Math.min(now - last, 50) / 1000 : 0;
      last = now;

      if (!hoveringRef.current && !reduced.matches) {
        targetRot.current.yaw += dt * 0.48;
        targetRot.current.pitch = 0.28 + Math.sin(now * 0.0007) * 0.12;
      }
      const k = 1 - Math.exp(-dt * 12 || -0.18);
      yaw += (targetRot.current.yaw - yaw) * k;
      pitch += (targetRot.current.pitch - pitch) * k;

      // Smoothly morph 3D coordinates when switching SPHERE -> CUBE -> CYLINDER.
      const dst = SHAPE_CLOUDS[SHAPES[shapeIdxRef.current]];
      let morphing = false;
      const mk = reduced.matches ? 1 : 1 - Math.exp(-dt * 14 || -0.22);
      for (let i = 0; i < curPts.length; i++) {
        const diff = dst[i] - curPts[i];
        if (Math.abs(diff) > 0.001) {
          curPts[i] += diff * mk;
          morphing = true;
        } else {
          curPts[i] = dst[i];
        }
      }

      draw();
      if (!reduced.matches || hoveringRef.current || morphing) {
        frame = requestAnimationFrame(tick);
      }
    };

    const wake = () => {
      if (!frame && visible && !document.hidden) {
        last = 0;
        frame = requestAnimationFrame(tick);
      }
    };
    wakeRef.current = wake;

    const ro = new ResizeObserver(() => { syncSize(); draw(); });
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) { draw(); wake(); }
      else { cancelAnimationFrame(frame); frame = 0; }
    });
    io.observe(canvas);
    const onScroll = () => { cachedRect.current = null; };
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", wake);
    syncSize();
    draw();

    return () => {
      cancelAnimationFrame(frame);
      wakeRef.current = null;
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  const activeShape = SHAPES[shapeIdx];
  const scores = SHAPE_SCORES[activeShape];

  const handleMove = (clientX: number, clientY: number) => {
    const rect = cachedRect.current ?? stageRef.current?.getBoundingClientRect() ?? null;
    cachedRect.current = rect;
    if (!rect || !rect.width) return;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
    targetRot.current = { yaw: nx * 2.1, pitch: ny * 1.1 };
    wakeRef.current?.();
  };

  return <div
    ref={stageRef}
    className="pointnet-stage interactive-visual interactive-clickable"
    role="button"
    tabIndex={0}
    aria-label={`3D Shape Classifier currently classifying ${activeShape}. Move to rotate point cloud, click to switch shape.`}
    onPointerEnter={e => { hoveringRef.current = true; setHovering(true); cachedRect.current = stageRef.current?.getBoundingClientRect() ?? null; handleMove(e.clientX, e.clientY); }}
    onPointerMove={e => handleMove(e.clientX, e.clientY)}
    onPointerLeave={() => { hoveringRef.current = false; setHovering(false); cachedRect.current = null; wakeRef.current?.(); }}
    onClick={() => setShapeIdx(i => (i + 1) % SHAPES.length)}
    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShapeIdx(i => (i + 1) % SHAPES.length); } }}
  >
    <canvas ref={canvasRef} className="pointnet-canvas" aria-hidden="true" />
    <svg viewBox="0 0 480 200" fill="none" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.2">
        <path className="chart-grid" d="M188 100h28m68 0h28" />
        <rect x="216" y="78" width="68" height="44" opacity=".55" />
        <text x="250" y="103" textAnchor="middle">POINTNET</text>
        {SHAPES.map((label, i) => {
          const y = 66 + i * 42;
          const prob = scores[label];
          const isTop = label === activeShape;
          return <g key={label}>
            <text x="322" y={y} opacity={isTop ? 0.95 : 0.4}>{label}</text>
            <text x="438" y={y} textAnchor="end" opacity={isTop ? 0.9 : 0.35}>{`${Math.round(prob * 100)}%`}</text>
            <path d={`M322 ${y + 12}h116`} strokeWidth="4" opacity=".12" />
            <path
              d={`M322 ${y + 12}h${(prob * 116).toFixed(1)}`}
              strokeWidth="4"
              opacity={isTop ? 0.9 : 0.3}
              style={{ transition: "all 240ms ease" }}
            />
          </g>;
        })}
        <text x="122" y="176" textAnchor="middle" opacity=".52">{hovering ? "CLICK TO SWITCH SHAPE" : "INPUT POINT CLOUD"}</text>
      </g>
    </svg>
  </div>;
}

/* -------------------------------------------------------------------------- */
/* 05 / 32-bit RISC Microprocessor — interactive 4-stage MIPS pipeline        */
/* -------------------------------------------------------------------------- */

const PROGRAM = [
  { pc: "0x0000", op: "LW  $t0,0($s0)", short: "LW $t0", hazard: false },
  { pc: "0x0004", op: "ADD $t1,$t0,$s1", short: "ADD $t1", hazard: true },
  { pc: "0x0008", op: "SUB $t2,$t1,$s2", short: "SUB $t2", hazard: true },
  { pc: "0x000C", op: "AND $t3,$t2,$t0", short: "AND $t3", hazard: false },
  { pc: "0x0010", op: "OR  $t4,$t3,$s3", short: "OR $t4", hazard: false },
  { pc: "0x0014", op: "SW  $t4,4($s0)", short: "SW $t4", hazard: false },
];

const STAGES = ["FETCH", "DECODE", "EXECUTE", "STORE"];

export function RiscPipelineSimulator() {
  const svgRef = useRef<SVGSVGElement>(null);
  const [cycle, setCycle] = useState(3);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    let visible = false;
    const host = svgRef.current;
    if (!host) return;
    const obs = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    obs.observe(host);
    const id = window.setInterval(() => {
      if (visible && !document.hidden) setCycle(c => c + 1);
    }, 1150);
    return () => { obs.disconnect(); window.clearInterval(id); };
  }, [paused]);

  const stageIns = STAGES.map((_, stageIdx) => {
    const idx = ((cycle - stageIdx) % PROGRAM.length + PROGRAM.length) % PROGRAM.length;
    return PROGRAM[idx];
  });
  const forwarding = stageIns[2].hazard;

  return <svg
    ref={svgRef}
    className="interactive-visual interactive-clickable"
    viewBox="0 0 480 200"
    fill="none"
    preserveAspectRatio="xMidYMid meet"
    role="button"
    tabIndex={0}
    aria-label="Interactive 4-stage RISC processor pipeline. Click to step the clock cycle."
    onPointerEnter={() => setPaused(true)}
    onPointerLeave={() => setPaused(false)}
    onClick={() => setCycle(c => c + 1)}
    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setCycle(c => c + 1); } }}
  >
    <g stroke="currentColor" strokeWidth="1.2">
      <text x="35" y="34" opacity=".6">{`CLK ${String(cycle).padStart(3, "0")} · PC ${stageIns[0].pc}`}</text>
      <text x="445" y="34" textAnchor="end" opacity={paused ? 0.9 : 0.45}>
        {paused ? "CLICK TO STEP CLK" : stageIns[0].op}
      </text>
      {STAGES.map((label, i) => {
        const x = 35 + i * 107;
        const ins = stageIns[i];
        const active = i === 2;
        return <g key={label}>
          <rect
            x={x}
            y="62"
            width="86"
            height="64"
            opacity={active ? 0.9 : 0.45}
            fill={active ? "currentColor" : "none"}
            fillOpacity={active ? 0.08 : 0}
          />
          <text x={x + 43} y="84" textAnchor="middle" opacity=".6">{label}</text>
          <text x={x + 43} y="109" textAnchor="middle" opacity=".95">{ins.short}</text>
          {i < 3 && <path d={`M${x + 86} 94h21m-5-4 5 4-5 4`} opacity=".5" />}
        </g>;
      })}
      <path d="M399 126V162H78V126" opacity=".2" />
      <path
        d="M292 126V146H185V126"
        opacity={forwarding ? 0.85 : 0.16}
        strokeDasharray={forwarding ? undefined : "3 3"}
      />
      {forwarding && <circle cx="238" cy="146" r="2.8" fill="currentColor" />}
      <text x="240" y="182" textAnchor="middle" opacity={forwarding ? 0.85 : 0.4}>
        {forwarding ? "EX → ID FORWARDING ACTIVE" : "WB → REGFILE FEEDBACK"}
      </text>
    </g>
  </svg>;
}

/* -------------------------------------------------------------------------- */
/* 06 / Drowsiness Detection — zero-rerender native-Hz EAR oscilloscope       */
/* -------------------------------------------------------------------------- */

const EAR_SAMPLES = 40;
const EAR_THRESHOLD = 0.2;

function autoEarAt(sec: number): number {
  const t = sec % 6.4;
  // Natural quick blink around t = 1.4s
  if (t > 1.32 && t < 1.56) {
    const b = Math.sin(((t - 1.32) / 0.24) * Math.PI);
    return 0.31 - b * 0.21;
  }
  // Prolonged drowsy droop around t = 3.2..5.0s
  if (t > 3.1 && t < 5.1) {
    const env = Math.sin(((t - 3.1) / 2.0) * Math.PI);
    const dip = Math.min(1, env * 1.45);
    return 0.31 - dip * 0.195 + Math.sin(sec * 5) * 0.008;
  }
  return 0.31 + Math.sin(sec * 2.1) * 0.012;
}

export function DrowsinessSimulator() {
  const svgRef = useRef<SVGSVGElement>(null);
  const eyesRef = useRef<SVGGElement>(null);
  const waveRef = useRef<SVGPathElement>(null);
  const readoutRef = useRef<SVGTextElement>(null);
  const [drowsy, setDrowsy] = useState(false);
  const drowsyRef = useRef(false);
  const manualEar = useRef<number | null>(null);
  const cachedRect = useRef<DOMRect | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    const host = svgRef.current;
    if (!host) return;

    const ring = new Float32Array(EAR_SAMPLES).fill(0.31);
    let head = 0;
    let curEar = 0.31;
    let belowSec = 0;
    let sampleAcc = 0;
    let visible = false;
    let frame = 0;
    let last = 0;
    const start = performance.now();

    const tick = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      const dt = last ? Math.min(now - last, 50) / 1000 : 0.016;
      last = now;

      const target = manualEar.current ?? autoEarAt((now - start) / 1000);
      curEar += (target - curEar) * (1 - Math.exp(-dt * 16));

      if (curEar < EAR_THRESHOLD) belowSec += dt;
      else belowSec = 0;
      const nextDrowsy = belowSec >= 0.38;
      if (nextDrowsy !== drowsyRef.current) {
        drowsyRef.current = nextDrowsy;
        setDrowsy(nextDrowsy);
      }

      const openness = Math.max(0.08, Math.min(1, (curEar - 0.06) / 0.28));
      if (eyesRef.current) {
        eyesRef.current.style.transform = `scaleY(${openness.toFixed(3)})`;
      }
      if (readoutRef.current) {
        readoutRef.current.textContent = `EAR ${curEar.toFixed(2)}`;
      }

      sampleAcc += dt;
      if (sampleAcc >= 0.045) {
        sampleAcc = 0;
        ring[head] = curEar;
        head = (head + 1) % EAR_SAMPLES;
      }

      if (waveRef.current) {
        let d = "";
        for (let i = 0; i < EAR_SAMPLES; i++) {
          const v = i === EAR_SAMPLES - 1 ? curEar : ring[(head + i) % EAR_SAMPLES];
          const x = 282 + (i / (EAR_SAMPLES - 1)) * 133;
          const y = 120 - ((v - 0.05) / 0.33) * 60;
          d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
        }
        waveRef.current.setAttribute("d", d);
      }

      frame = requestAnimationFrame(tick);
    };

    const wake = () => {
      if (!frame && visible && !document.hidden) {
        last = 0;
        frame = requestAnimationFrame(tick);
      }
    };

    const obs = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) wake();
      else { cancelAnimationFrame(frame); frame = 0; }
    });
    obs.observe(host);
    const onScroll = () => { cachedRect.current = null; };
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("visibilitychange", wake);
    return () => {
      obs.disconnect();
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", wake);
      cancelAnimationFrame(frame);
    };
  }, []);

  const updateFromClientY = (clientY: number) => {
    const rect = cachedRect.current ?? svgRef.current?.getBoundingClientRect() ?? null;
    cachedRect.current = rect;
    if (!rect || !rect.height) return;
    const t = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    manualEar.current = 0.35 - t * 0.28;
  };

  const initY = Number((120 - ((0.31 - 0.05) / 0.33) * 60).toFixed(1));
  const thY = Number((120 - ((EAR_THRESHOLD - 0.05) / 0.33) * 60).toFixed(1));

  return <svg
    ref={svgRef}
    className="interactive-visual"
    viewBox="0 0 480 200"
    fill="none"
    preserveAspectRatio="xMidYMid meet"
    role="img"
    aria-label="Interactive drowsiness detector. Move vertically to open or close eyes and trigger the MAX78000 alert threshold."
    onPointerEnter={e => { cachedRect.current = svgRef.current?.getBoundingClientRect() ?? null; updateFromClientY(e.clientY); }}
    onPointerMove={e => updateFromClientY(e.clientY)}
    onPointerLeave={() => { manualEar.current = null; cachedRect.current = null; }}
  >
    <g stroke="currentColor" strokeWidth="1.2">
      <rect x="75" y="30" width="155" height="140" className="chart-grid" />
      <path d="M65 55V20h30M210 20h30v35M65 145v35h30M210 180h30v-35" opacity=".6" />
      <g ref={eyesRef} style={{ transformOrigin: "150px 90px", transform: "scaleY(0.893)" }}>
        <path d="M90 90q22-28 44 0-22 28-44 0ZM165 90q22-28 44 0-22 28-44 0Z" />
        <circle cx="112" cy="90" r="6.5" fill="currentColor" />
        <circle cx="187" cy="90" r="6.5" fill="currentColor" />
      </g>
      <path d="M138 128h24" opacity=".45" />
      <text ref={readoutRef} x="280" y="40">EAR 0.31</text>
      <path className="chart-grid" d="M280 55v65h136" />
      <line x1="280" y1={thY} x2="416" y2={thY} strokeDasharray="3 3" opacity=".32" />
      <path ref={waveRef} d={`M282 ${initY}L415 ${initY}`} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      {drowsy ? (
        <g style={{ color: "#e5ad7f" }} stroke="#e5ad7f">
          <path d="m294 142 11 20h-22Zm0 6v6m0 3v1" />
          <text x="315" y="157" fill="#e5ad7f" stroke="none">DROWSY</text>
        </g>
      ) : (
        <g>
          <circle cx="294" cy="153" r="3.8" fill="currentColor" />
          <text x="310" y="157">ATTENTIVE</text>
        </g>
      )}
      <text x="150" y="194" textAnchor="middle" opacity=".5">MAX78000 / EDGE AI</text>
    </g>
  </svg>;
}
