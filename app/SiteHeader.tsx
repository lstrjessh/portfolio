import Image from "next/image";
import Link from "next/link";

const RULER_MARKS = Array.from({ length: 38 }, (_, i) => i * 10);

export default function SiteHeader({ blog = false, designs = false }: { blog?: boolean; designs?: boolean }) {
  return <header className="site-header">
    <Link className="brand" href="/"><Image className="header-monogram" src="/monogram.svg" width={40} height={40} alt="" /><span>lesterjessh<span className="domain-suffix">.space</span></span></Link>
    <nav aria-label="Main navigation">
      <Link href="/#work">Projects</Link>
      <Link href="/designs" aria-current={designs ? "page" : undefined}>Designs</Link>
      <Link href="/#about">About</Link>
      <Link href="/blog" aria-current={blog ? "page" : undefined}>Blog</Link>
      <a className="nav-cta" href="mailto:lesterjess.heyrana@g.msuiit.edu.ph">Get in touch <span>↗</span></a>
    </nav>
    <div className="header-ruler" aria-hidden="true">
      <div className="header-ruler-track">
        {RULER_MARKS.map((mark, idx) => (
          <span key={mark} className={idx === 0 ? "is-origin" : undefined} style={{ left: idx * 100 }}>{mark}</span>
        ))}
      </div>
    </div>
  </header>;
}
