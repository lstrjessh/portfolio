import ScannerCube from "./ScannerCube";
import GeoSafeVisual from "./GeoSafeVisual";
import BakasVisual from "./BakasVisual";
import {
  DrowsinessSimulator,
  PointNetSimulator,
  RiscPipelineSimulator,
  SpectroSimulator,
} from "./InteractiveVisuals";

const labels: Record<string, string> = {
  "01": "GEOHAZARD MAPPING", "02": "SPECTRAL ANALYSIS", "03": "SUSCEPTIBILITY / SATELLITE CHANGE",
  "04": "POINT CLOUD CLASSIFICATION", "05": "INSTRUCTION PIPELINE", "06": "EDGE INFERENCE",
  "07": "POINT CLOUD", "08": "WALL FOLLOWING", "09": "TYPHOON TRACKING",
  "10": "MEETING RECORDS PORTAL",
};

export default function ProjectVisual({ id }: { id: string }) {
  if (id === "02") {
    return <div className="project-visual visual-02"><SpectroSimulator /><span className="visual-caption">{labels[id]}</span></div>;
  }
  if (id === "04") {
    return <div className="project-visual visual-04"><PointNetSimulator /><span className="visual-caption">{labels[id]}</span></div>;
  }
  if (id === "05") {
    return <div className="project-visual visual-05"><RiscPipelineSimulator /><span className="visual-caption">{labels[id]}</span></div>;
  }
  if (id === "06") {
    return <div className="project-visual visual-06"><DrowsinessSimulator /><span className="visual-caption">{labels[id]}</span></div>;
  }

  if (id === "07") {
    return <div className="project-visual visual-07"><ScannerCube /><span className="visual-caption">{labels[id]}</span></div>;
  }

  return <div className={`project-visual visual-${id}`} aria-hidden="true">
    <svg viewBox="0 0 480 200" fill="none" preserveAspectRatio="xMidYMid meet">
      <g stroke="currentColor" strokeWidth="1.2">
        {id === "01" && <>
          <g className="terrain"><path d="M20 130Q70 55 130 105T250 65M20 150Q70 75 130 125T250 85M20 110Q70 35 130 85T250 45M20 90Q70 15 130 65T250 25"/></g>
          <path className="flood-zone" d="M30 160Q70 100 115 135T230 110L250 170H30Z" fill="currentColor" stroke="none"/>
          <g className="rainfall" stroke="#8aaeff">{[65,100,135,170,205].map((x,i)=><path key={x} d={`M${x} 40l-6 14M${x+12} 70l-6 14`} style={{animationDelay:`${i*-.4}s`}}/>)}</g>
          <circle className="pulse-ring" cx="135" cy="112" r="16"/><circle cx="135" cy="112" r="4" fill="currentColor"/>
          <circle cx="83" cy="138" r="3" fill="currentColor"/><circle cx="192" cy="120" r="3" fill="currentColor"/>
          <path className="chart-grid" d="M275 25V175"/>
          <text x="300" y="40">LIVE CONDITIONS</text>
          <g className="condition-bars" strokeWidth="5"><path d="M302 70h65M302 87h105M302 104h45"/></g>
          <path className="chart-grid" d="M300 130v38h140"/>
          <path className="monitor-trend" d="m302 155 22-8 20 5 24-22 22 10 23-17 24 5"/>
          <text x="300" y="188">REPORTS / WEATHER</text>
        </>}
        {id === "03" && <GeoSafeVisual />}
        {id === "09" && <BakasVisual />}
        {id === "10" && <>
          {[28, 188, 348].map(x => <rect key={x} x={x} y="42" width="104" height="112" rx="5" opacity=".3" />)}
          <g strokeWidth="2">
            <path d="M51 65h19v19H51Zm31 0h19v19H82ZM51 96h19v19H51Z" />
            <path d="M82 96h7v8h12v11H82m13-25h6" />
            <path d="M209 103q13-43 20-25t-4 28 16-14 10 9 17-11" className="attendance-signature" />
            <path d="M213 119h54" opacity=".3" />
            <path d="M373 62h34l17 17v52h-51Zm34 0v17h17" />
            <path d="M383 93h30m-30 11h30m-30 11h19" opacity=".6" />
          </g>
          <path d="M142 98h34m-6-5 6 5-6 5m132-5h34m-6-5 6 5-6 5" opacity=".5" />
          <text x="80" y="177" textAnchor="middle">QR CHECK-IN</text>
          <text x="240" y="177" textAnchor="middle">SIGNATURE</text>
          <text x="400" y="177" textAnchor="middle">PDF EXPORT</text>
        </>}
        {id === "08" && <>
          <path d="M60 45h360v110" strokeWidth="5" opacity=".4"/>
          <path d="M90 105h270q20 0 20 20v45" strokeDasharray="4 6" opacity=".25"/>
          <g className="wall-robot"><rect x="155" y="83" width="54" height="36" rx="6"/><rect x="160" y="78" width="12" height="5" fill="currentColor"/><rect x="160" y="119" width="12" height="5" fill="currentColor"/><rect x="192" y="78" width="12" height="5" fill="currentColor"/><rect x="192" y="119" width="12" height="5" fill="currentColor"/><path className="sonar-ping" d="M176 75q6-8 12 0m-17-8q11-13 22 0m-27-8q16-18 32 0"/><path d="M182 83V48" strokeDasharray="2 4" opacity=".3"/></g>
          <text x="85" y="175">ULTRASONIC / PD CONTROL</text>
        </>}
      </g>
    </svg><span className="visual-caption">{labels[id]}</span>
  </div>;
}
