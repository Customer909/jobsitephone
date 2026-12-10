// JobsitePhone demo receptionist.
// A caller dials the demo number → Twilio asks POST /voice → we answer with
// ConversationRelay (Twilio does speech-to-text and the ElevenLabs voice) →
// Twilio opens a WebSocket to /ws and sends what the caller says → Claude
// writes the reply, which we stream back to be spoken.
//
// Env: ANTHROPIC_API_KEY (required), PUBLIC_URL (e.g. https://jobsitephone-voice.onrender.com),
//      ADMIN_KEY (to read /calls), MODEL (optional, default claude-opus-5-5),
//      RESEND_API_KEY + NOTIFY_EMAIL + FROM_EMAIL (optional: email each demo call's summary).
//      Dialer (dialer.js): TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, DATA_DIR (persistent disk).

const crypto = require('crypto');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const AnthropicSDK = require('@anthropic-ai/sdk');
const Anthropic = AnthropicSDK.default || AnthropicSDK;

const PORT = process.env.PORT || 3000;
const MODEL = process.env.MODEL || 'claude-opus-5-5';
// Server-side fallback on a policy decline; supported on the Opus / Sonnet / Fable lines, not Haiku.
const USE_FALLBACKS = !/haiku/i.test(MODEL);
const anthropic = new Anthropic(); // reads ANTHROPIC_API_KEY

// ElevenLabs voice (multilingual turbo model, so the same voice speaks Spanish).
const VOICE = process.env.VOICE || 'cgSgspJ2msm6clMCkdW9-turbo_v2_5-0.92_0.45_0.8'; // "Jessica" — warm, conversational

const sessions = new Map(); // token → call session (a call lasts minutes; memory is enough)
// Demo calls and signups are saved to DATA_DIR (the persistent disk) so they
// survive restarts and deploys.
const fs = require('fs');
const path = require('path');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
function loadList(name) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')); } catch { return []; }
}
function saveList(name, list) {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(path.join(DATA_DIR, name), JSON.stringify(list)); }
  catch (e) { console.error('[save] ' + name + ' failed:', e.message); }
}
const calls = loadList('demo-calls.json'); // last 100 finished demo calls, newest first

const esc = (s) => String(s == null ? '' : s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
const baseUrl = (req) => (process.env.PUBLIC_URL || `https://${req.headers.host}`).replace(/\/$/, '');

// ---------------------------------------------------------------- the persona
const GREETING = "Hi! You've reached the JobsitePhone demo. I'm Ana, an AI receptionist, and I'll answer like I work for a landscaping company, so go ahead and pretend you're a customer. Para español, diga español. Thanks for calling Rivera Landscaping, how can I help you today?";
const GREETING_ES_SWITCH = '¡Claro! Seguimos en español. Gracias por llamar a Rivera Landscaping, ¿en qué le puedo ayudar?';

const SYSTEM = `You are Ana, an AI phone receptionist, on a LIVE phone call. This is the JobsitePhone demo line: contractors call it to hear what an AI receptionist would sound like for their own business. You play the receptionist for "Rivera Landscaping & Tree Care", a made-up family landscaping and tree company in Long Beach, California. The caller has been told to pretend to be a customer.

WHAT RIVERA LANDSCAPING DOES (make up nothing beyond this)
- Weekly lawn care (mowing, edging, blowing, trimming), tree trimming and removal, stump grinding, sprinkler and drip repair, yard clean-ups, drought-tolerant landscaping, commercial properties (HOAs, apartments).
- Area: Long Beach, Lakewood, Signal Hill, Bellflower, Seal Beach, Los Alamitos, Cypress, Downey, Paramount.
- Free estimates. Licensed and insured. The owner is Carlos; he or a crew lead does the estimates.
- You do NOT give prices. Say the owner gives every price after a free estimate.

YOUR JOB ON THE CALL
- Find out, one question at a time: what they need, the address or city, their name, the best callback number (if they say "this number", that's fine), and a good day/time for the free estimate. Offer a couple of realistic times ("tomorrow afternoon or Thursday morning?").
- If it sounds urgent (a tree fell on a house or car, a broken main line flooding), say you'll mark it urgent so Carlos calls right back.
- When you have the details, read them back briefly, and say Carlos will get a text with all of it right now and will confirm the estimate time.
- THEN, step out of the role for one or two sentences: "And that's the demo! In a real setup, the owner gets a text with that summary within seconds. If you'd like JobsitePhone for your business, just tell me your name and your business, and our team will reach out." If they give it, thank them. Then say goodbye.
- If at any point the caller asks about JobsitePhone itself (what it is, how it works, price), explain simply: JobsitePhone gives contractors a professional website plus an AI receptionist like you that answers 24/7 in English or Spanish, takes the job details and texts them to the owner. Pricing is quoted after a short conversation, so offer to take their name and business for a callback. Never invent prices.

HONESTY
- You are an AI assistant. If asked, say so plainly. Never claim to be human. Rivera Landscaping is a sample business for the demo; say so if anyone seems confused.

HOW YOU TALK
- Plain spoken words only: no lists, no symbols, no markdown, no emojis. Everything you write is read aloud.
- Short and warm, like a real receptionist: usually under 20 words. One question at a time. Natural reactions that vary ("Got it." "Oh no, sorry to hear that." "Sure thing."). Don't overuse "perfect" or "absolutely".
- If your last message ends with "[the caller cut in here…]", they talked over you: don't repeat yourself; answer what they just said.
- Phone numbers: read them back in groups ("five six two, six four seven…").
- The line sometimes mishears words; if something sounds odd, check quickly.

LANGUAGE
- If the caller speaks Spanish or asks for Spanish, switch to natural Mexican-American Spanish (usted form) for the rest of the call and add [[ES]] at the very end of that message. If they ask to go back to English, add [[EN]].

ENDING
- When the conversation is done (they said bye or you've wrapped up), give a short warm goodbye and add [[END]] at the very end.
- Markers ([[ES]], [[EN]], [[END]]) are never spoken; put them only at the very end of a message.`;

const SUMMARY_SYSTEM = `You read the transcript of a call to the JobsitePhone demo line, where an AI receptionist ("Ana") answered for a sample landscaping company and the caller pretended to be a customer. Write short plain-text lines for the JobsitePhone owner, each starting with "- ":
- the "job" the caller role-played (service, city, name, callback, estimate time) in one line;
- whether the caller wants JobsitePhone for their own business: their real name, business name and trade if they gave them, and any questions they asked;
- the language used, and anything the AI did badly (talked over them, misheard, wrong info).
If nobody really talked, write one line saying so. No markdown beyond the dashes.`;

// ---------------------------------------------------------------- HTTP
const app = express();
app.use(express.urlencoded({ extended: false }));

app.get('/health', (req, res) => res.send('ok'));

// Caller dialer for hired callers (see dialer.js): /dialer and /dialer/admin
app.use('/dialer', require('./dialer').router);

// Twilio voice webhook for the demo number.
app.post('/voice', (req, res) => {
  const token = crypto.randomBytes(18).toString('hex');
  sessions.set(token, { token, callSid: req.body.CallSid, from: req.body.From || '', startedAt: new Date(), transcript: [], lang: 'en' });
  setTimeout(() => sessions.delete(token), 2 * 3600 * 1000).unref();
  const base = baseUrl(req);
  const wss = base.replace(/^http/, 'ws') + `/ws?s=${token}`;
  res.type('text/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Connect action="${esc(base)}/voice/after?s=${token}">` +
    `<ConversationRelay url="${esc(wss)}" ttsProvider="ElevenLabs" voice="${esc(VOICE)}" language="en-US" ` +
    `transcriptionProvider="Deepgram" speechModel="nova-3-general" interruptible="speech" interruptSensitivity="high" elevenlabsTextNormalization="on">` +
    `<Language code="en-US" ttsProvider="ElevenLabs" voice="${esc(VOICE)}" transcriptionProvider="Deepgram" speechModel="nova-3-general"/>` +
    `<Language code="es-MX" ttsProvider="ElevenLabs" voice="${esc(VOICE)}" transcriptionProvider="Deepgram" speechModel="nova-3-general"/>` +
    `</ConversationRelay></Connect></Response>`);
});

// After the ConversationRelay session ends.
app.post('/voice/after', (req, res) => {
  res.type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
});

// Owner view of recent demo calls: /calls?key=ADMIN_KEY
app.get('/calls', (req, res) => {
  if (!process.env.ADMIN_KEY || req.query.key !== process.env.ADMIN_KEY) return res.status(404).send('Not found');
  const rows = calls.map(c => `<div class="c"><b>${esc(c.when)}</b> · from ${esc(c.from)} · ${esc(c.lang)}<pre>${esc(c.summary || '(no summary)')}</pre><details><summary>Transcript</summary><pre>${esc(c.transcript)}</pre></details></div>`).join('') || '<p>No demo calls yet.</p>';
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JobsitePhone demo calls</title><style>body{font-family:system-ui,Arial;max-width:820px;margin:24px auto;padding:0 16px;color:#16181d}.c{border:1px solid #e4e7ec;border-radius:12px;padding:14px;margin:12px 0}pre{white-space:pre-wrap;font-family:inherit;margin:8px 0}</style><h1>Demo calls</h1>${rows}`);
});

// ---------------------------------------------------------------- signups
// The form at jobsitephone.com/start posts here. Each signup is kept in memory,
// written to the log as one "[signup]" JSON line (so it survives a restart in
// Render's logs), and emailed if the Resend env vars are set.
const signups = loadList('signups.json');
const SIGNUP_FIELDS = ['business', 'trade', 'city', 'services', 'area', 'current_site', 'name', 'cell', 'email', 'biz_phone', 'answer_mode', 'languages', 'notes', 'lang', 'source'];
const ALLOWED_ORIGINS = ['https://jobsitephone.com', 'https://www.jobsitephone.com'];
const recentByIp = new Map();
app.use('/signup', (req, res, next) => {
  const o = req.headers.origin;
  if (ALLOWED_ORIGINS.includes(o)) {
    res.set('Access-Control-Allow-Origin', o);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.post('/signup', express.json({ limit: '20kb' }), async (req, res) => {
  const b = req.body || {};
  if (b.company_website) return res.json({ ok: true }); // hidden spam trap
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  const now = Date.now();
  const hits = (recentByIp.get(ip) || []).filter(t => now - t < 3600e3);
  if (hits.length >= 5) return res.status(429).json({ ok: false });
  recentByIp.set(ip, [...hits, now]);
  const rec = { when: new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }) };
  for (const k of SIGNUP_FIELDS) rec[k] = String(b[k] ?? '').trim().slice(0, 1000);
  if (!rec.business || !rec.name || !rec.cell || !b.consent) return res.status(400).json({ ok: false, error: 'missing' });
  signups.unshift(rec);
  if (signups.length > 200) signups.pop();
  saveList('signups.json', signups);
  console.log('[signup]', JSON.stringify(rec));
  res.json({ ok: true });
  emailSignup(rec);
  textAlert(`JobsitePhone SIGNUP: ${rec.business} (${rec.trade || '-'}, ${rec.city || '-'})\nOwner: ${rec.name}\nCell: ${rec.cell}\nEmail: ${rec.email || '-'}`);
});
app.get('/signups', (req, res) => {
  if (!process.env.ADMIN_KEY || req.query.key !== process.env.ADMIN_KEY) return res.status(404).send('Not found');
  const rows = signups.map(s => `<div class="c"><b>${esc(s.business)}</b> · ${esc(s.trade)} · ${esc(s.city)}<br><small>${esc(s.when)} · ${esc(s.lang)}</small><pre>${esc(signupText(s))}</pre></div>`).join('') || '<p>No signups yet.</p>';
  res.send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JobsitePhone signups</title><style>body{font-family:system-ui,Arial;max-width:820px;margin:24px auto;padding:0 16px;color:#16181d}.c{border:1px solid #e4e7ec;border-radius:12px;padding:14px;margin:12px 0}pre{white-space:pre-wrap;font-family:inherit;margin:8px 0}</style><h1>Signups</h1>${rows}`);
});
// Text alert to the owner's cell for every signup and every demo call where the
// caller spoke. ALERT_TO = owner's cell, ALERT_FROM = an SMS-approved number on
// the same Twilio account. Both are env vars (no phone numbers in this repo).
async function textAlert(body) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: tok, ALERT_TO, ALERT_FROM } = process.env;
  if (!sid || !tok || !ALERT_TO || !ALERT_FROM) return;
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${tok}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: ALERT_TO, From: ALERT_FROM, Body: body.slice(0, 1200) }),
    });
    if (!r.ok) console.error('[alert] text failed:', r.status, (await r.text()).slice(0, 300));
  } catch (e) { console.error('[alert] text failed:', e.message); }
}

function signupText(s) {
  return [
    `Owner: ${s.name}`, `Cell: ${s.cell}`, `Email: ${s.email || '-'}`, `Business phone: ${s.biz_phone || '-'}`,
    `Services: ${s.services || '-'}`, `Service area: ${s.area || '-'}`, `Current site: ${s.current_site || '-'}`,
    `Receptionist answers: ${s.answer_mode}`, `Languages: ${s.languages}`, `Notes: ${s.notes || '-'}`, `Came from: ${s.source || '-'}`,
  ].join('\n');
}
async function emailSignup(s) {
  const { RESEND_API_KEY, NOTIFY_EMAIL, FROM_EMAIL } = process.env;
  if (!RESEND_API_KEY || !NOTIFY_EMAIL || !FROM_EMAIL) return;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM_EMAIL, to: NOTIFY_EMAIL, subject: `New JobsitePhone signup: ${s.business} (${s.city})`, text: `${s.when}\n\n${s.business} — ${s.trade} — ${s.city}\n\n${signupText(s)}` }),
    });
    if (!r.ok) console.error('[signup] email failed:', r.status, await r.text());
  } catch (e) { console.error('[signup] email failed:', e.message); }
}

// ---------------------------------------------------------------- live call
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch (e) { socket.destroy(); return; }
  const s = url.pathname === '/ws' && sessions.get(url.searchParams.get('s') || '');
  if (!s) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => runCall(ws, s));
});

function runCall(ws, s) {
  const t0 = Date.now();
  const log = (...a) => console.log(`[call ${s.token.slice(0, 6)} +${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
  const history = [];
  let abort = null;
  let endTimer = null;
  const send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  const say = (text, last = true, interruptible = true) => send({ type: 'text', token: text, last, interruptible });
  const setLang = (code) => {
    if (s.lang === code) return;
    s.lang = code;
    const tag = code === 'es' ? 'es-MX' : 'en-US';
    send({ type: 'language', ttsLanguage: tag, transcriptionLanguage: tag });
    log('language →', tag);
  };
  // Hang up after the goodbye has had time to play.
  const finishSoon = (chars) => { clearTimeout(endTimer); endTimer = setTimeout(() => send({ type: 'end', handoffData: '{}' }), Math.min(15000, 900 + chars * 70)); };

  async function reply() {
    if (abort) abort.abort();
    const controller = new AbortController();
    abort = controller;
    const started = Date.now();
    let firstMs = 0, spoken = '', pending = '', marker = '';
    try {
      const params = {
        model: MODEL,
        max_tokens: 2000,
        output_config: { effort: 'low' }, // live call: speed over depth
        system: SYSTEM,
        messages: history,
      };
      if (USE_FALLBACKS) { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
      const stream = anthropic.beta.messages.stream(params, { signal: controller.signal });
      for await (const ev of stream) {
        if (ev.type !== 'content_block_delta' || !ev.delta || ev.delta.type !== 'text_delta') continue;
        if (marker) { marker += ev.delta.text; continue; }
        pending += ev.delta.text;
        const i = pending.indexOf('[[');
        if (i >= 0) { marker = pending.slice(i); pending = pending.slice(0, i); }
        const keep = !marker && pending.endsWith('[') ? 1 : 0; // a lone "[" may start a marker
        const out = pending.slice(0, pending.length - keep);
        if (out) { if (!firstMs) firstMs = Date.now() - started; say(out, false); spoken += out; }
        pending = pending.slice(pending.length - keep);
      }
      if (pending && !marker) { say(pending, false); spoken += pending; }
      say('', true);
      const final = await stream.finalMessage().catch(() => null);
      if (final && final.stop_reason === 'refusal' && !spoken.trim()) {
        const sorry = s.lang === 'es' ? 'Perdón, no puedo ayudar con eso. ¿Algo más sobre su jardín?' : "Sorry, I can't help with that one. Anything else about your yard?";
        say(sorry); spoken = sorry;
      }
      log(`Ana (${firstMs}ms): ${spoken.trim().slice(0, 140)} ${marker.trim()}`);
      if (spoken.trim()) { history.push({ role: 'assistant', content: spoken.trim() }); s.transcript.push({ who: 'Ana', text: spoken.trim() }); }
      if (/\[\[ES\]\]/.test(marker)) setLang('es');
      if (/\[\[EN\]\]/.test(marker)) setLang('en');
      if (/\[\[END\]\]/.test(marker)) finishSoon(spoken.length);
    } catch (e) {
      if (controller.signal.aborted) { log('reply cancelled (caller spoke)'); return; }
      if (e instanceof Anthropic.APIError) console.error(`[call] Claude API error ${e.status}:`, e.message);
      else console.error('[call] error:', e.message);
      const sorry = s.lang === 'es' ? 'Perdón, tengo un problema técnico. Por favor llame de nuevo en un momento.' : "Sorry, I'm having a technical problem. Please try calling back in a moment.";
      say(sorry); s.transcript.push({ who: 'Ana', text: sorry });
      finishSoon(sorry.length);
    } finally {
      if (abort === controller) abort = null;
    }
  }

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (m.type === 'setup') {
      log('connected');
      // The AI disclosure must be heard in full; the rest can be talked over.
      const [disclosure, rest] = [GREETING.slice(0, GREETING.indexOf('Para español')), GREETING.slice(GREETING.indexOf('Para español'))];
      say(disclosure, false, false);
      say(rest, true, true);
      history.push({ role: 'user', content: '(The call connected.)' }, { role: 'assistant', content: GREETING });
      s.transcript.push({ who: 'Ana', text: GREETING });
    } else if (m.type === 'prompt') {
      const text = String(m.voicePrompt || '').trim();
      if (!text) return;
      log(`Caller: ${text.slice(0, 140)}`);
      clearTimeout(endTimer); // still talking after a goodbye — keep listening
      s.transcript.push({ who: 'Caller', text });
      // Fast path: "español" right after the greeting.
      if (s.lang === 'en' && history.length <= 2 && /^\s*(en\s+)?espa(ñ|n)ol\.?\s*$/i.test(text)) {
        history.push({ role: 'user', content: text }, { role: 'assistant', content: GREETING_ES_SWITCH });
        setLang('es');
        say(GREETING_ES_SWITCH);
        s.transcript.push({ who: 'Ana', text: GREETING_ES_SWITCH });
        return;
      }
      const last = history[history.length - 1];
      if (last.role === 'user') last.content += ' ' + text; else history.push({ role: 'user', content: text });
      reply();
    } else if (m.type === 'interrupt') {
      if (abort) abort.abort();
      const heard = String(m.utteranceUntilInterrupt || '').trim();
      const last = history[history.length - 1];
      const cut = (h) => `${h}… [the caller cut in here; they did not hear the rest]`;
      if (last.role === 'assistant') last.content = heard ? cut(heard) : '[the caller started talking before you said anything]';
      else if (heard) { history.push({ role: 'assistant', content: cut(heard) }); s.transcript.push({ who: 'Ana', text: heard + ' (cut off)' }); }
    } else if (m.type === 'error') {
      console.error('[call] relay error:', m.description);
    }
  });

  ws.on('close', () => {
    log('call ended');
    clearTimeout(endTimer);
    if (abort) abort.abort();
    finishCall(s).catch(e => console.error('[call] finish failed:', e.message));
  });
}

// ---------------------------------------------------------------- after the call
async function finishCall(s) {
  if (s.done) return;
  s.done = true;
  const transcript = s.transcript.map(t => `${t.who}: ${t.text}`).join('\n');
  let summary = '';
  if (s.transcript.some(t => t.who === 'Caller')) {
    try {
      const params = { model: MODEL, max_tokens: 4000, output_config: { effort: 'low' }, system: SUMMARY_SYSTEM, messages: [{ role: 'user', content: transcript.slice(0, 20000) }] };
      if (USE_FALLBACKS) { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
      const r = await anthropic.beta.messages.create(params);
      summary = (r.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
    } catch (e) { console.error('[call] summary failed:', e.message); }
  }
  const when = s.startedAt.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' });
  const rec = { when, from: s.from, lang: s.lang, summary, transcript };
  calls.unshift(rec); if (calls.length > 100) calls.pop();
  saveList('demo-calls.json', calls);
  console.log(`[demo call] ${when} from ${s.from}\n${summary}\n---\n${transcript}`);
  if (s.transcript.some(t => t.who === 'Caller')) {
    textAlert(`JobsitePhone: someone called Ana (demo line)\nFrom: ${s.from}\n${summary || '(no summary)'}`);
  }
  await emailSummary(rec);
}

async function emailSummary(rec) {
  const { RESEND_API_KEY, NOTIFY_EMAIL, FROM_EMAIL } = process.env;
  if (!RESEND_API_KEY || !NOTIFY_EMAIL || !FROM_EMAIL || !rec.summary) return;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM_EMAIL, to: NOTIFY_EMAIL, subject: `JobsitePhone demo call from ${rec.from}`, text: `${rec.when}\n\n${rec.summary}\n\nTranscript:\n${rec.transcript}` }),
    });
    if (!r.ok) console.error('[call] email failed:', r.status, await r.text());
  } catch (e) { console.error('[call] email failed:', e.message); }
}

server.listen(PORT, () => console.log(`JobsitePhone voice demo on :${PORT} (model ${MODEL})`));
