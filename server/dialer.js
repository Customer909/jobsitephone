// JobsitePhone caller dialer.
//
// A hired caller opens /dialer?k=<caller key> and calls prospects from the
// browser (Twilio Voice SDK). Calls show JobsitePhone's number as caller ID.
// The server, not the page, decides who may be called:
//   - only numbers on the prospect list (the page sends a prospect id, never a number)
//   - each business once; a second call only if the owner asked for a callback
//   - weekdays 9 AM–5 PM Pacific only (test numbers are exempt)
// Calls are NOT recorded (California needs everyone's consent to record).
// Two ways to talk:
//   - computer: browser audio (Twilio Voice SDK)
//   - phone ("bridge"): Twilio rings the caller's own phone first, then dials the
//     business. Only the ONE phone the owner sets on the admin page can be rung,
//     so the caller link can't be used to place calls anywhere else.
//
// The owner manages everything at /dialer/admin?key=<ADMIN_KEY>: the caller's
// link, the prospect list (paste CSV), results, and a CSV export.
//
// Env: TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN (required), ADMIN_KEY (required),
//      PUBLIC_URL, DIALER_CALLER_ID (default +15626473168),
//      DATA_DIR (where dialer.json lives; point it at a persistent disk).
// The Twilio API key + TwiML app are created automatically on first use.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const twilio = require('twilio');

const ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID || '';
const AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN || '';
const rest = ACCOUNT_SID && AUTH_TOKEN ? twilio(ACCOUNT_SID, AUTH_TOKEN) : null;
const CALLER_ID = process.env.DIALER_CALLER_ID || '+15626473168';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const FILE = path.join(DATA_DIR, 'dialer.json');
const TZ = 'America/Los_Angeles';

const RESULTS = [
  'Interested - link given',
  'Yes to link - not sure yet',
  'Not interested - DO NOT CONTACT',
  'Voicemail left',
  'No answer',
  'Wrong number / closed',
  'Call back later (they asked)',
];
const CALLBACK = 'Call back later (they asked)';

const esc = (s) => String(s == null ? '' : s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
const baseUrl = (req) => (process.env.PUBLIC_URL || `https://${req.headers.host}`).replace(/\/$/, '');
const nowPT = () => new Date().toLocaleString('en-US', { timeZone: TZ });

// ------------------------------------------------------------------ storage
function blank() { return { callerKey: '', callerPhone: '', pendingPhone: '', voice: {}, prospects: [], calls: [], results: {} }; }
let state = blank();
try { state = Object.assign(blank(), JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* first run */ }
if (!state.callerKey) { state.callerKey = crypto.randomBytes(12).toString('hex'); }
function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(state, null, 1));
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) { console.error('[dialer] save failed:', e.message); }
}
save();

// ------------------------------------------------------------------ rules
function e164(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d[0] === '1') return '+' + d;
  return '';
}
function intlPhone(v) {
  const t = String(v || '').trim();
  if (/^\+\d{8,15}$/.test(t.replace(/[\s().-]/g, ''))) return t.replace(/[\s().-]/g, '');
  return e164(t);
}
function inCallingHours(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(d).map(p => [p.type, p.value]));
  const h = Number(parts.hour);
  return !['Sat', 'Sun'].includes(parts.weekday) && h >= 9 && h < 17;
}
// Why this prospect can't be called right now ('' = OK to call).
function blockReason(p) {
  if (!p) return 'Not on the list.';
  const r = state.results[p.id];
  if (r && r.result === 'Not interested - DO NOT CONTACT') return 'Do Not Contact.';
  if (!p.test && !inCallingHours()) return 'Calls only weekdays 9 AM–5 PM Pacific.';
  const called = state.calls.some(c => c.prospectId === p.id && c.answeredOrRang);
  if (called && !p.test && !(r && r.result === CALLBACK)) return 'Already called once.';
  return '';
}

// ------------------------------------------------------------------ CSV
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}
const csvCell = (v) => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');

// ------------------------------------------------------------------ Twilio voice config
let provisioning = null;
async function voiceConfig(req) {
  if (!rest) throw new Error('Twilio is not set up on this server (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN).');
  const voiceUrl = `${baseUrl(req)}/dialer/voice`;
  const v = state.voice;
  if (v.apiKeySid && v.apiKeySecret && v.appSid) {
    if (v.voiceUrl !== voiceUrl) {
      try { await rest.applications(v.appSid).update({ voiceUrl, voiceMethod: 'POST' }); v.voiceUrl = voiceUrl; save(); } catch (e) { console.error('[dialer] app update failed:', e.message); }
    }
    return v;
  }
  if (!provisioning) provisioning = (async () => {
    try {
      if (!v.appSid) { const a = await rest.applications.create({ friendlyName: 'JobsitePhone dialer', voiceUrl, voiceMethod: 'POST' }); v.appSid = a.sid; v.voiceUrl = voiceUrl; }
      if (!v.apiKeySid || !v.apiKeySecret) { const k = await rest.newKeys.create({ friendlyName: 'JobsitePhone dialer' }); v.apiKeySid = k.sid; v.apiKeySecret = k.secret; }
      save();
      console.log('[dialer] provisioned app=%s key=%s', v.appSid, v.apiKeySid);
      return v;
    } finally { provisioning = null; }
  })();
  return provisioning;
}

// ------------------------------------------------------------------ routes
const router = express.Router();
router.use(express.json({ limit: '200kb' }));
router.use(express.urlencoded({ extended: false, limit: '200kb' }));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('X-Robots-Tag', 'noindex'); next(); });

const isAdmin = (req) => !!process.env.ADMIN_KEY && (req.query.key || req.body?.key) === process.env.ADMIN_KEY;
const isCaller = (req) => (req.query.k || req.body?.k) === state.callerKey;

// Twilio signs its webhooks; reject anything else.
function fromTwilio(req) {
  if (!AUTH_TOKEN) return false;
  const sig = req.headers['x-twilio-signature'] || '';
  return twilio.validateRequest(AUTH_TOKEN, sig, baseUrl(req) + req.originalUrl, req.body || {});
}

function publicState() {
  return {
    hoursOpen: inCallingHours(),
    now: nowPT(),
    phoneMode: !!state.callerPhone,
    callerPhoneEnd: state.callerPhone ? state.callerPhone.slice(-4) : '',
    pendingPhone: !!state.pendingPhone,
    results: RESULTS,
    prospects: state.prospects.map(p => ({
      id: p.id, name: p.name, trade: p.trade, city: p.city, phone: p.phone, spanish: p.spanish, preview: p.preview, note: p.note, test: !!p.test,
      result: state.results[p.id] || null,
      calls: state.calls.filter(c => c.prospectId === p.id).length,
      blocked: blockReason(p),
    })),
  };
}

// --- caller page + API
router.get('/', (req, res) => {
  if (!isCaller(req)) return res.status(404).send('Not found');
  res.send(callerPage(state.callerKey));
});
router.get('/api/state', (req, res) => {
  if (!isCaller(req) && !isAdmin(req)) return res.status(404).json({});
  res.json(publicState());
});
router.get('/api/token', async (req, res) => {
  if (!isCaller(req)) return res.status(404).json({});
  try {
    const v = await voiceConfig(req);
    const AccessToken = twilio.jwt.AccessToken;
    const t = new AccessToken(ACCOUNT_SID, v.apiKeySid, v.apiKeySecret, { identity: 'caller', ttl: 3600 });
    t.addGrant(new AccessToken.VoiceGrant({ outgoingApplicationSid: v.appSid, incomingAllow: false }));
    res.json({ token: t.toJwt() });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
router.post('/api/result', (req, res) => {
  if (!isCaller(req)) return res.status(404).json({});
  const b = req.body || {};
  const p = state.prospects.find(x => x.id === b.id);
  if (!p || !RESULTS.includes(b.result)) return res.status(400).json({ error: 'Pick a result.' });
  const prev = state.results[p.id];
  if (prev && prev.result === 'Not interested - DO NOT CONTACT' && b.result !== prev.result) return res.status(400).json({ error: 'This business is Do Not Contact; it cannot be changed.' });
  const clip = (s, n) => String(s || '').trim().slice(0, n);
  state.results[p.id] = { result: b.result, lang: clip(b.lang, 20), owner: clip(b.owner, 80), email: clip(b.email, 120), comments: clip(b.comments, 600), at: nowPT() };
  save();
  console.log('[dialer] result', JSON.stringify({ name: p.name, ...state.results[p.id] }));
  res.json({ ok: true, state: publicState() });
});

// --- phone ("bridge") calls: ring the caller's own phone, then the business
const activeBridge = () => state.calls.find(c => c.mode === 'phone' && !c.ended && (Date.now() - (c.t || 0)) < 45 * 60e3);
router.post('/api/bridge', async (req, res) => {
  if (!isCaller(req)) return res.status(404).json({});
  if (!rest) return res.status(500).json({ error: 'Twilio is not set up.' });
  if (!state.callerPhone) return res.status(400).json({ error: 'Your phone number is not set yet. Ask the owner to add it.' });
  const p = state.prospects.find(x => x.id === (req.body || {}).id);
  const why = blockReason(p);
  if (why) return res.status(400).json({ error: why });
  if (activeBridge()) return res.status(400).json({ error: 'Another call is still going. Hang up first.' });
  const call = { id: crypto.randomBytes(6).toString('hex'), prospectId: p.id, mode: 'phone', at: nowPT(), t: Date.now(), status: 'calling you', seconds: 0, answeredOrRang: false };
  state.calls.push(call); save();
  const b = baseUrl(req);
  try {
    const leg = await rest.calls.create({
      to: state.callerPhone, from: CALLER_ID, timeout: 30,
      url: `${b}/dialer/bridge/connect?c=${call.id}`, method: 'POST',
      statusCallback: `${b}/dialer/bridge/status?c=${call.id}`, statusCallbackMethod: 'POST', statusCallbackEvent: ['completed'],
    });
    call.legSid = leg.sid; save();
    res.json({ ok: true, c: call.id });
  } catch (e) {
    call.ended = true; call.status = 'failed: ' + e.message; save();
    console.error('[dialer] bridge failed:', e.message);
    res.status(500).json({ error: 'Could not ring your phone: ' + e.message });
  }
});
// The caller asks to use their own phone; the owner must approve it on the admin page.
router.post('/api/my-phone', (req, res) => {
  if (!isCaller(req)) return res.status(404).json({});
  const ph = intlPhone((req.body || {}).phone);
  if (!ph) return res.status(400).json({ error: 'Use the full number with country code, e.g. +34 612 345 678.' });
  state.pendingPhone = ph; save();
  console.log('[dialer] caller asked to use phone ending', ph.slice(-4));
  res.json({ ok: true });
});
router.get('/api/call', (req, res) => {
  if (!isCaller(req)) return res.status(404).json({});
  const c = state.calls.find(x => x.id === req.query.c);
  if (!c) return res.status(404).json({});
  res.json({ status: c.status, seconds: c.seconds || 0, ended: !!c.ended, bizAt: c.bizAt || 0, now: Date.now() });
});
router.post('/api/bridge/hangup', async (req, res) => {
  if (!isCaller(req)) return res.status(404).json({});
  const c = state.calls.find(x => x.id === (req.body || {}).c);
  if (c && c.legSid && !c.ended) { try { await rest.calls(c.legSid).update({ status: 'completed' }); } catch (e) { console.error('[dialer] hangup:', e.message); } }
  res.json({ ok: true });
});
// The caller answered their own phone: now dial the business.
router.post('/bridge/connect', (req, res) => {
  if (!fromTwilio(req)) return res.status(403).send('Forbidden');
  const vr = new twilio.twiml.VoiceResponse();
  const c = state.calls.find(x => x.id === req.query.c);
  const p = c && state.prospects.find(x => x.id === c.prospectId);
  const why = c ? blockReason(p) : 'Call not found.';
  if (why) { vr.say({ voice: 'Polly.Joanna' }, 'Call not allowed. ' + why); vr.hangup(); if (c) { c.status = 'blocked'; c.ended = true; save(); } return res.type('text/xml').send(vr.toString()); }
  c.answeredOrRang = true; c.status = 'dialing business'; save();
  vr.say({ voice: 'Polly.Joanna' }, 'Connecting you to ' + p.name + '.');
  const b = baseUrl(req);
  const dial = vr.dial({ callerId: CALLER_ID, answerOnBridge: true, timeout: 30, timeLimit: 1800, action: `${b}/dialer/voice/done?c=${c.id}`, method: 'POST' });
  dial.number({ statusCallback: `${b}/dialer/bridge/biz?c=${c.id}`, statusCallbackEvent: 'answered', statusCallbackMethod: 'POST' }, e164(p.phone));
  res.type('text/xml').send(vr.toString());
});
router.post('/bridge/biz', (req, res) => {
  if (!fromTwilio(req)) return res.status(403).send('Forbidden');
  const c = state.calls.find(x => x.id === req.query.c);
  if (c && req.body.CallStatus === 'in-progress') { c.status = 'connected'; c.bizAt = Date.now(); save(); }
  res.sendStatus(204);
});
// The caller's own phone leg finished (or never answered).
router.post('/bridge/status', (req, res) => {
  if (!fromTwilio(req)) return res.status(403).send('Forbidden');
  const c = state.calls.find(x => x.id === req.query.c);
  if (c) {
    c.ended = true;
    if (c.status === 'calling you') c.status = 'your phone: ' + (req.body.CallStatus || 'no answer');
    else if (c.status === 'dialing business' || c.status === 'connected') c.status = 'ended';
    save();
  }
  res.sendStatus(204);
});

// --- Twilio webhooks (TwiML app voice URL)
router.post('/voice', (req, res) => {
  const vr = new twilio.twiml.VoiceResponse();
  const deny = (msg) => { vr.say({ voice: 'Polly.Joanna' }, msg); vr.hangup(); res.type('text/xml').send(vr.toString()); };
  if (!fromTwilio(req)) return res.status(403).send('Forbidden');
  if (req.body.k !== state.callerKey) return deny('This dialer link is no longer valid.');
  const p = state.prospects.find(x => x.id === req.body.prospectId);
  const why = blockReason(p);
  if (why) return deny('Call not allowed. ' + why);
  const call = { id: crypto.randomBytes(6).toString('hex'), prospectId: p.id, sid: req.body.CallSid, at: nowPT(), status: 'dialing', seconds: 0, answeredOrRang: true };
  state.calls.push(call); save();
  const dial = vr.dial({ callerId: CALLER_ID, answerOnBridge: true, timeout: 30, timeLimit: 1800, action: `${baseUrl(req)}/dialer/voice/done?c=${call.id}`, method: 'POST' });
  dial.number(e164(p.phone));
  res.type('text/xml').send(vr.toString());
});
router.post('/voice/done', (req, res) => {
  if (!fromTwilio(req)) return res.status(403).send('Forbidden');
  const c = state.calls.find(x => x.id === req.query.c);
  if (c) {
    c.status = req.body.DialCallStatus || 'unknown';
    c.seconds = Number(req.body.DialCallDuration || 0);
    // A failed call (bad number, carrier error) doesn't use up the one try.
    if (c.status === 'failed') c.answeredOrRang = false;
    if (c.mode === 'phone') { c.ended = true; c.status = c.status === 'completed' ? 'ended' : 'business: ' + c.status; }
    save();
  }
  res.type('text/xml').send(new twilio.twiml.VoiceResponse().toString());
});

// --- admin
router.get('/admin', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  res.send(adminPage(req));
});
router.post('/admin/prospects', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const rows = parseCSV(String(req.body.csv || ''));
  if (rows.length < 2) return res.status(400).send('Paste the CSV with its header row.');
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = (...names) => head.findIndex(h => names.includes(h));
  const ix = { name: col('name', 'business'), trade: col('trade', 'type of work'), city: col('city'), phone: col('phone'), spanish: col('spanish', 'try spanish?'), preview: col('preview', 'preview link', 'preview link (text only if they say yes)'), note: col('note', 'notes') };
  if (ix.name < 0 || ix.phone < 0) return res.status(400).send('The CSV needs at least "name" and "phone" columns.');
  let added = 0, updated = 0;
  for (const r of rows.slice(1)) {
    const g = (k) => (ix[k] >= 0 ? String(r[ix[k]] || '').trim() : '');
    const phone = g('phone');
    if (!g('name') || !e164(phone)) continue;
    const existing = state.prospects.find(p => e164(p.phone) === e164(phone));
    const data = { name: g('name'), trade: g('trade'), city: g('city'), phone, spanish: g('spanish'), preview: g('preview'), note: g('note') };
    if (existing) { Object.assign(existing, data); updated++; }
    else { state.prospects.push({ id: crypto.randomBytes(5).toString('hex'), ...data }); added++; }
  }
  save();
  res.redirect(`/dialer/admin?key=${encodeURIComponent(req.body.key)}&msg=${encodeURIComponent(`Added ${added}, updated ${updated}.`)}`);
});
router.post('/admin/test', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const phone = e164(req.body.phone);
  if (phone) { state.prospects.unshift({ id: crypto.randomBytes(5).toString('hex'), name: 'TEST CALL - ' + (req.body.label || 'owner'), trade: 'test', city: '', phone, spanish: '', preview: 'https://jobsitephone.com/preview/als-tree-care/', note: 'Test number: always callable, any hour.', test: true }); save(); }
  res.redirect(`/dialer/admin?key=${encodeURIComponent(req.body.key)}`);
});
router.post('/admin/remove', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const p = state.prospects.find(x => x.id === req.body.id);
  // Only test rows and never-called rows can be removed, so the call history stays complete.
  if (p && (p.test || !state.calls.some(c => c.prospectId === p.id))) { state.prospects = state.prospects.filter(x => x !== p); save(); }
  res.redirect(`/dialer/admin?key=${encodeURIComponent(req.body.key)}`);
});
router.post('/admin/caller-phone', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const v = String(req.body.phone || '').trim();
  const ph = v ? intlPhone(v) : '';
  if (v && !ph) return res.redirect(`/dialer/admin?key=${encodeURIComponent(req.body.key)}&msg=${encodeURIComponent('That phone number did not look right. Use +34 612 345 678 for Spain, or a 10-digit US number.')}`);
  state.callerPhone = ph; save();
  res.redirect(`/dialer/admin?key=${encodeURIComponent(req.body.key)}&msg=${encodeURIComponent(ph ? 'Caller phone saved: ' + ph : 'Caller phone removed.')}`);
});
router.post('/admin/approve-phone', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  if (req.body.approve === 'yes' && state.pendingPhone) state.callerPhone = state.pendingPhone;
  state.pendingPhone = ''; save();
  res.redirect(`/dialer/admin?key=${encodeURIComponent(req.body.key)}&msg=${encodeURIComponent(req.body.approve === 'yes' ? 'Approved. The dialer will ring ' + state.callerPhone : 'Request declined.')}`);
});
router.post('/admin/new-link', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  state.callerKey = crypto.randomBytes(12).toString('hex'); save();
  res.redirect(`/dialer/admin?key=${encodeURIComponent(req.body.key)}&msg=${encodeURIComponent('New caller link made. The old one stopped working.')}`);
});
router.get('/admin/export.csv', (req, res) => {
  if (!isAdmin(req)) return res.status(404).send('Not found');
  const lines = [['Business', 'Trade', 'City', 'Phone', 'Result', 'Language', 'Owner', 'Email', 'Comments', 'Result time (PT)', 'Calls', 'Talk seconds'].join(',')];
  for (const p of state.prospects) {
    const r = state.results[p.id] || {};
    const cs = state.calls.filter(c => c.prospectId === p.id);
    lines.push([p.name, p.trade, p.city, p.phone, r.result, r.lang, r.owner, r.email, r.comments, r.at, cs.length, cs.reduce((a, c) => a + (c.seconds || 0), 0)].map(csvCell).join(','));
  }
  res.type('text/csv').set('Content-Disposition', 'attachment; filename="jobsitephone-calls.csv"').send(lines.join('\n'));
});

// ------------------------------------------------------------------ pages
const CSS = `:root{--ink:#16181d;--muted:#667085;--line:#e4e7ec;--soft:#f6f7f9;--o:#ff6b1a;--od:#e0560a;--char:#1d2128;--g:#16a34a;--r:#b42318}
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Arial,sans-serif;color:var(--ink);background:var(--soft);line-height:1.45}
header{background:var(--char);color:#fff;padding:14px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
header b{font-size:18px}header b span{color:var(--o)}.wrap{max-width:1100px;margin:0 auto;padding:20px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px;margin-bottom:16px}
h2{margin:0 0 10px;font-size:18px}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:12px;text-transform:uppercase;color:var(--muted)}.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:700;background:var(--soft)}
.pill.g{background:#dcfce7;color:#166534}.pill.r{background:#fee4e2;color:var(--r)}.pill.o{background:#fff1e6;color:var(--od)}
button,.btn{font:inherit;font-weight:800;border:0;border-radius:10px;padding:10px 16px;cursor:pointer;background:var(--char);color:#fff;text-decoration:none;display:inline-block}
button.o{background:var(--o)}button.g{background:var(--g)}button.r{background:var(--r)}button[disabled]{opacity:.45;cursor:not-allowed}
input,select,textarea{font:inherit;padding:9px 10px;border:1px solid #d0d5dd;border-radius:9px;width:100%}label{font-weight:700;font-size:13px;display:block;margin:8px 0 4px}
.muted{color:var(--muted);font-size:13px}.grid{display:grid;grid-template-columns:340px 1fr;gap:16px}@media(max-width:860px){.grid{grid-template-columns:1fr}}
.list{max-height:70vh;overflow:auto;padding:0}.item{padding:10px 14px;border-bottom:1px solid var(--line);cursor:pointer}.item:hover,.item.sel{background:#fff7f0}
.item b{display:block}.big{font-size:22px;font-weight:900;margin:0}.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.status{font-weight:800;margin:10px 0}.rules{font-size:13px;background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:10px 12px}
.rules li{margin:2px 0}.meters{display:grid;grid-template-columns:1fr 1fr;gap:12px;font-size:13px;font-weight:700;margin:6px 0}
.meters span{display:block;height:12px;background:#eee;border-radius:6px;overflow:hidden;margin-top:4px}.meters i{display:block;height:100%;width:0;background:var(--g);transition:width .1s}code{background:var(--soft);padding:2px 6px;border-radius:6px;word-break:break-all}`;

function callerPage(k) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>JobsitePhone dialer</title><style>${CSS}</style></head><body>
<header><b>Jobsite<span>Phone</span> dialer</b><span class="muted" style="color:#cbd5e1" id="clock"></span></header>
<div class="wrap">
<div class="card rules"><b>Rules (strict)</b><ul>
<li>One call per business. The dialer blocks a second call unless the owner asked you to call back.</li>
<li>Any "no", "not interested" or "don't call": thank them, hang up, choose <b>Not interested - DO NOT CONTACT</b>.</li>
<li>Calls work weekdays 9 AM–5 PM Pacific only. One short voicemail if no one answers.</li>
<li>Calls show JobsitePhone's number, (562) 647-3168. If they call back, our AI receptionist answers.</li>
<li>Texting isn't available yet: if they want to see it, tell them <b>jobsitephone.com</b> and to type their business name in the box there. Ask for an email if they prefer.</li>
<li><b>My phone</b> (best): press Call, your phone rings, answer it, and we connect you to the business. <b>This computer</b>: use a headset and allow the microphone.</li></ul></div>
<div class="grid">
 <div class="card list" id="list"></div>
 <div>
  <div class="card" id="detail"><p class="muted">Pick a business on the left.</p></div>
  <div class="card"><h2>Script</h2>
   <p><b>English:</b> "Hi, is this the owner of [Business]? My name is ___, I'm calling for JobsitePhone, a small company in Southern California. We help contractors get a website and someone answering their phone while they're on the job. We made a free preview website for [Business]. Can I tell you how to see it? It takes 30 seconds."</p>
   <p><b>Español:</b> "Hola, ¿hablo con el dueño de [Negocio]? Me llamo ___ y llamo de parte de JobsitePhone, una compañía pequeña en el sur de California. Ayudamos a contratistas a tener página web y alguien que conteste su teléfono mientras trabajan. Le hicimos una página web de muestra gratis para [Negocio]. ¿Le digo cómo verla? Toma 30 segundos."</p>
   <p><b>If yes:</b> "Go to jobsitephone.com and type [Business] in the box at the top. To hear the receptionist, call (562) 647-3168. If you like it, there's a Get started button, and you only pay after you approve your finished site."<br>
   <b>Sí:</b> "Entre a jobsitephone.com y escriba [Negocio] en la cajita de arriba. Para escuchar la recepcionista, llame al (562) 647-3168. Si le gusta, hay un botón para empezar, y paga solo después de aprobar su página."</p>
   <p><b>Price, if asked:</b> $299 setup and $149 a month. Website, 24/7 English/Spanish receptionist, a text for every job lead. No contract. / $299 de instalación y $149 al mes, sin contrato.</p>
   <p><b>Voicemail (once):</b> "Hi, this is ___ with JobsitePhone. We made a free preview website for [Business]. See it at jobsitephone.com, or call (562) 647-3168. Thanks!"</p>
   <p><b>No:</b> "No problem at all, thanks for your time. Have a good day." Hang up. Do Not Contact.</p></div>
 </div>
</div></div>
<script src="https://cdn.jsdelivr.net/npm/@twilio/voice-sdk@2.12.4/dist/twilio.min.js"></script>
<script>
const K=${JSON.stringify(k)};let S=null,sel=null,device=null,call=null,t0=0,timer=null;
const $=(id)=>document.getElementById(id);const esc=(s)=>String(s==null?'':s).replace(/[<>&'"]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;',"'":'&#39;','"':'&quot;'})[c]);
async function load(){const r=await fetch('/dialer/api/state?k='+K);S=await r.json();$('clock').textContent=S.now+' PT · '+(S.hoursOpen?'Calling hours OPEN':'Calling hours CLOSED');renderList();if(sel)renderDetail();}
function pill(p){if(p.result){const x=p.result.result;const c=/DO NOT/.test(x)?'r':/Interested|Yes to/.test(x)?'g':'o';return '<span class="pill '+c+'">'+esc(x)+'</span>';}return p.calls?'<span class="pill o">Called, no result</span>':'<span class="pill">Not called</span>';}
function renderList(){$('list').innerHTML=S.prospects.map(p=>'<div class="item'+(sel===p.id?' sel':'')+'" onclick="pick(\\''+p.id+'\\')"><b>'+esc(p.name)+'</b><span class="muted">'+esc(p.trade)+' · '+esc(p.city)+'</span><br>'+pill(p)+'</div>').join('')||'<p class="muted" style="padding:14px">No businesses on the list yet.</p>';}
function pick(id){if(call)return;sel=id;renderList();renderDetail();}
function renderDetail(){const p=S.prospects.find(x=>x.id===sel);if(!p)return;const r=p.result||{};
$('detail').innerHTML='<p class="big">'+esc(p.name)+'</p><p class="muted">'+esc(p.trade)+' · '+esc(p.city)+' · '+esc(p.phone)+(p.spanish?' · Try Spanish: '+esc(p.spanish):'')+'</p>'+(p.note?'<p><b>Note:</b> '+esc(p.note)+'</p>':'')+
(p.preview?'<p>Their preview: <a href="'+esc(p.preview)+'" target="_blank" rel="noopener">'+esc(p.preview)+'</a></p>':'')+
'<div class="row" style="margin-bottom:8px"><label style="margin:0;font-weight:700">Talk using:</label><select id="mode" style="width:auto" onchange="setMode(this.value)"><option value="phone"'+(MODE==='phone'?' selected':'')+(S.phoneMode?'':' disabled')+'>My phone'+(S.phoneMode?' (…'+esc(S.callerPhoneEnd)+')':' (not set up)')+'</option><option value="web"'+(MODE==='web'?' selected':'')+'>This computer (headset)</option></select></div>'+
'<div class="muted" style="margin:-2px 0 8px">'+(S.pendingPhone?'Your phone number is waiting for approval.':'Calls ring your phone ending …'+esc(S.callerPhoneEnd||'(none yet)')+'. ')+'<a href="#" onclick="askPhone();return false">Use a different phone</a></div>'+
'<div class="row"><button class="g" id="callBtn" '+(p.blocked?'disabled':'')+' onclick="dial()">📞 Call</button><button class="r" id="hangBtn" disabled onclick="hang()">Hang up</button><button id="muteBtn" disabled onclick="mute()">Mute</button></div>'+
'<div class="status" id="st">'+(p.blocked?'⛔ '+esc(p.blocked):'Ready.')+'</div>'+
'<div class="meters" id="meters" style="display:none"><div>You (your mic)<span><i id="mIn"></i></span></div><div>Them (the phone)<span><i id="mOut"></i></span></div></div>'+
'<h2 style="margin-top:14px">Result</h2><label>Result</label><select id="res"><option value="">Choose…</option>'+S.results.map(x=>'<option'+(r.result===x?' selected':'')+'>'+esc(x)+'</option>').join('')+'</select>'+
'<div class="row" style="margin-top:4px"><div style="flex:1;min-width:140px"><label>Language used</label><select id="lang"><option'+(r.lang==='English'?' selected':'')+'>English</option><option'+(r.lang==='Spanish'?' selected':'')+'>Spanish</option></select></div><div style="flex:2;min-width:180px"><label>Owner name</label><input id="owner" value="'+esc(r.owner)+'"></div></div>'+
'<label>Email (if they gave it)</label><input id="email" type="email" value="'+esc(r.email)+'"><label>Best time / comments</label><textarea id="comments" rows="3">'+esc(r.comments)+'</textarea>'+
'<div class="row" style="margin-top:10px"><button class="o" onclick="saveRes()">Save result</button><span class="muted" id="saved">'+(r.at?'Saved '+esc(r.at):'')+'</span></div>';}
async function getDevice(){if(device)return device;const r=await fetch('/dialer/api/token?k='+K);const d=await r.json();if(!d.token)throw new Error(d.error||'No token');
device=new Twilio.Device(d.token,{codecPreferences:['opus','pcmu'],logLevel:'error'});device.on('tokenWillExpire',async()=>{const x=await (await fetch('/dialer/api/token?k='+K)).json();if(x.token)device.updateToken(x.token);});return device;}
function setBtns(on){$('callBtn').disabled=on;$('hangBtn').disabled=!on;$('muteBtn').disabled=!on;}
let MODE='web';try{MODE=localStorage.getItem('jpMode')||'';}catch(e){}
function setMode(m){MODE=m;try{localStorage.setItem('jpMode',m);}catch(e){}}
let bridge=null,poll=null;
async function dialPhone(){const st=$('st');st.textContent='Calling your phone… answer it.';setBtns(true);$('muteBtn').disabled=true;
const r=await fetch('/dialer/api/bridge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({k:K,id:sel})});const d=await r.json();
if(!r.ok){st.textContent='Could not call: '+(d.error||r.status);setBtns(false);return;}
bridge=d.c;call={bridge:true};
poll=setInterval(async()=>{const x=await (await fetch('/dialer/api/call?k='+K+'&c='+bridge)).json().catch(()=>null);if(!x)return;
 if(x.status==='calling you')st.textContent='Calling your phone… answer it.';
 else if(x.status==='dialing business')st.textContent='Ringing the business…';
 else if(x.status==='connected'){const s=Math.round((x.now-x.bizAt)/1000);st.textContent='On the call · '+Math.floor(s/60)+':'+String(s%60).padStart(2,'0');}
 if(x.ended){clearInterval(poll);poll=null;bridge=null;call=null;setBtns(false);$('callBtn').disabled=true;st.textContent=(x.status==='ended'?'Call ended.':'Call ended ('+x.status+').')+' Choose the result below and press Save result.';load();}},2000);}
async function askPhone(){const v=prompt('Your phone number with country code (example: +34 612 345 678). The owner approves it before calls use it.');if(!v)return;
const r=await fetch('/dialer/api/my-phone',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({k:K,phone:v})});const d=await r.json();alert(r.ok?'Sent. It works once the owner approves it.':(d.error||'Could not save.'));load();}
async function dial(){if(MODE!=='web'&&S.phoneMode)return dialPhone();const st=$('st');try{st.textContent='Connecting…';const d=await getDevice();call=await d.connect({params:{prospectId:sel,k:K}});setBtns(true);
window.__lv={in:0,out:0};$('meters').style.display='grid';
call.on('volume',(i,o)=>{window.__lv.in=Math.max(window.__lv.in,i);window.__lv.out=Math.max(window.__lv.out,o);$('mIn').style.width=Math.min(100,i*300)+'%';$('mOut').style.width=Math.min(100,o*300)+'%';});
call.on('warning',(n)=>{if(/audio|packet|rtt|jitter|mos/i.test(n))st.textContent='⚠ Weak connection ('+n+'). If they cannot hear you, hang up and check your internet.';});
call.on('accept',()=>{t0=Date.now();timer=setInterval(()=>{const s=Math.round((Date.now()-t0)/1000);st.textContent='On the call · '+Math.floor(s/60)+':'+String(s%60).padStart(2,'0');},1000);st.textContent='Ringing / connected…';});
const end=()=>{clearInterval(timer);$('meters').style.display='none';call=null;setBtns(false);$('callBtn').disabled=true;st.textContent='Call ended. Choose the result below and press Save result.';load();};
call.on('disconnect',end);call.on('cancel',end);call.on('reject',end);call.on('error',e=>{st.textContent='Error: '+(e.message||e);});}catch(e){st.textContent='Could not call: '+e.message;call=null;}}
function hang(){if(bridge){fetch('/dialer/api/bridge/hangup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({k:K,c:bridge})});$('st').textContent='Hanging up…';return;}if(call&&call.disconnect)call.disconnect();}
function mute(){if(!call||!call.mute)return;const m=!call.isMuted();call.mute(m);$('muteBtn').textContent=m?'Unmute':'Mute';}
async function saveRes(){const b={k:K,id:sel,result:$('res').value,lang:$('lang').value,owner:$('owner').value,email:$('email').value,comments:$('comments').value};
if(!b.result){alert('Choose a result first.');return;}const r=await fetch('/dialer/api/result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});const d=await r.json();
if(!r.ok){alert(d.error||'Could not save.');return;}S=d.state;renderList();renderDetail();$('saved').textContent='Saved ✓';}
load().then(()=>{if(!MODE)MODE=S.phoneMode?'phone':'web';});setInterval(()=>{if(!call)load();},60000);
</script></body></html>`;
}

function adminPage(req) {
  const key = req.query.key;
  const link = `${baseUrl(req)}/dialer?k=${state.callerKey}`;
  const ps = publicState().prospects;
  const done = ps.filter(p => p.result).length;
  const interested = ps.filter(p => p.result && /Interested|Yes to/.test(p.result.result)).length;
  const dnc = ps.filter(p => p.result && /DO NOT/.test(p.result.result)).length;
  const talk = state.calls.reduce((a, c) => a + (c.seconds || 0), 0);
  const rows = ps.map(p => {
    const r = p.result || {};
    const rm = (p.test || !p.calls) ? `<form method="post" action="/dialer/admin/remove" style="display:inline"><input type="hidden" name="key" value="${esc(key)}"><input type="hidden" name="id" value="${p.id}"><button style="padding:4px 8px;font-size:12px">Remove</button></form>` : '';
    return `<tr><td><b>${esc(p.name)}</b><br><span class="muted">${esc(p.trade)} · ${esc(p.city)} · ${esc(p.phone)}</span></td><td>${p.calls}</td><td>${esc(r.result || '')}<br><span class="muted">${esc(r.at || '')}</span></td><td>${esc(r.owner || '')}${r.email ? '<br>' + esc(r.email) : ''}</td><td>${esc(r.comments || '')}</td><td>${rm}</td></tr>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>JobsitePhone dialer admin</title><style>${CSS}</style></head><body>
<header><b>Jobsite<span>Phone</span> dialer · owner view</b><span style="color:#cbd5e1">${esc(nowPT())} PT</span></header><div class="wrap">
${req.query.msg ? `<div class="card" style="background:#ecfdf3;border-color:#abefc6">${esc(req.query.msg)}</div>` : ''}
${rest ? '' : '<div class="card" style="background:#fee4e2">Twilio is not connected: add TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN on Render.</div>'}
<div class="card"><h2>Caller link</h2><p class="muted">Send this to your caller. Anyone with it can call the businesses below (one call each, weekdays 9–5 PT).</p>
<p><code>${esc(link)}</code></p><form method="post" action="/dialer/admin/new-link" onsubmit="return confirm('Make a new link? The old one stops working right away.')"><input type="hidden" name="key" value="${esc(key)}"><button>Make a new link (stop the old one)</button></form></div>
<div class="card"><h2>Progress</h2><p>${ps.length} businesses · ${done} with a result · <b>${interested} interested</b> · ${dnc} do not contact · ${state.calls.length} calls · ${Math.round(talk / 60)} min talk time</p>
<a class="btn" href="/dialer/admin/export.csv?key=${encodeURIComponent(key)}">Download results (CSV)</a></div>
<div class="card" style="overflow:auto"><h2>Businesses</h2><table><tr><th>Business</th><th>Calls</th><th>Result</th><th>Owner / email</th><th>Comments</th><th></th></tr>${rows || '<tr><td colspan="6" class="muted">No list yet.</td></tr>'}</table></div>
${state.pendingPhone ? `<div class="card" style="background:#fff7ed;border-color:#fdba74"><h2>Your caller asked to use this phone: ${esc(state.pendingPhone)}</h2><p class="muted">If you approve, "My phone" calls ring this number (replacing ${esc(state.callerPhone || 'none')}).</p><form method="post" action="/dialer/admin/approve-phone" class="row"><input type="hidden" name="key" value="${esc(key)}"><button class="o" name="approve" value="yes">Approve</button><button name="approve" value="no">Decline</button></form></div>` : ''}
<div class="card"><h2>Caller's own phone</h2><p class="muted">For "Call through my phone": the dialer rings this number first, then connects the caller to the business. It is the only number it will ever ring this way. Spain example: +34 612 345 678.</p>
<form method="post" action="/dialer/admin/caller-phone" class="row"><input type="hidden" name="key" value="${esc(key)}"><input name="phone" value="${esc(state.callerPhone)}" placeholder="+34 …" style="max-width:240px"><button>Save</button></form></div>
<div class="card"><h2>Add a test number</h2><p class="muted">A test number can be called any time, as often as you like, to try the dialer.</p>
<form method="post" action="/dialer/admin/test" class="row"><input type="hidden" name="key" value="${esc(key)}"><input name="label" placeholder="Label (e.g. Ernesto cell)" style="max-width:220px"><input name="phone" placeholder="Phone" style="max-width:180px"><button>Add</button></form></div>
<div class="card"><h2>Load the list (paste CSV)</h2><p class="muted">Columns: name, trade, city, phone, spanish, preview, note. Businesses already on the list (same phone) are updated, never duplicated.</p>
<form method="post" action="/dialer/admin/prospects"><input type="hidden" name="key" value="${esc(key)}"><textarea name="csv" rows="6"></textarea><p><button class="o">Load list</button></p></form></div>
</div></body></html>`;
}

module.exports = { router, inCallingHours, _state: () => state };
