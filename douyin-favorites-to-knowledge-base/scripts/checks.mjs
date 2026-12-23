// 各项核对。每个函数只读取本轮文件并返回结果，不保存“已通过”状态，
// 所以文件改动后重新运行，结论会跟着变。
import fs from 'node:fs';
import {runId,accountOK,digest,state as journal,append,live} from './state.mjs';
import {privacyProof,unsettled} from './privacy.mjs';
import {renderList,renderEntry,contentErrors,watchErrors,validateBatch} from './evidence.mjs';
import {credible,copied,observationShape} from './observations.mjs';
import {acceptedReply,replyPresent,replyProblem,acceptance,matchesAcceptance,legacyAccepted,differences,bundle} from './decisions.mjs';
export {acceptedReply,replyPresent,replyProblem,exceptionFor,acceptance,displayIssues,forbidsFiling,differences} from './decisions.mjs';
import {articleErrors,paragraphProblem,articleEvidence} from './articles.mjs';
import {createHash} from 'node:crypto';
import {inheritUpdate,oldValues,keepParagraphs,updateDiff} from './updates.mjs';
import path from 'node:path';
import {
  UserError, readText, readJSON, readJSONIf, loadItems, identify, pick, isRisk, parseLink, checkDate, sameWork, parseAt, toSeconds, coverage, maxGap, uniq, hash, workId, calendar, matchReason, hitId, bodyOf, publication, noLink, knownLinkless, titleKey,
} from './lib.mjs';
import { changedColumns, mapping, configHash, outputFields, RETAINED, splitBackup, fieldProblems, withoutTitle, hasBody, ignoredFields, baseValues, bodySignature, compareFields, plainLine } from './muse.mjs';

export const STABLE_ROUNDS = 4;
export const LEVELS = { full: '完整看完', chapters: '按章节核对', text_only: '仅字幕', frames_only: '仅画面', partial: '未看完' };
const f = (run, name) => path.join(run, name);
const issue = (hard, msg) => ({ hard, msg });
const difference=(kind,subject,quantity,msg)=>({hard:false,kind,subject,quantity,msg});
export const ok = (r) => r.issues.length === 0;
export const blocked = (r) => r.issues.some((i) => i.hard);
const name = (x) => `${x.id ?? '无ID'}${x.title ? `《${x.title}》` : ''}`;
const need = (file, hint) => {
  if (!fs.existsSync(file)) throw new UserError(`还没有 ${path.basename(file)}。${hint}`);
  return file;
};

export const loadParams = (run) => readJSON(need(f(run, 'params.json'), '请先运行 init'));
export function loadLedger(run) {
  const snap = f(run, 'ledger-snapshot.json');
  const live = path.join(run, '..', '..', 'ledger.json');
  const file = fs.existsSync(snap) ? snap : live;
  if (!fs.existsSync(file)) throw new UserError('还没有底账 ledger.json。请先运行 ledger 导入旧批次和现有知识库；全新的库用 ledger --empty');
  return readJSON(file);
}

// ---------- 1 盘点 ----------
// 有滚动高度时以高度为准。工具不提供高度时，逐次记录末尾可见作品的链接 ID 和触底证据。
export function stableTail(rounds = [], ids) {
  if (!Array.isArray(rounds)) return 0;
  function marker(r) {
    if (Number.isFinite(r?.height) && r.height > 0) return 'height:' + r.height;
    if (r?.height != null || !Array.isArray(r.tail_ids) || !str(r.bottom_evidence)) return null;
    if (!r.tail_ids.every(workId) || !r.tail_ids.length || r.tail_ids.length > 3 || new Set(r.tail_ids).size !== r.tail_ids.length) return null;
    const sig = r.tail_ids.join(',');
    if (ids && ids.slice(-3).join(',') !== sig) return null;
    return 'ids:' + sig;
  }
  let n = 0;
  for (let i = rounds.length - 1; i >= 0; i--) {
    const r = rounds[i], prev = rounds[i - 1];
    if (!(r?.at_bottom === true && r.loading === false && r.new_ids === 0)) break;
    const key = marker(r);
    if (!key || (prev && marker(prev) !== key)) break;
    n++;
  }
  return n;
}

function readList(raw, label, ledger, issues, scope) {
  const items = (raw.items ?? []).map((it,index) => {
    const who=identify(it);
    const noUrl=!who.url && !Object.entries(it).some(([k,v])=>/^(?:url|source_?url|link|.*链接)$/i.test(k) && String(v??'').trim());
    const unavailable=it.unavailable===true;
    const unlinked=unavailable && noUrl && !who.short && !who.problem?.includes('不一致') && scope!=='cards';
    // 没有原链接的条目按来源和行号保留，不凭手填 ID 合并或进入提取清单。
    return { ...who, id:unlinked?null:who.id, unavailable, unlinked, position:index+1,
      source:label, reason:unlinked ? (str(it.reason)?it.reason.trim():'页面标记无法访问且无原链接') : '' };
  });
  const unavailableRows=items.filter(i=>i.unlinked);
  for (const x of unavailableRows) issues.push(difference('unavailable',label+'#'+x.position,1,`${label} 第 ${x.position} 条《${x.title||'无标题'}》不可访问且无链接，保留记录，不制卡。${x.reason}`));
  const bad = items.filter(i=>!i.unlinked && (!i.id || parseLink(i.url,true)?.id!==i.id));
  if (bad.length) issues.push(issue(true, `${label}：有 ${bad.length} 条缺少可核对的完整作品链接，不能手抄 ID 或用推荐页代替`));
  const ids = uniq(items.filter(i=>i.id && !bad.includes(i)).map(i=>i.id));
  const seen = ids.length + bad.length + unavailableRows.length;
  if (scope === 'cards') {
    const stranger = ids.filter((id) => ledger.items[id]?.status !== 'in_kb');
    if (stranger.length || bad.length) issues.push(issue(true, `要扩的卡里有 ${stranger.length + bad.length} 条在底账里找不到：${[...stranger, ...bad.map((b) => b.title || b.url)].join('、')}`));
    return { items, ids, seen, total: null, gap: null, complete: true, stable: 0, boundary: false, unavailable: 0 };
  }
  const scan = raw.scan ?? {};
  const stable = stableTail(scan.rounds, ids);
  const tail = items.slice(-3).map((it) => it.id);
  const boundary = scope === 'recent' && scan.stopped_by === 'boundary' && new Set(tail).size === 3 && tail.every((id) => ledger?.items?.[id]?.status === 'in_kb');
  const complete = (scan.stopped_by === 'bottom' && stable >= STABLE_ROUNDS) || boundary;
  const short = scan.stopped_by === 'bottom' && stable < STABLE_ROUNDS;
  if (short) issues.push(issue(true, `${label}：触底后只连续稳定 ${stable} 轮，还差 ${STABLE_ROUNDS - stable} 轮。继续往下滚就能补齐，不要拿去让用户接受`));
  else if (!complete) {
    const why = scan.stopped_by === 'boundary' ? '末尾 3 条没有全部命中底账，不能证明已接上旧收藏'
      : `停止原因：${{ limit: '达到滚动上限', abnormal: '页面异常' }[scan.stopped_by] ?? '未记录'}`;
    issues.push(issue(true, `${label}：没有证据证明已读全（${why}），只能报“当前可见 ${seen} 条”`));
  }
  const total = Number.isInteger(raw.labeled_total) ? raw.labeled_total : null;
  const gap = total == null || boundary ? null : total - seen;
  if (total == null && !boundary) issues.push(difference('count',label,1, `${label}：页面标示数待核`));
  if (gap) issues.push(difference('count',label,Math.abs(gap), `${label}：页面标示 ${total} 条，实际读到 ${seen} 条，${gap > 0 ? `缺 ${gap}` : `多 ${-gap}`} 条`));
  for (const b of bad) issues.push(difference('identity',label,1, `${label}：${b.title || b.url || '一条作品'} 身份待核（${b.problem}）`));
  return { items, ids, seen, total, gap, complete, stable, boundary, unavailable: items.filter((i) => i.unavailable).length };
}

const folderNumber = (v) => { const s=String(v??'').trim();return s && s!=='待核'?s:null; };
export function checkInventory(run) {
  const inv = readJSON(need(f(run, 'inventory.json'), '请先完成盘点'));
  const params = loadParams(run);
  const ledger = loadLedger(run);
  const issues = [];
  if (!accountOK(inv.account_confirmed)) issues.push(issue(true, '账号缺少本人核实依据或登录状态异常。请逐项核对 account_confirmed，不保留账号名和凭证。'));
  if (!['all', 'folders', 'recent', 'cards'].includes(inv.scope)) issues.push(issue(true, 'scope 必须是 all、folders、recent 或 cards'));
  if (inv.scope !== 'folders' && !inv.all_list) issues.push(issue(true, '缺少收藏总列表 all_list'));

  if (inv.scope === 'folders' && !inv.folders?.length) issues.push(issue(true, '指定夹盘点不能为空'));
  if (inv.scope === 'folders' && inv.all_list) issues.push(issue(true, '只整理指定夹时不能把收藏总列表并入本轮'));
  if (inv.scope === 'recent' && inv.folders?.length) issues.push(issue(true, '新增范围只按已确认的最近收藏段盘点'));
  if (params.expected_count != null && (!Number.isSafeInteger(params.expected_count) || params.expected_count < 0)) issues.push(issue(true, '预期数需为非负整数或 null'));
  const folderIds = (inv.folders ?? []).map(d=>folderNumber(d.folder_id)).filter(Boolean);
  if (new Set(folderIds).size !== folderIds.length) issues.push(issue(true, '收藏夹编号重复，不能据此合并'));
  const nameCount = Object.create(null);
  for (const d of inv.folders ?? []) nameCount[d.name] = (nameCount[d.name] ?? 0) + 1;
  const folders = (inv.folders ?? []).map((d, i) => {
    const dup = nameCount[d.name] > 1;
    const label = `收藏夹「${d.name}」${dup ? `（同名，列表中第 ${i + 1} 个，ID ${d.folder_id || '待核'}）` : ''}`;
    if (dup && !folderNumber(d.folder_id)) issues.push(issue(true, `${label}：同名夹没有收藏夹 ID，身份待核`));
    return { name: d.name, folder_id: folderNumber(d.folder_id), label, ...readList(d, label, ledger, issues, inv.scope) };
  });
  const all = inv.all_list ? readList(inv.all_list, '收藏总列表', ledger, issues, inv.scope) : null;

  const works = new Map();
  const add = (it, folder) => {
    if (!it.id) return;
    const w = works.get(it.id) ?? { id: it.id, url: it.url, title: it.title, author: it.author, folders: [], unavailable: false };
    const origin=parseLink(w.url,true)?.type;
    if (origin!==it.type && (origin==='article' || it.type==='article')) issues.push(issue(true,name(w)+' 盘点同一 ID 的文章链接类型冲突'));
    if (folder && !w.folders.some((x) => x.folder_id === folder.folder_id && x.name === folder.name)) w.folders.push({ folder_id: folder.folder_id, name: folder.name });
    w.title ||= it.title; w.author ||= it.author; w.unavailable ||= it.unavailable;
    works.set(it.id, w);
  };
  for (const d of folders) d.items.forEach((it) => add(it, d));
  const inFolder = new Set(works.keys());
  all?.items.forEach((it) => add(it));
  const allIds = new Set(all?.ids ?? []);
  const unfoldered = [...allIds].filter((id) => !inFolder.has(id));
  if (inv.scope === 'all' && all) {
    const missing = [...inFolder].filter((id) => !allIds.has(id));
    if (missing.length) issues.push(difference('missing',missing.join('/'),missing.length, `有 ${missing.length} 条在收藏夹里，却不在总列表里：${missing.slice(0, 10).join('、')}`));
  }
  const expected = params.expected_count;
  const unavailableRows=[...folders,...(all?[all]:[])].flatMap(d=>d.items.filter(x=>x.unlinked)
    .map(({source,position,title,reason})=>({source,position,title,reason})));
  const placeholders=all ? all.items.filter(x=>x.unlinked).length : folders.length===1?unavailableRows.length:0;
  const counted = inv.scope === 'recent' ? [...works.keys()].filter(id=>!ledger.items[id] || ledger.items[id].status==='skipped').length : works.size + placeholders;
  // 用户预期就是页面标示数时，差额上面已经报过，不重复报
  const base = inv.scope === 'folders' && folders.length === 1 ? folders[0] : all;
  const told = inv.scope !== 'recent' && base?.gap && base.total === expected && base.seen === counted;
  if (Number.isInteger(expected) && expected !== counted && !told) issues.push(difference('count','用户预期',Math.abs(counted-expected), `用户预期 ${expected} 条，范围内${inv.scope === 'recent' ? '新增作品' : placeholders?'可见记录':'独立作品'} ${counted} 条，差 ${counted - expected}`));
  return {
    issues, inv, folders, all, works, unfoldered, unavailableRows,
    occurrences: folders.reduce((s, d) => s + d.ids.length, 0),
    unique: works.size, cross: [...works.values()].filter((w) => w.folders.length > 1),
  };
}

// ---------- 2 对账 ----------
// 正式版不提供扩写开关。旧扩写回归只在测试创建的临时脚本副本运行。
const lockedAction=action=>action==='update';
const lockMessage='本版仅允许新增，扩写已锁定。停止并核对名单，不得把扩写改成重复新增。';
export function checkTargets(run) {
  const t = readJSON(need(f(run, 'targets.json'), '请先完成只读对账'));
  const inv = checkInventory(run);
  const ledger = loadLedger(run);
  const issues = [], warns = [];
  const res = { new: [], update: [], existing: [], pending: [], gone: [], twins: [], outside: [], excluded: t.excluded ?? [], inaccessible: t.inaccessible ?? [] };
  const seen = new Set();
  for (const raw of t.items ?? []) {
    const it = identify(raw);
    if (!it.id) { issues.push(issue(true, `名单里有一条身份不明：${it.title || it.url || '无标题'}（${it.problem}）`)); continue; }
    if (seen.has(it.id)) { issues.push(issue(true, `名单里重复出现：${name(it)}`)); continue; }
    seen.add(it.id);
    const w = inv.works.get(it.id);
    const entry = { id: it.id, title: it.title || w?.title || '', author: it.author || w?.author || '', url: w?.url || it.url, folders: w?.folders ?? [] };
    const origin=parseLink(w?.url,true)?.type;
    if (w && origin!==it.type && (origin==='article' || it.type==='article')) issues.push(issue(true,name(entry)+' 文章类型与盘点不一致，请给出完整文章链接'));
    if (lockedAction(raw.action)) issues.push(issue(true,name(entry)+' '+lockMessage));
    if (inv.inv.scope === 'cards' && raw.action !== 'update') issues.push(issue(true, `${name(entry)} 扩卡只能使用 update`));
    if (raw.action != null && !['new', 'update'].includes(raw.action)) issues.push(issue(true, `${name(entry)} 未知动作 ${raw.action}`));
    if (w?.unavailable) issues.push(issue(true, `${name(entry)} 盘点时已不可访问，需重新核实或列入 inaccessible`));
    if (it.title && w?.title && it.title !== w.title) {
      if (clipped(it.title,w.title)) warns.push(name(entry)+' 列表标题被截断，开头一致');
      else issues.push(difference('identity',it.id+':title',1, `${name(entry)} 标题与盘点记录不同，请核对`));
    }
    if (it.author && w?.author && it.author !== w.author) issues.push(difference('identity',it.id+':author',1, `${name(entry)} 作者与盘点记录不同，请核对`));
    if (!w) { res.outside.push(entry); continue; }
    const old = ledger.items[it.id];
    if (old?.status === 'batch_only') res.pending.push(entry);
    else if (old?.status === 'in_kb') (raw.action === 'update' ? res.update : res.existing).push(entry);
    else if (raw.action === 'update') issues.push(issue(true, `${name(entry)} 标为扩卡，但底账里没有这张卡`));
    else { res.new.push(entry); if (old?.status === 'not_in_kb') res.gone.push(entry); }
  }
  const pool = [...Object.values(ledger.items).filter((x) => x.status !== 'skipped'), ...res.new];
  for (const x of res.new) for (const y of pool) if (sameWork(x, y) && !res.twins.some(([a, b]) => a.id === y.id && b.id === x.id)) res.twins.push([x, y]);
  for (const [x, y] of res.twins) issues.push(difference('twin',x.id+'/'+y.id,2, `${name(x)} 与 ${ledger.items[y.id] ? '已有的' : '本轮的'} ${name(y)} ${matchReason(x,y)}。已核对两个链接，拟分别保留，不自动合并`));
  if (res.outside.length) issues.push(issue(true, `点名 ${seen.size} 条，其中 ${res.outside.length} 条不在盘点范围内：${res.outside.map(name).join('、')}`));
  if (res.pending.length) issues.push(issue(true, `有 ${res.pending.length} 条只在旧批次里出现，没有与知识库核对过，请先导出知识库并运行 ledger --kb：${res.pending.map(name).join('、')}`));
  if (res.gone.length) issues.push(difference('missing',res.gone.map(x=>x.id).join('/'),res.gone.length, `有 ${res.gone.length} 条旧记录写着已整理，但库里没有，可能没写成功，也可能是用户删掉的。本次拟重新入库：${res.gone.map(name).join('、')}`));
  if (Number.isInteger(t.expected_count) && t.expected_count !== seen.size) issues.push(difference('count','对账名单',Math.abs(t.expected_count-seen.size), `用户点名 ${t.expected_count} 条，实际对上 ${seen.size} 条`));
  const exceptions = new Set();
  for (const list of [res.excluded, res.inaccessible]) for (const x of list) {
    if (!inv.works.has(String(x.id))) issues.push(issue(true, `${x.id} 排除项不在盘点范围内`));
    if (exceptions.has(String(x.id))) issues.push(issue(true, `${x.id} 重复排除或状态冲突`));
    exceptions.add(String(x.id));
    if (!x.reason) issues.push(issue(true, `${x.id} 被排除或无法访问，但没有写原因`));
    if (seen.has(String(x.id))) issues.push(issue(true, `${x.id} 同时出现在提取名单和排除名单里`));
  }
  const extract = [...res.new, ...res.update];
  const handled = new Set([...seen, ...res.excluded.map((x) => String(x.id)), ...res.inaccessible.map((x) => String(x.id))]);
  const remaining = [...inv.works.keys()].filter((id) => !handled.has(id) && !(inv.inv.scope === 'recent' && ledger.items[id]?.status === 'in_kb'));
  if (remaining.length) issues.push(issue(true, `有 ${remaining.length} 条盘点作品未对账，请逐一列入名单、排除项或无法访问项：${remaining.slice(0,10).join('、')}`));
  return { issues, warns, ...res, extract, left: remaining.length, total: seen.size, unavailableRows:inv.unavailableRows };
}

// ---------- 3 卡片 ----------
export function loadBatches(run) {
  const dir = f(run, 'batches');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort() : [];
  const cards = [], skipped = [];
  for (const file of files) {
    const b = readJSON(path.join(dir, file));
    validateBatch(b,file);
    for (const c of b.cards ?? []) cards.push({ ...c, _batch: file });
    for (const s of b.skipped ?? []) skipped.push({ ...s, _batch: file });
  }
  return { files, cards, skipped };
}

const RISK_WORDS = /保证收益|稳赚|稳赢|躺赚|月入|日入|日赚|包过|包赚|封号|破解|绕过|灰产|灰色|刷单|刷量|养号|搬砖|套利|引流到私域|翻墙/;
const CLAIM_STATUS = ['作者宣称', '已核实', '待核', '冲突', '未看清'];
const str = (v) => typeof v === 'string' && v.trim() !== '';
// 列表页会截断长标题。同一作品、同一作者，且一方是另一方的开头时只作提醒，不必逐条问用户。
function clipped(a,b) {
  const [x,y]=[a,b].map(s=>flat(s).replace(/(?:…|\.{3,}|。{3,})$/,'')).sort((p,q)=>p.length-q.length);
  return x.length>=8 && y.startsWith(x);
}
export const writeCount=plan=>plan.new.length+plan.update.length;
// 全程只有这一问。末行写全清单编号、差异编号、空间名称和编号、张数，用户答一句即可。
export function writingQuestion(plan) {
  const {question,...content}=plan;
  const add=plan.new.length, update=plan.update.length;
  const where=plan.target.mode==='new_space'?'新建空间':'已有空间';
  return `清单 ${hash(content)}：同意${bundle(plan.differences?.count)}向${where}「${plan.target.space_name}」（空间编号 ${plan.target.space_id}）新增 ${add} 张、扩写 ${update} 张，合计写入 ${add+update} 张吗？`;
}
export function questionProblem(asked,plan) {
  if (!str(asked)) return '--asked 须原样提供当时展示的问题';
  const last=asked.replace(/\r?\n$/,'').split(/\r?\n/).at(-1);
  if (last!==writingQuestion(plan))
    return '--asked 末行必须逐字等于本轮 plan 生成的完整问题（清单编号、差异编号、目标空间和编号、新增、扩写、合计张数）。请重新询问并保留原话。';
  return null;
}
export const confirmationSeal=r=>hash([r.run_id,r.at,r.asked,r.quote,r.accepted,r.stamp,r.approval_id,r.epoch]);
const points = (v) => (Array.isArray(v) ? v : []);
export const cardText = (c) => [c.title, c.author, ...points(c.key_points).map((p) => p.text)].filter(Boolean).join('\n');

function supports(c, level) {
  if (c.kind==='article') return level==='full' || level==='partial';
  const w = c.watch ?? {};
  if (c.kind === 'note') {
    if (level === 'partial') return true;
    const pages = Number(c.pages);
    return level === 'full' && Number.isSafeInteger(pages) && pages > 0 && new Set((w.pages_read ?? []).filter((n) => Number.isInteger(n) && n >= 1 && n <= pages)).size === pages;
  }
  if (level === 'partial') return true;
  const d = toSeconds(c.duration);
  const chapters = w.chapters ?? [];
  if (level === 'chapters') return chapters.length > 0 && chapters.every((x) => x.read === true);
  if (!d) return false;
  const text = coverage(w.text_ranges, d) >= 0.95 && str(w.text_source);
  const frames = maxGap(w.frames, d) <= (d >= 3600 ? d * 0.05 : 30);
  return { full: text && frames, text_only: text, frames_only: frames }[level] ?? false;
}

function atProblem(c, at) {
  if (!str(at)) return '没有写原片位置';
  if (c.kind==='article') return paragraphProblem(c,at);
  if (/^待核/.test(at)) return null;
  const p = parseAt(at);
  if (!p) return `位置写法看不懂：${at}`;
  const w = c.watch ?? {};
  if (p.paragraph) return '段落位置只适用于文章';
  if (p.page != null) {
    if (c.kind !== 'note') return `视频不该用页码：${at}`;
    return p.page >= 1 && p.page <= Number(c.pages) && (w.pages_read ?? []).includes(p.page) ? null : `${at} 不在已读页里`;
  }
  if (p.chapter) return (w.chapters ?? []).some((x) => x.read && x.title === p.chapter) ? null : `章节「${p.chapter}」不在已核对章节里`;
  if (c.kind === 'note') return `图文应写页码：${at}`;
  const d = toSeconds(c.duration);
  if (d && p.end > d) return `${at} 超出视频时长 ${c.duration}`;
  if (p.end < p.start) return `${at} 起止颠倒`;
  if (w.level === 'chapters' && (w.chapters ?? []).some((x) => {
    const pos = parseAt(x.at); return x.read && pos?.start <= p.start && pos.end >= p.end;
  })) return null;
  if (p.end > p.start) {
    const spans = (w.text_ranges ?? []).map(([a,b]) => [toSeconds(a),toSeconds(b)])
      .filter(([a,b]) => a != null && b != null && a < b).sort((a,b) => a[0]-b[0]);
    let edge=p.start;
    for (const [a,b] of spans) if (a<=edge && b>edge) edge=b;
    if (edge < p.end) return `${at} 时间段中间缺少连续观看依据，改用实际查到的时间点或完整区间`;
    return null;
  }
  const seen = (t) => (w.text_ranges ?? []).some(([a, b]) => t >= toSeconds(a) - 5 && t <= toSeconds(b) + 5)
    || (w.frames ?? []).some((x) => Math.abs(toSeconds(x) - t) <= 15);
  return seen(p.start) && seen(p.end) ? null : `${at} 不在实际看过的范围里`;
}

// 打开链接后，地址栏里的作品必须还是这一条。失效作品会自动跳到别的推荐视频。
function openedProblem(id, opened, kind) {
  if (!str(opened)) return '没有记录打开后的地址 opened_url，无法证明看的就是这条作品';
  const got = parseLink(opened, true)?.id;
  if (!got) return `opened_url 里看不出作品 ID：${opened}`;
  const type = parseLink(opened,true)?.type;
  if (got===id && kind==='article' && type!=='article') return '打开后的作品类型必须是文章';
  if (got === id && kind && kind !== 'unknown' && type !== 'unknown' && type !== kind) return '打开后的作品类型与原链接不一致，请核对真实播放器';
  return got === id ? null : `打开后变成了另一条作品（${got}），这条可能已失效，看到的内容不能记到它名下`;
}

// 已有明确落地地址、但落到其他作品或不符类型时，命令入口必须持久登记停机。
export function wrongLanding(run,review=false) {
  const answers=review?readJSONIf(f(run,'sample-review.json')):null;
  const rows=review?(Array.isArray(answers)?answers:answers?.items):loadBatches(run).cards;
  const expected=review?readJSONIf(f(run,'sample.json'))?.review:null;
  if(!Array.isArray(rows))return null;
  for(const row of rows){
    const address=review?row.opened_url:row.watch?.opened_url;
    const origin=review?expected?.find(q=>q.id===row.id)?.url:row.url;
    if(!workId(row.id)||!origin)continue;
    const source=parseLink(origin,true);
    if(!review&&source?.id&&source.id!==row.id)return '制卡错链 '+row.id+' 原链接指向不同作品 '+source.id;
    if(!str(address))continue;
    const issue=openedProblem(row.id,address,source?.type);
    if(issue&&/^https?:\/\//i.test(address.trim()))return (review?'回看':'制卡')+'错链 '+row.id+' '+issue;
  }
  return null;
}
export function checkCard(c,retained=null) {
  const errors = [], warns = [], asks = [];
  errors.push(...contentErrors(c),...watchErrors(c));
  const who = identify(c);
  if (!who.id) errors.push(who.problem);
  const origin = parseLink(c.url, true);
  if (!workId(c.id) || !origin?.id || c.id !== origin.id || who.id !== c.id) errors.push('作品 ID 必须直接取自完整原链接且与卡片 id 一致');
  if (origin?.type && origin.type !== 'unknown' && origin.type !== c.kind) errors.push('原链接类型与 kind 不一致');
  if (!str(c.url)) errors.push('缺少原链接');
  for (const [k, label] of [['title', '标题'], ['category', '主分类'], ['summary', '一句话摘要']]) if (!str(c[k])) errors.push(`缺少${label}`);
  for (const [k, label] of [['author', '作者'], ['published', '发布日期'], ['scenarios', '适用场景'], ['limits', '局限与时效']]) if (!str(c[k])) errors.push(`${label}为空，未知时请写“未提及”或“待核”`);
  if (str(c.category) && /[、,，;；|]/.test(c.category)) errors.push(`一张卡只能有一个主分类：${c.category}`);
  if (!['video', 'note','article'].includes(c.kind)) errors.push('kind 必须是 video、note 或 article');
  if (c.kind==='article') {
    if (origin?.type!=='article') errors.push('文章必须有可核实的 /article/ 原链接');
    errors.push(...articleErrors(c));
  }
  if (['promptText','keywords'].some(k=>c[k]!=null && typeof c[k]!=='string')) errors.push('promptText 和 keywords 应为字符串');
  if (c.tags!=null && (!Array.isArray(c.tags) || c.tags.some(t=>!str(t)))) errors.push('tags 必须为非空字符串构成的数组或空数组');
  if (c.kind === 'video' && toSeconds(c.duration) == null && !/^待核/.test(c.duration ?? '')) errors.push('缺少时长');
  if (c.kind === 'note' && !(Number.isSafeInteger(c.pages) && c.pages > 0)) errors.push('缺少有效的图文页数');
  if (c.kind === 'video' && toSeconds(c.duration) === 0) errors.push('视频时长必须大于零');
  const w = c.watch ?? {}, dur = toSeconds(c.duration);
  if (w.audio_heard != null && typeof w.audio_heard !== 'boolean') errors.push('audio_heard 必须为布尔值');
  if ((w.audio_heard === true || /听写|实际听到|收听|音频|音轨|口播|语音转写/.test(w.text_source ?? '')) && !str(w.audio_evidence)) errors.push('听到声音或使用音轨时需在 audio_evidence 说明工具、听到的区间和依据');
  if (/AI\s*(总结|摘要|概括)|智能总结|标题推断/i.test(w.text_source ?? '')) errors.push('AI 总结或标题不能作为原文依据');
  if ((w.text_ranges ?? []).length && !str(w.text_source)) errors.push('有文字区间却没有文字来源');
  for (const r of points(w.text_ranges)) {
    if (!Array.isArray(r) || r.length !== 2 || r.some((x) => toSeconds(x) == null) || toSeconds(r[1]) <= toSeconds(r[0]) || (dur && toSeconds(r[1]) > dur)) errors.push('文字区间无效或超出时长');
  }
  for (const frame of points(w.frames)) if (toSeconds(frame) == null || (dur && toSeconds(frame) > dur)) errors.push('截图位置无效或超出时长');
  if (c.kind === 'note' && (!Array.isArray(w.pages_read) || !w.pages_read.length || w.pages_read.some((p) => !Number.isSafeInteger(p) || p < 1 || p > c.pages))) errors.push('图文实际阅读页码为空或越界');
  for (const ch of points(w.chapters)) {
    const at = parseAt(ch.at);
    if (!str(ch.title) || at?.start == null || at.start > at.end || (dur && at.end > dur)) errors.push('章节需有标题和有效时间位置');
  }

  const level = c.watch?.level;
  if (!LEVELS[level]) errors.push(`观看情况 watch.level 必须是 ${Object.keys(LEVELS).join(' / ')}`);
  else if (!supports(c, level)) errors.push(`标为“${LEVELS[level]}”，但覆盖记录支撑不了这个说法`);
  if (who.id) { const e = openedProblem(who.id, c.watch?.opened_url, c.kind); if (e) errors.push(e); }
  const date = checkDate(who.id, c.published);
  if (date.problem) asks.push(date.problem);
  if (!calendar(c.published)) errors.push('发布日期须带四位年份且为有效日期，未核清前不能写入');
  else if (date.unknown) warns.push(date.unknown);
  if (level && level !== 'full' && !str(c.watch?.note)) errors.push('没有完整看完，需在 watch.note 写明看到哪里、依据是什么');

  if (!points(c.key_points).length) errors.push('核心知识点为空');
  for (const p of points(c.key_points)) {
    if (!str(p.text)) errors.push('有一条核心知识点没有内容');
    const e = atProblem(c, p.at);
    if (e) errors.push(`知识点「${String(p.text ?? '').slice(0, 16)}」：${e}`);
    if (/^待核/.test(p.at ?? '')) warns.push(`知识点「${String(p.text).slice(0, 16)}」的原片位置待核`);
  }
  const absence = (v) => typeof v === 'string' && /^(?:未提及|未看清|待核[：:].+)$/u.test(v.trim());
  if (!retained?.steps && !points(c.steps).length && !absence(c.steps)) errors.push('关键步骤需逐项写内容和位置，没有时请写“未提及”');
  for (const s of points(c.steps)) {
    if (!str(s.text)) errors.push('步骤缺少内容');
    const e = atProblem(c, s.at);
    if (e) errors.push(`步骤「${String(s.text ?? '').slice(0, 16)}」：${e}`);
  }

  if (!retained?.claims && !points(c.claims).length && !absence(c.claims)) errors.push('事实核查需逐项标明状态，没有可核查说法时请写“未提及”');
  for (const x of points(c.claims)) {
    const t = `说法「${String(x.text ?? '').slice(0, 16)}」`;
    if (!str(x.text)) errors.push('有一条说法没有内容');
    if (!CLAIM_STATUS.includes(x.status)) errors.push(`${t}：状态必须是 ${CLAIM_STATUS.join(' / ')}`);
    if (x.at || c.kind==='article') { const e = atProblem(c, x.at); if (e) errors.push(`${t}：${e}`); }
    if (x.status === '冲突' && !str(x.source)) errors.push(`${t}：标为冲突需提供来源`);
    if (x.status === '已核实') {
      if (!str(x.source) || !calendar(x.checked_at) || !str(x.scope)) errors.push(`${t}：标为已核实，需写独立来源、核验日期和支持范围`);
      else if (/douyin\.com/i.test(x.source)) errors.push(`${t}：抖音视频本身不能当作独立来源`);
    }
  }
  if (typeof c.risk?.avoid !== 'boolean') errors.push('风险标注 risk.avoid 必须写 true 或 false');
  else if (c.risk.avoid && !str(c.risk.reason)) errors.push('标了“不要碰”，但没有写原因');
  else if (!c.risk.avoid) {
    const hit = [cardText(c), JSON.stringify(c.steps ?? ''), JSON.stringify(c.claims ?? '')].join('\n').match(RISK_WORDS);
    if (hit) warns.push(`出现风险字眼“${hit[0]}”，但没有标“不要碰”，请人工判断`);
  }
  return { id: who.id, title: c.title, errors, asks, warns };
}

export function checkCards(run) {
  const { files, cards, skipped } = loadBatches(run);
  if (!files.length) throw new UserError('batches 文件夹里还没有批次文件');
  const targets = checkTargets(run);
  const want = new Map(targets.extract.map((x) => [x.id, x]));
  const updates = new Set(targets.update.map((x) => x.id));
  const issues = [], warns = [], seen = new Map();
  if (targets.update.length>0 && lockedAction('update') || cards.some(x=>lockedAction(x.action))) issues.push(issue(true,lockMessage));
  const list = [], invalid = new Set();
  const prior=f(run,'readback-before.json');
  const previous=updates.size && fs.existsSync(prior)?readbackSummary(prior).byId:new Map();
  for (const input of cards) {
    const initial = issues.length;
    const original=updates.has(input.id)?previous.get(input.id):null;
    const c=inheritUpdate(input,original);
    const r = checkCard(c,c._previous);
    if (c._previous?.riskReview) r.warns.push('原卡已标 ⚠️不要碰，保留原风险标签和原因，入库确认前请用户决定是否按保留方案继续。原因：'+(c.risk.reason||'原文无法识别，须核实'));
    if (c._previous?.claims || c._previous?.steps || c._previous?.core) r.warns.push('沿用旧卡内容，不当作本轮新增的核实依据');
    if (c._previous?.core && !c.key_points?.length) r.errors.push('原知识点无法解析出可回看的位置，请核实后补足位置，不能删掉旧知识点或猜填');
    const tag = `${c._batch} ${name(r)}`;
    r.errors.forEach((e) => issues.push(issue(true, `${tag}：${e}`)));
    r.asks.forEach((e) => issues.push(difference('date',r.id,1, `${tag}：${e}`)));
    r.warns.forEach((e) => warns.push(`${tag}：${e}`));
    if (!r.id) continue;
    if (seen.has(r.id)) issues.push(issue(true, `${tag}：与 ${seen.get(r.id)} 重复制卡`));
    else seen.set(r.id, c._batch);
    if (!want.has(r.id)) issues.push(issue(true, `${tag}：不在对账得出的提取名单里`));
    const target = want.get(r.id);
    const origin=parseLink(target?.url,true)?.type;
    if (target && origin!==c.kind && (origin==='article' || c.kind==='article')) issues.push(issue(true,tag+' 文章类型与对账链接不一致'));
    const origins = target?.folders ?? [];
    const key = (d) => `${folderNumber(d.folder_id) ?? ''}|${d.name ?? d}`;
    const folders = c.folders ?? origins;
    if (!Array.isArray(folders) || origins.some((d) => !folders.some((it) => key(it) === key(d)))) issues.push(issue(true, `${tag}：来源收藏夹记录不全`));
    const retitled=target?.title && target.title !== c.title, renamed=target?.author && target.author !== c.author;
    if (retitled && !renamed && clipped(target.title,c.title)) warns.push(tag+'：列表标题被截断，开头一致，已用原页完整标题');
    else if (retitled || renamed)
      issues.push(difference('identity',r.id,1, `${tag}：制卡标题或作者与对账记录不同，已按原页填写。对账记录是《${target.title}》 ${target.author}`));
    if (issues.slice(initial).some((i) => i.hard)) invalid.add(r.id);
    const effective={ ...c, folders, id: r.id, action: updates.has(r.id) ? 'update' : 'new' };
    if (!invalid.has(r.id)) {
      const main=renderMain(effective);
      if (splitBackup(main).tail) {
        issues.push(issue(true,tag+'：原卡保留内容为脚本生成的段落，不能在新正文中自行插入该标题'));
        invalid.add(r.id);
      }
      if (original) effective._previous.paragraphs=keepParagraphs(oldValues(original).markdown,main);
    }
    list.push(effective);
  }
  const skip = new Set();
  for (const s of skipped) {
    if (!want.has(String(s.id))) issues.push(issue(true, `${s.id} 跳过项不在提取名单里`));
    if (skip.has(String(s.id))) issues.push(issue(true, `${s.id} 跳过项重复`));
    skip.add(String(s.id));
    if (!s.reason) issues.push(issue(true, `${s.id} 没有制卡，也没有写原因`));
    if (seen.has(String(s.id))) issues.push(issue(true, `${s.id} 既有卡片又写了跳过`));
  }
  const todo = [...want.values()].filter((x) => !seen.has(x.id) && !skip.has(x.id));
  if (todo.length) issues.push(issue(true, `还有 ${todo.length} 条没有处理：${todo.slice(0, 10).map(name).join('、')}${todo.length > 10 ? ' 等' : ''}`));
  const levels = Object.fromEntries(Object.keys(LEVELS).map((k) => [k, list.filter((c) => c.kind!=='article' && !invalid.has(c.id) && c.watch?.level === k).length]));
  return { issues, warns, cards: list, skipped, todo, levels, invalid, batches: files.length };
}

// ---------- 4 写入清单 ----------
export const linklessKey = (it) => JSON.stringify([it.internalId || '', it.title, ...(it.url?[it.url]:[])]);
export function readbackSummary(file) {
  const report={ignored:[]};
  const items = loadItems(file,report);
  const byId = new Map(), dup = new Set();
  const internal = new Set(), duplicateInternal = new Set();
  for (const it of items) if (it.internalId) {
    if (internal.has(it.internalId)) duplicateInternal.add(it.internalId);
    internal.add(it.internalId);
  }
  for (const it of items) if (it.id) { if (byId.has(it.id)) dup.add(it.id); else byId.set(it.id, it); }
  return { items, byId, pageReceipt:report.pageReceipt, ignored:ignoredFields(items,report.ignored), duplicateInternal: [...duplicateInternal], dup: [...dup], noId: items.filter((i) => !i.id), total: items.length };
}

const describe = (it) => `第 ${it.rowNumber} 行 ${hitId(it)}${it.internalId?'（内部编号 '+it.internalId+'）':''}《${it.title||'无标题'}》`;
export function legacyGaps(rb) {
  return rb.items.flatMap(it=>{
    const missing=[];
    if (!it.riskKnown) missing.push('tags');
    if (!hasBody(bodyOf(it))) missing.push('body');
    if (!missing.length) return [];
    return [{id:hitId(it),title:it.title,internal_id:it.internalId??null,missing,version:fingerprint(it)}];
  });
}
const gapText = x=>`${x.id}${x.internal_id?'（内部编号 '+x.internal_id+'）':''}《${x.title||'无标题'}》缺少${x.missing.map(k=>k==='tags'?'标签字段':'正文').join('、')}`;
const sameGap = (x,y) => !!y && x.id===y.id && x.version===y.version && x.title===y.title && x.internal_id===y.internal_id && hash(x.missing)===hash(y.missing);
const checkedGap = (x,y) => sameGap(x,y) && credible(y.evidence,'legacy');
function reviewLegacy(run,rb,cards,issues,warns) {
  const previous=loadLedger(run).legacy_exceptions ?? [];
  const reviews=readJSONIf(f(run,'legacy-review.json'),{items:[]})?.items;
  if (!Array.isArray(reviews)) throw new UserError('legacy-review.json 需保留 items 数组');
  const pending=[], grants=[], used=new Set();
  for (const gap of legacyGaps(rb)) {
    const label=gapText(gap);
    if (cards.some(c=>c.id===gap.id && c.action==='new')) {issues.push(issue(true,label+'。本轮新增的卡不能豁免'));continue;}
    const saved=previous.find(x=>checkedGap(gap,x) && legacyAccepted(gap,x));
    if (saved) {grants.push(saved);warns.push(label+'，沿用已核实的同一张旧卡缺项登记');continue;}
    const found=reviews.filter(x=>checkedGap(gap,x));
    pending.push({...gap,evidence:found.length===1?found[0].evidence:''});
    if (found.length!==1) {
      issues.push(issue(true,label+'。请逐张核实并在 legacy-review.json 记录具体依据，再列入入库前的询问'));
    } else {
      used.add(found[0]); grants.push({...gap,evidence:found[0].evidence});
      issues.push(difference('legacy',hash([gap,found[0].evidence]),1,label+'，旧卡核实依据：'+found[0].evidence+'。须由用户在入库确认时接受'));
    }
  }
  if (reviews.some(x=>!used.has(x))) issues.push(issue(true,'旧卡核实记录有多余、重复、内容变化或证据不完整的条目，请对照当前清单复核'));
  return {pending,grants};
}
export function exportProblems(rb, allow, exceptions=[]) {
  const issues = [];
  const seen = new Set();
  for (const it of rb.items) {
    for (const msg of it.fieldErrors) issues.push(issue(true,describe(it)+'：'+msg));
    if (it.id && parseLink(it.url, true)?.id === it.id && !it.short) continue;
    if (knownLinkless(it, allow)) {
      if (seen.has(hitId(it))) issues.push(issue(true, `无链接卡身份重复：${hitId(it)}`));
      seen.add(hitId(it));
    } else issues.push(issue(true, `空链接或错链的卡《${it.title || '无标题'}》：${it.problem || '必须有可核对的原链接'}，不能当作已知无链接卡`));
  }
  for (const x of legacyGaps(rb)) if (!exceptions.some(y=>sameGap(x,y))) issues.push(issue(true,gapText(x)+'，没有匹配的旧卡缺项登记'));
  if (rb.duplicateInternal.length) issues.push(issue(true, `平台内部编号重复：${rb.duplicateInternal.join('、')}`));
  return issues;
}

export function buildPlan(run) {
  const c = checkCards(run);
  const p = loadParams(run);
  const inventory=checkInventory(run), targets=checkTargets(run);
  // 盘点、对账和制卡中留下的差异全部汇总到这里，入库前一次说明。
  const issues = [...inventory.issues,...targets.issues,...c.issues];
  const warns=[...targets.warns,...c.warns];
  const t = p.target ?? {};
  if (/[\r\n\u2028\u2029「」]/.test(t.space_name??'')) issues.push(issue(true,'目标空间名含换行或冲突的引号，不能唯一展示目标，请先核实'));
  if (!str(t.platform) || !str(t.space_name)) issues.push(issue(true, '目标平台或空间名称没有填写'));
  // 手填的可见范围没有任何依据，留着只会让人误以为已经核实。
  if('visibility' in t||'final_privacy_check' in p)issues.push(issue(true,'params.json 里的可见范围不再使用，请删除 target.visibility 和 final_privacy_check。私有依据只能用 privacy 登记平台原件'));
  let proof=null;
  try{proof=privacyProof(run,'before',{settled:false});}
  catch(e){issues.push(issue(true,'没有证据证明目标空间是私有的。'+e.message));}
  const auth = { new_space: '新建空间', existing_space: '并入已有空间' }[t.mode];
  if (!auth) issues.push(issue(true, 'target.mode 必须是 new_space 或 existing_space'));
  // 并入哪个已有空间写在唯一的问题里，不必提前另问。新建空间是平台操作，动手前须已有用户原话。
  else if ((t.mode==='new_space' || str(p.authorizations?.[t.mode])) && !replyPresent(p.authorizations?.[t.mode],t.mode,undefined,t.space_name)) issues.push(issue(true, `用户还没有明确同意“${auth}”（authorizations.${t.mode} 需填用户原话）。请重新询问，不得改写原话`));
  const before = readbackSummary(need(f(run, 'readback-before.json'), '写入前请先导出目标库现有卡片；空库写 []'));
  for (const x of c.cards) {
    if (x.action === 'new' && before.byId.has(x.id)) issues.push(issue(true, `${name(x)} 目标库里已经有了，不能再新增`));
    if (x.action === 'update' && !before.byId.has(x.id)) issues.push(issue(true, `${name(x)} 要扩卡，但目标库里找不到原卡`));
  }
  if(before.pageReceipt&&before.pageReceipt.space_id!==t.space_id)issues.push(issue(true,'写前分页来自其他空间。'));
  const legacy=reviewLegacy(run,before,c.cards,issues,warns);
  issues.push(...exportProblems(before, p.cards_without_link ?? [],legacyGaps(before)));
  for (const it of before.items) if (it.category.length!==1) issues.push(issue(true,describe(it)+' 缺少唯一主分类，写前须核实'));
  if (before.dup.length) issues.push(issue(true, `写前已有相同作品 ID 的重复卡：${before.dup.join('、')}。请先核实，不自动处理`));
  const ledger = loadLedger(run);
  const mismatch = Object.values(ledger.items).filter((x) => x.status === 'in_kb' && !before.byId.has(x.id));
  if (mismatch.length) issues.push(issue(true, `写前导出缺少底账里已有的 ${mismatch.length} 张卡，请核对目标与分页`));
  const exceptions = ledger.linkless ?? [];
  if (exceptions.length && hash(exceptions.slice().sort()) !== hash(before.noId.map(linklessKey).sort()))
    issues.push(issue(true, '已登记的无链接卡与写前导出名单不一致'));
  const previous = targets.twins;
  const pairs = previous.map(([a,b]) => [a.id,b.id].sort().join('/'));
  const earlier = [...before.byId.values()];
  for (const x of c.cards) {
    for (const y of earlier) if (sameWork(x, y) && !pairs.includes([x.id,y.id].sort().join('/'))) {
      issues.push(difference('twin',x.id+'/'+y.id,2, `${name(x)} 与 ${name(y)} ${matchReason(x,y)}。拟分别保留`));
    }
    // 没有作品链接的旧卡按标题和作者提醒，避免把同一内容重复收进库。
    for (const y of before.noId) if (titleKey(y.title) && titleKey(y.title)===titleKey(x.title) && (!y.author || titleKey(y.author)===titleKey(x.author)))
      issues.push(difference('twin',x.id+'/'+hitId(y),2, `${name(x)} 与没有作品链接的旧卡 ${describe(y)} 标题作者相同，可能是同一内容。拟照常新增，不改旧卡`));
    earlier.push(x);
  }
  const known = t.existing_categories;
  if (!Array.isArray(known)) issues.push(issue(true, '没有填写目标库现有分类（target.existing_categories），空库写 []'));
  const cats = Object.create(null);
  for (const x of c.cards) cats[x.category] = (cats[x.category] ?? 0) + 1;
  const changes=[];
  for (const x of c.cards) if (x.action==='update' && before.byId.has(x.id) && !c.invalid.has(x.id)) {
    const old=before.byId.get(x.id), diff=updateDiff(x,old,renderFields(x,old));
    for (const e of diff.errors) issues.push(issue(true,name(x)+' '+e));
    changes.push(diff);
  }
  const filing={mode:p.filing?.mode??'muse_only'};
  if(!['both','muse_only'].includes(filing.mode)||!p.filing||Object.keys(p.filing).some(k=>k!=='mode'))issues.push(issue(true,'入夹模式 filing.mode 只能是 muse_only 或 both，禁止其他动作。'));
  if(filing.mode==='both')for(const x of c.cards){
    if(/^(?:待核|未提及|未知)|[\r\n「」]/.test(x.category))issues.push(issue(true,name(x)+' 主分类没有核实'));
    const original=inventory.works.get(x.id);
    if(inventory.inv.scope==='all'&&Array.isArray(x.folders)&&x.folders.length!==original?.folders?.length)
      issues.push(issue(true,name(x)+' 原归属与完整盘点不符'));
  }
  const plan = {
    run_id:runId(run),before_privacy:proof?digest(proof):null,changes,filing,
    target: { platform: t.platform, space_id:t.space_id, space_name: t.space_name, mode: t.mode, visibility: proof?'private':undefined },
    before_total: before.total, before_pages:before.pageReceipt, ignored_fields:before.ignored, mapping_hash:configHash,
    sources:hash([readJSON(f(run,'inventory.json')),readJSON(f(run,'targets.json')),p.scope,p.expected_count,ledger]),
    legacy_exceptions:legacy.grants, unavailable_rows:inventory.unavailableRows,
    new: c.cards.filter((x) => x.action === 'new').map((x) => x.id),
    update: c.cards.filter((x) => x.action === 'update').map((x) => x.id),
    categories: cats,
    new_categories: Object.keys(cats).filter((k) => !(known ?? []).includes(k)),
    risk: c.cards.filter((x) => isRisk(x.risk)).map((x) => x.id),
    content_hash: hash(c.cards), before_hash: hash(before.items.map(it=>[it.raw,it.sourceFields])),
    skipped_hash: hash(c.skipped), params_hash: hash([t, p.authorizations, p.cards_without_link, p.depth, p.materials]),
  };
  const entries=differences(issues);
  plan.differences={count:entries.length,digest:entries.length?hash(entries):null};
  plan.question=writingQuestion(plan);
  return { issues, warns, proof, inventory, targets, invalid:c.invalid, pendingLegacy:legacy.pending, plan, cards: c.cards, skipped: c.skipped, levels: c.levels };
}

// ---------- 入库前唯一一次确认 ----------
export const loadConfirmation = (run) => readJSONIf(f(run, 'confirmation.json'));

// 盘点和对账只作自动检查。没有必须解决的问题就继续往下做，差异留到入库前一次说明。
export function readyFor(run,step) {
  const checks=step==='targets'?[['盘点',checkInventory]]:[['盘点',checkInventory],['对账名单',checkTargets]];
  return checks.flatMap(([label,fn])=>fn(run).issues.filter(i=>i.hard).map(i=>label+'：'+i.msg));
}

// 正在重新核实私有时先不看 settled，否则永远登记不了新的结果。
export function gate(run,settled=true) {
  const c=loadConfirmation(run);
  if (!c) return ['入库前的确认还没有得到用户回复'];
  if (c.run_id!==runId(run)) return ['入库确认来自不同轮次，请重新确认'];
  if (!str(c.quote) || !str(c.at) || !str(c.stamp)) return ['入库确认缺少回复或记录'];
  let r;
  try { r=buildPlan(run); } catch (e) { return ['入库确认之后，资料变了或无法核对。'+e.message]; }
  if (hash(r.plan)!==c.stamp) return ['入库确认之后，清单又变了，需要重新展示并确认'];
  try { inspectPlanFile(run,{plan:c.stamp}); } catch (e) { return [e.message]; }
  if (replyProblem(c.quote,c.asked,writeCount(r.plan),r.plan.before_total,differences(r.issues.filter(i=>!i.hard)).map(d=>d.kind)))
    return ['入库确认未获明确同意或数量不一致，请重新询问并保留原话'];
  const reason=questionProblem(c.asked,r.plan);
  if (reason || c.seal!==confirmationSeal(c)) return ['入库确认的问题或回复已变化，需要重新确认。'+(reason??'')];
  if (blocked(r) || !matchesAcceptance(r,c.accepted)) return ['入库确认仍有未解决或未明确接受的问题'];
  const open=settled&&unsettled(run);
  return open?[open]:[];
}

// ---------- 5 写后比对 ----------
export function plannedRender({cards,plan},before) {
  const fields=new Map(cards.map(c=>[c.id,renderFields(c,before.byId.get(c.id))]));
  const manifest={run_id:plan.run_id,plan:hash(plan),plan_file:'write-plan.json',cards:cards.map(c=>({
    id:c.id,sourceUrl:c.url,title:c.title,category:c.category,action:c.action,
    internal_id:before.byId.get(c.id)?.internalId??null,risk:c.risk.avoid,
    body:c.id+'.md',fields:c.id+'.json',fields_digest:hash(fields.get(c.id)),digest:hash(renderCard(c))
  }))};
  return {manifest,fields};
}

// 入库确认及其后续步骤均须有实际展示过的同一份计划。
export function inspectPlanFile(run,manifest) {
  const local=f(run,'write-plan.json');
  if (!fs.existsSync(local) || hash(readJSON(local))!==manifest.plan)
    throw new UserError('write-plan.json 缺失或与本轮计划不一致，先核对并重新运行 plan，必要时重新确认，再重新运行 render');
}

// 这里只读文件。重算计划用于对照，绝不回填缺失或被改动的文件。
function checkedRender(run,prepared,before) {
  const dir=f(run,'rendered'), expected=plannedRender(prepared,before);
  const fields=new Map();
  let file='manifest.json';
  try {
    const manifest=readJSON(f(dir,file));
    inspectPlanFile(run,manifest);
    if (hash(manifest)!==hash(expected.manifest)) throw new UserError('清单与当前计划不一致');
    for (const item of expected.manifest.cards) {
      file=item.fields;
      const stored=readJSON(f(dir,file));
      if (hash(stored)!==item.fields_digest) throw new UserError('字段文件与清单或本轮计划不一致');
      file=item.body;
      if (hash(readText(f(dir,file)))!==item.digest) throw new UserError('整卡正文与清单不一致');
      fields.set(item.id,stored);
    }
  } catch (error) {
    throw new UserError('渲染校验失败 rendered/'+file+'。'+error.message+'。先停止写入，核对当前计划和确认记录后重新运行 render，不得自动补文件。');
  }
  return fields;
}
function comparisonBody(it) {
  return typeof it.sourceFields?.[mapping.write.markdown]==='string' && it.sourceFields[mapping.write.markdown].trim()
    ? withoutTitle(bodyOf(it),it.title) : bodyOf(it);
}
const flat = (s) => String(s ?? '').replace(/\s+/g, '');
function fingerprint(it) {
  return hash([it.id,it.internalId,it.title,it.author,it.url,it.category,it.riskKnown,it.risk,it.labels?.slice().sort(),it.keywords,it.folders,publication(it),bodySignature(comparisonBody(it)),splitBackup(it.sourceFields?.[mapping.write.markdown]).tail]);
}

// 比对未获准改动的原始列，保留 fingerprint 供旧卡缺项登记和历史扩写测试使用。
// 作品按原作 ID 找，资料卡只按内部编号找，不以同名或相同内容代替。
export function compareOld(before,after,planned,issues) {
  const byInternal=new Map(after.noId.filter(i=>i.internalId).map(i=>[i.internalId,i]));
  const known=new Set(before.noId.map(i=>i.internalId));
  const changes=[];
  const untouched=before.items.filter(it=>!it.id || !planned.has(it.id));
  for (const old of untouched) {
    const got=old.id?after.byId.get(old.id):byInternal.get(old.internalId);
    const columns=got?changedColumns(old.sourceFields,got.sourceFields):['整卡缺失或内部编号改变'];
    if (!columns.length) continue;
    const who=old.id?'未计划改动的旧卡发生变化':'未计划改动的旧卡（无链接卡或外部资料）发生变化';
    issues.push(issue(true,who+'：'+describe(old)+'，列：'+columns.join('、')));
    changes.push({id:hitId(old),internal_id:old.internalId??null,columns});
  }
  for(const it of after.noId) if (!it.internalId || !known.has(it.internalId))
    issues.push(issue(true,'无链接卡名单发生变化，清单外资料或缺少内部编号：'+describe(it)));
  return {checked:untouched.length,changes};
}
export const oldSummary=x=>`旧卡 ${x.checked} 张逐列比对，变化 ${x.changes.length} 张`;

// 只在正文对应小节内核对，不允许其他字段里的同名文字掩盖漏写。
export function writtenProblems(c, got, fields=renderFields(c)) {
  if (!got) return ['未找到卡片'];
  const errors = fieldProblems(fields,got.sourceFields);
  if (got.id !== c.id || parseLink(got.url, true)?.id !== c.id || got.short) errors.push('原链接缺失或不匹配');
  if (got.type !== 'unknown' && got.type !== c.kind) errors.push('原链接类型不匹配');
  if (flat(got.title) !== flat(c.title)) errors.push(`标题对不上，库里是《${got.title}》`);
  if (str(c.keywords) && flat(got.keywords)!==flat(c.keywords)) errors.push('检索关键词不一致');
  if (Array.isArray(c.tags) && c.tags.some(t=>!/^(?:⚠\uFE0F?\s*)?不要碰$/.test(t) && !got.labels?.includes(t))) errors.push('缺少指定的非风险标签');
  if (got.author && flat(got.author) !== flat(c.author)) errors.push('作者字段不一致');
  if (pick(got.raw,'published') && calendar(publication(got)) !== calendar(c.published)) errors.push('发布日期字段不一致');
  if (got.category.length !== 1 || got.category[0] !== c.category) errors.push(`主分类应为 ${c.category}，库里是 ${got.category.join('、') || '空'}`);
  if (!got.riskKnown) errors.push('导出里没有风险标注或标签，没法核对');
  else if (got.risk !== isRisk(c.risk)) errors.push(`“不要碰”标识应为${isRisk(c.risk) ? '有' : '无'}，库里相反`);
  const text = comparisonBody(got);
  if (!hasBody(text)) errors.push('导出里没有正文，没法核对');
  else {
    const details=compareFields(renderMain(c),text,{作者:got.author,标题:got.title,发布日期:pick(got.raw,'published'),主分类:got.category[0],原链接:got.url});
    const absent=details.mismatched;
    if (absent.length) errors.push(`有 ${absent.length} 处内容没有写进库里或与确认内容不同：${absent.join('、')}`);
    const note=flat(plainLine(c.watch.note));
    if (c.watch.level !== 'full' && (!details.watch.length || !details.watch.every(lines=>lines.join('').includes(note)))) errors.push('未完整看完的说明没有写进正文的观看情况');
  }
  return errors;
}

// 续跑只识别真正完成、确定未写和冲突三种情况。冲突时不能直接重试。
function compareResume(run,{prepared,before,fields},rb) {
  const {cards,plan}=prepared;
  const issues = exportProblems(rb, loadParams(run).cards_without_link ?? [],plan.legacy_exceptions);
  if(rb.pageReceipt&&rb.pageReceipt.space_id!==plan.target.space_id)issues.push(issue(true,'续写分页来自其他空间。'));
  const done = [], todo = [];
  if (rb.dup.length) issues.push(issue(true, `库内已有重复卡：${rb.dup.join('、')}`));
  const planned = new Set(cards.map((c) => c.id));
  const oldComparison=compareOld(before,rb,planned,issues);
  for (const id of rb.byId.keys()) if (!planned.has(id) && !before.byId.has(id)) issues.push(issue(true, `出现清单外卡片：${id}`));
  for (const c of cards) {
    const got = rb.byId.get(c.id), original = before.byId.get(c.id);
    if (original?.internalId && original.internalId !== got?.internalId) { issues.push(issue(true, `${name(c)} 要更新的卡片内部编号变化`)); continue; }
    const problems=writtenProblems(c,got,fields.get(c.id));
    if (!problems.length && !got.fieldErrors.length) done.push(c);
    else if ((c.action === 'new' && !got && !blocked({issues})) || (got && original && fingerprint(got) === fingerprint(original) && hash(got.sourceFields)===hash(original.sourceFields))) todo.push(c);
    else issues.push(issue(true, `${name(c)} 内容不完整或出现冲突，不能重复写入或覆盖。${problems.join('、')}`));
  }
  return { issues, done, todo, cards, oldComparison, ignored:rb.ignored };
}

// 只有 CLI 的 resume 可以保存首张证据。verify、report 和 commit 均重新读完整快照，不能用最终导出补证。
const receiptFile='first-write.json';
const extensions=['.json','.jsonl','.csv','.tsv'];
const firstSnapshot=ext=>'first-readback'+ext;
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const firstOnly=state=>ok(state) && state.done.length===1 && state.todo.length===state.cards.length-1 &&
  state.oldComparison.changes.length===0;

function checkFirst(run,ctx,rb,issues,state=null) {
  const {prepared}=ctx, {plan,cards}=prepared;
  if (!cards.length) return null;
  const saved=journal(run).events.find(x=>x.type==='first'&&x.run_id===plan.run_id);
  if(!saved&&cards.length===1&&!state&&!fs.existsSync(f(run,receiptFile)))return null;
  const stop=message=>{ issues.push(issue(true,'首张回读证据无效：'+message+'。立即停下核实，不得根据最终导出补签。'));return null; };
  const target=f(run,receiptFile);
  const exists=fs.existsSync(target);
  if (!exists) {
    if(saved)return stop('工作目录中已有首张记录，本轮证据文件丢失');
    if (extensions.some(ext=>fs.existsSync(f(run,firstSnapshot(ext))))) return stop('有孤立快照但缺少记录');
    if (state && firstOnly(state)) {
      const first=rb.byId.get(state.done[0].id);
      if (!first?.internalId) return stop('没有可核对的内部编号');
      state.candidate={work_id:first.id,internal_id:first.internalId};
      return null;
    }
    return stop('多张计划必须先只写 1 张并调用 resume，未找到 first-write.json');
  }
  try {
    const {seal,...r}=readJSON(target);
    if(r.run_id!==plan.run_id)return stop('首张与确认的轮次不同');
    if (r.plan_hash!==hash(plan)) return stop('不是当前计划');
    if (r.approval_hash!==hash(loadConfirmation(run))) return stop('不是本次入库确认');
    if (!r.work_id || !r.internal_id || !cards.some(c=>c.id===r.work_id)) return stop('作品或内部编号不全');
    if (!str(r.at) || !Number.isFinite(Date.parse(r.at)) || new Date(r.at).toISOString()!==r.at) return stop('记录时间无效');
    if (!extensions.includes(r.ext)) return stop('快照类型无效');
    if (seal!==hash(r)) return stop('记录内容改变');
    const snap=f(run,firstSnapshot(r.ext));
    if (!fs.existsSync(snap) || r.export_sha256!==sha256(fs.readFileSync(snap))) return stop('原始导出快照缺失或被改动');
    const original=readbackSummary(snap);
    const prior=compareResume(run,ctx,original);
    if (!firstOnly(prior) || prior.done[0].id!==r.work_id || original.byId.get(r.work_id)?.internalId!==r.internal_id)
      return stop('快照未证明当时恰好核对 1 张、其余待写且原库未动');
    if (rb.byId.get(r.work_id)?.internalId!==r.internal_id) return stop('本次未找到首张原卡或内部编号已改变');
    if(!saved||saved.record_hash!==digest(r))return stop('与工作目录独立登记的首张记录不一致');
    return r;
  } catch(e) { return stop(e.message); }
}

export function resumeState(run,file) {
  const prepared=buildPlan(run);
  const before=readbackSummary(f(run,'readback-before.json'));
  const fields=checkedRender(run,prepared,before);
  const ctx={prepared,before,fields}, rb=readbackSummary(file);
  const state=compareResume(run,ctx,rb);
  if (!state.done.length && ok(state)) state.issues.push(issue(true,'尚未写首张，尚未核实首张卡。禁止批量写入或盲目重试，先核实实际状态。'));
  state.first=checkFirst(run,ctx,rb,state.issues,state);
  return state;
}

// 将刚验证的同一份字节独占写入本轮目录。任何残缺文件、变化或竞争写入都停下，不覆盖旧证据。
export function resumeAndRecord(run,file) {
  const problems=gate(run);
  if (problems.length) throw new UserError(problems.join('，'));
  const proof=privacyProof(run,'resume',{readback:file,current:true,recent:true,consume:true});
  const bytes=fs.readFileSync(file);
  if(sha256(bytes)!==proof.readback_sha256)throw new UserError('私有复核对应的导出发生变化，停止。');
  const state=resumeState(run,file);
  if (!ok(state) || !state.candidate) return state;
  const ext=path.extname(file).toLowerCase();
  if (!extensions.includes(ext) || !bytes.equals(fs.readFileSync(file))) throw new UserError('首张原始导出类型不支持或核对中发生变化，停止');
  const record={...state.candidate,run_id:runId(run),resume_proof:digest(proof),plan_hash:hash(readJSON(f(run,'write-plan.json'))),
    approval_hash:hash(loadConfirmation(run)),ext,export_sha256:sha256(bytes),at:new Date().toISOString()};
  const options={flag:'wx',mode:0o600};
  fs.writeFileSync(f(run,firstSnapshot(ext)),bytes,options);
  fs.writeFileSync(f(run,receiptFile),JSON.stringify({...record,seal:hash(record)},null,2)+'\n',options);
  append(live(run),'first',{work_id:record.work_id,record_hash:digest(record)});
  const checked=resumeState(run,file);
  checked.saved=ok(checked) && !!checked.first;
  return checked;
}

export const firstSummary=r=>`首张已核对，作品 ${r.work_id}，内部编号 ${r.internal_id}，时间 ${r.at}，导出 SHA-256 ${r.export_sha256}`;

export function verify(run) {
  const prepared=buildPlan(run), {plan,cards}=prepared;
  const before = readbackSummary(need(f(run, 'readback-before.json'), '缺少写入前的导出'));
  const fields=checkedRender(run,prepared,before);
  const after = readbackSummary(need(f(run, 'readback-after.json'), '写入后请重新导出目标库全部卡片'));
  const p = loadParams(run);
  const retained=plan.legacy_exceptions.filter(x=>!plan.update.includes(x.id));
  const issues = exportProblems(after, p.cards_without_link ?? [],retained), warns = [];
  if(after.pageReceipt&&after.pageReceipt.space_id!==plan.target.space_id)issues.push(issue(true,'写后分页来自其他空间。'));
  for (const x of retained) warns.push(gapText(x)+'。已登记，缺失内容不作已核实或无风险处理');
  const bad = (m) => issues.push(issue(true, m));
  const planned = new Map(cards.map((c) => [c.id, c]));
  const show = (ids) => ids.slice(0, 20).map((id) => name(planned.get(id) ?? after.byId.get(id) ?? before.byId.get(id) ?? { id })).join('、') + (ids.length > 20 ? ' 等' : '');

  const missing = [...planned.keys()].filter((id) => !after.byId.has(id));
  const extra = [...after.byId.keys()].filter((id) => !before.byId.has(id) && !plan.new.includes(id));
  const lost = [...before.byId.keys()].filter((id) => !after.byId.has(id));
  const newDup = after.dup.filter((id) => !before.dup.includes(id));
  const oldDup = after.dup.filter((id) => before.dup.includes(id));
  if (missing.length) bad(`缺失 ${missing.length} 条：${show(missing)}`);
  if (extra.length) bad(`多出 ${extra.length} 条不在清单里的卡：${show(extra)}`);
  if (lost.length) bad(`原有卡片少了 ${lost.length} 条：${show(lost)}`);
  if (newDup.length) bad(`本轮产生重复卡 ${newDup.length} 条：${show(newDup)}`);
  if (oldDup.length) warns.push(`写入前就有的重复卡 ${oldDup.length} 条：${show(oldDup)}`);

  const oldComparison=compareOld(before,after,planned,issues);
  for (const [id, old] of before.byId) {
    const got = after.byId.get(id);
    if (got && old.internalId && got.internalId !== old.internalId) bad(`${name(old)} 平台内部编号发生变化，需检查是否错误地重建原卡`);
  }

  const want = before.total + plan.new.length;
  if (after.total !== want) bad(`总卡数应为 ${before.total} + ${plan.new.length} = ${want}，实际 ${after.total}`);

  for (const [id, c] of planned) {
    const got = after.byId.get(id);
    if (got) for (const msg of writtenProblems(c, got, fields.get(id))) bad(`${name(c)} ${msg}`);
  }
  const first=checkFirst(run,{prepared,before,fields},after,issues);
  const unknownRisk=after.items.filter(it=>!it.riskKnown).length;
  const cats = Object.create(null);
  let multi = 0;
  for (const it of after.items) { if (it.category.length !== 1) multi++; else cats[it.category[0]] = (cats[it.category[0]] ?? 0) + 1; }
  const sum = Object.values(cats).reduce((a, b) => a + b, 0);
  if (multi) bad(`${multi} 张卡没有主分类，或不止一个主分类，所以分类之和 ${sum} 不等于总数 ${after.total}`);
  const classifications=cards.map(c=>{
    const actual=after.byId.get(c.id)?.sourceFields?.[mapping.write.category];
    return `Muse 主分类 ${c.id} 预期 ${c.category}，回读 ${JSON.stringify(actual)??'缺失'}，${actual===c.category && !after.dup.includes(c.id)?'一致':'不一致或不唯一'}`;
  });
  return { issues, warns, oldComparison, first, classifications, ignored:after.ignored, unknownRisk, before: before.total, after: after.total, added: plan.new.length, updated: plan.update.length, missing, extra, lost, newDup, categories: cats, risk: after.items.filter((i) => i.riskKnown && i.risk).length };
}

// ---------- 6 搜索与回看 ----------
export function sampleStamp(run) {
  return hash([loadConfirmation(run)?.stamp, readJSON(f(run,'readback-after.json'))]);
}
export function sampleSheet(run) {
  const s = readJSON(need(f(run,'sample.json'),'请先运行 sample 抽题'));
  const { seal, ...content } = s;
  if (!seal || seal !== hash(content) || !Array.isArray(s.review) || !s.review.length ||
      s.keywords?.length !== 3 || !s.no_result_keyword) throw new UserError('抽题文件不完整或已更改，不能用改过的题目验收');
  if (s.input_stamp !== sampleStamp(run)) throw new UserError('写入清单或回读导出已变化，旧抽题失效，请复核后重新抽题');
  return s;
}
export function checkSearch(run) {
  const s = sampleSheet(run);
  const r = readJSON(need(f(run,'search-results.json'),'请记录实际搜索结果'));
  const after = readbackSummary(need(f(run,'readback-after.json'),'缺少写入后的导出'));
  const issues = [], warns = [], rows = [], reviewed=[];
  const library=new Map(after.items.map(it=>[hitId(it),it]));
  const bad = (msg) => issues.push(issue(true,msg));
  // 在导出数据上复算只是拿导出跟自己比，证明不了页面能搜到。
  if (r?.tested_on!=='page' || !credible(r?.entry,'search') || /复算|推算|导出|脚本|本地计算/.test(r.entry))
    bad('搜索没有在平台页面实测。tested_on 须为 page，entry 写明实际使用的搜索入口和操作所见');
  else if (/门面|3D/i.test(r.entry)) bad('门面搜索只显示前几条，不能用于验收，请改用'+mapping.search.entry);
  const compare = (label, expected, got, riskFilter=false) => {
    if (!got || !Array.isArray(got.ids)) { bad(`${label}：没有实际结果或 ids 格式不对`); return; }
    if (got.ids.some((x) => !str(x))) bad(`${label}：命中标识须为字符串`);
    const ids = uniq(got.ids);
    if (ids.length !== got.ids.length) bad(`${label}：实际名单有重复，需检查分页`);
    const miss = expected.filter((id) => !ids.includes(id));
    const extra = ids.filter((id) => !expected.includes(id));
    if (miss.length) bad(`${label}：应命中 ${expected.length} 张，漏了 ${miss.length} 张：${miss.slice(0,10).join('、')}。请核对是否用了${mapping.search.entry}、是否翻完`);
    const reviews=got.extra_reviews ?? [];
    if (!Array.isArray(reviews)) bad(label+'：extra_reviews 应为逐张核实数组');
    else {
      if (reviews.some(x=>!extra.includes(x?.id))) bad(label+'：核实记录含本题多命中名单以外的卡');
      for (const id of extra) {
        const it=library.get(id), line=`${label}：多命中 ${id}`;
        const matches=reviews.filter(x=>x?.id===id);
        if (!it) bad(line+'，不在已回读全库中，不能接受');
        else if (riskFilter && it.riskKnown) bad(line+'，与已知风险标签矛盾，必须复核');
        else if (matches.length!==1 || !credible(matches[0].evidence,'search'))
          bad(line+'，须逐张记录一次实际核实依据，不接受推测、未打开或空泛的说明');
        else reviewed.push({label,id,title:it.title,evidence:matches[0].evidence.trim()});
      }
    }
    if (got.all_pages_read !== true) bad(`${label}：没有确认全部分页都读完，总数待核`);
    if (got.total_source === 'counted') {
      if (got.reported_total !== null) bad(`${label}：逐页计数时 reported_total 必须为 null，不能使用全库 total`);
      else if (got.all_pages_read === true) warns.push(`${label}：平台不显示命中总数，${ids.length} 张是翻完结果数出来的`);
    } else if (got.total_source && got.total_source !== 'page') bad(`${label}：总数来源应为 page 或 counted`);
    else if (!Number.isSafeInteger(got.reported_total) || got.reported_total < 0) bad(`${label}：没有记录页面显示的命中总数`);
    else if (got.reported_total !== ids.length) bad(`${label}：页面显示 ${got.reported_total} 条，只读到 ${ids.length} 条，还有 ${Math.abs(got.reported_total - ids.length)} 条待核`);
    rows.push({ label, expected: expected.length, actual: ids.length });
  };
  if (!Array.isArray(r?.keywords) || r.keywords.length !== 3) throw new UserError('搜索答题表格式不对，需保留三条题目');
  for (const [i,k] of s.keywords.entries()) {
    const got = r.keywords[i];
    if (got?.keyword !== k.keyword || (got.field && got.field !== k.field)) bad(`第 ${i+1} 题与原搜索关键词不符`);
    compare(`${k.field}关键词“${k.keyword}”`, k.expected_ids, got);
  }
  compare('“不要碰”筛选',after.items.filter(it=>it.riskKnown && it.risk).map(hitId),r.risk_filter,true);
  const limited=legacyGaps(after);
  if (limited.length) warns.push('旧卡缺项限制了可核查范围：'+limited.map(gapText).join('、')+'。未把标签未知当作无风险，缺正文项只检查实际可检索内容');
  // 写入已经得到同意，多命中只是搜索范围较宽。逐张核实后如实写进报告，不再追加询问。
  if (reviewed.length) warns.push('额外命中 '+reviewed.length+' 张，已逐张核实：'+reviewed.map(x=>x.label+' '+x.id+'《'+x.title+'》 '+x.evidence).join('；'));
  if (r.no_result?.keyword !== s.no_result_keyword || r.no_result?.empty_state_shown !== true)
    bad(`无结果提示没有实测（关键词 ${s.no_result_keyword}）`);
  return { issues, warns, rows, reviewed };
}

export function checkReview(run) {
  const s = sampleSheet(run);
  const r = readJSON(need(f(run,'sample-review.json'),'请逐张回原片核对后写入结果'));
  const answers = Array.isArray(r) ? r : r?.items;
  if (!Array.isArray(answers)) throw new UserError('回看记录格式不对：应为数组或含 items 数组的对象');
  const issues = [];
  const bad = (msg) => issues.push(issue(true,msg));
  const known = new Set(s.review.map((q) => q.id));
  const byId = new Map();
  for (const a of answers) {
    if (!workId(a?.id) || !known.has(a.id) || byId.has(a.id)) bad(`回看记录格式不对：ID 错误、重复或不在抽题中（${a?.id ?? '缺 ID'}）`);
    else byId.set(a.id,a);
  }
  for (const q of s.review) {
    const got = byId.get(q.id);
    if (!got || (got.matches === null && !str(got.seen) && !str(got.opened_url))) bad(`${q.id} 还没有回看`);
    else if (typeof got.matches !== 'boolean' || !str(got.seen) || ['title','at','claim'].some((k) => k in got && got[k] !== q[k]))
      bad(`${q.id} 的记录格式不对：保留题干，matches 要写 true 或 false，seen 要写实际看到的内容`);
    else if (parseLink(q.url,true)?.type==='article' && got.at!==q.at) bad(q.id+' 文章回看格式不对，须保留抽中的段落位置');
    else if (openedProblem(q.id,got.opened_url,parseLink(q.url,true)?.type)) bad(`${q.id} ${openedProblem(q.id,got.opened_url,parseLink(q.url,true)?.type)}`);
    else if (got.reopened !== true) bad(q.id+' 没有重新打开原链接。沿用提取时的记录不算回看，等能打开时再核对');
    else if (got.matches !== true) bad(`${q.id} 与原片不符：${got.seen}。请追查同批同类卡片，修正后重新验收`);
    else if(copied(got.seen,q))bad(q.id+' 照抄题目原文不能作为回看证据');
    else if (!credible(got.seen,'review')) bad(q.id+' 需要具体回看证据，推测、没看清或没有打开均不算核实');
  }
  const shapes=s.review.map(q=>observationShape(byId.get(q.id)?.seen)).filter(Boolean);
  if(new Set(shapes).size!==shapes.length)
    bad('有回看题写了相同的观察，或只换了时间和序号。请逐张写明该位置的具体所见');
  return { issues, total:s.review.length };
}

// ---------- 写入正文 ----------
// 由脚本生成正文，写入时照搬，避免漏字段。
function renderMain(c) {
  const list=renderList;
  const claims = Array.isArray(c.claims) ? ['作者宣称','已核实','待核','冲突','未看清'].map((status) => {
    const data = c.claims.filter((x) => x.status === status);
    if (!data.length && !['作者宣称','已核实'].includes(status)) return '';
    return `**${status === '已核实' ? '已核实事实' : status}**\n` + (data.map(renderEntry).join('\n') || '无');
  }).filter(Boolean).join('\n\n') : c.claims;
  const w = c.watch;
  const evidence = c.kind==='article'?articleEvidence(c):[w.text_source, w.audio_evidence, w.pages_read?.length && `已读页 ${w.pages_read.join('、')}`].filter(Boolean).join('，');
  const base = [
    `- 标题：${c.title}`, `- 作者：${c.author}`, `- 发布日期：${c.published}`,
    c.kind==='article' ? (c.paragraphs==null?'- 篇幅：文章，总段数待核':`- 篇幅：文章 ${c.paragraphs} 段`) :
      c.kind === 'note' ? `- 篇幅：${c.pages} 页` : `- 时长：${c.duration}`,
    `- 原链接：${c.url}`, `- 作品 ID：${c.id}`, `- 来源收藏夹：${(c.folders ?? []).map((d) => d.name ?? d).join('、') || '未入夹'}`,
    `- 主分类：${c.category}`, c.kind==='article' ? `- 阅读情况：${w.level==='full'?'完整读完':'未读完'}${w.note?'。'+w.note:''}` :
      `- 观看情况：${LEVELS[w.level]}${w.note ? `。${w.note}` : ''}`,
    evidence && `- 所据材料：${evidence}`,
    c._previous?.keywords && `- 检索关键词：${c._previous.keywords}`,
    c._previous?.tags?.length && `- 标签：${c._previous.tags.join('、')}`,
  ].filter(Boolean).join('\n');
  return [
    `一句话摘要：${c.summary}`, `## 基础信息\n${base}`,
    `## 核心知识点\n${c._previous?.core ?? list(c.key_points)}`, `## 关键步骤或模板\n${c._previous?.steps ?? list(c.steps)}`+(c.promptText?`\n\n### 可复用提示词\n${c.promptText}`:''), `## 适用场景\n${c.scenarios}`,
    `## 局限与时效\n${c.limits}`, `## 事实核查\n${claims}`, `## 风险标注\n${c.risk.avoid ? `⚠️不要碰：${c.risk.reason}` : '无'}`,
  ].join('\n\n') + '\n';
}

export function renderCard(c) {
  const current=renderMain(c), saved=c._previous?.paragraphs;
  if (!saved?.length) return current;
  return current+'\n'+RETAINED+'\n\n'+saved.join('\n\n')+'\n';
}

// 按字段生成写入值，避免从整卡文本猜分隔符。更新时间与内部编号由平台管理。
export function renderFields(c,original) {
  if (original && !c._previous) {
    c=inheritUpdate(c,original);
    c._previous.paragraphs=keepParagraphs(oldValues(original).markdown,renderMain(c));
  }
  const list=renderList;
  const labels=(c.tags ?? original?.labels ?? []).filter(t=>!/^(?:⚠\uFE0F?\s*)?不要碰$/.test(t));
  if (c.risk.avoid) labels.push('⚠️不要碰');
  return outputFields({title:c.title,author:c.author,category:c.category,sourceUrl:c.url,keywords:c.keywords ?? original?.keywords ?? '',
    core:c._previous?.core ?? list(c.key_points),steps:c._previous?.steps ?? list(c.steps),scenes:c.scenarios,prompt:c.promptText ?? '',markdown:renderCard(c),tags:uniq(labels)});
}

// 全库体检只读现有导出。日期覆盖按实际拿到的原作日期计算，不把 Muse 的建卡日期当作发布日期。
export function audit(file, allow = [],registered=[]) {
  const rb = readbackSummary(file);
  const { items, byId, dup, noId, total } = rb;
  const list = [...byId.values()], twins = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++)
    if (sameWork(list[i],list[j])) twins.push([list[i],list[j]]);
  let dated = 0;
  const dates = [], unknownDates = [], wrongBody = [];
  for (const it of items) {
    if (!it.id) continue;
    const p = publication(it);
    const r = checkDate(it.id,p);
    if (r.unknown) unknownDates.push({ ...it, problem:r.unknown });
    else dated++;
    if (r.problem) dates.push({ ...it, problem:r.problem });
    const text = bodyOf(it);
    const bodyIds=baseValues(text,'作品ID'), originals=baseValues(text,'原链接');
    if (bodyIds.some(id=>id!==it.id) || originals.some(link=>parseLink(link,true)?.id!==it.id)) wrongBody.push(it);
  }
  const gaps=legacyGaps(rb), approved=registered.filter(x=>gaps.some(g=>checkedGap(g,x)&&legacyAccepted(g,x)));
  return { total, dup, noId, twins, dates, dated, unknownDates, wrongBody, ignored:rb.ignored, gaps, approved, issues:exportProblems(rb,allow,approved),
    known:noId.filter((x) => knownLinkless(x,allow)), risk:items.filter((i) => i.riskKnown && i.risk).length };
}
