"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const TICKS = 100;
const PAD_TOP = 28;
const PAD_BOTTOM = 32;
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const TICK_INDICES = Array.from({ length: TICKS + 1 }, (_, i) => i);

export default function RulerMotion() {
  const pathname = usePathname();
  const [enabled, setEnabled] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const needleRef = useRef<HTMLDivElement>(null);
  const hoverLineRef = useRef<HTMLDivElement>(null);
  const digitRefs = useRef<(HTMLSpanElement | null)[]>([null, null, null]);
  const tickRefs = useRef<(HTMLDivElement | null)[]>([]);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);

  // Enable only on desktop fine-pointer devices when the current page actually scrolls.
  useEffect(() => {
    const mq = window.matchMedia("(pointer: fine) and (min-width: 769px)");
    const check = () => {
      const scrollable = document.documentElement.scrollHeight > window.innerHeight + 24;
      const next = mq.matches && scrollable;
      setEnabled(next);
      if (next) document.documentElement.dataset.ruler = "on";
      else delete document.documentElement.dataset.ruler;
    };

    check();
    const ro = new ResizeObserver(check);
    ro.observe(document.documentElement);
    window.addEventListener("resize", check, { passive: true });
    mq.addEventListener("change", check);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", check);
      mq.removeEventListener("change", check);
      delete document.documentElement.dataset.ruler;
    };
  }, [pathname]);

  useEffect(() => {
    if (!enabled) return;
    const root = rootRef.current;
    const track = trackRef.current;
    const needle = needleRef.current;
    const hoverLine = hoverLineRef.current;
    if (!root || !track || !needle || !hoverLine) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    let viewH = window.innerHeight;
    let docH = document.documentElement.scrollHeight;
    let maxScroll = Math.max(1, docH - viewH);
    let accentTop = Infinity;
    let accentBottom = -Infinity;
    let tapeOffset = 0;
    let needleY = PAD_TOP;
    let lastPct = -1;
    let isScrolled = false;
    let needleOnAccent = false;
    let hoverOnAccent = false;
    const yielded = new Uint8Array(TICKS + 1);

    const tickY = new Float32Array(TICKS + 1);
    const scales = new Float32Array(TICKS + 1);
    scales.fill(1);

    let scrollRaf = 0;
    let waveRaf = 0;
    let waveLast = 0;
    let hovering = false;
    let dragging = false;
    let pointerY = -999;

    const layoutTicks = () => {
      viewH = window.innerHeight;
      docH = document.documentElement.scrollHeight;
      maxScroll = Math.max(1, docH - viewH);
      const contact = document.querySelector<HTMLElement>(".contact");
      if (contact) {
        const rect = contact.getBoundingClientRect();
        accentTop = rect.top + window.scrollY;
        accentBottom = rect.bottom + window.scrollY;
      } else {
        accentTop = Infinity;
        accentBottom = -Infinity;
      }
      const span = Math.max(1, docH - PAD_TOP - PAD_BOTTOM);
      track.style.height = `${docH}px`;
      for (let i = 0; i <= TICKS; i++) {
        const y = PAD_TOP + (i / TICKS) * span;
        tickY[i] = y;
        const el = tickRefs.current[i];
        if (el) {
          el.style.top = `${y.toFixed(2)}px`;
          el.classList.toggle("is-on-accent", y >= accentTop && y <= accentBottom);
        }
      }
    };

    const syncYield = () => {
      const expanded = isScrolled || hovering || dragging;
      for (let i = 0; i <= TICKS; i += 5) {
        const dy = tickY[i] - tapeOffset - needleY;
        const shouldYield = expanded && dy >= -10 && dy <= 22 ? 1 : 0;
        if (yielded[i] !== shouldYield) {
          yielded[i] = shouldYield;
          tickRefs.current[i]?.classList.toggle("is-yield", shouldYield === 1);
        }
      }
    };

    const syncScroll = () => {
      scrollRaf = 0;
      const y = window.scrollY;
      const progress = Math.max(0, Math.min(1, y / maxScroll));
      tapeOffset = progress * (docH - viewH);
      needleY = PAD_TOP + progress * Math.max(1, viewH - PAD_TOP - PAD_BOTTOM);

      track.style.transform = `translate3d(0,${(-tapeOffset).toFixed(2)}px,0)`;
      needle.style.transform = `translate3d(0,${needleY.toFixed(2)}px,0)`;

      const scrolledNow = y > 4;
      if (scrolledNow !== isScrolled) {
        isScrolled = scrolledNow;
        root.classList.toggle("is-scrolled", isScrolled);
      }

      const needleDocY = y + needleY;
      const onAccentNow = needleDocY >= accentTop && needleDocY <= accentBottom;
      if (onAccentNow !== needleOnAccent) {
        needleOnAccent = onAccentNow;
        needle.classList.toggle("is-on-accent", needleOnAccent);
      }

      if (hovering) {
        const hoverDocY = y + pointerY;
        const hoverAccentNow = hoverDocY >= accentTop && hoverDocY <= accentBottom;
        if (hoverAccentNow !== hoverOnAccent) {
          hoverOnAccent = hoverAccentNow;
          hoverLine.classList.toggle("is-on-accent", hoverOnAccent);
        }
      }

      syncYield();

      const pct = Math.round(progress * 100);
      if (pct !== lastPct) {
        if (lastPct >= 0) tickRefs.current[lastPct]?.classList.remove("is-active");
        tickRefs.current[pct]?.classList.add("is-active");
        lastPct = pct;

        const d0 = Math.floor(pct / 100);
        const d1 = Math.floor((pct % 100) / 10);
        const d2 = pct % 10;
        const c0 = digitRefs.current[0];
        const c1 = digitRefs.current[1];
        const c2 = digitRefs.current[2];
        if (c0) c0.style.transform = `translate3d(0,${-d0}em,0)`;
        if (c1) c1.style.transform = `translate3d(0,${-d1}em,0)`;
        if (c2) c2.style.transform = `translate3d(0,${-d2}em,0)`;
        root.setAttribute("aria-valuenow", String(pct));
      }
      if (hovering) wakeWave();
    };

    const scheduleScroll = () => {
      if (!scrollRaf) scrollRaf = requestAnimationFrame(syncScroll);
    };

    const stepWave = (now: number) => {
      waveRaf = 0;
      const dt = waveLast ? Math.min((now - waveLast) / 1000, 0.05) : 0.016;
      waveLast = now;
      const lerp = 1 - Math.exp(-dt * 18);
      let active = false;

      for (let i = 0; i <= TICKS; i++) {
        let target = 1;
        if (hovering && !reducedMotion.matches) {
          const dist = Math.abs(tickY[i] - tapeOffset - pointerY);
          if (dist < 96) {
            const influence = Math.exp(-(dist * dist) / (2 * 36 * 36));
            target = 1 + influence * (i % 5 === 0 ? 0.55 : 1.15);
          }
        }
        const cur = scales[i];
        const diff = target - cur;
        if (Math.abs(diff) > 0.0025) {
          const next = cur + diff * lerp;
          scales[i] = next;
          const bar = barRefs.current[i];
          if (bar) bar.style.transform = `scaleX(${next.toFixed(3)})`;
          active = true;
        } else if (cur !== target) {
          scales[i] = target;
          const bar = barRefs.current[i];
          if (bar) bar.style.transform = target === 1 ? "" : `scaleX(${target.toFixed(3)})`;
        }
      }

      if (active) {
        waveRaf = requestAnimationFrame(stepWave);
      } else {
        waveLast = 0;
      }
    };

    const wakeWave = () => {
      if (reducedMotion.matches) return;
      if (!waveRaf) {
        waveLast = 0;
        waveRaf = requestAnimationFrame(stepWave);
      }
    };

    const scrollToClientY = (clientY: number) => {
      const span = Math.max(1, viewH - PAD_TOP - PAD_BOTTOM);
      const progress = Math.max(0, Math.min(1, (clientY - PAD_TOP) / span));
      window.scrollTo(0, progress * maxScroll);
      syncScroll();
    };

    const syncHoverAccent = () => {
      const hoverDocY = window.scrollY + pointerY;
      const next = hoverDocY >= accentTop && hoverDocY <= accentBottom;
      if (next !== hoverOnAccent) {
        hoverOnAccent = next;
        hoverLine.classList.toggle("is-on-accent", hoverOnAccent);
      }
    };

    const onPointerEnter = (e: PointerEvent) => {
      hovering = true;
      pointerY = e.clientY;
      root.classList.add("is-hovering");
      hoverLine.style.transform = `translate3d(0,${pointerY.toFixed(1)}px,0)`;
      syncHoverAccent();
      syncYield();
      wakeWave();
    };

    const onPointerMove = (e: PointerEvent) => {
      hovering = true;
      pointerY = e.clientY;
      hoverLine.style.transform = `translate3d(0,${pointerY.toFixed(1)}px,0)`;
      syncHoverAccent();
      if (dragging) scrollToClientY(pointerY);
      wakeWave();
    };

    const onPointerLeave = () => {
      if (dragging) return;
      hovering = false;
      pointerY = -999;
      root.classList.remove("is-hovering");
      syncYield();
      wakeWave();
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      root.setPointerCapture(e.pointerId);
      dragging = true;
      hovering = true;
      pointerY = e.clientY;
      root.classList.add("is-dragging", "is-hovering");
      document.documentElement.style.scrollBehavior = "auto";
      scrollToClientY(pointerY);
      syncYield();
      wakeWave();
    };

    const endDrag = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      root.classList.remove("is-dragging");
      document.documentElement.style.scrollBehavior = "";
      if (root.hasPointerCapture(e.pointerId)) {
        root.releasePointerCapture(e.pointerId);
      }
      const rect = root.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        hovering = false;
        pointerY = -999;
        root.classList.remove("is-hovering");
      }
      syncYield();
      wakeWave();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const step = viewH * 0.12;
      if (e.key === "ArrowDown") { e.preventDefault(); window.scrollBy(0, step); }
      else if (e.key === "ArrowUp") { e.preventDefault(); window.scrollBy(0, -step); }
      else if (e.key === "PageDown") { e.preventDefault(); window.scrollBy(0, viewH * 0.85); }
      else if (e.key === "PageUp") { e.preventDefault(); window.scrollBy(0, -viewH * 0.85); }
      else if (e.key === "Home") { e.preventDefault(); window.scrollTo(0, 0); }
      else if (e.key === "End") { e.preventDefault(); window.scrollTo(0, maxScroll); }
    };

    const onResize = () => {
      layoutTicks();
      syncScroll();
    };

    layoutTicks();
    syncScroll();

    const ro = new ResizeObserver(onResize);
    ro.observe(document.documentElement);
    window.addEventListener("scroll", scheduleScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    root.addEventListener("pointerenter", onPointerEnter);
    root.addEventListener("pointermove", onPointerMove);
    root.addEventListener("pointerleave", onPointerLeave);
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("pointerup", endDrag);
    root.addEventListener("pointercancel", endDrag);
    root.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(scrollRaf);
      cancelAnimationFrame(waveRaf);
      document.documentElement.style.scrollBehavior = "";
      ro.disconnect();
      window.removeEventListener("scroll", scheduleScroll);
      window.removeEventListener("resize", onResize);
      root.removeEventListener("pointerenter", onPointerEnter);
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerleave", onPointerLeave);
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("pointerup", endDrag);
      root.removeEventListener("pointercancel", endDrag);
      root.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled, pathname]);

  if (!enabled) return null;

  return (
    <div
      ref={rootRef}
      role="scrollbar"
      aria-controls="page-body"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      aria-label="Page scroll position"
      tabIndex={0}
      className="ruler-scrollbar"
    >
      <div ref={trackRef} className="ruler-track" aria-hidden="true">
        {TICK_INDICES.map(i => {
          const major = i % 5 === 0;
          return (
            <div
              key={i}
              ref={el => { tickRefs.current[i] = el; }}
              className={major ? "ruler-tick is-major" : "ruler-tick"}
            >
              <span
                ref={el => { barRefs.current[i] = el; }}
                className="ruler-tick-bar"
              />
              {major && <span className="ruler-tick-num">{i}</span>}
            </div>
          );
        })}
      </div>
      <div ref={hoverLineRef} className="ruler-hover-line" aria-hidden="true" />
      <div ref={needleRef} className="ruler-needle" aria-hidden="true">
        <span className="ruler-needle-bar" />
        <span className="ruler-readout">
          <span className="ruler-digits">
            {[0, 1, 2].map(col => (
              <span
                key={col}
                ref={el => { digitRefs.current[col] = el; }}
                className="ruler-digit-col"
              >
                {DIGITS.map(d => <span key={d}>{d}</span>)}
              </span>
            ))}
          </span>
          <span className="ruler-unit">%</span>
        </span>
      </div>
    </div>
  );
}
