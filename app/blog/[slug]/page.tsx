import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { notFound } from "next/navigation";
import SiteHeader from "../../SiteHeader";
import HorizontalRuler from "../../HorizontalRuler";
import ProjectVisual from "../../ProjectVisual";
import { posts } from "../posts";

const visuals: Record<string, string[]> = {
  "working-on-gakit": ["01"],
  "portable-spectrophotometer": ["02"],
  "geosafe-satellite-mapping": ["03"],
  "bakas-typhoon-tracking": ["09"],
  "drowsiness-detection-on-device": ["06"],
  "scanning-and-classifying-3d-shapes": ["07", "04"],
  "npc-mingen-internship": ["10"],
};

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return posts.map(post => ({ slug: post.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const post = posts.find(post => post.slug === slug);
  return post ? { title: `${post.title} | Lester Heyrana`, description: post.summary } : {};
}

export default async function Post({ params }: Props) {
  const { slug } = await params;
  const post = posts.find(post => post.slug === slug);
  if (!post) notFound();
  const postVisuals = visuals[slug] ?? [];
  return <main className="blog-page"><SiteHeader blog />
    <article className="blog-post">
      <Link className="back-link" href="/blog">← All notes</Link>
      <div className="section-label">{post.period} / {post.category}</div>
      <h1>{post.title}</h1>
      <div className="post-intro post-body"><p>{post.paragraphs[0]}</p></div>
      <div className={postVisuals.length ? "post-content-grid" : "post-content"}><div className="post-body">{post.paragraphs.slice(1).map(paragraph => <p key={paragraph}>{paragraph}</p>)}
      {post.links.length > 0 && <div className="post-links">{post.links.map(link => <a className="ext-link" key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">{link.label} <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></a>)}</div>}</div>{postVisuals.length > 0 && <aside className="post-visuals" aria-label="Project illustration">{postVisuals.map(id => <ProjectVisual key={id} id={id} />)}</aside>}</div>
    </article>
    <footer><HorizontalRuler position="footer" /><Link href="/blog">← Timeline</Link><span>© 2026 LESTER HEYRANA</span><Link href="/privacy">Privacy</Link></footer>
  </main>;
}
