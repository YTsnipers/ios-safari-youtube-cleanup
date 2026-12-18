// ship.sh 的機械關卡（不碰手機）。
//   node gate.mjs lint            驗收不准比 git HEAD 多固定 sleep（CLAUDE.md：新驗收項一律用 until()）
//   node gate.mjs new             印出比 HEAD 多出來的驗收項：第 1 行要跑的 CHECKS 鍵、第 2 行新項目編號
//   node gate.mjs old <輸出檔> <新項目編號>   新項目在舊版的驗收輸出裡都要 FAIL（規則 2：抓不到舊版 bug 的驗收不算數）
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const cur = readFileSync(join(DIR, 'accept.mjs'), 'utf8');
const head = () => { try { return execFileSync('git', ['show', 'HEAD:tools/device/accept.mjs'], { cwd: DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return ''; } };
const [cmd, ...args] = process.argv.slice(2);

if (cmd === 'lint') {
  // 例外寫在那一行：// 固定等待（理由；核准：使用者 YYYY-MM-DD；到期：YYYY-MM-DD）
  const today = new Date().toISOString().slice(0, 10);
  const count = (src) => src.split('\n').filter((l) => /await sleep\(/.test(l) && !/^\s*while .*await sleep\(step\)/.test(l)
    && !(/固定等待（.*核准：.*到期：(\d{4}-\d{2}-\d{2})）/.test(l) && l.match(/到期：(\d{4}-\d{2}-\d{2})/)[1] >= today)).length;
  const n = count(cur), h = count(head());
  if (n > h) {
    console.error(`gate lint：accept.mjs 的固定 sleep 從 ${h} 個變 ${n} 個。改用 until(() => 條件, 最多毫秒) 等到條件成立就走；換頁用 go(網址)。`);
    process.exit(2);
  }
  console.log(`gate lint：固定 sleep ${n} 個（HEAD ${h} 個）`);
} else if (cmd === 'new') {
  const ids = (src) => new Set([...src.matchAll(/record\(\s*(?:'([^']+)'|(\d+))\s*,/g)].map((m) => m[1] || m[2]));
  const was = ids(head()), fresh = [...ids(cur)].filter((x) => !was.has(x) && /^\d/.test(x));
  if (fresh.length) console.log([...new Set(fresh.map((x) => x.match(/^\d+/)[0]))].join(',') + '\n' + fresh.join(','));
} else if (cmd === 'old') {
  const out = readFileSync(args[0], 'utf8'), want = args[1].split(',');
  const st = Object.fromEntries([...out.matchAll(/^(PASS|FAIL|KNOWN)\s+(\S+?)\.\s/gm)].map((m) => [m[2], m[1]]));
  const bad = want.filter((x) => st[x] !== 'FAIL');
  if (bad.length) {
    console.error(`gate old：新驗收項 ${bad.map((x) => `${x}（舊版 ${st[x] || '沒跑到'}）`).join('、')} 在舊版沒失敗：抓不到舊版的 bug，先改驗收再交付。`);
    process.exit(3);
  }
  console.log(`gate old：新驗收項 ${want.join('、')} 在舊版都失敗（驗收抓得到舊 bug）`);
} else { console.error('用法：node gate.mjs lint | new | old <輸出檔> <編號>'); process.exit(2); }
