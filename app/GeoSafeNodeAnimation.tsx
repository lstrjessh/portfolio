"use client";

import { useEffect, useRef } from "react";

const seismicTrace = "M253 118h18l5-8 5 14 6-26 6 36 5-28 5 18 5-10 6 4h49";
const tiltTrace = "M253 84c18 0 26-2 38-6s24-10 38-10 22 2 34 2";

export default function GeoSafeNodeAnimation() {
  const host = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let visible = false;
    const sync = () => element.style.setProperty("--geosafe-play-state", visible && !document.hidden ? "running" : "paused");
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); });
    observer.observe(element);
    document.addEventListener("visibilitychange", sync);
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); };
  }, []);

  return <svg ref={host} className="scanning-animation geosafe-animation" viewBox="0 48 380 140" role="img" aria-label="A solar-powered geohazard station monitors ground tilt, pore pressure, and soil moisture below grade, streaming tilt and seismic traces.">
    <g fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
      {/* Left panel: Solar station & subsurface sensor array */}
      {/* Tilted solar array + mast + enclosure */}
      <path d="M84 74l48-12 6 8-48 12Z" opacity=".68" />
      <path d="M98 70.5l6 8M112 67l6 8M126 63.5l6 8" opacity=".32" />
      <path d="M111 76v46M92 122h38" opacity=".55" />
      <rect x="98" y="88" width="16" height="22" rx="1" opacity=".62" />
      {/* Radio telemetry pulse from mast */}
      <path className="geosafe-motion geosafe-tx" d="M138 66a8 8 0 0 1 0 12M143 62a13 13 0 0 1 0 20" />
      {/* Ground surface grade line */}
      <path d="M48 122h118" strokeDasharray="4 3" opacity=".48" />
      {/* Ground anchor stakes below cross-base */}
      <path d="M96 122v18M126 122v18" opacity=".42" />
      {/* Surface tiltmeter + anchor spikes */}
      <rect x="57" y="102" width="14" height="20" rx="1.5" opacity=".72" />
      <path d="M61 122v10M67 122v10" opacity=".45" />
      {/* Soil moisture probe */}
      <rect x="78" y="116" width="8" height="6" rx=".8" opacity=".62" />
      <path d="M82 122v16" opacity=".58" />
      {/* Borehole piezometer + subsurface pressure wave rings */}
      <rect x="139" y="136" width="6" height="16" rx="1.5" opacity=".76" />
      <path d="M142 122v14" strokeDasharray="2 2" opacity=".3" />
      <circle className="geosafe-motion geosafe-wave-1" cx="142" cy="144" r="9" />
      <circle className="geosafe-motion geosafe-wave-2" cx="64" cy="127" r="8" />

      {/* Transition arrow */}
      <path d="M203 110h31m-5-4 5 4-5 4" opacity=".25" />

      {/* Right panel: Dual-channel tilt & seismic telemetry readout */}
      <path d="M251 63v84h114M251 94h114M251 118h114" opacity=".16" />
      <path d={tiltTrace} opacity=".14" />
      <path d={seismicTrace} opacity=".14" />
      <path className="geosafe-motion geosafe-tilt" d={tiltTrace} pathLength="1" strokeDasharray="1" strokeWidth="1.4" />
      <path className="geosafe-motion geosafe-quake" d={seismicTrace} pathLength="1" strokeDasharray="1" strokeWidth="1.6" />
      <g className="geosafe-motion geosafe-peak" fill="currentColor" stroke="none">
        <circle cx="293" cy="134" r="2" />
        <circle cx="298" cy="106" r="2" />
        <circle cx="329" cy="68" r="2" />
      </g>
    </g>
    <g className="scanning-labels" textAnchor="middle">
      <text x="105" y="181">Sensor node</text>
      <text x="308" y="181">Telemetry</text>
    </g>
  </svg>;
}
