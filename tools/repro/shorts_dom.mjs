import { webkit, devices } from 'playwright';
const b = await webkit.launch(); const c = await b.newContext({ ...devices['iPhone 15'], locale: 'en-US' });
const p = await c.newPage();
await p.goto('https://m.youtube.com/results?search_query=funny%20shorts', { waitUntil: 'domcontentloaded' });
await p.waitForTimeout(5000);
console.log(await p.evaluate(() => { const a = document.querySelector('a[href^="/shorts/"]'); const chain = []; for (let e = a; e && e !== document.body; e = e.parentElement) chain.push(e.tagName.toLowerCase()); return chain.join(' < '); }));
await b.close();
