"use client";

import { useEffect, useRef } from "react";

export default function ModelHouseAnimation() {
  const host = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let visible = false;
    const sync = () => element.style.setProperty("--house-play-state", visible && !document.hidden ? "running" : "paused");
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(element);
    document.addEventListener("visibilitychange", sync);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); };
  }, []);

  return <svg ref={host} className="scanning-animation house-animation" viewBox="0 48 380 140" role="img" aria-label="A two-story solar-roofed test house feeds energy and sensor signals to a smart home telemetry hub.">
    <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
      {/* Solar irradiance rays */}
      <g className="house-motion house-rays" opacity=".5">
        <path d="M84 56l4 9M102 53l3 10M120 55l2 10" />
      </g>
      {/* Sloped roof & solar PV array */}
      <path d="M56 80l80-14 14 10" opacity=".65" />
      <path d="M68 74l58-10 4 6-58 10Z" opacity=".45" />
      <path className="house-motion house-pv" d="M68 74l58-10 4 6-58 10Z" fill="currentColor" stroke="none" />
      {/* Two-story house frame + side porch */}
      <path d="M62 80v74h82V76" opacity=".5" />
      <path d="M62 117h82" opacity=".25" />
      <path d="M144 108l22 8v38h-22" opacity=".4" />
      {/* Windows & doorway */}
      <rect x="74" y="90" width="16" height="16" opacity=".28" />
      <rect x="114" y="88" width="16" height="18" opacity=".28" />
      <rect x="74" y="128" width="16" height="14" opacity=".28" />
      <path d="M116 154v-24h14v24" opacity=".32" />
      {/* Internal bus & smart-home nodes */}
      <path d="M100 76v64M82 98h38M82 135h34" opacity=".2" strokeDasharray="2 3" />
      <circle className="house-motion house-node-1" cx="100" cy="98" r="2.6" fill="currentColor" stroke="none" />
      <circle className="house-motion house-node-2" cx="100" cy="135" r="2.6" fill="currentColor" stroke="none" />
      <circle className="house-motion house-node-3" cx="155" cy="132" r="2.2" fill="currentColor" stroke="none" />
      {/* Transition arrow */}
      <path d="M203 110h31m-5-4 5 4-5 4" opacity=".25" />
      {/* Right: smart-home controller & subsystem traces */}
      <path d="M258 76h26l14 18M358 76h-26l-14 18M258 140h26l14-18M358 140h-26l-14-18" opacity=".2" />
      <path className="house-motion house-bus" d="M258 76h26l14 18" pathLength="1" strokeDasharray="1" strokeWidth="1.5" />
      <path className="house-motion house-bus house-bus-2" d="M358 76h-26l-14 18" pathLength="1" strokeDasharray="1" strokeWidth="1.5" />
      <path className="house-motion house-bus house-bus-3" d="M258 140h26l14-18" pathLength="1" strokeDasharray="1" strokeWidth="1.5" />
      <path className="house-motion house-bus house-bus-4" d="M358 140h-26l-14-18" pathLength="1" strokeDasharray="1" strokeWidth="1.5" />
      {/* Subsystem endpoint boxes */}
      <rect x="248" y="70" width="12" height="12" rx="1.5" opacity=".55" />
      <rect x="356" y="70" width="12" height="12" rx="1.5" opacity=".55" />
      <rect x="248" y="134" width="12" height="12" rx="1.5" opacity=".55" />
      <rect x="356" y="134" width="12" height="12" rx="1.5" opacity=".55" />
      {/* Central hub */}
      <rect x="294" y="94" width="28" height="28" rx="3" opacity=".65" />
      <rect x="300" y="100" width="16" height="16" rx="1.5" opacity=".32" />
      <circle className="house-motion house-hub" cx="308" cy="108" r="3.2" fill="currentColor" stroke="none" />
    </g>
    <g className="scanning-labels" textAnchor="middle">
      <text x="105" y="181">Solar test house</text>
      <text x="308" y="181">Home telemetry</text>
    </g>
  </svg>;
}
