"""Builds JobsitePhone preview websites for prospects.
Each page is clearly labeled a preview made by JobsitePhone (not the business's
official site), is noindex, and uses only public facts: name, trade, city,
public phone, Yelp rating/count (linked to the Yelp page, no copied reviews).
Run: python3 tools/make_previews.py
"""
from urllib.parse import quote
import html, os, re, json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO_TEL = '(562) 647-3168'

TRADES = {
    'tree': dict(
        headline='Tree trimming and removal in {city}',
        services=[('Tree trimming & pruning', 'Healthy, safe cuts that keep trees looking good and away from the house.'),
                  ('Tree removal', 'Dead, leaning or unwanted trees taken down safely, start to finish.'),
                  ('Stump grinding', 'Stumps ground down so the yard is usable again.'),
                  ('Palm tree trimming', 'Fronds and seed pods cleaned up on palms of any height.'),
                  ('Storm & emergency work', 'Fallen trees and broken limbs handled fast.'),
                  ('Clean-up & haul-away', 'Branches, wood and debris hauled away when the job is done.')],
        icon='<path d="M12 22V12m0 0c-4 0-7-3-7-7 4 0 7 3 7 7zm0 0c4 0 7-3 7-7-4 0-7 3-7 7z"/>'),
    'concrete': dict(
        headline='Concrete work in {city} and nearby',
        services=[('Driveways', 'New driveways and driveway replacement, poured and finished right.'),
                  ('Patios', 'Backyard patios and slabs for outdoor living.'),
                  ('Sidewalks & walkways', 'Walkways, steps and paths that last.'),
                  ('Stamped & decorative', 'Stamped, colored and textured finishes.'),
                  ('Removal & replacement', 'Cracked or broken concrete removed and replaced.'),
                  ('Block walls & masonry', 'Block walls, borders and masonry repairs.')],
        icon='<rect x="3" y="11" width="18" height="10" rx="1"/><path d="M3 15h18M9 11v4m6 0v6"/>'),
}

PROSPECTS = [
    dict(slug='ramirez-concrete', name='Ramirez Concrete', trade='concrete', city='Norwalk', phone='(562) 603-2564',
         rating='5.0', reviews='104', yelp='https://www.yelp.com/biz/ramirez-concrete-norwalk',
         area=['Norwalk', 'Downey', 'Bellflower', 'Cerritos', 'Santa Fe Springs', 'Whittier', 'La Mirada', 'Artesia'],
         c1='#1f2937', c2='#f97316', soft='#fff7ed'),
    dict(slug='pearloga-tree-service', name='Pearloga Tree Service', trade='tree', city='Long Beach', phone='(562) 740-9476',
         rating='5.0', reviews='199', yelp='https://www.yelp.com/biz/pearloga-tree-service-long-beach',
         area=['Long Beach', 'Lakewood', 'Signal Hill', 'Seal Beach', 'Los Alamitos', 'Bellflower', 'Paramount', 'Carson'],
         c1='#14532d', c2='#84cc16', soft='#f0fdf4'),
    dict(slug='als-tree-care', name="Al's Tree Care", trade='tree', city='Norwalk', phone='(323) 505-5569',
         rating='5.0', reviews='155', yelp='https://www.yelp.com/biz/al-s-tree-care-norwalk-3',
         area=['Norwalk', 'Downey', 'Bellflower', 'Cerritos', 'Whittier', 'Santa Fe Springs', 'Pico Rivera', 'La Mirada'],
         c1='#064e3b', c2='#34d399', soft='#ecfdf5'),
    dict(slug='octavios-tree-service', name="Octavio's Tree Service", trade='tree', city='Long Beach', phone='(562) 480-3818',
         rating='4.8', reviews='495', yelp='https://www.yelp.com/biz/octavios-tree-service-long-beach-2',
         area=['Long Beach', 'Lakewood', 'Signal Hill', 'Paramount', 'Compton', 'Carson', 'Bellflower', 'Seal Beach'],
         c1='#3f2a14', c2='#eab308', soft='#fefce8'),
    dict(slug='top-unit-tree-service', name='Top Unit Tree Service', trade='tree', city='Norwalk', phone='(562) 573-3586',
         rating='4.8', reviews='248', yelp='https://www.yelp.com/biz/top-unit-tree-service-norwalk',
         area=['Norwalk', 'Downey', 'Cerritos', 'Bellflower', 'Artesia', 'Lakewood', 'Whittier', 'La Mirada'],
         c1='#1e3a5f', c2='#22c55e', soft='#f0f9ff'),
]

def tel(p):
    return '+1' + re.sub(r'\D', '', p)

def page(p):
    t = TRADES[p['trade']]
    e = html.escape
    name, city = e(p['name']), e(p['city'])
    stars = '★' * round(float(p['rating']))
    svc = ''.join(f'<div class="card"><div class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{t["icon"]}</svg></div><h3>{e(a)}</h3><p>{e(b)}</p></div>' for a, b in t['services'])
    area = ''.join(f'<span>{e(c)}</span>' for c in p['area'])
    initials = ''.join(w[0] for w in re.sub(r"[^A-Za-z ]", '', p['name']).split()[:2]).upper()
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>{name}: website preview by JobsitePhone</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>
  :root {{ --c1:{p['c1']}; --c2:{p['c2']}; --soft:{p['soft']}; --ink:#15181d; --muted:#5f6670; --line:#e5e7eb; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; font-family:Inter,system-ui,Arial,sans-serif; color:var(--ink); line-height:1.5; }}
  .wrap {{ max-width:1100px; margin:0 auto; padding:0 20px; }}
  .preview {{ background:#111827; color:#fde68a; font-size:14px; font-weight:600; padding:10px 14px; text-align:center; line-height:1.45; }}
  .preview b {{ color:#fff; }} .preview a {{ color:#fff; }}
  header {{ position:sticky; top:0; background:#fff; border-bottom:1px solid var(--line); z-index:5; }}
  .top {{ display:flex; align-items:center; justify-content:space-between; gap:14px; height:72px; }}
  .logo {{ display:flex; align-items:center; gap:12px; font-weight:900; font-size:20px; line-height:1.1; }}
  .logo small {{ display:block; font-weight:600; font-size:12px; color:var(--muted); }}
  .mark {{ width:44px; height:44px; border-radius:12px; background:var(--c1); color:var(--c2); display:grid; place-items:center; font-weight:900; font-size:17px; flex:none; }}
  .call {{ display:inline-flex; align-items:center; gap:8px; background:var(--c1); color:#fff; font-weight:800; text-decoration:none; padding:12px 18px; border-radius:12px; white-space:nowrap; }}
  .hero {{ background:linear-gradient(120deg, var(--c1), color-mix(in srgb, var(--c1) 70%, #000)); color:#fff; padding:76px 0 84px; }}
  .hero h1 {{ font-size:52px; line-height:1.04; margin:0 0 16px; letter-spacing:-.03em; font-weight:900; max-width:780px; }}
  .hero p {{ font-size:20px; opacity:.9; max-width:620px; margin:0 0 28px; }}
  .rating {{ display:inline-flex; gap:10px; align-items:center; background:rgba(255,255,255,.1); border:1px solid rgba(255,255,255,.2); padding:8px 14px; border-radius:999px; font-weight:700; margin-bottom:22px; }}
  .rating .s {{ color:#fbbf24; letter-spacing:2px; }}
  .row {{ display:flex; gap:12px; flex-wrap:wrap; }}
  .btn {{ display:inline-flex; align-items:center; gap:8px; font-weight:800; text-decoration:none; padding:16px 24px; border-radius:12px; font-size:17px; }}
  .btn.a {{ background:var(--c2); color:#111; }} .btn.b {{ border:2px solid rgba(255,255,255,.55); color:#fff; }}
  section {{ padding:68px 0; }}
  h2 {{ font-size:36px; letter-spacing:-.025em; margin:0 0 10px; text-align:center; font-weight:900; }}
  .lead {{ text-align:center; color:var(--muted); font-size:18px; margin:0 auto 38px; max-width:640px; }}
  .svc {{ display:grid; grid-template-columns:repeat(3,1fr); gap:20px; }}
  .card {{ border:1px solid var(--line); border-radius:18px; padding:26px; background:#fff; }}
  .card .ic {{ width:50px; height:50px; border-radius:14px; background:var(--soft); display:grid; place-items:center; margin-bottom:14px; color:var(--c1); }}
  .card .ic svg {{ width:26px; height:26px; }}
  .card h3 {{ margin:0 0 6px; font-size:19px; }} .card p {{ margin:0; color:var(--muted); }}
  .soft {{ background:var(--soft); }}
  .area {{ display:flex; flex-wrap:wrap; gap:10px; justify-content:center; }}
  .area span {{ background:#fff; border:1px solid var(--line); padding:10px 18px; border-radius:999px; font-weight:700; }}
  .yelp {{ max-width:560px; margin:0 auto; text-align:center; border:1px solid var(--line); border-radius:22px; padding:34px; }}
  .yelp .big {{ font-size:56px; font-weight:900; color:var(--c1); line-height:1; }}
  .yelp .s {{ color:#f59e0b; font-size:28px; letter-spacing:3px; margin:6px 0; }}
  .yelp a {{ color:var(--c1); font-weight:700; }}
  .quote {{ background:var(--c1); color:#fff; border-radius:26px; padding:46px; display:grid; grid-template-columns:1fr 1fr; gap:40px; align-items:center; }}
  .quote h2 {{ text-align:left; color:#fff; }} .quote p {{ opacity:.85; font-size:18px; }}
  form {{ display:grid; gap:12px; }}
  input, select, textarea {{ font:inherit; padding:14px; border-radius:10px; border:0; width:100%; }}
  form button {{ background:var(--c2); color:#111; font-weight:900; border:0; padding:16px; border-radius:10px; font-size:17px; cursor:pointer; }}
  .note {{ text-align:center; font-size:13px; color:var(--muted); margin-top:14px; }}
  .pitch {{ background:#111827; color:#e5e7eb; }}
  .pitch h2 {{ color:#fff; }} .pitch .lead {{ color:#cbd5e1; }}
  .pitch .grid {{ display:grid; grid-template-columns:repeat(3,1fr); gap:18px; }}
  .pitch .box {{ background:#1f2937; border-radius:16px; padding:22px; }}
  .pitch .box b {{ color:#fff; display:block; margin-bottom:6px; }}
  .pitch .cta {{ text-align:center; margin-top:30px; }}
  .pitch .cta a {{ display:inline-block; background:#ff6b1a; color:#fff; font-weight:900; text-decoration:none; padding:16px 26px; border-radius:12px; font-size:18px; }}
  footer {{ background:#0b0f14; color:#9ca3af; padding:28px 0; font-size:14px; text-align:center; }}
  .float {{ position:fixed; right:18px; bottom:18px; background:var(--c1); color:#fff; border-radius:999px; padding:14px 20px; font-weight:800; text-decoration:none; box-shadow:0 10px 30px rgba(0,0,0,.25); display:none; }}
  @media (max-width:820px) {{ .svc, .quote, .pitch .grid {{ grid-template-columns:1fr; }} .hero h1 {{ font-size:36px; }} h2 {{ font-size:28px; }} .quote {{ padding:28px 20px; }} .top .call span {{ display:none; }} .float {{ display:block; }} }}
</style>
</head>
<body>
<div class="preview"><b>Website preview</b> made by JobsitePhone for {name}. This is not the official website of {name}, and it isn't live. Like it? <a href="https://jobsitephone.com/start/?b={quote(p['name'])}">Make it yours</a>, call <a href="tel:+15626473168">{DEMO_TEL}</a> or see <a href="https://jobsitephone.com">jobsitephone.com</a>.</div>

<header><div class="wrap top">
  <div class="logo"><div class="mark">{e(initials)}</div><div>{name}<small>{city}, California</small></div></div>
  <a class="call" href="tel:{tel(p['phone'])}"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg><span>{e(p['phone'])}</span></a>
</div></header>

<section class="hero"><div class="wrap">
  <div class="rating"><span class="s">{stars}</span> {e(p['rating'])} stars · {e(p['reviews'])} reviews on Yelp</div>
  <h1>{e(t['headline'].format(city=p['city']))}</h1>
  <p>{name} serves homes and businesses in {city} and nearby cities. Call or send a request for an estimate.</p>
  <div class="row"><a class="btn a" href="tel:{tel(p['phone'])}">Call {e(p['phone'])}</a><a class="btn b" href="#quote">Request an estimate</a></div>
</div></section>

<section><div class="wrap">
  <h2>Services</h2>
  <p class="lead">Sample service list for this preview. On the real site we use your exact services, photos and details.</p>
  <div class="svc">{svc}</div>
</div></section>

<section class="soft"><div class="wrap">
  <h2>Where we work</h2>
  <p class="lead">Serving {city} and nearby cities.</p>
  <div class="area">{area}</div>
</div></section>

<section><div class="wrap">
  <div class="yelp">
    <div class="big">{e(p['rating'])}</div>
    <div class="s">{stars}</div>
    <div><b>{e(p['reviews'])} reviews on Yelp</b></div>
    <p><a href="{e(p['yelp'])}" target="_blank" rel="noopener">Read the reviews on Yelp →</a></p>
  </div>
  <p class="note">On the real site, your best reviews from Google and Yelp appear here, with links to leave a new one.</p>
</div></section>

<section style="padding-top:0" id="quote"><div class="wrap"><div class="quote">
  <div><h2>Get an estimate</h2><p>Tell us what you need and we'll get back to you fast. Or call any time: someone always answers.</p></div>
  <form onsubmit="event.preventDefault(); this.innerHTML='<p style=&quot;font-weight:800;font-size:20px&quot;>Preview only: on the live site, {name} gets a text with this request right away.</p>';">
    <input placeholder="Your name" required>
    <input placeholder="Phone number" type="tel" required>
    <textarea rows="3" placeholder="Address or city, and what you need"></textarea>
    <button>Request my estimate</button>
  </form>
</div></div></section>

<section class="pitch"><div class="wrap">
  <h2>What {name} would get with JobsitePhone</h2>
  <p class="lead">This page, live at your own web address, plus a receptionist that answers your phone while you're on the job.</p>
  <div class="grid">
    <div class="box"><b>Your own website</b>Like this one, with your photos, services and reviews. Ready in days.</div>
    <div class="box"><b>24/7 receptionist, English &amp; Spanish</b>Answers the calls you can't, takes the job details and texts them to you.</div>
    <div class="box"><b>Missed-call text back</b>Callers who hang up get a friendly text, so they don't call the next company.</div>
  </div>
  <div class="cta"><a href="https://jobsitephone.com/start/?b={quote(p['name'])}">Make this website yours →</a> <a href="tel:+15626473168" style="background:#1d2128;margin-left:8px">Hear the receptionist: {DEMO_TEL}</a></div>
</div></section>

<footer>Website preview made by JobsitePhone for {name} · Not affiliated with or endorsed by {name} · <a href="https://jobsitephone.com" style="color:#cbd5e1">jobsitephone.com</a></footer>
<a class="float" href="tel:{tel(p['phone'])}">📞 Call now</a>
</body>
</html>
'''

def main():
    for p in PROSPECTS:
        d = os.path.join(ROOT, 'preview', p['slug'])
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, 'index.html'), 'w') as f:
            f.write(page(p))
        print('wrote', p['slug'])
    with open(os.path.join(ROOT, 'robots.txt'), 'w') as f:
        f.write('User-agent: *\nDisallow: /preview/\nDisallow: /server/\n')

if __name__ == '__main__':
    main()
