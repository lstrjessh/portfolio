import ProjectDescription from "./ProjectDescription";
import Link from "next/link";
import Image from "next/image";
import { ArrowUpRight } from "lucide-react";
import SiteHeader from "./SiteHeader";
import ProjectVisual from "./ProjectVisual";
import HeroBackground from "./HeroBackground";
import ContactSection from "./ContactSection";
import HorizontalRuler from "./HorizontalRuler";

function GitHubIcon() {
  return <svg className="link-icon" width="20" height="20" style={{ width: 20, height: 20, maxWidth: "none", maxHeight: "none" }} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .75a11.25 11.25 0 0 0-3.56 21.92c.56.1.77-.24.77-.54v-2.1c-3.13.68-3.79-1.33-3.79-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.69.08-.69 1.13.08 1.73 1.16 1.73 1.16 1 1.72 2.63 1.22 3.27.93.1-.73.39-1.22.71-1.5-2.5-.29-5.13-1.25-5.13-5.56 0-1.23.44-2.23 1.16-3.01-.12-.29-.5-1.43.11-2.98 0 0 .95-.3 3.1 1.15a10.8 10.8 0 0 1 5.64 0c2.15-1.46 3.1-1.15 3.1-1.15.61 1.55.23 2.69.11 2.98.72.78 1.16 1.78 1.16 3.01 0 4.32-2.64 5.27-5.15 5.55.4.35.76 1.03.76 2.08v3.11c0 .3.2.65.77.54A11.25 11.25 0 0 0 12 .75Z"/></svg>;
}

function LinkedInIcon() {
  return <svg className="link-icon" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.45 2H3.55C2.69 2 2 2.68 2 3.52v16.96c0 .84.69 1.52 1.55 1.52h16.9c.86 0 1.55-.68 1.55-1.52V3.52c0-.84-.69-1.52-1.55-1.52ZM7.93 18.75H4.98V9.2h2.95v9.55ZM6.45 7.9a1.71 1.71 0 1 1 0-3.42 1.71 1.71 0 0 1 0 3.42Zm12.3 10.85H15.8V14.1c0-1.11-.02-2.54-1.55-2.54-1.55 0-1.79 1.21-1.79 2.46v4.73H9.51V9.2h2.83v1.3h.04c.39-.74 1.36-1.52 2.79-1.52 2.98 0 3.58 1.96 3.58 4.51v5.26Z"/></svg>;
}

function ExternalLinkIcon() {
  return <svg className="link-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/></svg>;
}

const projects = [
  { number: "01", repos: [], title: "GAKIT", icon: "/project-icons/gakit.png", liveUrl: "https://project-gakit-client-2026-three.vercel.app/", category: "GEOHAZARDS / DECISION SUPPORT", description: "GAKIT supports geohazard assessment, flood simulation, weather, climate, and typhoon monitoring. It also collects community hazard reports and validates them automatically.", tags: ["TypeScript", "Python", "Next.js", "FastAPI", "PostGIS", "Supabase", "ONNX Runtime", "Docker"], featured: true },
  { number: "09", repos: [{ label: "Source", url: "https://github.com/lstrjessh/bakas" }], title: "BAKAS", icon: "/project-icons/bakas.svg", liveUrl: "https://bakas-tau.vercel.app/", category: "WEATHER / GEOSPATIAL", description: "Typhoon tracking with PAGASA advisories, Himawari imagery, and historical playback. Its tracking tools are integrated in GAKIT.", tags: ["TypeScript", "Python", "Next.js", "MapLibre", "Sharp"] },
  { number: "03", repos: [{"label": "Source", "url": "https://github.com/lstrjessh/geosafe"}], title: "GeoSafe", icon: "/project-icons/geosafe.svg", liveUrl: "https://geosafe-amber.vercel.app/", category: "GEOSPATIAL / ENVIRONMENT", description: "Landslide susceptibility mapping, satellite change analysis, and field observations. Its assessment tools are integrated in GAKIT.", tags: ["TypeScript", "Python", "React", "Vite", "FastAPI", "MapLibre", "Rasterio", "Docker"] },
  { number: "02", repos: [{"label": "Source", "url": "https://github.com/lstrjessh/spectrophotometer"}], title: "Portable Spectrophotometer", designUrl: "/designs#spectrophotometer", category: "HARDWARE / MACHINE LEARNING", description: "A low-cost, portable spectrophotometer and machine learning platform designed for estimating heavy metal concentrations in water. Awarded Best Thesis and Academe Expo champion.", tags: ["Python", "PyQt6", "scikit-learn", "PyTorch", "XGBoost"] },
  { number: "07", repos: [{ label: "Source", url: "https://github.com/lstrjessh/3d-scanner" }], title: "3D Scanner", designUrl: "/designs#3d-scanner", category: "HARDWARE / EMBEDDED SYSTEMS", description: "A 3D scanner with bare-metal AVR firmware, infrared sensing, stepper control, and SD card storage for captured point clouds.", tags: ["C", "AVR", "ATmega328P", "FatFs"] },
  { number: "04", repos: [{ label: "Source", url: "https://github.com/lstrjessh/shape-classifier" }], title: "3D Shape Classifier", category: "MACHINE LEARNING / POINT CLOUDS", description: "A PointNet model that classifies scanned point clouds into 3D shapes, with tools for training, evaluation, and interactive inference.", tags: ["Python", "PyTorch", "PointNet"] },
  { number: "05", repos: [{"label": "Source", "url": "https://github.com/lstrjessh/mips"}], title: "32-bit RISC Microprocessor", category: "DIGITAL DESIGN / FPGA", description: "A processor built in Verilog on a DE1-SoC board, including registers, ALU, memory, and control unit.", tags: ["Verilog", "DE1-SoC"] },
  { number: "06", repos: [{"label": "Source", "url": "https://github.com/lstrjessh/drowsiness-detection"}], title: "Drowsiness Detection", category: "EDGE AI / EMBEDDED", description: "A lightweight CNN and embedded detection algorithm designed to run on the low-power MAX78000 microcontroller.", tags: ["C", "Python", "MAX78000"] },
];

function ProjectName({ project }: { project: (typeof projects)[number] }) {
  const href = project.designUrl || project.liveUrl;
  if (!href) return <>{project.title}</>;
  const external = href.startsWith("https://");
  return <Link className={project.icon ? "project-name-link" : undefined} href={href} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined} title={`${external ? "Open" : "Explore"} ${project.title}`}>
    {project.icon && <Image className="project-favicon" src={project.icon} width={20} height={20} alt="" />}{project.title}
  </Link>;
}

export default function Home() {
  return <main>
    <SiteHeader />
    <section className="hero" id="top"><HeroBackground /><div className="hero-content"><h1 className="hero-name">Lester Heyrana</h1><p className="hero-role">Computer Engineer · Software Engineer</p><p>I’m a computer engineer working across software development, embedded systems, and machine learning. I’m currently the lead developer for GAKIT, a geohazard research project by <span className="hero-institution"><Image src="/msu-iit.png" width={20} height={20} alt="" />MSU-IIT</span>.</p><div className="hero-actions"><a className="inline-link" href="https://github.com/lstrjessh"><GitHubIcon />GitHub</a><a className="inline-link" href="https://www.linkedin.com/in/lstrjessh/" target="_blank" rel="noopener noreferrer"><LinkedInIcon />LinkedIn</a></div></div></section>
    <section className="work section" id="work"><HorizontalRuler position="section" direction="right" /><div className="section-heading"><div><span className="section-label">01 / SELECTED WORK</span><h2>Engineered end to end<span>.</span></h2></div><p>Hardware, firmware, and software built for the real world.</p></div><div className="project-grid-frame"><span className="plate-corner plate-tl" aria-hidden="true" /><span className="plate-corner plate-tr" aria-hidden="true" /><span className="plate-corner plate-bl" aria-hidden="true" /><span className="plate-corner plate-br" aria-hidden="true" /><div className="project-grid">{projects.map((p, index) => <article className="project-card" key={p.number}><div className="card-top"><span>{p.category}</span><span className="project-number">{String(index + 1).padStart(2, "0")} / {String(projects.length).padStart(2, "0")}</span></div><div className="card-body"><div><div className={`project-title${p.icon ? " has-favicon" : ""}`} style={{ display: "flex", justifyContent: "flex-start", alignItems: "center", gap: 10 }}><h3 className={p.icon ? "project-name" : undefined} style={{ margin: 0, flex: "0 1 auto" }}><ProjectName project={p} /></h3><div className="repo-links" style={{ display: "flex", margin: 0, gap: 10, flexShrink: 0 }}>{(p.featured || p.liveUrl) && <a className="live-project-link" href={p.liveUrl || "https://project-gakit-client-2026-three.vercel.app/"} target="_blank" rel="noopener noreferrer" title={`Open ${p.title} live`} aria-label={`${p.title} live platform (opens in a new tab)`}><ExternalLinkIcon /></a>}{p.repos.map(repo => <a key={repo.url} href={repo.url} target="_blank" rel="noopener noreferrer" title={`${repo.label} repository`} aria-label={`${p.title}: ${repo.label} repository (opens in a new tab)`}><GitHubIcon /></a>)}{p.number === "02" && <a className="paper-link" href="https://dx.doi.org/10.2139/ssrn.7397594" target="_blank" rel="noopener noreferrer" title="Read paper" aria-label="Spectrophotometer paper (opens in a new tab)"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9ZM14 3v6h6M8 13h8M8 17h6"/></svg></a>}</div></div><ProjectDescription text={p.description} title={p.title} />{p.designUrl && <Link className="gakit-details-link" href={p.designUrl} aria-label={`View ${p.title} design`}>View design <span aria-hidden="true">→</span></Link>}{p.featured && <Link className="gakit-details-link" href="/projects/gakit">View details <span aria-hidden="true">→</span></Link>}</div><ProjectVisual id={p.number} /></div><div className="project-footer"><div className="tags">{p.tags.map(tag => <span key={tag}>{tag}</span>)}</div></div></article>)}</div></div><div className="work-links"><a className="more-link" href="https://github.com/lstrjessh"><GitHubIcon />More on GitHub <span aria-hidden="true"><ArrowUpRight size={14} strokeWidth={1.75} /></span></a><Link className="more-link" href="/designs">CAD &amp; 3D designs <span>→</span></Link></div></section>
    <section className="about section" id="about"><HorizontalRuler position="section" direction="left" /><div className="about-heading"><span className="section-label">02 / ABOUT</span><h2>A bit about me<span>.</span></h2></div><div className="about-details"><div className="about-intro"><p>I’m based in the Philippines and studied Computer Engineering at MSU-IIT.</p><p>My work includes scientific instruments, geospatial applications, and on-device AI. I also take on freelance software development projects.</p></div><dl className="skills">
          {[
            { label: "Languages", items: ["Python", "TypeScript", "C / C++", "Verilog"] },
            { label: "Frameworks & tools", items: ["React", "Next.js", "FastAPI", "PyQt6", "Docker"] },
            { label: "ML & geospatial", items: ["PyTorch", "scikit-learn", "ONNX Runtime", "Rasterio", "PostGIS"] },
            { label: "Embedded & hardware", items: ["AVR", "MAX78000", "FPGA", "PCB design", "Fusion 360", "3D printing"] },
          ].map(group => <div key={group.label}><dt>{group.label}</dt><dd className="tags">{group.items.map(item => <span key={item}>{item}</span>)}</dd></div>)}
        </dl></div></section>
    <ContactSection />
    <footer><HorizontalRuler position="footer" /><span>© 2026 LESTER HEYRANA</span><span>BASED IN THE PHILIPPINES</span><a className="ext-link" href="https://github.com/lstrjessh">GITHUB <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden="true" /></a><a className="ext-link" href="https://www.linkedin.com/in/lstrjessh/" target="_blank" rel="noopener noreferrer">LINKEDIN <ArrowUpRight size={12} strokeWidth={1.75} aria-hidden="true" /></a><Link href="/privacy">PRIVACY</Link></footer>
  </main>;
}
