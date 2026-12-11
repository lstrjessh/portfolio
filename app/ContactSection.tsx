"use client";

import { useEffect, useRef, useState } from "react";

const EMAIL = "lesterjess.heyrana@g.msuiit.edu.ph";

export default function ContactSection() {
  const [copied, setCopied] = useState(false);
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

      <div className="contact-bar">
        <div className="contact-address-cell">
          <span className="contact-key">DIRECT EMAIL</span>
          <a className="contact-val" href={`mailto:${EMAIL}`}>{EMAIL}</a>
        </div>
        <div className="contact-bar-actions">
          <button
            type="button"
            className={`contact-copy${copied ? " is-copied" : ""}`}
            onClick={copyEmail}
            aria-live="polite"
          >
            {copied ? "Copied" : "Copy"}
          </button>
          <a className="contact-send" href={`mailto:${EMAIL}`}>
            Email me <span aria-hidden="true">↗</span>
          </a>
        </div>
      </div>
    </section>
  );
}
