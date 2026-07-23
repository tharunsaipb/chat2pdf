# ChatGPT Share → PDF

Paste a public `chatgpt.com/share/…` link, get back a clean PDF transcript.
Works for anyone who has the URL — no login needed on either end.

## Why this needs a real server

ChatGPT's share pages render the conversation with JavaScript in the browser.
A plain website (or any simple "fetch the URL" backend) only ever sees the
raw, un-rendered page — not the actual messages. The only reliable fix is to
run a real (headless) browser on the server, let the page load exactly like
it would for a person, then read the rendered content and print it to PDF.
That's what `server.js` does, using [Playwright](https://playwright.dev/).

## Run it locally first

```bash
npm install
npx playwright install --with-deps chromium
npm start
```

Then open `http://localhost:3000`.

## Deploy it so friends can use it

The simplest free-tier-friendly option is **Render** (Railway, Fly.io, or any
plain Node host work the same way — this just isn't a fit for Vercel/Netlify
serverless functions, which don't support long-running headless Chromium
well).

1. Push this folder to a GitHub repo.
2. On [render.com](https://render.com) → **New → Web Service** → connect the repo.
3. Settings:
   - **Environment:** Node
   - **Build command:** `npm install && npx playwright install --with-deps chromium`
   - **Start command:** `npm start`
4. Deploy. Render gives you a public URL (e.g. `https://yourapp.onrender.com`)
   — send that to your friends.

**Note on hosting tier:** headless Chromium wants at least ~512MB–1GB of RAM
to run comfortably. Render's free tier is tight for this and may spin down
between uses (causing a slow first request); their $7/mo Starter tier is a
more reliable choice if more than a couple of people will use it regularly.

## Files

- `server.js` — Express server. `POST /api/convert { url }` → launches
  Chromium, waits for the conversation to render, extracts messages, builds
  the PDF, returns it (plus the parsed messages, for the preview) as JSON.
- `public/index.html` — the page your friends actually see.
- `package.json` — dependencies (`express`, `playwright`).

## Limitations

- Only works with links someone explicitly made public via ChatGPT's Share
  feature — never private chat history.
- If OpenAI changes their page markup, the message extraction in
  `server.js` (`page.evaluate(...)`, looks for `data-message-author-role`)
  may need a small update.
- A basic in-memory rate limit (6 requests/minute per IP) is included so one
  visitor can't tie up the server; tune `rateLimited()` in `server.js` if
  needed.
