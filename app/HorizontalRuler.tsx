const RULER_MARKS = Array.from({ length: 38 }, (_, i) => i * 10);

export default function HorizontalRuler({ position }: { position: "header" | "footer" }) {
  return (
    <div className={position === "header" ? "header-ruler" : "header-ruler footer-ruler"} aria-hidden="true">
      <div className="header-ruler-track">
        {RULER_MARKS.map((mark, idx) => (
          <span key={mark} className={idx === 0 ? "is-origin" : undefined} style={{ left: idx * 100 }}>{mark}</span>
        ))}
      </div>
    </div>
  );
}
