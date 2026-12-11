"use client";

import { useEffect, useRef } from "react";

const waveform = "M253 105C261 73 271 73 280 105S299 137 308 105 327 73 336 105 354 137 363 105";

export default function ClampMeterAnimation() {
  const host = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let visible = false;
    const sync = () => element.style.setProperty("--clamp-play-state", visible && !document.hidden ? "running" : "paused");
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(element);
    document.addEventListener("visibilitychange", sync);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); };
  }, []);

  return <svg ref={host} className="scanning-animation clamp-animation" viewBox="0 48 380 140" role="img" aria-label="A split-core clamp jaw closes around a current-carrying conductor, inducing magnetic flux that produces an AC current waveform.">
    <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
      {/* Conductor wire passing through the clamp window */}
      <path d="M105 56v104" opacity=".25" />
      <path className="clamp-motion clamp-conductor" d="M105 64v16" strokeWidth="2" />
      {/* Lower fixed housing collar & lower half of split core */}
      <path d="M68 110c0 22 16 36 37 36s37-14 37-36h-13c0 14-10 23-24 23s-24-9-24-23Z" opacity=".48" />
      <path d="M77 142v14h56v-14" opacity=".32" />
      <path d="M90 156v6h30v-6" opacity=".22" />
      {/* Pivot pin */}
      <circle cx="62" cy="110" r="3" opacity=".55" />
      {/* Hinged upper jaw + thumb trigger */}
      <g className="clamp-motion clamp-jaw">
        <path d="M68 110c0-22 16-36 37-36s37 14 37 36h-13c0-14-10-23-24-23s-24 9-24 23Z" opacity=".75" />
        <path d="M59 112l-16 10v10l18-7" opacity=".5" />
      </g>
      {/* Induced magnetic flux rings */}
      <circle className="clamp-motion clamp-flux" cx="105" cy="110" r="29" strokeDasharray="3 4" />
      <circle className="clamp-motion clamp-flux-inner" cx="105" cy="110" r="14" strokeDasharray="2 3" />
      <circle cx="105" cy="110" r="3.5" fill="currentColor" stroke="none" opacity=".7" />
      {/* Transition arrow */}
      <path d="M203 110h31m-5-4 5 4-5 4" opacity=".25" />
      {/* Oscilloscope grid & AC current trace */}
      <path d="M251 63v84h114M251 105h114M251 81h114M251 129h114" opacity=".16" />
      <path d={waveform} opacity=".12" />
      <path className="clamp-motion clamp-wave" d={waveform} pathLength="1" strokeDasharray="1" strokeWidth="1.6" />
      <g className="clamp-motion clamp-peaks" fill="currentColor" stroke="none">
        <circle cx="266" cy="81" r="2" />
        <circle cx="294" cy="129" r="2" />
        <circle cx="322" cy="81" r="2" />
        <circle cx="350" cy="129" r="2" />
      </g>
    </g>
    <g className="scanning-labels" textAnchor="middle">
      <text x="105" y="181">Split-core clamp</text>
      <text x="308" y="181">AC current</text>
    </g>
  </svg>;
}
