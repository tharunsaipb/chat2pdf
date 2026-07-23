const path = require('path');
const express = require('express');
const { chromium } = require('playwright');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const SHARE_URL_RE = /^https:\/\/(chat\.openai\.com|chatgpt\.com)\/share\/[a-zA-Z0-9-]+/i;

// Simple in-memory rate limit so one person can't hammer the box your friends share.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const windowMs = 60 * 1000;
  const max = 6;
  const entry = hits.get(ip) || [];
  const recent = entry.filter(t => now - t < windowMs);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > max;
}

app.post('/api/convert', async (req, res) => {
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
  if (rateLimited(ip)) {
    return res.status(429).json({ error: 'Too many requests — wait a minute and try again.' });
  }

  const url = (req.body && req.body.url || '').trim();
  if (!SHARE_URL_RE.test(url)) {
    return res.status(400).json({ error: 'That doesn\'t look like a public chatgpt.com/share/... link.' });
  }

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });

    const page = await browser.newPage({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
    });

    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.waitForSelector('[data-message-author-role]', { timeout: 15000 }).catch(() => {});

    const data = await page.evaluate(() => {
      const rawTitle = document.title || '';
      const title = rawTitle.replace(/\s*\|\s*ChatGPT.*$/i, '').trim() || 'ChatGPT Conversation';
      const nodes = Array.from(document.querySelectorAll('[data-message-author-role]'));
      const messages = nodes
        .map(n => ({
          role: n.getAttribute('data-message-author-role'),
          text: (n.innerText || '').trim()
        }))
        .filter(m => (m.role === 'user' || m.role === 'assistant') && m.text.length > 0);
      return { title, messages };
    });

    if (!data.messages.length) {
      await browser.close();
      return res.status(422).json({
        error: 'The page loaded but no messages were found. The link may be private, deleted, or OpenAI changed their page markup.'
      });
    }

    const pdfBuffer = await renderPdf(browser, data.title, data.messages);
    await browser.close();
    browser = null;

    res.json({
      title: data.title,
      messages: data.messages,
      pdfBase64: pdfBuffer.toString('base64')
    });
  } catch (err) {
    if (browser) await browser.close().catch(() => {});
    console.error(err);
    const timedOut = /timeout/i.test(err.message || '');
    res.status(500).json({
      error: timedOut
        ? 'The page took too long to load. Try again in a moment.'
        : 'Something went wrong fetching that conversation.'
    });
  }
});

async function renderPdf(browser, title, messages) {
  const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = messages.map(m => `
    <div class="msg ${m.role}">
      <div class="role">${m.role === 'user' ? 'You' : 'ChatGPT'}</div>
      <div class="text">${escape(m.text)}</div>
    </div>`).join('');

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{ font-family: 'Courier New', Courier, monospace; color:#15171C; margin:0; padding:0 6px; }
    h1{ font-size:19px; margin:0 0 2px; }
    .meta{ font-size:9.5px; color:#666; margin-bottom:20px; }
    .msg{ padding:10px 0; border-bottom:1px dashed #ccc; page-break-inside: avoid; }
    .role{ font-size:9.5px; font-weight:bold; letter-spacing:.08em; text-transform:uppercase; margin-bottom:5px; }
    .user .role{ color:#2946C4; }
    .assistant .role{ color:#C1443C; }
    .text{ font-size:11px; line-height:1.55; white-space:pre-wrap; word-wrap:break-word; }
  </style></head><body>
    <h1>${escape(title)}</h1>
    <div class="meta">Exported ${new Date().toISOString().slice(0, 10)} · ${messages.length} messages</div>
    ${rows}
  </body></html>`;

  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  const pdf = await page.pdf({
    format: 'A4',
    margin: { top: '42px', bottom: '42px', left: '46px', right: '46px' },
    printBackground: true
  });
  await page.close();
  return pdf;
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`chatgpt-share-to-pdf listening on ${PORT}`));
