// PreToolUse guard for AGENTS.md rules that must not depend on the model remembering them.
// Blocks (exit 2, reason on stderr): shell commands that print secret files, real Cloudflare deploys/remote writes,
// running legacy/python-trader, and code edits that add broker order/amend/cancel APIs.
// Runs in every permission mode, including bypassPermissions.
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// .env / .env.* as a file name (not process.env, not .env.example) and the worker's .dev.vars.
const SECRET_FILE = /(^|[\s'"`\/\\=<>:(,;|&@])\.env(?!\.example\b)(?![\w-])|\.dev\.vars\b/;

// Broker order, amend and cancel APIs (balance and quote lookups such as /n2/acctinfo stay allowed).
export const ORDER_PATTERNS = [
  // 나무 PLUG: /krstock/order/v1/cashBuy, /krstock/order/v1/cashSell, /gbstock/order/v1/buy (nhplug-sdk snippets)
  [/\/(kr|gb)(stock|future|bond|gold)\/order\//i, '나무 PLUG 주문 경로(/<자산>/order/)'],
  // 키움 REST: /api/dostk/ordr (kt10000 sample); credit orders
  [/\/api\/dostk\/(ordr|crdordr)\b/i, '키움 주문 URL(/api/dostk/ordr)'],
  // 키움 api-id: 주식 kt10000~10003, 신용 kt10006~10009, 금현물 kt50000~50003, 예약 kt03311~03321, 소수점 kt14401~14403
  [/\bkt(1000[0-36-9]|5000[0-3]|0331[1-356]|0332[01]|1440[1-3])\b/i, '키움 주문 api-id'],
  // 한투: /uapi/domestic-stock/v1/trading/order-cash, order-credit, order-rvsecncl, overseas .../trading/order ...
  [/\/uapi\/[\w-]+\/v1\/trading\/(daytime-)?order(?![\w-]*-list)/i, '한투 주문 경로(/trading/order...)'],
  // 한투 tr_id: TTTC0011U/0012U/0013U/0051U/0052U, TTTT1002U/1004U/1006U, TTTS...U, 모의 V..., 구 JTTT...U
  [/\b[TVJ]TT[CTS]\d{4}U\b/, '한투 주문 tr_id'],
  // 키움 OpenAPI+ (legacy) order call
  [/\bSendOrder\w*\s*\(/, '키움 OpenAPI+ SendOrder'],
];

const DEPLOY_REASON = '실제 배포·원격 쓰기는 사용자 승인 후에만 합니다(AGENTS.md). 사용자에게 승인을 받아 사용자가 직접 실행하게 하세요. 확인은 --dry-run 또는 --local로 하세요.';

export function checkCommand(command, cwd = '') {
  const cmd = String(command || '');
  if (SECRET_FILE.test(cmd))
    return '.env(.env.example 제외)와 .dev.vars는 열거나 출력하지 않습니다(AGENTS.md). 값이 필요하면 사용자에게 요청하세요. 앱이 실행 중에 스스로 읽는 것은 괜찮습니다.';
  const segments = cmd.split(/&&|\|\||[;|\n]/);
  for (const seg of segments) {
    if (!/\bwrangler\b/.test(seg) || /--dry-run\b/.test(seg)) continue;
    if (/\b(deploy|publish|rollback|delete)\b/.test(seg)) return DEPLOY_REASON;
    if (/\bsecret\b/.test(seg) && /\b(put|bulk)\b/.test(seg)) return DEPLOY_REASON;
    if (/--remote\b/.test(seg)) return DEPLOY_REASON;
  }
  const runsPython = segments.some(seg => /^\s*(\S*[\\/])?(python[\d.]*|pythonw|py|pip[\d.]*|uv|poetry)(\.exe)?\b/i.test(seg));
  if (runsPython && /python-trader/.test(cmd + ' ' + cwd))
    return 'legacy/python-trader에는 실제 주문 경로가 있어 실행하지 않습니다(AGENTS.md).';
  return null;
}

// Files where order identifiers are allowed: this hook and its test, test files (they assert refusals), and docs.
export function orderCheckExempt(file, projectDir = '') {
  const rel = path.relative(projectDir || '', String(file || '')).split(path.sep).join('/');
  const f = rel.startsWith('..') ? String(file).replace(/\\/g, '/') : rel;
  return /(^|\/)\.claude\/hooks\//.test(f) || /\.test\.[cm]?[jt]s$/.test(f) || /(^|\/)test\//.test(f) || /\.md$/i.test(f);
}

export function checkEdit(toolName, input = {}, projectDir = '') {
  const file = input.file_path || input.notebook_path || '';
  if (orderCheckExempt(file, projectDir)) return null;
  const text = toolName === 'Write' ? input.content
    : toolName === 'NotebookEdit' ? input.new_source
    : Array.isArray(input.edits) ? input.edits.map(e => e.new_string).join('\n')
    : input.new_string;
  for (const [re, label] of ORDER_PATTERNS)
    if (re.test(String(text || '')))
      return `주문·정정·취소 API는 코드로 만들지 않습니다(AGENTS.md). 막힌 패턴: ${label}. 시세·잔고 조회만 허용됩니다.`;
  return null;
}

export function decide(event, projectDir = '') {
  const name = event.tool_name, input = event.tool_input || {};
  if (name === 'Bash' || name === 'PowerShell') return checkCommand(input.command, event.cwd);
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return checkEdit(name, input, projectDir);
  return null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let event;
  try { event = JSON.parse(readFileSync(0, 'utf8')); } catch { process.exit(0); }
  const reason = decide(event, process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd());
  if (reason) { process.stderr.write(reason + '\n'); process.exit(2); }
  process.exit(0);
}
