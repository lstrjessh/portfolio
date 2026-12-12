const LEFT_MARKS = Array.from({ length: 38 }, (_, i) => i * 10);
const RIGHT_MARKS = Array.from({ length: 50 }, (_, i) => i * 10);
const TRACK_ORIGIN_PX = 300;

type Props = {
  position: "header" | "section" | "footer";
  direction?: "left" | "right";
};

export default function HorizontalRuler({ position, direction = "left" }: Props) {
  const marks = direction === "right" ? RIGHT_MARKS : LEFT_MARKS;
  const posClass =
    position === "header"
      ? "header-ruler"
      : position === "footer"
        ? "header-ruler footer-ruler"
        : "header-ruler section-ruler";
  const trackClass = direction === "right" ? "header-ruler-track is-reverse" : "header-ruler-track";

  return (
    <div className={posClass} aria-hidden="true">
      <div className={trackClass}>
        {marks.map((mark, idx) => (
          <span key={mark} style={{ left: TRACK_ORIGIN_PX + idx * 100 }}>{mark}</span>
        ))}
      </div>
    </div>
  );
}
