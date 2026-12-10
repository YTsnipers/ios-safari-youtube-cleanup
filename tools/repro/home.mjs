import { webkit, devices } from 'playwright';
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
const p = await c.newPage();
await p.goto('https://m.youtube.com/', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(6000);
console.log(JSON.stringify(await p.evaluate(() => {
  const metas = [...document.querySelectorAll('meta[name="apple-itunes-app"]')].map(m => m.content);
  const banner = [...document.querySelectorAll('*')].filter(e => e.children.length < 4 && /open in the youtube app|open app/i.test(e.textContent || '') && (e.textContent||'').length < 80).slice(0,3).map(e => { const ch=[]; for (let x=e; x && x!==document.body; x=x.parentElement) ch.push(x.tagName.toLowerCase()); return ch.slice(0,5).join('<'); });
  const tags = {}; document.querySelectorAll('*').forEach(e => { const t = e.tagName.toLowerCase(); if (/ad-|-ad|promoted|sponsor|mealbar|promo/.test(t)) tags[t] = (tags[t]||0)+1; });
  const sponsored = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && /sponsored|贊助商廣告/i.test(e.textContent||'')).slice(0,3).map(e => { const ch=[]; for (let x=e; x && x!==document.body; x=x.parentElement) ch.push(x.tagName.toLowerCase()); return ch.slice(0,8).join('<'); });
  return { metas, banner, tags, sponsored };
}), null, 1));
await p.screenshot({ path: 'home.png' });
await b.close();
