"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DesignSpecs, DesignVersion } from "./designs/items";
import { prefetchGlb } from "./glbFetch";

const loadModelModule = () => import("./DesignModel");
if (typeof window !== "undefined") void loadModelModule();
const Model = dynamic(loadModelModule, { ssr: false });

type Props = {
  src: string;
  poster: string;
  label: string;
  filename: string;
  title: string;
  category: string;
  specs: DesignSpecs;
  versions?: DesignVersion[];
  versionIndex: number;
  onVersionChange: (index: number) => void;
};

export default function DesignViewer({
  src,
  poster,
  label,
  filename,
  title,
  category,
  specs,
  versions,
  versionIndex,
  onVersionChange,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  const [readyModel, setReadyModel] = useState("");
  const [failedModel, setFailedModel] = useState("");
  const [fullscreen, setFullscreen] = useState(false);

  const slides = useMemo<DesignVersion[]>(
    () => (versions && versions.length > 0 ? versions : [{ label: "", image: poster, model: src, alt: label, filename, specs }]),
    [versions, poster, src, label, filename, specs],
  );
  const current = slides[versionIndex] || slides[0];
  const hasCarousel = slides.length > 1;
  const ready = readyModel === current.model;
  const failed = failedModel === current.model;

  const warmAlternate = useCallback(() => {
    if (slides.length <= 1) return;
    for (let i = 0; i < slides.length; i++) {
      if (i !== versionIndex) void prefetchGlb(slides[i].model);
    }
  }, [slides, versionIndex]);

  const onReady = useCallback((loadedSrc: string) => {
    setReadyModel(loadedSrc);
  }, []);

  const onError = useCallback((failedSrc: string) => {
    setFailedModel(failedSrc);
  }, []);

  const activateNow = useCallback(() => {
    if (active) return;
    void loadModelModule();
    void prefetchGlb(current.model);
    setActive(true);
  }, [active, current.model]);

  const toggleFullscreen = useCallback(() => {
    setFullscreen(prev => !prev);
  }, []);

  const stepVersion = useCallback((delta: number) => {
    const next = (versionIndex + delta + slides.length) % slides.length;
    void prefetchGlb(slides[next].model);
    onVersionChange(next);
    if (!active) {
      void loadModelModule();
      setActive(true);
    }
  }, [active, onVersionChange, slides, versionIndex]);

  // Start loading the Three.js chunk and visible models in parallel (they share one WebGL context).
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        void loadModelModule();
        void prefetchGlb(slides[0].model);
        setActive(true);
        observer.disconnect();
      }
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [slides]);

  // Warm alternate carousel versions only after initial load settles so they never compete with primary cards.
  useEffect(() => {
    if (!ready || slides.length <= 1) return;
    const timer = window.setTimeout(warmAlternate, 1200);
    return () => window.clearTimeout(timer);
  }, [ready, slides.length, warmAlternate]);

  useEffect(() => {
    if (!fullscreen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.dataset.modal = "open";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      delete document.documentElement.dataset.modal;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [fullscreen]);

  const prevLabel = hasCarousel ? slides[(versionIndex - 1 + slides.length) % slides.length].label : "";
  const nextLabel = hasCarousel ? slides[(versionIndex + 1) % slides.length].label : "";

  return <div className="design-viewer" ref={host} onPointerEnter={activateNow} onPointerDown={activateNow}>
    {fullscreen && <div className="design-viewer-backdrop" onClick={() => setFullscreen(false)} aria-hidden="true" />}
    <div
      className={`design-viewer-stage${fullscreen ? " is-fullscreen" : ""}`}
      role={fullscreen ? "dialog" : undefined}
      aria-modal={fullscreen || undefined}
      aria-label={fullscreen ? `${title} interactive 3D view` : undefined}
    >
      {fullscreen && <div className="design-fullscreen-header">
        <span className="section-label">{category}</span>
        <strong>{title}{hasCarousel && <span className="design-version-inline">{current.label}</span>}</strong>
        <span className="design-fullscreen-specs">REV {specs.rev} · {specs.parts} parts · {specs.envelope}</span>
      </div>}
      {!fullscreen && hasCarousel && <span className="design-version-badge" aria-live="polite">{current.label}</span>}
      {hasCarousel && <>
        <button type="button" className="design-carousel-btn design-carousel-prev" onPointerEnter={warmAlternate} onFocus={warmAlternate} onClick={() => stepVersion(-1)} title={`Switch to ${prevLabel}`} aria-label={`Show ${title} ${prevLabel}`}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <button type="button" className="design-carousel-btn design-carousel-next" onPointerEnter={warmAlternate} onFocus={warmAlternate} onClick={() => stepVersion(1)} title={`Switch to ${nextLabel}`} aria-label={`Show ${title} ${nextLabel}`}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
        </button>
      </>}
      <Image className={`design-model-poster${ready ? " is-ready" : ""}`} src={current.image} width={1600} height={1280} alt={current.alt} aria-hidden={ready} priority sizes="(max-width: 800px) 92vw, 52vw" />
      {active && <Model src={current.model} label={current.alt} filename={current.filename} title={title} fullscreen={fullscreen} onToggleFullscreen={toggleFullscreen} onReady={onReady} onError={onError} />}
      {!active && !failed && <span className="design-model-status" role="status">Loading 3D model…</span>}
      {ready && <span className="design-model-hint">{fullscreen ? "Drag to rotate · Scroll to zoom · Esc to close" : "Drag to rotate · Fullscreen to zoom"}</span>}
    </div>
  </div>;
}
