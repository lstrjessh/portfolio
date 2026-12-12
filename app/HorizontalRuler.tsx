const RULER_MARKS = Array.from({ length: 38 }, (_, i) => i * 10);
const TRACK_ORIGIN_PX = 300;

export default function HorizontalRuler({ position }: { position: "header" | "footer" }) {
  return (
    <div className={position === "header" ? "header-ruler" : "header-ruler footer-ruler"} aria-hidden="true">
      <div className="header-ruler-track">
        {RULER_MARKS.map((mark, idx) => (
          <span key={mark} style={{ left: TRACK_ORIGIN_PX + idx * 100 }}>{mark}</span>
        ))}
      </div>
    </div>
  );
}
