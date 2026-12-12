import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import HorizontalRuler from "./HorizontalRuler";

export default function SiteHeader({ blog = false, designs = false }: { blog?: boolean; designs?: boolean }) {
  return <header className="site-header">
    <Link className="brand" href="/"><Image className="header-monogram" src="/monogram.svg" width={40} height={40} alt="" /><span>lesterjessh<span className="domain-suffix">.space</span></span></Link>
    <nav aria-label="Main navigation">
      <Link href="/#work">Projects</Link>
      <Link href="/designs" aria-current={designs ? "page" : undefined}>Designs</Link>
      <Link href="/#about">About</Link>
      <Link href="/blog" aria-current={blog ? "page" : undefined}>Blog</Link>
      <a className="nav-cta" href="mailto:lesterjess.heyrana@g.msuiit.edu.ph">
        <i className="plate-corner plate-tl" aria-hidden="true" />
        <i className="plate-corner plate-tr" aria-hidden="true" />
        <i className="plate-corner plate-bl" aria-hidden="true" />
        <i className="plate-corner plate-br" aria-hidden="true" />
        Get in touch <span aria-hidden="true"><ArrowUpRight size={14} strokeWidth={1.75} /></span>
      </a>
    </nav>
    <HorizontalRuler position="header" />
  </header>;
}
