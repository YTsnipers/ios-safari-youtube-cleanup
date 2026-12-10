import { webkit, devices } from 'playwright';
import fs from 'fs';
const variant = process.argv[2];            // none | v20 | v21
const q = process.argv[3] || 'funny shorts';
const browser = await webkit.launch();
const ctx = await browser.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
if (variant !== 'none') await ctx.addInitScript(fs.readFileSync(`${variant}.js`, 'utf8'));
const page = await ctx.newPage();
let searchReq = 0, navs = 0;
page.on('request', r => { if (r.url().includes('/youtubei/v1/search')) searchReq++; });
page.on('framenavigated', f => { if (f === page.mainFrame()) navs++; });
await page.goto('https://m.youtube.com/results?search_query=' + encodeURIComponent(q), { waitUntil: 'domcontentloaded' });
const snap = async () => page.evaluate(() => ({
  url: location.pathname,
  sections: document.querySelectorAll('ytm-item-section-renderer').length,
  sectionsHidden: [...document.querySelectorAll('ytm-item-section-renderer')].filter(e => e.style.display === 'none').length,
  videos: document.querySelectorAll('ytm-video-with-context-renderer,ytm-compact-video-renderer').length,
  shortsLinks: document.querySelectorAll('a[href^="/shorts/"]').length,
  spinner: !!document.querySelector('ytm-continuation-item-renderer,tp-yt-paper-spinner,.spinner'),
  h: document.documentElement.scrollHeight,
}));
const rows = [];
for (let i = 0; i < 6; i++) { await page.waitForTimeout(3000); rows.push({ t: (i+1)*3, searchReq, navs, ...(await snap().catch(e => ({err: String(e).slice(0,80)}))) }); }
console.log(`variant=${variant} q="${q}"`); console.table(rows);
await page.screenshot({ path: `shot_${variant}.png` });
await browser.close();
