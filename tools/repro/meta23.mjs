import { webkit, devices } from 'playwright';
import fs from 'fs';
const script = fs.readFileSync('../../userscripts/clean-youtube-v2.3.user.js','utf8');
for (const variant of ['none','v23']) {
  const b = await webkit.launch();
  const ctx = await b.newContext({...devices['iPhone 15']});
  const page = await ctx.newPage();
  if (variant==='v23') await page.addInitScript(script);
  await page.addInitScript(() => {
    window.__metaAtDCL = null; window.__metaAtLoad=null;
    document.addEventListener('DOMContentLoaded', () => { window.__metaAtDCL = document.querySelectorAll('meta[name="apple-itunes-app"]').length; });
    window.addEventListener('load', () => { window.__metaAtLoad = document.querySelectorAll('meta[name="apple-itunes-app"]').length; });
  });
  await page.goto('https://m.youtube.com/', {waitUntil:'load'});
  await page.waitForTimeout(1500);
  console.log(variant, await page.evaluate(()=>({dcl:window.__metaAtDCL, load:window.__metaAtLoad, now:document.querySelectorAll('meta[name="apple-itunes-app"]').length})));
  await b.close();
}
