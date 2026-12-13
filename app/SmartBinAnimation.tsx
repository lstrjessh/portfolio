"use client";

import { useEffect, useRef } from "react";

export default function SmartBinAnimation() {
  const host = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let visible = false;
    const sync = () => element.style.setProperty("--smartbin-play-state", visible && !document.hidden ? "running" : "paused");
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(element);
    document.addEventListener("visibilitychange", sync);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); };
  }, []);

  return <svg ref={host} className="scanning-animation smartbin-animation" viewBox="0 48 380 140" role="img" aria-label="Dual impulse sealer arms slide inward to pinch and heat-seal a full liner, then a lower vacuum blower pulls a fresh liner against the bin walls.">
    <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
      {/* Left panel: Collar & dual-arm impulse heat-sealing */}
      <path d="M56 72h98v38H56Z" opacity=".32" />
      <path d="M72 64h66v8H72Z" opacity=".52" />
      <path d="M64 110v48h82v-48" opacity=".28" />
      {/* Linear guide rail inside collar */}
      <path d="M62 91h86" opacity=".22" strokeDasharray="2 3" />
      {/* Tubular bag neck draped through collar */}
      <path className="smartbin-motion smartbin-bag-neck" d="M84 72c0 18 4 28 2 44s-8 22-8 38h54c0-16-6-22-8-38s2-26 2-44" opacity=".48" />
      {/* Left heater sealer arm */}
      <g className="smartbin-motion smartbin-arm-l">
        <rect x="64" y="83" width="14" height="16" rx="1.5" opacity=".78" />
        <path d="M78 86v10" strokeWidth="1.8" />
      </g>
      {/* Right silicone anvil arm */}
      <g className="smartbin-motion smartbin-arm-r">
        <rect x="132" y="83" width="14" height="16" rx="1.5" opacity=".78" />
        <path d="M132 86v10" strokeWidth="1.4" opacity=".75" />
      </g>
      {/* Impulse heat-seal flash at center seam */}
      <path className="smartbin-motion smartbin-seal" d="M98 91h14" strokeWidth="2.2" />
      <circle className="smartbin-motion smartbin-seal-dot" cx="105" cy="91" r="2.2" fill="currentColor" stroke="none" />

      {/* Transition arrow */}
      <path d="M203 110h31m-5-4 5 4-5 4" opacity=".25" />

      {/* Right panel: Vacuum-load fresh liner */}
      <path d="M264 68h88v88h-88Z" opacity=".34" />
      <path d="M276 62h64v6h-64Z" opacity=".52" />
      {/* Perforated vacuum floor grille */}
      <path d="M268 138h80" strokeDasharray="5 4" opacity=".55" />
      {/* Lower vacuum plenum & blower rotor */}
      <circle cx="308" cy="147" r="5" opacity=".45" />
      <circle className="smartbin-motion smartbin-fan" cx="308" cy="147" r="2" fill="currentColor" stroke="none" />
      {/* Fresh bag liner expanding to hug walls */}
      <path className="smartbin-motion smartbin-liner" d="M286 68c-2 22-14 36-14 66h72c0-30-12-44-14-66" strokeWidth="1.4" />
      {/* Negative-pressure suction arrows */}
      <g className="smartbin-motion smartbin-vac">
        <path d="M286 116v14m-3-4 3 4 3-4" />
        <path d="M308 112v18m-3-4 3 4 3-4" />
        <path d="M330 116v14m-3-4 3 4 3-4" />
      </g>
    </g>
    <g className="scanning-labels" textAnchor="middle">
      <text x="105" y="181">Heat-seal</text>
      <text x="308" y="181">Vacuum reload</text>
    </g>
  </svg>;
}
