// ship.sh 的機械關卡（不碰手機）。
//   node gate.mjs lint            驗收不准比 git HEAD 多固定 sleep（CLAUDE.md：新驗收項一律用 until()）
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
} else { console.error('用法：node gate.mjs lint'); process.exit(2); }
