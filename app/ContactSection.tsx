"use client";

import { useEffect, useRef, useState } from "react";

const EMAIL = "lstrjessh@gmail.com";

export default function ContactSection() {
  const [copied, setCopied] = useState(false);
  const [energized, setEnergized] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(EMAIL);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.location.href = `mailto:${EMAIL}`;
    }
  };

  return (
    <section className="contact-sheet section" id="contact">
      <div className="contact-heading">
        <span className="section-label">03 / CONTACT</span>
        <h2>Open for engineering work<span>.</span></h2>
        <p>Embedded systems, custom hardware, and full-stack software.</p>
      </div>

      <div
        className={`contact-plate${energized || copied ? " is-energized" : ""}`}
        onPointerEnter={() => setEnergized(true)}
        onPointerLeave={() => setEnergized(false)}
      >
        <span className="plate-corner plate-tl" aria-hidden="true" />
        <span className="plate-corner plate-tr" aria-hidden="true" />
        <span className="plate-corner plate-bl" aria-hidden="true" />
        <span className="plate-corner plate-br" aria-hidden="true" />

        <div className="plate-head">
          <span className="plate-cell-label">DIRECT CHANNEL</span>
          <span className="plate-rule" aria-hidden="true" />
          <span className="plate-cell-meta">UTC+8</span>
        </div>

        <div className="plate-body">
          <a className="plate-email" href={`mailto:${EMAIL}`}>{EMAIL}</a>
          <div className="plate-scale" aria-hidden="true" />
        </div>

        <div className="plate-actions">
          <button
            type="button"
            className={`plate-copy${copied ? " is-copied" : ""}`}
            onClick={copyEmail}
            aria-live="polite"
          >
            <span>{copied ? "Copied to clipboard" : "Copy address"}</span>
            <span className="plate-btn-mark" aria-hidden="true">
              {copied
                ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
                : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>}
            </span>
          </button>
          <a className="plate-send" href={`mailto:${EMAIL}`}>
            <span>Send email</span>
            <span className="plate-btn-mark" aria-hidden="true">↗</span>
          </a>
        </div>
      </div>
    </section>
  );
}
