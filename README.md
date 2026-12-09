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

## Run locally
Open `index.html` in a browser, or serve the folder:

    python3 -m http.server 8000

## Publish with GitHub Pages
Settings -> Pages -> Deploy from branch -> `main` / root.

## Before launch
Prices, policies, contact details and the About story are samples. Replace them in `index.html`.
The contact form is not connected yet; hook it up to a form service (for example Formspree) or your email.
