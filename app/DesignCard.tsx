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

  return <article className="design-entry" id={design.slug}>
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
      <p className="design-spec-line">{activeSpecs.parts} parts · {activeSpecs.envelope}</p>
    </div>
  </article>;
}
