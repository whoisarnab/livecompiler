# MiniCC Playground

Standalone static frontend for the MiniCC C++20 compiler. Built with plain HTML, CSS, and vanilla JavaScript.

## GitHub Pages deployment

1. Create a separate **public** GitHub repository named `minicc` under `whoisarnab`.
2. Put `index.html`, `style.css`, `script.js`, `config.js`, and `.nojekyll` in the repository root.
3. In **Settings → Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, then Save.
4. The site will be available at `https://whoisarnab.github.io/minicc/` after Pages finishes publishing.

## Backend configuration

GitHub Pages only hosts static files; it cannot run the C++ API. In `config.js`, set `apiBaseUrl` to the HTTPS origin of your separately deployed MiniCC API, for example `https://api.example.com` (do not include `/api/v1`). Configure the API's `MINICC_CORS_ORIGIN` to exactly `https://whoisarnab.github.io`.

Until a real API is deployed and configured, the page can load but compilation, analysis, health, and version requests will not work. The frontend does not fabricate compiler output or execute submitted programs.

## Local preview

From this directory run:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`. A working backend is still required for live compiler responses.
