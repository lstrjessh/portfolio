"use client";

import { useEffect, useRef } from "react";

interface Vec2 {
  x: number;
  y: number;
}

interface TraceSegment {
  points: Vec2[];
  cumLen: number[];
  totalLen: number;
  layer: "top" | "bottom";
  width: number;
}

interface ViaNode {
  x: number;
  y: number;
  r: number;
  drill: number;
  flash: number;
}

interface PadRect {
  x: number;
  y: number;
  w: number;
  h: number;
  flash: number;
}

interface ChipOutline {
  x: number;
  y: number;
  w: number;
  h: number;
  chamfer: number;
  thermalPad?: { x: number; y: number; w: number; h: number };
  label?: string;
}

interface Net {
  id: number;
  segments: TraceSegment[];
  totalLen: number;
  vias: number[]; // indices into board.vias
  viaAtDist: { viaIdx: number; dist: number }[];
  startPadIdx: number;
  endPadIdx: number;
  kind: "clock" | "diff" | "bus" | "trunk";
  group: number; // shared bus/diff pair group id
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
}

interface SignalPulse {
  netIdx: number;
  dist: number;
  speed: number;
  length: number;
  intensity: number;
  reverse: boolean;
  triggeredVias: number; // bitmask for up to 31 vias along a net
  hitEnd: boolean;
}

interface BoardLayout {
  width: number;
  height: number;
  chips: ChipOutline[];
  pads: PadRect[];
  vias: ViaNode[];
  nets: Net[];
  decorTraces: TraceSegment[];
  groundZones: { x: number; y: number; w: number; h: number }[];
}

function buildSegment(points: Vec2[], layer: "top" | "bottom", width = 1.15): TraceSegment {
  const cumLen = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    cumLen.push(total);
  }
  return { points, cumLen, totalLen: total, layer, width };
}

/** Generate an authentic 45°-chamfered serpentine meander between two collinear points (horizontal or vertical). */
function addSerpentineH(pts: Vec2[], startX: number, endX: number, y: number, amp: number, cycles: number) {
  const dir = endX >= startX ? 1 : -1;
  const span = Math.abs(endX - startX);
  const step = span / (cycles * 2);
  const ch = Math.min(Math.abs(amp) * 0.42, step * 0.34);
  pts.push({ x: startX, y });
  for (let i = 0; i < cycles * 2; i++) {
    const x0 = startX + dir * i * step;
    const x1 = startX + dir * (i + 1) * step;
    const sign = i % 2 === 0 ? 1 : -1;
    const ty = y + sign * amp;
    pts.push({ x: x0 + dir * ch, y: ty });
    pts.push({ x: x1 - dir * ch, y: ty });
    pts.push({ x: x1, y });
  }
}

function addSerpentineV(pts: Vec2[], x: number, startY: number, endY: number, amp: number, cycles: number) {
  const dir = endY >= startY ? 1 : -1;
  const span = Math.abs(endY - startY);
  const step = span / (cycles * 2);
  const ch = Math.min(Math.abs(amp) * 0.42, step * 0.34);
  pts.push({ x, y: startY });
  for (let i = 0; i < cycles * 2; i++) {
    const y0 = startY + dir * i * step;
    const y1 = startY + dir * (i + 1) * step;
    const sign = i % 2 === 0 ? 1 : -1;
    const tx = x + sign * amp;
    pts.push({ x: tx, y: y0 + dir * ch });
    pts.push({ x: tx, y: y1 - dir * ch });
    pts.push({ x, y: y1 });
  }
}

/** Deterministic EDA PCB layout scaled to viewport while keeping left text clear and right side richly engineered. */
function generateBoard(width: number, height: number): BoardLayout {
  const chips: ChipOutline[] = [];
  const pads: PadRect[] = [];
  const vias: ViaNode[] = [];
  const nets: Net[] = [];
  const decorTraces: TraceSegment[] = [];
  const groundZones: { x: number; y: number; w: number; h: number }[] = [];

  // Reference coordinate frame anchored toward the right-center of the hero
  const compact = width < 820;
  const s = Math.max(0.62, Math.min(1.18, Math.min(width / 1380, height / 520)));
  const cx = compact ? width * 0.54 : width * 0.695;
  const cy = height * 0.5;
  const g = (v: number) => v * s;

  const addPad = (x: number, y: number, w: number, h: number) => {
    pads.push({ x, y, w, h, flash: 0 });
    return pads.length - 1;
  };
  const addVia = (x: number, y: number, r = g(3.2), drill = g(1.45)) => {
    vias.push({ x, y, r, drill, flash: 0 });
    return vias.length - 1;
  };

  const addNet = (
    segments: TraceSegment[],
    viaIndices: number[],
    viaAtDist: { viaIdx: number; dist: number }[],
    startPadIdx: number,
    endPadIdx: number,
    kind: Net["kind"],
    group: number,
  ) => {
    let totalLen = 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const seg of segments) {
      totalLen += seg.totalLen;
      for (const p of seg.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
    nets.push({
      id: nets.length,
      segments,
      totalLen,
      vias: viaIndices,
      viaAtDist,
      startPadIdx,
      endPadIdx,
      kind,
      group,
      bbox: { minX, minY, maxX, maxY },
    });
  };

  // Subtle copper keepout / ground-pour zones
  groundZones.push(
    { x: cx - g(235), y: cy - g(185), w: g(540), h: g(370) },
    { x: cx - g(70), y: cy - g(70), w: g(140), h: g(140) },
  );

  // ---------------- U1: Primary QFN-48 MCU / FPGA ----------------
  const u1Size = g(104);
  const u1X = cx - u1Size / 2;
  const u1Y = cy - u1Size / 2;
  const u1PinCount = 12;
  const u1Pitch = g(7.2);
  const u1Span = (u1PinCount - 1) * u1Pitch;
  const padL = g(7.6);
  const padW = g(3.1);

  chips.push({
    x: u1X,
    y: u1Y,
    w: u1Size,
    h: u1Size,
    chamfer: g(8),
    thermalPad: { x: cx - g(28), y: cy - g(28), w: g(56), h: g(56) },
    label: "U1",
  });

  // 3x3 thermal stitching via array inside U1 center thermal pad
  for (let r = -1; r <= 1; r++) {
    for (let c = -1; c <= 1; c++) {
      addVia(cx + c * g(15), cy + r * g(15), g(2.7), g(1.2));
    }
  }

  const u1Top: { x: number; y: number; idx: number }[] = [];
  const u1Bottom: { x: number; y: number; idx: number }[] = [];
  const u1Left: { x: number; y: number; idx: number }[] = [];
  const u1Right: { x: number; y: number; idx: number }[] = [];

  for (let i = 0; i < u1PinCount; i++) {
    const off = -u1Span / 2 + i * u1Pitch;
    // Top side
    const tx = cx + off;
    const ty = u1Y - padL * 0.55;
    u1Top.push({ x: tx, y: ty, idx: addPad(tx - padW / 2, ty - padL / 2, padW, padL) });
    // Bottom side
    const bx = cx + off;
    const by = u1Y + u1Size + padL * 0.55;
    u1Bottom.push({ x: bx, y: by, idx: addPad(bx - padW / 2, by - padL / 2, padW, padL) });
    // Left side
    const lx = u1X - padL * 0.55;
    const ly = cy + off;
    u1Left.push({ x: lx, y: ly, idx: addPad(lx - padL / 2, ly - padW / 2, padL, padW) });
    // Right side
    const rx = u1X + u1Size + padL * 0.55;
    const ry = cy + off;
    u1Right.push({ x: rx, y: ry, idx: addPad(rx - padL / 2, ry - padW / 2, padL, padW) });
  }

  // ---------------- U2: Secondary QFN-24 Sensor / RF Transceiver (upper right) ----------------
  const u2Cx = cx + g(238);
  const u2Cy = cy - g(126);
  const u2Size = g(62);
  const u2Pitch = g(7.4);
  const u2Span = 5 * u2Pitch;
  chips.push({
    x: u2Cx - u2Size / 2,
    y: u2Cy - u2Size / 2,
    w: u2Size,
    h: u2Size,
    chamfer: g(6),
    thermalPad: { x: u2Cx - g(16), y: u2Cy - g(16), w: g(32), h: g(32) },
    label: "U2",
  });
  for (let r = -1; r <= 1; r += 2) {
    for (let c = -1; c <= 1; c += 2) {
      addVia(u2Cx + c * g(7.5), u2Cy + r * g(7.5), g(2.3), g(1.0));
    }
  }
  const u2Left: { x: number; y: number; idx: number }[] = [];
  const u2Bottom: { x: number; y: number; idx: number }[] = [];
  const u2Top: { x: number; y: number; idx: number }[] = [];
  const u2Right: { x: number; y: number; idx: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const off = -u2Span / 2 + i * u2Pitch;
    const lx = u2Cx - u2Size / 2 - padL * 0.5;
    u2Left.push({ x: lx, y: u2Cy + off, idx: addPad(lx - padL / 2, u2Cy + off - padW / 2, padL, padW) });
    const rx = u2Cx + u2Size / 2 + padL * 0.5;
    u2Right.push({ x: rx, y: u2Cy + off, idx: addPad(rx - padL / 2, u2Cy + off - padW / 2, padL, padW) });
    const ty = u2Cy - u2Size / 2 - padL * 0.5;
    u2Top.push({ x: u2Cx + off, y: ty, idx: addPad(u2Cx + off - padW / 2, ty - padL / 2, padW, padL) });
    const by = u2Cy + u2Size / 2 + padL * 0.5;
    u2Bottom.push({ x: u2Cx + off, y: by, idx: addPad(u2Cx + off - padW / 2, by - padL / 2, padW, padL) });
  }

  // ---------------- U3: SOIC-16 Precision ADC / Memory (lower right) ----------------
  const u3Cx = cx + g(236);
  const u3Cy = cy + g(124);
  const u3W = g(64);
  const u3H = g(76);
  const u3Pitch = g(8.4);
  const u3Span = 7 * u3Pitch;
  chips.push({
    x: u3Cx - u3W / 2,
    y: u3Cy - u3H / 2,
    w: u3W,
    h: u3H,
    chamfer: g(5),
    label: "U3",
  });
  const u3Left: { x: number; y: number; idx: number }[] = [];
  const u3Right: { x: number; y: number; idx: number }[] = [];
  for (let i = 0; i < 8; i++) {
    const off = -u3Span / 2 + i * u3Pitch;
    const lx = u3Cx - u3W / 2 - padL * 0.55;
    u3Left.push({ x: lx, y: u3Cy + off, idx: addPad(lx - padL / 2, u3Cy + off - padW / 2, padL, padW) });
    const rx = u3Cx + u3W / 2 + padL * 0.55;
    u3Right.push({ x: rx, y: u3Cy + off, idx: addPad(rx - padL / 2, u3Cy + off - padW / 2, padL, padW) });
  }

  // ---------------- Y1: 4-Pad SMD Crystal Oscillator (lower left of U1) ----------------
  const y1Cx = cx - g(142);
  const y1Cy = cy + g(104);
  const y1W = g(32);
  const y1H = g(22);
  chips.push({ x: y1Cx - y1W / 2, y: y1Cy - y1H / 2, w: y1W, h: y1H, chamfer: g(3.5) });
  const y1Pads = [
    { x: y1Cx - g(10), y: y1Cy - g(7) },
    { x: y1Cx + g(10), y: y1Cy - g(7) },
    { x: y1Cx - g(10), y: y1Cy + g(7) },
    { x: y1Cx + g(10), y: y1Cy + g(7) },
  ].map(p => ({ ...p, idx: addPad(p.x - g(4.2), p.y - g(3.2), g(8.4), g(6.4)) }));

  // ---------------- J1: 2x6 Mezzanine / Bus Connector (upper left of U1) ----------------
  const j1Cx = cx - g(172);
  const j1Cy = cy - g(116);
  const j1W = g(68);
  const j1H = g(26);
  chips.push({ x: j1Cx - j1W / 2, y: j1Cy - j1H / 2, w: j1W, h: j1H, chamfer: g(4) });
  const j1Bot: { x: number; y: number; idx: number }[] = [];
  const j1Top: { x: number; y: number; idx: number }[] = [];
  for (let i = 0; i < 6; i++) {
    const px = j1Cx - g(25) + i * g(10);
    j1Top.push({ x: px, y: j1Cy - g(6), idx: addPad(px - g(2.6), j1Cy - g(8.6), g(5.2), g(5.2)) });
    j1Bot.push({ x: px, y: j1Cy + g(6), idx: addPad(px - g(2.6), j1Cy + g(3.4), g(5.2), g(5.2)) });
  }

  // ---------------- SMD 0603 Passives (Decoupling Caps & Termination Resistors) ----------------
  const addPassiveH = (px: number, py: number) => {
    const pA = addPad(px - g(8.5), py - g(3), g(5.2), g(6));
    const pB = addPad(px + g(3.3), py - g(3), g(5.2), g(6));
    chips.push({ x: px - g(3.2), y: py - g(3.2), w: g(6.4), h: g(6.4), chamfer: 0 });
    return [
      { x: px - g(5.9), y: py, idx: pA },
      { x: px + g(5.9), y: py, idx: pB },
    ];
  };
  const rBank = [0, 1, 2, 3].map(i => addPassiveH(cx + g(112), cy + g(82) + i * g(14)));
  // Decoupling capacitors near U2 & U1
  addPassiveH(u2Cx - g(48), u2Cy - g(44));
  addPassiveH(u2Cx + g(4), u2Cy - g(50));
  addPassiveH(cx - g(86), cy - g(56));
  addPassiveH(cx - g(86), cy - g(40));

  // ---------------- ROUTED NETS (Strict 0° / 45° / 90° + Serpentine Length Matching + Layer Vias) ----------------

  // 1. Crystal clock differential pair Y1 -> U1 bottom-left (group 1)
  for (let k = 0; k < 2; k++) {
    const start = y1Pads[k === 0 ? 1 : 3];
    const end = u1Bottom[k];
    const midX = cx - g(76) + k * g(9);
    const dy = start.y - end.y;
    const pts: Vec2[] = [
      { x: start.x, y: start.y },
      { x: midX - Math.abs(dy) * 0.45, y: start.y },
      { x: midX, y: start.y - Math.abs(dy) * 0.45 },
      { x: midX, y: end.y + g(26) + k * g(7) },
      { x: end.x, y: end.y + g(26) + k * g(7) - (end.x - midX) },
      { x: end.x, y: end.y },
    ];
    // Clean exact 45° corner calculation
    const turnY = end.y + g(24) + k * g(8);
    const diag = Math.min(Math.abs(start.y - turnY), Math.abs(end.x - start.x) * 0.42);
    const cleanPts: Vec2[] = [
      { x: start.x, y: start.y },
      { x: end.x - diag, y: start.y },
      { x: end.x, y: start.y - diag },
      { x: end.x, y: end.y },
    ];
    void pts;
    const seg = buildSegment(cleanPts, "top", g(1.25));
    addNet([seg], [], [], start.idx, end.idx, "clock", 1);
  }

  // 2. High-speed Differential Pair (U1 right-top -> U2 left) with Serpentine Length-Matching & Via Pair (group 2)
  for (let k = 0; k < 2; k++) {
    const start = u1Right[1 + k];
    const end = u2Left[2 + k];
    const sep = k * g(7.5);
    const jogX = start.x + g(24) + sep;
    const diagH = Math.abs(start.y - end.y);
    const via1X = jogX + diagH + g(14);
    const via1Y = end.y;
    const serpStartX = via1X + g(10);
    const serpEndX = end.x - g(18);
    const vIdx = addVia(via1X, via1Y);

    const pTop: Vec2[] = [
      { x: start.x, y: start.y },
      { x: jogX, y: start.y },
      { x: jogX + diagH, y: end.y },
      { x: via1X, y: via1Y },
    ];
    const pAfter: Vec2[] = [{ x: via1X, y: via1Y }];
    if (serpEndX - serpStartX > g(26)) {
      addSerpentineH(pAfter, serpStartX, serpEndX, end.y, g(5.2), 3);
    }
    pAfter.push({ x: end.x, y: end.y });

    const seg1 = buildSegment(pTop, "top", g(1.25));
    const seg2 = buildSegment(pAfter, "top", g(1.25));
    addNet([seg1, seg2], [vIdx], [{ viaIdx: vIdx, dist: seg1.totalLen }], start.idx, end.idx, "diff", 2);
  }

  // 3. Parallel 4-Lane SPI / Control Bus: U1 top-right -> U2 bottom with B.Cu via hop (group 3)
  for (let k = 0; k < 4; k++) {
    const start = u1Top[7 + k];
    const end = u2Bottom[1 + k];
    // Route strictly inside the clean channel between U1 top and U2 bottom pads
    const laneY = start.y - g(9) - (3 - k) * g(6.2);
    const rise = start.y - laneY;
    const jogX = start.x + Math.min(g(8), rise * 0.5);
    const viaAX = start.x + g(38) + k * g(11);
    const drop = laneY - end.y;
    const viaBX = end.x - Math.max(g(14), drop + g(4));
    const vA = addVia(viaAX, laneY);
    const vB = addVia(viaBX, laneY);

    const s1 = buildSegment(
      [
        { x: start.x, y: start.y },
        { x: start.x, y: laneY + (jogX - start.x) },
        { x: jogX, y: laneY },
        { x: viaAX, y: laneY },
      ],
      "top",
      g(1.1),
    );
    // Bottom copper layer crossing under upper routing
    const s2 = buildSegment(
      [
        { x: viaAX, y: laneY },
        { x: viaBX, y: laneY },
      ],
      "bottom",
      g(1.15),
    );
    const s3 = buildSegment(
      [
        { x: viaBX, y: laneY },
        { x: end.x - drop, y: laneY },
        { x: end.x, y: end.y },
      ],
      "top",
      g(1.1),
    );
    addNet(
      [s1, s2, s3],
      [vA, vB],
      [
        { viaIdx: vA, dist: s1.totalLen },
        { viaIdx: vB, dist: s1.totalLen + s2.totalLen },
      ],
      start.idx,
      end.idx,
      "bus",
      3,
    );
  }

  // 4. 4-Lane Data Bus: U1 right-lower -> Termination Resistors R1..R4 -> U3 left (group 4)
  for (let k = 0; k < 4; k++) {
    const start = u1Right[6 + k];
    const res = rBank[k];
    const end = u3Left[1 + k];
    const turnX = start.x + g(14) + (3 - k) * g(6.5);
    const dy1 = res[0].y - start.y;
    const pts1: Vec2[] = [
      { x: start.x, y: start.y },
      { x: turnX, y: start.y },
      { x: turnX + Math.abs(dy1), y: res[0].y },
      { x: res[0].x, y: res[0].y },
    ];
    const seg1 = buildSegment(pts1, "top", g(1.15));

    const midViaX = res[1].x + g(22) + k * g(7);
    const dy2 = end.y - res[1].y;
    const vIdx = addVia(midViaX, res[1].y);
    const pts2: Vec2[] = [
      { x: res[1].x, y: res[1].y },
      { x: midViaX, y: res[1].y },
      { x: midViaX + Math.abs(dy2), y: end.y },
      { x: end.x, y: end.y },
    ];
    const seg2 = buildSegment(pts2, k % 2 === 1 ? "bottom" : "top", g(1.15));
    addNet([seg1, seg2], [vIdx], [{ viaIdx: vIdx, dist: seg1.totalLen + g(22) + k * g(7) }], start.idx, end.idx, "bus", 4);
  }

  // 5. High-Speed Mezzanine Bus: U1 top-left -> J1 bottom with Serpentine Delay (group 5)
  for (let k = 0; k < 5; k++) {
    const start = u1Top[1 + k];
    const end = j1Bot[1 + k];
    const elbowY = start.y - g(16) - (4 - k) * g(8);
    const diag = Math.abs(start.x - end.x);
    const straightRise = Math.max(g(8), (elbowY - end.y) - diag * 0.35);
    const turnX = start.x - Math.min(diag, Math.max(g(12), elbowY - end.y - g(12)));
    const turnY = elbowY - Math.abs(start.x - turnX);
    const pts: Vec2[] = [
      { x: start.x, y: start.y },
      { x: start.x, y: elbowY },
      { x: turnX, y: turnY },
      { x: end.x, y: turnY },
      { x: end.x, y: end.y },
    ];
    void straightRise;
    // Add vertical serpentine meander on lane 2 for authentic length matching
    if (k === 2 && Math.abs(turnY - end.y) > g(28)) {
      const serpPts: Vec2[] = [
        { x: start.x, y: start.y },
        { x: start.x, y: elbowY },
        { x: turnX, y: turnY },
        { x: end.x, y: turnY },
      ];
      addSerpentineV(serpPts, end.x, turnY - g(4), end.y + g(8), g(5.5), 2);
      serpPts.push({ x: end.x, y: end.y });
      addNet([buildSegment(serpPts, "top", g(1.15))], [], [], start.idx, end.idx, "diff", 5);
    } else {
      addNet([buildSegment(pts, k === 0 ? "bottom" : "top", g(1.1))], [], [], start.idx, end.idx, "bus", 5);
    }
  }

  // 6. Long Leftward Differential / System Bus Trunks (U1 left -> sweeping cleanly leftward across hero) (group 6)
  const leftLaneCount = 8;
  for (let k = 0; k < leftLaneCount; k++) {
    const start = u1Left[2 + k];
    const spreadY = cy + (k - (leftLaneCount - 1) / 2) * g(18.5);
    const jog1 = start.x - g(26) - Math.abs(k - 3.5) * g(9);
    const dy = spreadY - start.y;
    const bendX = jog1 - Math.abs(dy);
    const viaX = bendX - g(34) - (k % 3) * g(26);
    const endX = Math.max(-g(20), width * 0.04 + (k % 2) * g(32));
    const vIdx = addVia(viaX, spreadY);

    const seg1 = buildSegment(
      [
        { x: start.x, y: start.y },
        { x: jog1, y: start.y },
        { x: bendX, y: spreadY },
        { x: viaX, y: spreadY },
      ],
      "top",
      g(1.1),
    );
    const seg2Pts: Vec2[] = [{ x: viaX, y: spreadY }];
    if (k === 3 || k === 4) {
      // Matched differential trunk meandering cleanly in phase
      const sx0 = viaX - g(24);
      const sx1 = viaX - g(96);
      if (sx1 > endX + g(20)) {
        addSerpentineH(seg2Pts, sx0, sx1, spreadY, g(5.2), 3);
      }
    }
    seg2Pts.push({ x: endX, y: spreadY });
    const seg2 = buildSegment(seg2Pts, k % 3 === 0 ? "bottom" : "top", g(1.05));
    addNet([seg1, seg2], [vIdx], [{ viaIdx: vIdx, dist: seg1.totalLen }], start.idx, -1, "trunk", 6);
  }

  // 7. Right-edge Output Bus (U2 right & U3 right -> extending cleanly to right edge) (group 7)
  for (let k = 0; k < 4; k++) {
    const start = u2Right[1 + k];
    const spreadY = u2Cy + (k - 1.5) * g(15);
    const jx = start.x + g(16) + Math.abs(k - 1.5) * g(6);
    const dy = spreadY - start.y;
    const endX = width + g(12);
    const seg = buildSegment(
      [
        { x: start.x, y: start.y },
        { x: jx, y: start.y },
        { x: jx + Math.abs(dy), y: spreadY },
        { x: endX, y: spreadY },
      ],
      "top",
      g(1.05),
    );
    addNet([seg], [], [], start.idx, -1, "trunk", 7);
  }
  for (let k = 0; k < 4; k++) {
    const start = u3Right[2 + k];
    const spreadY = u3Cy + (k - 1.5) * g(16);
    const jx = start.x + g(16) + Math.abs(k - 1.5) * g(6);
    const dy = spreadY - start.y;
    const endX = width + g(12);
    const seg = buildSegment(
      [
        { x: start.x, y: start.y },
        { x: jx, y: start.y },
        { x: jx + Math.abs(dy), y: spreadY },
        { x: endX, y: spreadY },
      ],
      k % 2 === 0 ? "top" : "bottom",
      g(1.05),
    );
    addNet([seg], [], [], start.idx, -1, "trunk", 7);
  }

  // 8. Vertical Coupled Differential Pair (U2 right -> U3 right, in-phase serpentine length matching) (group 8)
  for (let k = 0; k < 2; k++) {
    const x = u2Cx + g(54) + k * g(9);
    const y0 = u2Cy + g(42);
    const y1 = u3Cy - g(48);
    const vTop = addVia(x, y0);
    const vBot = addVia(x, y1);
    const pts: Vec2[] = [{ x, y: y0 }];
    addSerpentineV(pts, x, y0 + g(26), y1 - g(26), g(5.2), 3);
    pts.push({ x, y: y1 });
    const seg = buildSegment(pts, k === 0 ? "top" : "bottom", g(1.1));
    addNet(
      [seg],
      [vTop, vBot],
      [
        { viaIdx: vTop, dist: 0 },
        { viaIdx: vBot, dist: seg.totalLen },
      ],
      -1,
      -1,
      "diff",
      8,
    );
  }

  // 9. Upper Mezzanine Leftward Feeds (J1 top -> sweeping left) (group 9)
  for (let k = 0; k < 3; k++) {
    const start = j1Top[k];
    const topY = j1Cy - g(30) - (2 - k) * g(11);
    const dx = Math.abs(start.y - topY);
    const endX = width * 0.14 + k * g(36);
    const seg = buildSegment(
      [
        { x: start.x, y: start.y },
        { x: start.x - dx, y: topY },
        { x: endX, y: topY },
      ],
      "top",
      g(1.0),
    );
    addNet([seg], [], [], start.idx, -1, "trunk", 9);
  }

  // 10. Ground Via Fence Stitching along high-speed perimeter (static EDA detail)
  for (let i = 0; i < 8; i++) {
    addVia(cx - g(210) + i * g(66), cy - g(175), g(2.5), g(1.1));
    addVia(cx - g(210) + i * g(66), cy + g(175), g(2.5), g(1.1));
  }
  // Subtle B.Cu power/ground rails for depth
  decorTraces.push(
    buildSegment([{ x: cx - g(260), y: cy - g(158) }, { x: cx + g(300), y: cy - g(158) }], "bottom", g(1.5)),
    buildSegment([{ x: cx - g(260), y: cy + g(162) }, { x: cx + g(300), y: cy + g(162) }], "bottom", g(1.5)),
  );

  return { width, height, chips, pads, vias, nets, decorTraces, groundZones };
}

function strokePolyline(ctx: CanvasRenderingContext2D, pts: Vec2[]) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
}

/** Stroke a sub-interval [d0, d1] along a multi-segment net polyline (exact arc-length interpolation). */
function strokeNetInterval(
  ctx: CanvasRenderingContext2D,
  net: Net,
  d0: number,
  d1: number,
  headOut?: Vec2,
) {
  const start = Math.max(0, d0);
  const end = Math.min(net.totalLen, d1);
  if (end <= start) return;

  let offset = 0;
  let started = false;
  ctx.beginPath();

  for (const seg of net.segments) {
    const segStart = offset;
    const segEnd = offset + seg.totalLen;
    offset = segEnd;
    if (segEnd <= start) continue;
    if (segStart >= end) break;

    const local0 = Math.max(0, start - segStart);
    const local1 = Math.min(seg.totalLen, end - segStart);
    const pts = seg.points;
    const cum = seg.cumLen;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = cum[i];
      const b = cum[i + 1];
      if (b <= local0) continue;
      if (a >= local1) break;
      const len = b - a || 1;
      const t0 = Math.max(0, (local0 - a) / len);
      const t1 = Math.min(1, (local1 - a) / len);
      const x0 = pts[i].x + (pts[i + 1].x - pts[i].x) * t0;
      const y0 = pts[i].y + (pts[i + 1].y - pts[i].y) * t0;
      const x1 = pts[i].x + (pts[i + 1].x - pts[i].x) * t1;
      const y1 = pts[i].y + (pts[i + 1].y - pts[i].y) * t1;
      if (!started) {
        ctx.moveTo(x0, y0);
        started = true;
      } else {
        ctx.lineTo(x0, y0);
      }
      ctx.lineTo(x1, y1);
      if (headOut) {
        headOut.x = x1;
        headOut.y = y1;
      }
    }
  }
  if (started) ctx.stroke();
}

function pointToSegmentDistSq(px: number, py: number, a: Vec2, b: Vec2, proj: Vec2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / lenSq)) : 0;
  proj.x = a.x + dx * t;
  proj.y = a.y + dy * t;
  const rx = px - proj.x;
  const ry = py - proj.y;
  return rx * rx + ry * ry;
}

/** Pre-render all static PCB artwork onto an offscreen HiDPI bitmap once per resize (<0.04ms composite per frame). */
function renderStaticBoard(board: BoardLayout, dpr: number): HTMLCanvasElement {
  const off = document.createElement("canvas");
  off.width = Math.max(1, Math.round(board.width * dpr));
  off.height = Math.max(1, Math.round(board.height * dpr));
  const ctx = off.getContext("2d");
  if (!ctx) return off;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // 1. Subtle EDA reference dot grid
  const step = 20;
  ctx.fillStyle = "rgba(169, 230, 197, 0.065)";
  for (let y = 10; y < board.height; y += step) {
    for (let x = 10; x < board.width; x += step) {
      ctx.fillRect(x, y, 1, 1);
    }
  }

  // 2. Subtle copper ground-pour boundary frames
  ctx.strokeStyle = "rgba(169, 230, 197, 0.065)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);
  for (const z of board.groundZones) {
    ctx.strokeRect(z.x, z.y, z.w, z.h);
  }
  ctx.setLineDash([]);

  // 3. Bottom copper layer (B.Cu) traces
  ctx.strokeStyle = "rgba(92, 148, 158, 0.2)";
  for (const seg of board.decorTraces) {
    ctx.lineWidth = seg.width;
    strokePolyline(ctx, seg.points);
  }
  for (const net of board.nets) {
    for (const seg of net.segments) {
      if (seg.layer !== "bottom") continue;
      ctx.lineWidth = seg.width;
      strokePolyline(ctx, seg.points);
    }
  }

  // 4. Top copper layer (F.Cu) traces
  for (const net of board.nets) {
    ctx.strokeStyle = net.kind === "diff" || net.kind === "clock"
      ? "rgba(169, 230, 197, 0.28)"
      : "rgba(169, 230, 197, 0.19)";
    for (const seg of net.segments) {
      if (seg.layer !== "top") continue;
      ctx.lineWidth = seg.width;
      strokePolyline(ctx, seg.points);
    }
  }

  // 5. IC silkscreen courtyards, pin-1 chamfers, thermal pads & reference designators
  ctx.font = "9px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.textBaseline = "top";
  for (const chip of board.chips) {
    // Subtle dark body fill so underlying grid recedes cleanly
    ctx.fillStyle = "rgba(11, 18, 22, 0.72)";
    ctx.beginPath();
    ctx.moveTo(chip.x + chip.chamfer, chip.y);
    ctx.lineTo(chip.x + chip.w, chip.y);
    ctx.lineTo(chip.x + chip.w, chip.y + chip.h);
    ctx.lineTo(chip.x, chip.y + chip.h);
    ctx.lineTo(chip.x, chip.y + chip.chamfer);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(169, 230, 197, 0.34)";
    ctx.lineWidth = 1;
    ctx.stroke();

    if (chip.thermalPad) {
      const t = chip.thermalPad;
      ctx.fillStyle = "rgba(169, 230, 197, 0.055)";
      ctx.fillRect(t.x, t.y, t.w, t.h);
      ctx.strokeStyle = "rgba(169, 230, 197, 0.18)";
      ctx.strokeRect(t.x, t.y, t.w, t.h);
    }

    if (chip.chamfer > 0) {
      // Pin-1 silkscreen orientation dot
      ctx.fillStyle = "rgba(169, 230, 197, 0.55)";
      ctx.beginPath();
      ctx.arc(chip.x + chip.chamfer + 3, chip.y + chip.chamfer + 3, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    if (chip.label) {
      ctx.fillStyle = "rgba(169, 230, 197, 0.34)";
      ctx.fillText(chip.label, chip.x + chip.w - 17, chip.y + chip.h - 13);
    }
  }

  // 6. Copper SMD Pads
  ctx.fillStyle = "rgba(169, 230, 197, 0.28)";
  ctx.strokeStyle = "rgba(169, 230, 197, 0.44)";
  ctx.lineWidth = 0.75;
  for (const pad of board.pads) {
    ctx.fillRect(pad.x, pad.y, pad.w, pad.h);
    ctx.strokeRect(pad.x, pad.y, pad.w, pad.h);
  }

  // 7. Plated-through Vias (annular copper ring + dark drill core)
  for (const via of board.vias) {
    ctx.beginPath();
    ctx.arc(via.x, via.y, via.r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(169, 230, 197, 0.36)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(via.x, via.y, via.drill, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1216";
    ctx.fill();
  }

  return off;
}

export default function PcbHero({ reduced = false }: { reduced?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let board: BoardLayout | null = null;
    let staticBitmap: HTMLCanvasElement | null = null;
    let cachedRect: DOMRect | null = null;

    const pulses: SignalPulse[] = [];
    let probedNetIdx = -1;
    let probePt: Vec2 = { x: -999, y: -999 };
    let probeDisplay: Vec2 = { x: -999, y: -999 };
    let probeAlpha = 0;
    let pointerActive = false;

    let rafId = 0;
    let visible = true;
    let lastTime = 0;
    let clockAccum = 0;
    let trafficAccum = 0;
    let probePulseAccum = 0;
    let nextBusCursor = 0;

    const spawnPulse = (netIdx: number, intensity = 0.92, reverse = false, speedMul = 1) => {
      if (!board) return;
      const net = board.nets[netIdx];
      if (!net || pulses.length > 42) return;
      const baseSpeed = net.kind === "clock" ? 190 : net.kind === "diff" ? 235 : 175;
      pulses.push({
        netIdx,
        dist: 0,
        speed: baseSpeed * speedMul,
        length: Math.min(net.totalLen * 0.42, net.kind === "trunk" ? 92 : 68),
        intensity,
        reverse,
        triggeredVias: 0,
        hitEnd: false,
      });
      const startPad = reverse ? net.endPadIdx : net.startPadIdx;
      if (startPad >= 0) board.pads[startPad].flash = Math.max(board.pads[startPad].flash, intensity * 0.85);
    };

    const spawnGroup = (groupId: number, intensity = 0.85, reverse = false) => {
      if (!board) return;
      let lane = 0;
      for (let i = 0; i < board.nets.length; i++) {
        if (board.nets[i].group === groupId) {
          // Slight deterministic skew across bus lanes
          spawnPulse(i, intensity, reverse, 1 - lane * 0.035);
          lane++;
        }
      }
    };

    const rebuild = () => {
      const rect = host.getBoundingClientRect();
      const nextW = Math.round(rect.width);
      const nextH = Math.round(rect.height);
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      cachedRect = rect;
      if (!nextW || !nextH) return;
      if (nextW === width && nextH === height && nextDpr === dpr && staticBitmap) return;

      width = nextW;
      height = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      board = generateBoard(width, height);
      staticBitmap = renderStaticBoard(board, dpr);
      pulses.length = 0;
      probedNetIdx = -1;

      if (reduced) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(staticBitmap, 0, 0);
      } else {
        // Seed immediate gentle signal activity so the board is alive on frame 1
        spawnGroup(1, 0.75, false);
        spawnGroup(2, 0.8, false);
      }
    };

    const findNearestNet = (px: number, py: number) => {
      if (!board) return { netIdx: -1, pt: { x: px, y: py } };
      const maxDistSq = 38 * 38;
      let bestDistSq = maxDistSq;
      let bestIdx = -1;
      const bestPt: Vec2 = { x: px, y: py };
      const tmp: Vec2 = { x: 0, y: 0 };

      for (let i = 0; i < board.nets.length; i++) {
        const net = board.nets[i];
        const b = net.bbox;
        if (px < b.minX - 40 || px > b.maxX + 40 || py < b.minY - 40 || py > b.maxY + 40) continue;
        for (const seg of net.segments) {
          const pts = seg.points;
          for (let j = 0; j < pts.length - 1; j++) {
            const dSq = pointToSegmentDistSq(px, py, pts[j], pts[j + 1], tmp);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestIdx = i;
              bestPt.x = tmp.x;
              bestPt.y = tmp.y;
            }
          }
        }
      }
      return { netIdx: bestIdx, pt: bestPt };
    };

    const headPt: Vec2 = { x: 0, y: 0 };

    const drawFrame = (now: number) => {
      rafId = 0;
      if (!visible || document.hidden || !board || !staticBitmap) return;
      const dt = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 0.016;
      lastTime = now;

      // 1. Autonomous rhythmic crystal clock & staggered bus traffic
      clockAccum += dt;
      if (clockAccum >= 1.35) {
        clockAccum = 0;
        spawnGroup(1, 0.72, false);
      }
      trafficAccum += dt;
      if (trafficAccum >= 0.72) {
        trafficAccum = 0;
        const groups = [2, 3, 4, 5, 6, 7, 8, 9];
        const gid = groups[nextBusCursor % groups.length];
        nextBusCursor++;
        // Fire a subset or matched pair for calm, non-chaotic traffic
        const matching = board.nets.filter(n => n.group === gid);
        if (gid === 2 || gid === 8) {
          spawnGroup(gid, 0.82, false);
        } else if (matching.length > 0) {
          const pick = matching[nextBusCursor % matching.length];
          spawnPulse(pick.id, 0.74, false);
          if (matching.length > 2) {
            const pick2 = matching[(nextBusCursor + 2) % matching.length];
            spawnPulse(pick2.id, 0.62, false, 0.94);
          }
        }
      }

      if (pointerActive && probedNetIdx >= 0) {
        probePulseAccum += dt;
        if (probePulseAccum >= 0.85) {
          probePulseAccum = 0;
          spawnPulse(probedNetIdx, 1.0, false, 1.12);
        }
      }

      // 2. Composite pre-rendered static board (single GPU texture copy)
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(staticBitmap, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // 3. Probed net illumination + subtle oscilloscope probe reticle
      const targetProbeAlpha = pointerActive && probedNetIdx >= 0 ? 1 : 0;
      probeAlpha += (targetProbeAlpha - probeAlpha) * (1 - Math.exp(-dt * 16));
      if (probeAlpha > 0.01 && probedNetIdx >= 0 && probedNetIdx < board.nets.length) {
        if (probeDisplay.x < -500) {
          probeDisplay = { ...probePt };
        } else {
          const lerp = 1 - Math.exp(-dt * 22);
          probeDisplay.x += (probePt.x - probeDisplay.x) * lerp;
          probeDisplay.y += (probePt.y - probeDisplay.y) * lerp;
        }
        const net = board.nets[probedNetIdx];
        ctx.strokeStyle = `rgba(169, 230, 197, ${(0.58 * probeAlpha).toFixed(3)})`;
        for (const seg of net.segments) {
          ctx.lineWidth = seg.width + 0.85;
          strokePolyline(ctx, seg.points);
        }
        // Highlight connected pads and vias along probed net
        ctx.fillStyle = `rgba(169, 230, 197, ${(0.65 * probeAlpha).toFixed(3)})`;
        for (const pid of [net.startPadIdx, net.endPadIdx]) {
          if (pid >= 0) {
            const p = board.pads[pid];
            ctx.fillRect(p.x, p.y, p.w, p.h);
          }
        }
        // Minimal precision probe contact ring + fine 1px hairlines
        ctx.strokeStyle = `rgba(205, 248, 224, ${(0.82 * probeAlpha).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(probeDisplay.x, probeDisplay.y, 5.5, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(169, 230, 197, ${(0.28 * probeAlpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(probeDisplay.x - 14, probeDisplay.y);
        ctx.lineTo(probeDisplay.x - 7, probeDisplay.y);
        ctx.moveTo(probeDisplay.x + 7, probeDisplay.y);
        ctx.lineTo(probeDisplay.x + 14, probeDisplay.y);
        ctx.moveTo(probeDisplay.x, probeDisplay.y - 14);
        ctx.lineTo(probeDisplay.x, probeDisplay.y - 7);
        ctx.moveTo(probeDisplay.x, probeDisplay.y + 7);
        ctx.lineTo(probeDisplay.x, probeDisplay.y + 14);
        ctx.stroke();
      } else if (probeAlpha <= 0.01) {
        probeDisplay.x = -999;
      }

      // 4. Advance & draw crisp tapered signal wavefronts
      for (let i = pulses.length - 1; i >= 0; i--) {
        const p = pulses[i];
        const net = board.nets[p.netIdx];
        p.dist += p.speed * dt;
        const headDist = p.reverse ? net.totalLen - p.dist : p.dist;
        const tailDist = p.reverse ? headDist + p.length : headDist - p.length;

        // Trigger via ring flashes as wavefront crosses each via
        for (let vi = 0; vi < net.viaAtDist.length; vi++) {
          if (p.triggeredVias & (1 << vi)) continue;
          const vEntry = net.viaAtDist[vi];
          const passed = p.reverse ? headDist <= vEntry.dist : headDist >= vEntry.dist;
          if (passed) {
            p.triggeredVias |= 1 << vi;
            board.vias[vEntry.viaIdx].flash = Math.max(board.vias[vEntry.viaIdx].flash, p.intensity);
          }
        }

        // Trigger destination pad flash when wavefront arrives
        if (!p.hitEnd && p.dist >= net.totalLen) {
          p.hitEnd = true;
          const endPad = p.reverse ? net.startPadIdx : net.endPadIdx;
          if (endPad >= 0) board.pads[endPad].flash = Math.max(board.pads[endPad].flash, p.intensity);
        }

        if (p.dist - p.length > net.totalLen) {
          pulses.splice(i, 1);
          continue;
        }

        const dA = p.reverse ? headDist : tailDist;
        const dB = p.reverse ? tailDist : headDist;
        // Soft body of signal pulse
        ctx.strokeStyle = `rgba(169, 230, 197, ${(0.52 * p.intensity).toFixed(3)})`;
        ctx.lineWidth = 1.85;
        strokeNetInterval(ctx, net, dA, dB);

        // Bright crisp leading wavefront tip
        const tipLen = Math.min(18, p.length * 0.3);
        const tA = p.reverse ? headDist : headDist - tipLen;
        const tB = p.reverse ? headDist + tipLen : headDist;
        headPt.x = -999;
        ctx.strokeStyle = `rgba(218, 252, 233, ${(0.94 * p.intensity).toFixed(3)})`;
        ctx.lineWidth = 2.1;
        strokeNetInterval(ctx, net, tA, tB, headPt);

        if (headPt.x > -500 && p.dist <= net.totalLen) {
          ctx.fillStyle = `rgba(235, 255, 244, ${(0.95 * p.intensity).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(headPt.x, headPt.y, 1.8, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Fade & render illuminated pads and via rings
      const decay = Math.exp(-dt * 5.2);
      for (const pad of board.pads) {
        if (pad.flash < 0.02) {
          pad.flash = 0;
          continue;
        }
        ctx.fillStyle = `rgba(205, 248, 224, ${(pad.flash * 0.75).toFixed(3)})`;
        ctx.fillRect(pad.x, pad.y, pad.w, pad.h);
        pad.flash *= decay;
      }
      for (const via of board.vias) {
        if (via.flash < 0.02) {
          via.flash = 0;
          continue;
        }
        ctx.strokeStyle = `rgba(205, 248, 224, ${(via.flash * 0.9).toFixed(3)})`;
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(via.x, via.y, via.r + (1 - via.flash) * 3.5, 0, Math.PI * 2);
        ctx.stroke();
        via.flash *= decay;
      }

      rafId = requestAnimationFrame(drawFrame);
    };

    const startLoop = () => {
      if (reduced || rafId || !visible || document.hidden) return;
      lastTime = 0;
      rafId = requestAnimationFrame(drawFrame);
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const invalidateRect = () => {
      cachedRect = null;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!visible || reduced || !board) return;
      if (!cachedRect) cachedRect = host.getBoundingClientRect();
      const px = e.clientX - cachedRect.left;
      const py = e.clientY - cachedRect.top;
      if (px < 0 || px > width || py < 0 || py > height) {
        pointerActive = false;
        probedNetIdx = -1;
        return;
      }
      pointerActive = true;
      const hit = findNearestNet(px, py);
      if (hit.netIdx !== probedNetIdx) {
        probedNetIdx = hit.netIdx;
        probePulseAccum = 0;
        if (probedNetIdx >= 0) {
          spawnPulse(probedNetIdx, 1.0, false, 1.15);
        }
      }
      if (hit.netIdx >= 0) {
        probePt = hit.pt;
      }
    };

    const onPointerLeave = () => {
      pointerActive = false;
      probedNetIdx = -1;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!visible || reduced || !board) return;
      if (!cachedRect) cachedRect = host.getBoundingClientRect();
      const px = e.clientX - cachedRect.left;
      const py = e.clientY - cachedRect.top;
      if (px < 0 || px > width || py < 0 || py > height) return;
      // Inject a clean synchronized fanout burst across the probed net's bus or core buses
      if (probedNetIdx >= 0) {
        const grp = board.nets[probedNetIdx].group;
        spawnGroup(grp, 1.0, false);
        spawnGroup(grp === 2 ? 4 : 2, 0.85, false);
      } else {
        spawnGroup(1, 0.95, false);
        spawnGroup(2, 0.95, false);
        spawnGroup(4, 0.85, false);
        spawnGroup(6, 0.8, false);
      }
    };

    const onVisibility = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };

    const ro = new ResizeObserver(rebuild);
    ro.observe(host);

    const io = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting;
        if (visible) {
          cachedRect = null;
          startLoop();
        } else {
          stopLoop();
        }
      },
      { threshold: 0.01 },
    );
    io.observe(host);

    rebuild();
    startLoop();

    window.addEventListener("scroll", invalidateRect, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stopLoop();
      ro.disconnect();
      io.disconnect();
      window.removeEventListener("scroll", invalidateRect);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [reduced]);

  return (
    <div ref={hostRef} className="topography-container pcb-hero-container">
      <canvas ref={canvasRef} />
    </div>
  );
}
