"use client";

import { useState, type ReactNode } from "react";
import type { DesignItem } from "./designs/items";
import DesignViewer from "./DesignViewer";

type Props = {
  design: DesignItem;
  diagram: ReactNode;
};

export default function DesignCard({ design, diagram }: Props) {
  const [versionIndex, setVersionIndex] = useState(0);
  const activeSpecs = design.versions?.[versionIndex]?.specs ?? design.specs;

  return <div className="design-entry-frame" id={design.slug}>
    <span className="plate-corner plate-tl" aria-hidden="true" />
    <span className="plate-corner plate-tr" aria-hidden="true" />
    <span className="plate-corner plate-bl" aria-hidden="true" />
    <span className="plate-corner plate-br" aria-hidden="true" />
    <article className="design-entry">
      <DesignViewer
        src={design.model}
        poster={design.image}
        label={design.alt}
        filename={`${design.slug}.glb`}
        title={design.title}
        category={design.category}
        specs={activeSpecs}
        versions={design.versions}
        versionIndex={versionIndex}
        onVersionChange={setVersionIndex}
      />
      <div className="design-entry-copy">
        <span className="section-label">{design.category}</span>
        <h2>{design.title}</h2>
        <p>{design.description}</p>
        {diagram}
        <dl className="design-specs">
          <div><dt>REV</dt><dd>{activeSpecs.rev}</dd></div>
          <div><dt>PARTS</dt><dd>{activeSpecs.parts}</dd></div>
          <div><dt>ENVELOPE</dt><dd>{activeSpecs.envelope}</dd></div>
        </dl>
      </div>
    </article>
  </div>;
}
