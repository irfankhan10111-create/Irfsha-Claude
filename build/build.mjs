// Builds the website into dist/: copies the site, then turns every published
// Sanity article into a real page at /blog/<slug>, plus /blog, sitemap.xml and robots.txt.
// No packages needed. Run: node build/build.mjs
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// When you get your own domain, change this one line (or set SITE_URL in Vercel).
const SITE = (process.env.SITE_URL || 'https://irfsha.vercel.app').replace(/\/+$/, '');
const SANITY = { projectId: 'bwjazvez', dataset: 'production', apiVersion: '2025-02-19' };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist');
const NOT_PUBLIC = new Set(['dist', 'build', 'node_modules', 'README.md', 'vercel.json', 'package.json']);
const BRAND = 'IRFSHA Outsourcing';
const BLOG_TITLE = `Blog | Virtual Assistant & Insurance Agency Insights | ${BRAND}`;
const BLOG_DESC = 'Practical guides on delegating, working with virtual assistants, insurance agency operations and growing a business with remote support.';

/* ---------- helpers ---------- */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const okSlug = v => /^[a-z0-9-]+$/i.test(v || '') && v !== 'index';
const img = (u, q) => /^https:\/\/cdn\.sanity\.io\//.test(u || '') ? `${u}?${q}&auto=format&fit=crop` : '';
const parse = d => { const t = Date.parse(d); return Number.isNaN(t) ? null : new Date(t); };
const showDate = d => { const t = parse(d); return t ? t.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : String(d || ''); };
const iso = d => parse(d)?.toISOString().slice(0, 10);
const slugify = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'section';
const readTime = p => p.readingTime || `${Math.max(1, Math.round((p.chars || 0) / 1000))} min read`;
const postUrl = p => `${SITE}/blog/${p.slug}`;
const when = p => +(parse(p.publishedAt) || parse(p._createdAt) || 0);
const modified = p => iso(p.updatedAt) || iso(p._updatedAt);
const ldTag = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const items = a => (a || []).map(x => `<li>${esc(x)}</li>`).join('');

/* ---------- Sanity ---------- */
const QUERY = `*[_type=="post" && defined(slug.current) && !(_id in path("drafts.**")) && !(_id in path("versions.**"))]{
  title,"slug":slug.current,excerpt,publishedAt,updatedAt,_createdAt,_updatedAt,readingTime,
  "cover":mainImage.asset->url,"alt":mainImage.alt,"og":coalesce(ogImage.asset->url,mainImage.asset->url),
  "author":coalesce(author->name,author.name),"role":coalesce(author->role,author.role),"bio":coalesce(author->bio,author.bio),"sameAs":author->sameAs,
  "cats":coalesce(categories[]->title,select(defined(category)=>[category],[])),"chars":length(pt::text(body)),
  noindex,quickAnswer,keyTakeaways,faqs,content,seoTitle,metaDescription,canonicalUrl,schemaType,ctaHeading,ctaText,alternativeHeadline,primaryKeyword,secondaryKeywords,
  "related":relatedPosts[]->slug.current,body[]{...,_type=="image"=>{...,"url":asset->url}}}`;

async function fetchPosts() {
  // api (not apicdn), so a rebuild right after Publish always sees the new version
  const u = new URL(`https://${SANITY.projectId}.api.sanity.io/v${SANITY.apiVersion}/data/query/${SANITY.dataset}`);
  u.searchParams.set('query', QUERY);
  u.searchParams.set('perspective', 'published');
  for (let n = 1; ; n++) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`Sanity answered ${r.status}`);
      const { result } = await r.json();
      if (!Array.isArray(result)) throw new Error('Sanity sent no article list');
      return result;
    } catch (e) {
      // Failing the build is deliberate: Vercel then keeps the last good version online.
      if (n === 4) throw e;
      await new Promise(ok => setTimeout(ok, n * 2000));
    }
  }
}

/* ---------- rich text ---------- */
// In-page site links such as #pricing must point back to the home page from /blog/...
const link = h => {
  h = String(h || '').trim();
  const post = h.match(/^\/?#post-([a-z0-9-]+)$/i);
  if (post) return `/blog/${post[1]}`;
  if (/^\/?#blog$/.test(h)) return '/blog';
  if (h.startsWith('#')) return `/${h}`;
  return /^(https?:|mailto:|tel:|\/(?!\/))/i.test(h) ? h : '';
};
const WRAP = { strong: 'strong', em: 'em', code: 'code', underline: 'u', 'strike-through': 's' };
const span = (sp, defs) => (sp.marks || []).reduce((t, m) => {
  if (WRAP[m]) return `<${WRAP[m]}>${t}</${WRAP[m]}>`;
  const d = (defs || []).find(x => x._key === m && x._type === 'link'), h = d && link(d.href);
  return h ? `<a href="${esc(h)}"${/^https?:/i.test(h) && !h.startsWith(SITE) ? ' target="_blank" rel="noopener"' : ''}>${t}</a>` : t;
}, esc(sp.text).replace(/\n/g, '<br>'));

function richText(blocks, heading) {
  let h = '', stack = [];
  const closeTo = n => { while (stack.length > n) h += `</li></${stack.pop()}>`; };
  for (const b of blocks || []) {
    const inner = (b.children || []).map(c => span(c, b.markDefs)).join('');
    if (b._type === 'block' && b.listItem) {
      const tag = b.listItem === 'number' ? 'ol' : 'ul', lvl = Math.min(b.level || 1, stack.length + 1);
      closeTo(lvl);
      if (stack.length === lvl && stack[lvl - 1] !== tag) closeTo(lvl - 1);
      if (stack.length === lvl) h += '</li>'; else { h += `<${tag}>`; stack.push(tag); }
      h += `<li>${inner}`;
      continue;
    }
    closeTo(0);
    if (b._type === 'table') {
      // First row is the header row; wide tables scroll sideways on phones
      const rows = (b.rows || []).map(x => (x?.cells || []).map(c => esc(c)));
      if (rows.length) {
        const [head, ...rest] = rows;
        h += `<div class="tbl" role="region" aria-label="${esc(b.caption || 'Table')}" tabindex="0"><table>${b.caption ? `<caption>${esc(b.caption)}</caption>` : ''}<thead><tr>${head.map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${rest.map(r => `<tr>${r.map((c, i) => i ? `<td>${c}</td>` : `<th scope="row">${c}</th>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      }
    } else if (b._type === 'image') {
      const u = img(b.url, 'w=1400');
      if (u) h += `<figure><img src="${esc(u)}" alt="${esc(b.alt)}" loading="lazy" decoding="async">${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>`;
    } else if (b._type === 'block' && inner.trim()) {
      // The title is the only H1 on the page, so H1 in the body becomes H2
      const tag = { h1: 'h2', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5', h6: 'h6', blockquote: 'blockquote' }[b.style] || 'p';
      h += tag === 'h2' ? heading((b.children || []).map(c => c.text || '').join(''), inner) : `<${tag}>${inner}</${tag}>`;
    }
  }
  closeTo(0);
  return h;
}

/* ---------- page parts ---------- */
const globe = `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28" fill="none" stroke="#cfe6ff" stroke-width="3"/><ellipse cx="32" cy="32" rx="36" ry="13" fill="none" stroke="#e63946" stroke-width="3" transform="rotate(-25 32 32)"/></svg>`;
const card = (p, tag = 'h3') => {
  const c = img(p.cover, 'w=720&h=450');
  return `<a class="post" href="/blog/${p.slug}" data-c="${esc(JSON.stringify(p.cats || []))}"><div class="cov">${c ? `<img src="${esc(c)}" alt="${esc(p.alt || p.title)}" loading="lazy" decoding="async" width="720" height="450">` : globe}</div><div class="meta">${p.cats?.[0] ? `<span class="cat">${esc(p.cats[0])}</span>` : ''}<span>${esc(showDate(p.publishedAt))}</span><span>${esc(readTime(p))}</span></div><${tag} style="font-size:20px">${esc(p.title)}</${tag}>${p.excerpt ? `<p>${esc(p.excerpt)}</p>` : ''}</a>`;
};
const state = (h, t, attr = '') => `<div class="bstate" style="grid-column:1/-1"${attr}><h2 style="font-size:22px">${h}</h2><p>${t}</p><a class="btn b3" href="/contact">Let's Talk Business</a></div>`;

// Each page of the main site gets its own web address (e.g. /pricing), title and description
const ROUTES = ['services', 'industries', 'how-it-works', 'pricing', 'about', 'contact'];
const ROUTE_META = {
  services: ['Managed Virtual Assistant Services | IRFSHA Outsourcing', 'Admin, executive assistance, customer support, bookkeeping, marketing, research, IT, AI automation and P&C insurance support from managed virtual assistants.'],
  industries: ['Industries We Support | IRFSHA Outsourcing', 'Managed virtual assistants for insurance agencies, real estate, healthcare admin, e-commerce, professional services and growing U.S. businesses.'],
  'how-it-works': ['How It Works | IRFSHA Outsourcing', 'Book a free call, meet your shortlist within 48 hours and start delegating, with a success manager checking quality from day one.'],
  pricing: ['Managed Virtual Assistant Pricing from $800/month | IRFSHA Outsourcing', 'Simple monthly plans for managed virtual assistants: Part-time from $800, Full-time from $1,600 and Team plans. No long-term contract.'],
  about: ['About IRFSHA Outsourcing', 'IRFSHA Outsourcing is a managed virtual assistant and business support partner with 8+ years of experience supporting U.S. businesses.'],
  contact: ["Contact IRFSHA Outsourcing | Let's Talk Business", 'Book a free consultation. Tell us about your work and we will suggest the tasks to start with, a plan and a time for your first call.'],
};
const attr = t => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
// One main-site page for a route: links become clean paths and the right section is shown first
function routePage(home, r) {
  let h = home.replace('<html lang="en">', '<html lang="en" data-paths="1">')
    .replace(/href="#home"/g, 'href="/"').replace(new RegExp(`href="#(${ROUTES.join('|')})"`, 'g'), 'href="/$1"')
    .replace(/(<meta (?:property|name)="(?:og|twitter):image" content=")og-image\.jpg"/g, `$1${SITE}/og-image.jpg"`);
  const url = r ? `${SITE}/${r}` : `${SITE}/`;
  if (r) {
    const [t, d] = ROUTE_META[r];
    h = h.replace(/<title>[^<]*<\/title>/, `<title>${attr(t)}</title>`)
      .replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*"/g, `$1${attr(d)}"`)
      .replace(/(<meta (?:property="og:title"|name="twitter:title") content=")[^"]*"/g, `$1${attr(t)}"`)
      .replace('<div class="page" data-route="home">', '<div class="page" data-route="home" hidden>')
      .replace(`<div class="page" data-route="${r}" hidden>`, `<div class="page" data-route="${r}">`);
  }
  // The FAQ answers sit on How it works and Pricing, so the FAQ data goes only there
  if (r !== 'how-it-works' && r !== 'pricing') h = h.replace(/<script type="application\/ld\+json">\{"@context": "https:\/\/schema.org", "@type": "FAQPage"[\s\S]*?<\/script>\n?/, '');
  return h.replace('</title>', `</title>\n<link rel="canonical" href="${url}">\n<meta property="og:url" content="${url}">`);
}

// Header, footer and styles are read from index.html, so the blog always matches the main site.
function shellFrom(home) {
  const take = (re, what) => { const m = home.match(re); if (!m) throw new Error(`index.html: could not find ${what}`); return m; };
  const abs = h => h
    .replace(/href="#blog"/g, 'href="/blog"').replace(/href="#home"/g, 'href="/"').replace(new RegExp(`href="#(${ROUTES.join('|')})"`, 'g'), 'href="/$1"').replace(/href="#/g, 'href="/#')
    .replace(/\b(src|poster|href)="(?!\/|#|[a-z][a-z0-9+.-]*:)/gi, '$1="/');
  const base = take(/<style>([\s\S]*?)<\/style>\s*<\/head>/, 'the base styles')[1];
  const head = take(/<body>\s*(?:<a class="skip"[^>]*>[^<]*<\/a>\s*)?<style>([\s\S]*?)<\/style>\s*<canvas id="stage"[^>]*><\/canvas>\s*(<header>[\s\S]*?<\/header>)/, 'the header');
  const foot = take(/<style>((?:(?!<\/style>)[\s\S])*)<\/style>\s*(<footer class="band">[\s\S]*?<\/footer>)/, 'the footer');
  const fonts = take(/<link rel="preconnect"[\s\S]*?rel="stylesheet">/, 'the fonts')[0];
  return { css: base + head[1].replace(/#stage\{[^}]*\}/, '') + foot[1], header: abs(head[2]).replace('href="/blog"', 'href="/blog" aria-current="page"'), footer: abs(foot[2]), fonts };
}

const page = (shell, css, m) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(m.title)}</title>
<meta name="description" content="${esc(m.desc)}">
<meta name="robots" content="${m.noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large'}">
${m.url ? `<link rel="canonical" href="${esc(m.url)}">\n` : ''}<meta name="theme-color" content="#061a33">
<meta name="author" content="${esc(m.author || BRAND)}">
<meta property="og:type" content="${m.article ? 'article' : 'website'}">
<meta property="og:site_name" content="${BRAND}">
<meta property="og:title" content="${esc(m.title)}">
<meta property="og:description" content="${esc(m.desc)}">
${m.url ? `<meta property="og:url" content="${esc(m.url)}">\n` : ''}<meta property="og:image" content="${esc(m.image || `${SITE}/og-image.jpg`)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="en_US">
${m.article?.published ? `<meta property="article:published_time" content="${m.article.published}">\n` : ''}${m.article?.modified ? `<meta property="article:modified_time" content="${m.article.modified}">\n` : ''}<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(m.title)}">
<meta name="twitter:description" content="${esc(m.desc)}">
<meta name="twitter:image" content="${esc(m.image || `${SITE}/og-image.jpg`)}">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="manifest" href="/site.webmanifest">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
${m.ld ? ldTag(m.ld) + '\n' : ''}${shell.fonts}
<style>${shell.css}
${css}</style>
</head>
<body>
${shell.header}
<main>
${m.body}
</main>
${shell.footer}
<script>
{const mb=document.getElementById('menuBtn'),l=document.getElementById('links');mb.addEventListener('click',()=>mb.setAttribute('aria-expanded',l.classList.toggle('open')));
document.getElementById('yr').textContent=new Date().getFullYear();
if(matchMedia('(prefers-reduced-motion: reduce)').matches)document.querySelectorAll('video.logov').forEach(v=>{v.removeAttribute('autoplay');v.pause()})}
${m.script || ''}</script>
</body>
</html>
`;

const org = { '@type': 'Organization', name: BRAND, url: `${SITE}/`, logo: { '@type': 'ImageObject', url: `${SITE}/logo-color.png` } };

/* ---------- article ---------- */
function article(p, posts) {
  const toc = [], used = new Set(['s-key-takeaways', 's-faq']);
  const heading = (text, html = esc(text)) => {
    const b = `s-${slugify(text)}`; let id = b;
    for (let n = 2; used.has(id); n++) id = `${b}-${n}`;
    used.add(id); toc.push([id, text]);
    return `<h2 id="${id}">${html}</h2>`;
  };
  const takeaways = p.keyTakeaways || [], faqs = (p.faqs || []).filter(f => f?.question && f.answer);
  // Text already shown in the summary, quick answer or takeaways is not printed twice
  const intro = p.content?.intro && p.content.intro !== p.excerpt ? `<p>${esc(p.content.intro)}</p>` : '';
  const sections = (p.content?.sections || []).map(x => {
    const body = x.body && x.body !== p.quickAnswer ? `<p>${esc(x.body)}</p>` : '';
    const list = x.bullets?.length && JSON.stringify(x.bullets) !== JSON.stringify(takeaways) ? `<ul>${items(x.bullets)}</ul>` : '';
    return body || list ? (x.title ? heading(x.title) : '') + body + list : '';
  }).join('');
  const body = richText(p.body, heading);
  if (takeaways.length) toc.push(['s-key-takeaways', 'Key takeaways']);
  if (faqs.length) toc.push(['s-faq', 'Frequently asked questions']);

  const url = postUrl(p), canonical = /^https?:\/\//.test(p.canonicalUrl || '') ? p.canonicalUrl : url;
  const desc = p.metaDescription || p.excerpt || p.quickAnswer || p.title;
  const picked = (p.related || []).map(s => posts.find(x => x.slug === s)).filter(x => x && x !== p);
  const rest = posts.filter(x => x !== p && !picked.includes(x));
  const same = rest.filter(x => x.cats?.some(c => p.cats?.includes(c)));
  const related = [...new Set([...picked, ...same, ...rest])].slice(0, 3);
  const hero = img(p.cover, 'w=1600&h=900');
  const initials = String(p.author || '').split(/\s+/).map(w => w[0] || '').join('').slice(0, 2).toUpperCase();
  const hasToc = toc.length > 2;

  const html = `<section class="paper band" id="blogPost">
<article class="bart${hasToc ? ' hastoc' : ''}">
<nav class="crumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li><a href="/blog">Blog</a></li><li aria-current="page">${esc(p.title)}</li></ol></nav>
<div class="meta">${(p.cats || []).map(c => `<span style="color:var(--coral);font-weight:600">${esc(c)}</span>`).join('')}${p.author ? `<span>By ${esc(p.author)}</span>` : ''}<span>${p.updatedAt ? 'Updated ' : ''}${esc(showDate(p.updatedAt || p.publishedAt))}</span><span>${esc(readTime(p))}</span></div>
<h1>${esc(p.title)}</h1>
${p.excerpt ? `<p class="lede">${esc(p.excerpt)}</p>` : ''}
${hero ? `<div class="hero"><img src="${esc(hero)}" alt="${esc(p.alt || p.title)}" width="1600" height="900" fetchpriority="high"></div>` : ''}
${p.quickAnswer ? `<aside class="qa"><b>Quick answer</b><p>${esc(p.quickAnswer)}</p></aside>` : ''}
${hasToc ? `<nav class="toc" aria-label="On this page"><details open><summary>On this page</summary><ol>${toc.map(([id, t]) => `<li><a href="#${id}">${esc(t)}</a></li>`).join('')}</ol></details></nav>` : ''}
<div class="prose">${intro}${sections}${body}${takeaways.length ? `<div class="kt" id="s-key-takeaways"><h2>Key takeaways</h2><ul>${items(takeaways)}</ul></div>` : ''}${faqs.length ? `<h2 id="s-faq">Frequently asked questions</h2><div class="pfaq">${faqs.map(f => `<details><summary>${esc(f.question)}</summary><p>${esc(f.answer)}</p></details>`).join('')}</div>` : ''}</div>
${p.author && (p.role || p.bio) ? `<div class="abox"><span class="av" aria-hidden="true">${esc(initials)}</span><div><b>${esc(p.author)}</b>${p.role ? `<small>${esc(p.role)}</small>` : ''}${p.bio ? `<p>${esc(p.bio)}</p>` : ''}</div></div>` : ''}
${related.length ? `<div class="rel"><h2>Keep reading</h2><div class="bgrid">${related.map(x => card(x)).join('')}</div></div>` : ''}
<div class="artcta"><h2 style="font-size:19px">${esc(p.ctaHeading || 'Ready to hand off the busywork?')}</h2><p style="color:var(--mut)">${esc(p.ctaText || "Tell us what's keeping you busy and we'll map what to delegate first.")}</p><a class="btn b1" href="/contact">Let's Talk Business</a></div>
</article>
</section>`;

  const published = iso(p.publishedAt) || iso(p._createdAt), image = img(p.og, 'w=1200&h=630');
  const graph = [
    { '@type': p.schemaType === 'Article' ? 'Article' : 'BlogPosting', headline: p.title, alternativeHeadline: p.alternativeHeadline || undefined, description: desc, keywords: [p.primaryKeyword, ...(p.secondaryKeywords || [])].filter(Boolean).join(', ') || undefined, url: canonical, mainEntityOfPage: canonical, datePublished: published, dateModified: modified(p), inLanguage: 'en-US',
      author: p.author ? { '@type': 'Person', name: p.author, jobTitle: p.role || undefined, sameAs: p.sameAs?.length ? p.sameAs : undefined } : org,
      publisher: org, image: image || `${SITE}/og-image.jpg`, articleSection: p.cats?.[0] },
    { '@type': 'BreadcrumbList', itemListElement: [['Home', `${SITE}/`], ['Blog', `${SITE}/blog`], [p.title, url]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) },
  ];
  if (faqs.length) graph.push({ '@type': 'FAQPage', mainEntity: faqs.map(f => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })) });
  return { title: p.seoTitle || `${p.title} | ${BRAND} Blog`, desc, url: canonical, noindex: p.noindex, author: p.author, image, article: { published, modified: modified(p) }, ld: p.noindex ? null : { '@context': 'https://schema.org', '@graph': graph }, body: html };
}

/* ---------- blog list ---------- */
function list(posts) {
  const cats = [...new Set(posts.flatMap(p => p.cats || []))];
  return {
    title: BLOG_TITLE, desc: BLOG_DESC, url: `${SITE}/blog`,
    ld: { '@context': 'https://schema.org', '@type': 'Blog', name: `${BRAND} Blog`, url: `${SITE}/blog`, publisher: org, blogPost: posts.filter(p => !p.noindex).slice(0, 20).map(p => ({ '@type': 'BlogPosting', headline: p.title, url: postUrl(p), datePublished: iso(p.publishedAt) })) },
    body: `<section class="stage band bhero"><div class="wrap"><h1>Insights from the IRFSHA team</h1><p class="lede">${BLOG_DESC}</p></div></section>
<section class="paper band"><div class="wrap">
${posts.length ? `<div class="bfil" id="bfil" role="group" aria-label="Filter articles" hidden>${cats.length > 1 ? ['', ...cats].map((c, i) => `<button type="button" aria-pressed="${!i}" data-c="${esc(c)}">${esc(c || 'All')}</button>`).join('') : ''}<input class="bsearch" type="search" id="bq" placeholder="Search articles" aria-label="Search articles"></div>` : ''}
<div class="bgrid" id="bgrid">${posts.length ? posts.map(p => card(p, 'h2')).join('\n') + state('No articles match', 'Try another category or search word.', ' id="bnone" hidden') : state('First articles coming soon', 'We are preparing guides on delegation, virtual assistants and insurance agency operations. Check back shortly.')}</div>
</div></section>`,
    script: posts.length ? `{const f=document.getElementById('bfil'),q=document.getElementById('bq'),cards=[...document.querySelectorAll('#bgrid .post')];let cat='';f.hidden=false;
const run=()=>{const t=q.value.trim().toLowerCase();let n=0;for(const c of cards){const ok=(!cat||JSON.parse(c.dataset.c).includes(cat))&&(!t||c.textContent.toLowerCase().includes(t));c.hidden=!ok;n+=ok}document.getElementById('bnone').hidden=n>0};
q.addEventListener('input',run);f.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;cat=b.dataset.c;f.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b));run()})}
` : '',
  };
}

/* ---------- build ---------- */
const home = await readFile(join(ROOT, 'index.html'), 'utf8');
const css = (await readFile(join(ROOT, 'build/blog.css'), 'utf8')).trim();
const shell = shellFrom(home);
const seen = new Set();
const posts = (await fetchPosts()).sort((a, b) => when(b) - when(a)).filter(p => {
  const why = !okSlug(p.slug) ? 'the slug may only use letters, numbers and dashes' : !p.title ? 'it has no title' : seen.has(p.slug.toLowerCase()) ? 'another article uses the same slug' : '';
  if (why) console.warn(`SKIPPED "${p.title || p.slug}": ${why}`);
  else seen.add(p.slug.toLowerCase());
  return !why;
});

await rm(OUT, { recursive: true, force: true });
await mkdir(join(OUT, 'blog'), { recursive: true });
for (const f of await readdir(ROOT)) if (!f.startsWith('.') && !NOT_PUBLIC.has(f)) await cp(join(ROOT, f), join(OUT, f), { recursive: true });

// Social networks and Google need full addresses on the home page too
await writeFile(join(OUT, 'index.html'), routePage(home, ''));
for (const r of ROUTES) await writeFile(join(OUT, `${r}.html`), routePage(home, r));
await writeFile(join(OUT, 'blog.html'), page(shell, css, list(posts)));
for (const p of posts) await writeFile(join(OUT, 'blog', `${p.slug}.html`), page(shell, css, article(p, posts)));
// Legal pages: the text lives in build/legal/*.html
const terms = await readFile(join(ROOT, 'build/legal/terms.html'), 'utf8');
await writeFile(join(OUT, 'terms.html'), page({ ...shell, header: shell.header.replace(' aria-current="page"', '') }, css + '\n.legal h2{font-size:20px;font-weight:600;margin-top:1.6em}.legal .legal-date{color:var(--mut);font-size:var(--fs-sm)}', { title: `Terms and Conditions | ${BRAND}`, desc: 'The terms for IRFSHA Outsourcing managed virtual assistant and business support plans: plans, fees, cancellation, replacements, confidentiality and more.', url: `${SITE}/terms`, body: `<section class="paper band" id="blogPost"><div class="bart prose legal"><h1>Terms and Conditions</h1>\n${terms}</div></section>` }));
const privacy = await readFile(join(ROOT, 'build/legal/privacy.html'), 'utf8');
await writeFile(join(OUT, 'privacy.html'), page({ ...shell, header: shell.header.replace(' aria-current="page"', '') }, css + '\n.legal h2{font-size:20px;font-weight:600;margin-top:1.6em}.legal .legal-date{color:var(--mut);font-size:var(--fs-sm)}', { title: `Privacy Policy | ${BRAND}`, desc: 'How IRFSHA Outsourcing collects, uses and protects personal information from website visitors, enquiries and clients, and the privacy rights you have.', url: `${SITE}/privacy`, body: `<section class="paper band" id="blogPost"><div class="bart prose legal"><h1>Privacy Policy</h1>\n${privacy}</div></section>` }));
await writeFile(join(OUT, '404.html'), page(shell, css, { title: `Page not found | ${BRAND}`, desc: 'This page may have moved or been unpublished.', noindex: true, body: `<section class="paper band" id="blogPost"><div class="bart"><h1>Page not found</h1><p class="lede">It may have moved or been unpublished.</p><a class="btn b1" href="/blog">See all articles</a></div></section>` }));

// Hidden articles, and ones first published elsewhere, stay out of the sitemap
const mapped = posts.filter(p => !p.noindex && (!p.canonicalUrl || p.canonicalUrl === postUrl(p)));
const newest = mapped.map(modified).filter(Boolean).sort().at(-1);
const entry = (loc, mod) => `  <url><loc>${esc(loc)}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ''}</url>`;
await writeFile(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[entry(`${SITE}/`), ...ROUTES.map(r => entry(`${SITE}/${r}`)), entry(`${SITE}/blog`, newest), entry(`${SITE}/terms`), entry(`${SITE}/privacy`), ...mapped.map(p => entry(postUrl(p), modified(p)))].join('\n')}
</urlset>
`);
await writeFile(join(OUT, 'robots.txt'), `${(await readFile(join(ROOT, 'robots.txt'), 'utf8')).trim()}\n\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`Built ${posts.length} article page(s) for ${SITE}`);
