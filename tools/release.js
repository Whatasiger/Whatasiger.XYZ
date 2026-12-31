/* ----
# 一键发布：双击仓库根目录的「一键发布.cmd」，或 npm run release
#   检查环境 → 确认改动 → 生成站点 → 检查站点 → 提交并推送源码 → 部署
# 顺序不要调换：生成与检查通过才提交（坏的改动不进仓库），源码推上去才部署（线上不会比源码仓库新）
# 任何一步失败即停；处理后重新运行即可，已完成的步骤会自动跳过或原样重做，不会重复提交
#   --dry-run  演练：生成并检查，不提交、不推送、不部署
#   --yes      跳过开始前的倒计时（非终端环境里运行必须写明，免得被别的程序误触发）
# 完整输出记在 tmp/release.log（每次覆盖）
---- */

'use strict';

const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { sensitivePath } = require('./push-source');

const ROOT = path.resolve(__dirname, '..');
const LOG_FILE = path.join(ROOT, 'tmp', 'release.log');
const DEPLOY_DIR = path.join(ROOT, '.deploy_git');
const DRY = process.argv.includes('--dry-run');
const YES = process.argv.includes('--yes');
const TTY = Boolean(process.stdout.isTTY);
const COUNTDOWN = 10;                  // 开始前留给反悔的秒数
const MAX_FILE = 95 * 1024 * 1024;     // GitHub 拒收 100 MB 以上的单个文件，提交了就推不上去
const STEPS = ['检查环境', '确认改动', '生成站点', '检查站点', '提交并推送源码', '部署到 GitHub Pages'];

class Stop extends Error {}            // 预料之内的中止：只显示说明，不打印调用栈
const stop = (message) => { throw new Stop(message); };
class Cancel extends Error {}

/* ---- 显示与日志 ---- */

const paint = (code) => (s) => (TTY ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint(1), dim = paint(90), red = paint(31), green = paint(32), yellow = paint(33), cyan = paint(36);
const plain = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
const say = (s = '') => { process.stdout.write(s + '\n'); record(s); };
const ok = (s) => say('  ' + green('√') + ' ' + s);
const note = (s) => say('  ' + yellow('!') + ' ' + s);
const item = (s) => say('    ' + s);

function record(s) {
  try { fs.appendFileSync(LOG_FILE, plain(s) + '\n'); } catch { /* 日志写不了不影响发布 */ }
}

function duration(ms) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} 秒` : `${Math.floor(s / 60)} 分 ${s % 60} 秒`;
}

let stepNo = 0;
function step() {
  say();
  say(cyan(`[${stepNo + 1}/${STEPS.length}]`) + ' ' + bold(STEPS[stepNo++]));
}

// 原地刷新的一行进度；status() 返回要显示的文字
function ticker(status) {
  if (!TTY) return () => {};
  const began = Date.now();
  const draw = () => process.stdout.write(`\r\x1b[2K  ${status()}  ${dim(duration(Date.now() - began))}`);
  draw();
  const timer = setInterval(draw, 200);
  return () => { clearInterval(timer); process.stdout.write('\r\x1b[2K'); };
}

function bar(done, total) {
  const width = 24;
  const filled = Math.min(width, Math.round((done / total) * width));
  return `[${'#'.repeat(filled)}${'-'.repeat(width - filled)}] ${done}/${total}`;
}

/* ---- 运行命令 ---- */

const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };   // 缺凭证时直接报错，不要卡在看不见的输入提示上

function git(args, options = {}) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, env: gitEnv, ...options
  });
}

function run(command, args, { status, onLine, shell = false } = {}) {
  record(`\n$ ${command} ${args.join(' ')}`);
  return new Promise((resolve) => {
    const lines = [];
    const end = ticker(status || (() => '进行中'));
    const child = spawn(command, args, { cwd: ROOT, shell, stdio: ['ignore', 'pipe', 'pipe'], env: gitEnv });
    for (const stream of [child.stdout, child.stderr]) {
      readline.createInterface({ input: stream, crlfDelay: Infinity }).on('line', (raw) => {
        const line = plain(raw).trimEnd();
        lines.push(line);
        record(line);
        if (onLine) onLine(line);
      });
    }
    child.on('error', (error) => { end(); resolve({ code: -1, lines: [error.message] }); });
    child.on('close', (code) => { end(); resolve({ code, lines }); });
  });
}

// 失败时摘最后几行给用户看；调用栈只留在日志里
const tail = (lines, n = 12) => lines.filter((l) => l && !/^\s+at /.test(l)).slice(-n).map((l) => '    ' + l).join('\n');

// 联网的步骤常因代理一时抽风失败，自动再试一次
async function online(label, command, args, options = {}) {
  let result = await run(command, args, { status: () => label, ...options });
  if (result.code !== 0) {
    note(`${label}没有成功，3 秒后再试一次`);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    result = await run(command, args, { status: () => label + '（第 2 次）', ...options });
  }
  return result;
}

function proxyHint() {
  try {
    const { host } = new URL(git(['config', '--get', 'http.proxy']).trim());   // 只取主机，地址里可能带账号
    return `\n  git 走的是代理 ${host}，请先确认代理软件开着。`;
  } catch {
    return '\n  请检查网络连接。';
  }
}

/* ---- 改动 ---- */

function listChanges() {
  return git(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']).split('\0').filter(Boolean).map((entry) => {
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    return { file, kind: code.includes('D') ? '删除' : /[?A]/.test(code) ? '新增' : '修改' };
  });
}

// .env 里的值不该出现在任何要提交的文件里；cookie 之类再拆出其中的长串单独比对
function envSecrets() {
  let text;
  try { text = fs.readFileSync(path.join(ROOT, '.env'), 'utf8'); } catch { return []; }
  const values = [...text.matchAll(/^\s*[\w.]+\s*=\s*(.+?)\s*$/gm)].map((m) => m[1].replace(/^(["'])(.*)\1$/, '$2'));
  return values.flatMap((v) => [v, ...v.split(/[;=\s]+/)]).filter((v) => v.length >= 16);
}
const TOKEN = /\bgh[pousr]_[A-Za-z0-9]{36}|\bgithub_pat_\w{50,}|\bsk-ant-[\w-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;

// push-source.js 只看路径、且在提交之后才检查；这里在提交前先拦下，免得留下推不出去的提交
function guard(changes) {
  const secrets = envSecrets();
  for (const { file, kind } of changes) {
    if (kind === '删除') continue;
    if (sensitivePath(file)) stop(`「${file}」像是凭证文件，不能进源码仓库。请移走或写进 .gitignore。`);
    if (file.endsWith('/')) stop(`「${file}」里面另有一个 git 仓库，没法一起提交。请移走或写进 .gitignore。`);
    const full = path.join(ROOT, file);
    const info = fs.lstatSync(full);
    if (info.isSymbolicLink()) stop(`「${file}」是符号链接，源码发布不接受。`);
    if (info.size > MAX_FILE) stop(`「${file}」有 ${Math.round(info.size / 1048576)} MB，超过 GitHub 的单文件上限。`);
    const text = fs.readFileSync(full, 'latin1');
    if (TOKEN.test(text) || secrets.some((s) => text.includes(s))) stop(`「${file}」里疑似有密钥或 .env 里的内容，已停下。请先删掉再发布。`);
  }
}

function postTitle(file) {
  let title = path.basename(file, '.md');
  try {
    const m = fs.readFileSync(path.join(ROOT, file), 'utf8').match(/^title:\s*(.+?)\s*$/m);
    if (m) title = m[1].replace(/^(["'])(.*)\1$/, '$2');
  } catch { /* 已删除的文章只能用文件名 */ }
  return /^[《『「]/.test(title) ? title : `《${title}》`;
}

const isPost = (c) => c.file.startsWith('source/_posts/') && c.file.endsWith('.md');
const AREAS = [
  [/^source\/_data\/(?:friends|todo)-cache\.json$/, '友链与周榜缓存'],
  [/^source\/(?:_carrier_wave\/|carrier_wave\/|_data\/carrier_wave\.yml$)/, 'CARRiER WAVE.'],
  [/^source\/(?:gizmo\/|_data\/gizmo\.yml$)/, 'Gizmo'],
  [/^source\/images\//, '图片'],
  [/^source\/_data\//, '数据'],
  [/^source\//, '页面'],
  [/^themes\//, '主题'],
  [/^(?:scripts|tools|\.github)\/|^package(?:-lock)?\.json$|\.cmd$/, '脚本与工具'],
  [/./, '文档与配置']
];

function autoMessage(changes) {
  const parts = [];
  for (const [kind, verb] of [['新增', '新增'], ['修改', '修改'], ['删除', '删除']]) {
    const posts = changes.filter((c) => isPost(c) && c.kind === kind);
    if (posts.length > 3) parts.push(`${verb} ${posts.length} 篇文章`);
    else if (posts.length) parts.push(`${verb}文章` + posts.map((c) => postTitle(c.file)).join(''));
  }
  const rest = changes.filter((c) => !isPost(c)).map((c) => AREAS.findIndex(([re]) => re.test(c.file)));
  const areas = AREAS.filter((_, i) => rest.includes(i)).map(([, label]) => label);
  if (areas.length) parts.push((/^[A-Z]/.test(areas[0]) ? '更新 ' : '更新') + areas.join('、'));
  return parts.join('；');
}

function showChanges(changes, limit = 30) {
  const color = { 新增: green, 修改: yellow, 删除: red };
  for (const c of changes.slice(0, limit)) item(color[c.kind](c.kind) + ' ' + c.file);
  if (changes.length > limit) item(dim(`…… 另有 ${changes.length - limit} 个文件`));
}

/* ---- 开始前的确认 ---- */

// 返回 'go' | 'edit' | 'cancel'。用 Tab / Esc 而不是字母键：开着中文输入法时字母会进候选框，程序收不到
function countdown(canEdit) {
  return new Promise((resolve) => {
    const { stdin } = process;
    let left = COUNTDOWN;
    const draw = () => process.stdout.write(`\r\x1b[2K  ${bold(left)} 秒后自动开始   ` +
      dim(`回车 立即开始${canEdit ? ' · Tab 自己写提交说明' : ''} · Esc 取消`));
    const finish = (answer) => {
      clearInterval(timer);
      stdin.off('data', onKey);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\r\x1b[2K');
      resolve(answer);
    };
    const onKey = (data) => {
      const key = data.toString();
      if (key === '\x1b' || key === '\x03') finish('cancel');
      else if (key === '\t' && canEdit) finish('edit');
      else if (key === '\r' || key === '\n') finish('go');
    };
    const timer = setInterval(() => { if (--left > 0) draw(); else finish('go'); }, 1000);
    stdin.setRawMode(true);
    stdin.on('data', onKey);
    stdin.resume();
    draw();
  });
}

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    let answer = null;
    rl.on('SIGINT', () => rl.close());
    rl.on('close', () => resolve(answer));
    rl.question(question, (text) => { answer = text.trim(); rl.close(); });
  });
}

/* ---- 各步骤 ---- */

async function checkEnvironment() {
  if (!fs.existsSync(path.join(ROOT, 'node_modules', 'hexo'))) stop('还没有安装依赖，请先在仓库目录运行 npm install。');
  // 该目录在、里面的 .git 却没了时，部署插件的 git 命令会落到外层源码仓库上，把源码强推到站点仓库
  if (fs.existsSync(DEPLOY_DIR) && !fs.existsSync(path.join(DEPLOY_DIR, '.git'))) stop('.deploy_git 不完整（里面没有 .git），请删掉整个 .deploy_git 文件夹再发布。');
  let branch = '';
  try { branch = git(['symbolic-ref', '--short', 'HEAD']).trim(); } catch { /* 游离 HEAD */ }
  if (branch !== 'main') stop(`当前不在 main 分支（${branch || '游离 HEAD'}），请先切回 main。`);
  const gitDir = path.resolve(ROOT, git(['rev-parse', '--git-dir']).trim());
  if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'].some((f) => fs.existsSync(path.join(gitDir, f)))) {
    stop('仓库里有没做完的合并 / 变基，请先处理完。');
  }
  const fetched = await online('连接 GitHub', 'git', ['fetch', '--quiet', 'origin', 'main']);
  if (fetched.code !== 0) stop('连不上源码仓库。' + proxyHint() + '\n' + tail(fetched.lines, 4));
  const [behind, ahead] = git(['rev-list', '--left-right', '--count', 'origin/main...HEAD']).trim().split(/\s+/).map(Number);
  if (behind && ahead) stop(`本机和源码仓库各有对方没有的提交（本机 ${ahead} 个，远端 ${behind} 个），需要先手动合并。`);
  if (behind) catchUp(behind);
  else ok('本机与源码仓库衔接正常');
  return ahead;
}

// 本机这份是否已经包含远端对它的改动：三方合并后与本机原样一致即是
function contains(file) {
  const temp = ['ours', 'base', 'theirs'].map((n) => path.join(ROOT, 'tmp', 'release.' + n));
  try {
    const ours = fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
    const versions = [ours, ...['HEAD', 'origin/main'].map((rev) => git(['show', `${rev}:${file}`]).replace(/\r\n/g, '\n'))];
    versions.forEach((text, i) => fs.writeFileSync(temp[i], text));
    return git(['merge-file', '-p', ...temp]) === ours;
  } catch {
    return false;   // 有冲突、二进制文件、某一版里没有这个文件：都交给人看
  } finally {
    temp.forEach((f) => fs.rmSync(f, { force: true }));
  }
}

// 远端多出来的提交（在别处推送过、合并过 PR）：不冲突就快进到远端，本机未提交的改动原样保留。
// 不用 git pull：同样的内容已经在工作区、只差提交记录时，它会因为「本地改动将被覆盖」而拒绝
function catchUp(behind) {
  const names = (args, env) => git([...args, '--name-only', '--no-renames', '-z'], env ? { env } : {}).split('\0').filter(Boolean);
  const incoming = names(['diff', 'HEAD', 'origin/main']);
  // 用临时索引装远端那一版，与工作区直接比较（未跟踪的文件也比得到），不碰真正的索引
  const env = { ...gitEnv, GIT_INDEX_FILE: path.join(ROOT, 'tmp', 'release.index') };
  let differs;
  try {
    git(['read-tree', 'origin/main'], { env });
    differs = new Set(names(['diff'], env));
  } finally {
    fs.rmSync(env.GIT_INDEX_FILE, { force: true });
  }
  const inRemote = new Set(git(['ls-tree', '-r', '-z', '--name-only', 'origin/main']).split('\0'));
  const edited = new Set(listChanges().map((c) => c.file));
  // 远端已删除的文件不在临时索引里，只要本机还在就算不一致
  const stale = incoming.filter((f) => (inRemote.has(f) ? differs.has(f) : fs.existsSync(path.join(ROOT, f))));
  const ahead = stale.filter((f) => edited.has(f) && inRemote.has(f) && contains(f));   // 在远端那版之上又改过，留着待会儿提交
  const conflicts = stale.filter((f) => edited.has(f) && !ahead.includes(f));
  if (conflicts.length) stop(`源码仓库里有 ${behind} 个本机没有的提交，和本机改了相同的文件，需要先手动合并：\n` + tail(conflicts));
  if (DRY) { note(`源码仓库多出 ${behind} 个提交，与本机不冲突；正式发布时会先对齐（下面的改动仍按对齐前列出）`); return; }
  git(['reset', '--quiet', 'origin/main']);
  const update = stale.filter((f) => inRemote.has(f) && !ahead.includes(f));
  if (update.length) git(['checkout', '--pathspec-from-file=-', '--pathspec-file-nul'], { input: update.map((f) => ':(literal)' + f).join('\0') });
  for (const f of stale) if (!inRemote.has(f)) fs.rmSync(path.join(ROOT, f));
  ok(`已跟上源码仓库里多出的 ${behind} 个提交，本机改动都还在`);
}

async function confirmChanges(ahead) {
  const changes = listChanges();
  guard(changes);
  let message = null;   // null = 提交时按最终改动自动生成
  if (changes.length) {
    ok(`${changes.length} 个文件待提交：`);
    showChanges(changes);
    say('  提交说明：' + autoMessage(changes));
  } else {
    ok('源码没有未提交的改动');
  }
  if (ahead) note(`另有 ${ahead} 个以前的提交还没推送，会一并推上去`);
  if (DRY || YES) return { changes, message };

  const answer = await countdown(changes.length > 0);
  if (answer === 'cancel') throw new Cancel();
  if (answer === 'edit') {
    const text = await ask('  提交说明（留空用自动生成的）：');
    if (text === null) throw new Cancel();
    message = text || null;
  }
  return { changes, message };
}

function countFiles(dir) {
  let n = 0;
  try {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) n += ent.isDirectory() ? countFiles(path.join(dir, ent.name)) : 1;
  } catch { /* 首次生成还没有 public */ }
  return n;
}

async function build() {
  const expected = countFiles(path.join(ROOT, 'public'));   // 上次的文件数当作进度条的总数，只求大概
  let made = 0;
  const errors = [], warnings = [];
  let inError = false;   // 报错的正文常在 ERROR 之后的几行，一直收到下一条日志为止
  const result = await run('npm run build', [], {
    shell: true,
    status: () => (made ? (expected ? bar(Math.min(made, expected), expected) : `已生成 ${made} 个文件`) : '读取文章、刷新友链与周榜'),
    onLine: (line) => {
      if (/^(?:ERROR|FATAL)\b/.test(line)) inError = true;
      else if (/^(?:INFO|WARN|DEBUG)\b/.test(line)) inError = false;
      if (inError) errors.push(line);
      else if (/^INFO\s+Generated: /.test(line)) made++;
      else if (/^WARN\b/.test(line)) warnings.push(line);
    }
  });
  if (result.code !== 0) stop('生成失败：\n' + tail(result.lines));
  // 单个页面渲染出错时 hexo 只记一条 ERROR，仍以成功退出，页面却是空的
  if (errors.length) stop('生成时有报错，没有继续：\n' + tail(errors));
  ok(`生成 ${made} 个文件并压缩完毕`);
  if (warnings.length) {
    note(`${warnings.length} 条提醒（多为友链 / 周榜抓取失败，会沿用旧数据，不影响发布）：`);
    warnings.slice(0, 5).forEach((w) => item(dim(w.replace(/^WARN\s+/, ''))));
  }
}

async function checkSite() {
  const result = await run('node', ['tools/check-site.js'], { status: () => '检查站内链接' });
  if (result.code !== 0) stop('站点检查没有通过：\n' + tail(result.lines, 30));
  ok('站内链接全部有效');
}

async function pushSource(before, message) {
  const changes = listChanges();   // 生成时会刷新友链 / 周榜缓存，以这时的改动为准
  guard(changes);
  if (changes.length) {
    const known = new Set(before.map((c) => c.file));
    const extra = changes.filter((c) => !known.has(c.file));
    if (extra.length) { note('生成期间又有改动，一并提交：'); showChanges(extra); }
    git(['add', '-A']);
    git(['commit', '--quiet', '-F', '-'], { input: message || autoMessage(changes) });
    progress.push('改动已提交到本机仓库');
    ok('已提交：' + git(['log', '-1', '--format=%h %s']).trim());
  }
  const head = git(['rev-parse', 'HEAD']).trim();
  if (git(['rev-parse', 'origin/main']).trim() === head) { ok('源码仓库已是最新，不必推送'); return; }
  const result = await online('推送源码', 'node', ['tools/push-source.js', '--publish', '--confirm', '--review', head]);
  if (result.code !== 0) stop('源码推送失败。' + proxyHint() + '\n' + tail(result.lines, 4));
  progress.push('源码已推送到 Whatasiger.XYZ');
  ok('源码已推送到 Whatasiger/Whatasiger.XYZ');
}

async function deploy(config) {
  const result = await online('上传站点', 'npm run deploy', [], { shell: true });
  if (result.code !== 0) stop('部署失败。' + proxyHint() + '\n' + tail(result.lines));
  // 部署插件会吞掉提交失败，再核对一遍：该提交的都提交了，且远端确实是这一版
  if (git(['-C', DEPLOY_DIR, 'status', '--porcelain']).trim()) stop('部署插件没能提交新生成的文件，线上仍是旧版。详情见日志。');
  const local = git(['-C', DEPLOY_DIR, 'rev-parse', 'HEAD']).trim();
  const target = [].concat(config.deploy).find((d) => d.type === 'git');
  const remote = await online('核对线上版本', 'git', ['ls-remote', target.repo, `refs/heads/${target.branch}`]);
  if (remote.code !== 0) note('上传时没有报错，但没能连上去核对版本');
  else if (!remote.lines.some((l) => l.startsWith(local))) stop('站点仓库的版本和刚上传的对不上，请看日志，或稍后重新发布一次。');
  progress.push('站点已部署');
  ok('站点已上传（' + local.slice(0, 7) + '）');
}

/* ---- 主流程 ---- */

const progress = [];   // 已经生效的事，失败时如实告诉用户停在哪
const started = Date.now();

async function main() {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  fs.writeFileSync(LOG_FILE, `${new Date().toLocaleString('zh-CN')}  ${process.argv.slice(2).join(' ')}\n`);
  const unknown = process.argv.slice(2).filter((a) => !['--dry-run', '--yes'].includes(a));
  if (unknown.length) stop('不认识的参数：' + unknown.join(' '));
  if (!DRY && !YES && !(process.stdin.isTTY && TTY)) stop('不在终端窗口里运行，无法确认；请双击「一键发布.cmd」，或明确加上 --yes。');
  const config = require('js-yaml').load(fs.readFileSync(path.join(ROOT, '_config.yml'), 'utf8'));

  say(bold('一键发布') + (DRY ? yellow('（演练：不提交、不推送、不部署）') : ''));
  step(); const ahead = await checkEnvironment();
  step(); const { changes, message } = await confirmChanges(ahead);
  step(); await build();
  step(); await checkSite();
  if (DRY) {
    say();
    say(green('演练通过') + `，用时 ${duration(Date.now() - started)}。没有提交、推送或部署任何东西。`);
    return;
  }
  step(); await pushSource(changes, message);
  step(); await deploy(config);
  say();
  say(green(bold('发布完成')) + `，用时 ${duration(Date.now() - started)}`);
  say(`  ${config.url} 稍后更新；还是旧内容就按 Ctrl+F5 强制刷新。`);
}

main().catch((error) => {
  say();
  process.exitCode = 1;
  if (error instanceof Cancel) return say('已取消，没有提交、推送或部署任何东西。');
  say(red(bold('没有完成：')) + (error instanceof Stop ? error.message : (error.stderr || error.stack || String(error)).trim()));
  if (progress.length) say('  已完成的部分：' + progress.join('；') + '。处理后重新运行即可，不会重复提交。');
  say(dim('  完整输出：' + LOG_FILE));
});
