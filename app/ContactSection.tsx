"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import HorizontalRuler from "./HorizontalRuler";

const EMAIL = "lstrjessh@gmail.com";

export default function ContactSection() {
  const [copied, setCopied] = useState(false);
  const [energized, setEnergized] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearT  imeout(timerRef.current);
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
      <HorizontalRuler position="section" direction="right" />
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
              {copied ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={1.6} />}
            </span>
          </button>
          <a className="plate-send" href={`mailto:${EMAIL}`}>
            <span>Send email</span>
            <span className="plate-btn-mark" aria-hidden="true"><ArrowUpRight size={15} strokeWidth={2} /></span>
          </a>
        </div>
      </div>
    </section>
  );
}
