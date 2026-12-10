import { webkit } from 'playwright';
import fs from 'fs';
const b = await webkit.launch(); const p = await (await b.newContext()).newPage();
const card = (label, tag='ytm-rich-item-renderer') => `<${tag} data-t="${label}"><ytm-media-item><div><div><div><a href="/watch?v=x"><div><ytm-badge-supported-renderer><yt-metadata-badge-renderer><badge-shape><div>${label}</div></badge-shape></yt-metadata-badge-renderer></ytm-badge-supported-renderer></div></a></div></div></div></ytm-media-item></${tag}>`;
await p.setContent(`<body>
${card('贊助商廣告')}${card('Sponsored')}${card('Ad · 1 of 2')}${card('Adventure Time')}${card('Live')}
<ytm-media-item data-t="no-wrapper"><div><ytm-badge-supported-renderer><yt-metadata-badge-renderer><div>廣告</div></yt-metadata-badge-renderer></ytm-badge-supported-renderer></div></ytm-media-item>
</body>`);
await p.addScriptTag({ content: fs.readFileSync('v22.js', 'utf8') });
await p.waitForTimeout(600);
console.log(await p.evaluate(() => [...document.querySelectorAll('[data-t]')].map(e => `${e.dataset.t} -> ${e.style.display === 'none' ? 'HIDDEN' : 'shown'}`)));
await b.close();
