# IRFSHA Outsourcing website

Single-page website with a 3D scroll animation (Three.js), built for IRFSHA Outsourcing.

## Files
- `index.html` - the whole site: pages, styles and scripts
- `logo-gemini.png` - logo for dark backgrounds (tagline is live text)
- `logo-color.png` - full-colour logo on a transparent background
- `logo-anim.mp4` - animated logo used in the header and footer (silent, loops)
- `logo-anim-poster.jpg` - still frame shown before the video plays
- `icon-gemini.png` - globe icon, used as the browser tab icon
- `img/` - section photos

- `build/build.mjs` - makes the blog pages from Sanity; `build/blog.css` - their styles

## Blog
Articles are written in Sanity (project `bwjazvez`). On every deploy Vercel runs `build/build.mjs`, which creates
`/blog`, one page per published article at `/blog/<slug>`, `sitemap.xml` and `robots.txt`.
The header, footer and base styles are copied from `index.html`, so edit them there.
If Sanity cannot be reached the build stops and the last good version stays online.

**Changing the domain:** edit the `SITE` line at the top of `build/build.mjs`, or set `SITE_URL` in Vercel.

## Run locally
    node build/build.mjs
    npx serve dist

## Before launch
Prices, policies, contact details and the About story are samples. Replace them in `index.html`.
The contact form is not connected yet; hook it up to a form service (for example Formspree) or your email.
