import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import SiteHeader from "../SiteHeader";
import HorizontalRuler from "../HorizontalRuler";
import { designs } from "./items";
import DesignCard from "../DesignCard";
import ScanningAnimation from "../ScanningAnimation";
import ClampMeterAnimation from "../ClampMeterAnimation";
import SpectrophotometerAnimation from "../SpectrophotometerAnimation";
import SmartBinAnimation from "../SmartBinAnimation";
import GeoSafeNodeAnimation from "../GeoSafeNodeAnimation";
import ModelHouseAnimation from "../ModelHouseAnimation";

export const metadata: Metadata = {
  title: "Designs | Lester Heyrana",
  description: "CAD assemblies, 3D models, and the parts I design and build.",
};

function DesignDiagram({ slug }: { slug: string }) {
  if (slug === "3d-scanner") return <ScanningAnimation />;
  if (slug === "clamp-meter") return <ClampMeterAnimation />;
  if (slug === "spectrophotometer") return <SpectrophotometerAnimation />;
  if (slug === "smartbin") return <SmartBinAnimation />;
  if (slug === "geosafe-node") return <GeoSafeNodeAnimation />;
  if (slug === "model-house") return <ModelHouseAnimation />;
  return null;
}

export default function Designs() {
  return <main className="designs-page">
    <SiteHeader designs />
    <section className="designs-heading">
      <div>
        <h1>Designs<span>.</span></h1>
        <span className="section-label">CAD / 3D MODELS</span>
      </div>
      <p>A collection of my parts, assemblies, and 3D models.</p>
    </section>
    <section className="designs-gallery" aria-label="Design collection">
      {designs.map(design => <DesignCard key={design.slug} design={design} diagram={<DesignDiagram slug={design.slug} />} />)}
    </section>
    <footer><HorizontalRuler position="footer" /><Link href="/">← Portfolio</Link><a className="ext-link" href="https://github.com/lstrjessh">GitHub <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden="true" /></a><span>© 2026 LESTER HEYRANA</span><Link href="/privacy">Privacy</Link></footer>
  </main>;
}
