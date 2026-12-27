// PinkDM backend v1 — no dependencies, Node built-in http only.
// Receives Instagram webhook events (comments/messages), matches a keyword,
// and sends a private-reply DM via the Instagram Graph API.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || 'pinkdm_verify_2026';
const PAGE_ACCESS_TOKEN = process.env.PAGE_ACCESS_TOKEN || '';
const APP_SECRET = process.env.APP_SECRET || '';
const KEYWORD = (process.env.KEYWORD || 'LINK').toLowerCase();
const DM_MESSAGE = process.env.DM_MESSAGE ||
  'Hi! Thanks for your comment. Here is your link: https://pinkdm.in';
const GRAPH_VERSION = process.env.GRAPH_VERSION || 'v21.0';
let IG_USER_ID = process.env.IG_USER_ID || '';

const DATA_DIR = path.join(__dirname, 'data');
const EVENTS_FILE = path.join(DATA_DIR, 'events.json');

function loadEvents() {
  try { return JSON.parse(fs.readFileSync(EVENTS_FILE, 'utf8')); }
  catch { return []; }
}
function storeEvent(event) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const events = loadEvents();
  events.push({ received_at: new Date().toISOString(), event });
  fs.writeFileSync(EVENTS_FILE, JSON.stringify(events, null, 2));
}

// Signature check stub: when APP_SECRET is set, verify X-Hub-Signature-256.
// If APP_SECRET is empty we log a warning and accept (dev only).
function verifySignature(rawBody, header) {
  if (!APP_SECRET) {
    console.warn('[warn] APP_SECRET not set — skipping signature check (dev only)');
    return true;
  }
  if (!header || !header.startsWith('sha256=')) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', APP_SECRET)
    .update(rawBody).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function sendPrivateReply(commentId, text) {
  if (!PAGE_ACCESS_TOKEN) {
    console.warn('[warn] PAGE_ACCESS_TOKEN not set — DM not sent (would send to comment', commentId + ')');
    return { skipped: true };
  }
  const senderId = IG_USER_ID || 'me';
  const url = `https://graph.facebook.com/${GRAPH_VERSION}/${senderId}/messages?access_token=${encodeURIComponent(PAGE_ACCESS_TOKEN)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { comment_id: commentId },
      message: { text },
    }),
  });
  const body = await res.text();
  console.log('[dm] Graph API response', res.status, body);
  return { status: res.status, body };
}

// Unified Login: dashboard webhook fields alone do not enable an account.
// Each IG account must also be subscribed via /{ig-id}/subscribed_apps.
async function subscribeInstagramAccounts() {
  if (!PAGE_ACCESS_TOKEN) return;
  try {
    let ids = IG_USER_ID ? [IG_USER_ID] : [];
    if (!ids.length) {
      const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/me/assigned_instagram_accounts?fields=id,username&access_token=${encodeURIComponent(PAGE_ACCESS_TOKEN)}`);
      const j = await r.json();
      console.log('[setup] assigned_instagram_accounts', r.status, JSON.stringify(j));
      ids = (j.data || []).map(a => a.id).filter(Boolean);
      if (ids.length) IG_USER_ID = ids[0];
    }
    for (const id of ids) {
      const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${id}/subscribed_apps?subscribed_fields=comments,messages&access_token=${encodeURIComponent(PAGE_ACCESS_TOKEN)}`, { method: 'POST' });
      console.log('[setup] subscribed_apps', id, r.status, await r.text());
    }
    if (!ids.length) console.warn('[setup] No IG account found for token — set IG_USER_ID env var in Render');
  } catch (e) { console.error('[setup] subscribe failed:', e); }
}

async function handleWebhookEvent(payload) {
  storeEvent(payload);
  console.log('[webhook]', JSON.stringify(payload));

  // Instagram webhook shape: { object:'instagram', entry:[{ changes:[{field, value}], messaging:[...] }] }
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      if (change.field !== 'comments') continue;
      const value = change.value || {};
      const text = (value.text || '').toLowerCase();
      const commentId = value.id;
      console.log(`[comment] id=${commentId} text="${value.text || ''}"`);
      if (commentId && text.split(/\W+/).includes(KEYWORD)) {
        console.log(`[match] keyword "${KEYWORD}" found — sending DM`);
        await sendPrivateReply(commentId, DM_MESSAGE);
      }
    }
    for (const msg of entry.messaging || []) {
      const text = (msg.message && msg.message.text) || '';
      console.log(`[message] from=${msg.sender && msg.sender.id} text="${text}"`);
      // v1: messages are logged/stored only; auto-reply rules come later.
    }
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, service: 'pinkdm-backend', version: '1.1.0' }));
  }

  // Meta webhook verification handshake
  if (req.method === 'GET' && url.pathname === '/webhook') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');
    if (mode === 'subscribe' && token === VERIFY_TOKEN) {
      console.log('[webhook] verified');
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(challenge || '');
    }
    console.warn('[webhook] verification failed');
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('Verification failed');
  }

  if (req.method === 'POST' && url.pathname === '/webhook') {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks);
      if (!verifySignature(raw, req.headers['x-hub-signature-256'])) {
        res.writeHead(403); return res.end('Invalid signature');
      }
      // Respond fast; Meta retries on slow responses.
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('EVENT_RECEIVED');
      try {
        await handleWebhookEvent(JSON.parse(raw.toString('utf8') || '{}'));
      } catch (err) {
        console.error('[error] handling webhook:', err);
      }
    });
    return;
  }

  // OAuth redirect placeholder (matches the Redirect URL saved in Meta app)
  if (req.method === 'GET' && url.pathname === '/auth/callback') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html><head><title>PinkDM</title></head>
<body style="font-family:sans-serif;text-align:center;padding:60px 20px">
<h2>🎀 PinkDM</h2><p>Instagram connection coming soon. Your account link will be completed here.</p>
<p><a href="https://pinkdm.in">Back to pinkdm.in</a></p></body></html>`);
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
});

server.listen(PORT, () => { console.log(`PinkDM backend listening on port ${PORT}`); subscribeInstagramAccounts(); });
