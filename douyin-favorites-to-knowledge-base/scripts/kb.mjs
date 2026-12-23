#!/usr/bin/env node
// 抖音收藏知识库核对工具。只读写本地文件，不联网，不操作抖音或知识库。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseArgs,format} from 'node:util';
import {pathToFileURL} from 'node:url';
import { UserError, readJSONIf, readText, writeJSON, writeFileSafe, loadItems, parseLink, parseCSV, isRisk, pick, uniq, bodyOf, hitId, knownLinkless, publication, hash, calendar, matchReason } from './lib.mjs';
import * as C from './checks.mjs';
import {articleProgress} from './articles.mjs';
import {prepareFiling,folderAction,refusal} from './filing.mjs';
import {VERSION,register,runId,live,state,stop,unstop,incident,accountIncident,append,digest,assertLedgerWritable} from './state.mjs';
import {recordPrivacy,openPrivacy,screenPrivacy,privacyProof,privacySummary,phases} from './privacy.mjs';
import {readPages} from './pages.mjs';
import {readJSON} from './lib.mjs';
import {hasBody,mapping,searchText,configSummary} from './muse.mjs';
import {externalSource,readbackIdentity} from './lib.mjs';

const HELP = `用法：node kb.mjs <命令> [选项]

  init      --root <目录> --name <本轮名称>     建立本轮文件夹和空白参数表
  privacy   --run <本轮> --phase before|write|resume|final   领取一次性核对码，10 分钟内有效
  privacy   --run <本轮> --phase <同上> --evidence <文件> [--readback <续写导出>]  登记核对结果
  stop      --run <本轮> --quote "<停止原话或现场原因>"
  unstop    --run <本轮> --asked "<最新恢复问题>" --quote "<恢复原话>" --evidence <解除依据>
  status    --run <本轮>                        只读查看停止状态与未决作品
  ledger    --root <目录> --import <旧批次…>    建立底账。--kb <知识库导出> 用来确认是否真的入库
            --links <短链接对照.csv>            可选：两列 short,url
            --no-link-ok <资料清单.txt>         可选：空链接卡用 muse:编号，外部资料用 muse:编号 加制表符和完整网址
            --empty                             全新的库，没有任何旧卡
  convert   --pages <原始页目录> --out <新文件.json> --total <前后两次全库总数>
  convert   --kb <全量 listcards.json> --out <新文件.json> --total <平台总卡数>  校验转换前后行数
            [--no-link-ok <资料清单.txt>] [--root <目录>]  已登记的外部链接可随全库转换
  audit     --kb <知识库导出> [--root <目录>] [--no-link-ok <清单>]                    全库体检：重复、同标题不同 ID、日期与链接对不上
  inventory --run <本轮>                        核对盘点
  targets   --run <本轮>                        核对对账名单
  cards     --run <本轮>                        核对批次卡片
  plan      --run <本轮>                        生成分类与写入清单
  folder-plan    --run <本轮>                   提交底账后展示抖音逐项清单和单独授权问题
  folder-decline --run <本轮> --quote <拒绝原话>       终止后续入夹，保留写库验收
  folder-reconcile --run <本轮> --current <现状.json>  断线后只读查明勾选状态
  folder-confirm --run <本轮> --asked "<原问题>" --quote "<单独同意添加的原话>"
  folder-next    --run <本轮> --current <现场.json>  先核实本条未操作状态，禁止重复点击
  folder-record  --run <本轮> --after <回读.json>    核对只增加目标夹，保留原归属
  folder-check   --run <本轮>                   复核单独授权和每项回读
  render    --run <本轮>                        生成要写入知识库的正文
  confirm   --run <本轮> --asked "<展示过的完整问题>" --quote "<用户原话>"  入库前唯一一次确认
  gate      --run <本轮>                        检查入库确认是否仍然有效
  resume    --run <本轮> --readback <导出>      中断后查哪些已写、哪些没写
  verify    --run <本轮>                        写入后逐条比对
  sample    --run <本轮>                        随机抽回看卡片和搜索关键词
  search    --run <本轮>                        核对页面实测的搜索结果
  review    --run <本轮>                        核对回看结果
  commit    --run <本轮>                        验收通过后更新底账
  report    --run <本轮>                        生成验收记录`;

// CLI 与测试共用同一入口。所有参数、输出和退出码只属于这一次调用。
export function runCli(argv) {
  let exitCode=0,stdout='',stderr='';
  const out=(...args)=>{stdout+=format(...args)+'\n';};
  const error=(...args)=>{stderr+=format(...args)+'\n';};
  const result=code=>({code,out:stdout+stderr,stdout,stderr});
  let o,positionals,tokens;
  try {
      ({values:o,positionals,tokens}=parseArgs({args:argv,tokens:true, allowPositionals: true, options: {
        phase:{type:'string'},evidence:{type:'string'},pages:{type:'string'},
        out: { type: 'string' }, total: { type: 'string' }, root: { type: 'string' }, run: { type: 'string' }, name: { type: 'string' }, import: { type: 'string', multiple: true },
        kb: { type: 'string' }, links: { type: 'string' }, empty: { type: 'boolean' }, stage: { type: 'string' },
        current: {type:'string'}, after: {type:'string'}, asked: { type: 'string' }, quote: { type: 'string' }, accept: { type: 'string' }, readback: { type: 'string' }, reroll: { type: 'string' }, 'no-link-ok': { type: 'string' }, help: { type: 'boolean' },
      } }));
  } catch(e){ error(`参数有误：${e.message}\n\n${HELP}`);return result(2); }
  const [cmd, ...rest] = positionals;
  if(o.stage!==undefined||o.accept!==undefined){error('本版只在入库前确认一次，没有 --stage 和 --accept。差异写在同一个问题里，用户的完整答复只传 --quote。');return result(2);}
  // 用户的完整回复不能被命令行拆成两段，也不能被后一个同名参数覆盖。
  if(cmd!=='ledger'&&rest.length){error('参数有误，多余的参数可能截断原话。请把完整问题和回复分别作为一个参数传入。');return result(2);}
  const seenOptions=new Set();
  for(const token of tokens){
    if(token.kind!=='option'||token.name==='import')continue;
    if(seenOptions.has(token.name)){error('参数有误，重复的 --'+token.name+' 不能覆盖前一项。');return result(2);}
    seenOptions.add(token.name);
  }
  // 带上时区，避免同一轮里出现两种看不出差别的时间。
  const now = () => {
    const d=new Date(),z=-d.getTimezoneOffset(),two=n=>String(n).padStart(2,'0');
    return d.toLocaleString('sv-SE')+' '+(z<0?'-':'+')+two(Math.floor(Math.abs(z)/60))+':'+two(Math.abs(z)%60);
  };
  const must = (k) => { if (!o[k]) throw new UserError(`缺少 --${k}`); return o[k]; };
  const runDir = () => { const d = path.resolve(must('run')); if (!fs.existsSync(path.join(d, 'params.json'))) throw new UserError(`${d} 不是本轮文件夹（没有 params.json）`); return d; };
  const blankAnswers = (s) => ({
    'sample-review.json': s.review.map((q) => ({ id: q.id, title: q.title, at: q.at, claim: q.claim, reopened: null, opened_url: '', seen: '', matches: null })),
    'search-results.json': {
      tested_on: '', entry: '',
      keywords: s.keywords.map((k) => ({ field:k.field, keyword: k.keyword, extra_reviews:[], reported_total: null, total_source: '', all_pages_read: false, ids: [] })),
      risk_filter: { extra_reviews:[], reported_total: null, total_source: '', all_pages_read: false, ids: [] },
      no_result: { keyword: s.no_result_keyword, empty_state_shown: false },
    },
  });
  const nm = (x) => (x.title ? `《${x.title}》` : '无标题') + `（${x.id ?? '无ID'}）`;
  const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map((c) => String(c ?? '').replace(/\|/g, '／')).join(' | ')} |`)].join('\n');

  const ignoredMessage=(list=[])=>list.length?'按配置忽略的字段（名称、出现次数、原因）：'+list.map(x=>x.name+' × '+x.count+'（'+x.reason+'）').join('、'):'按配置忽略的字段：无';
  const showUnavailable=(list=[])=>{for (const x of list) out(`未取到链接，保留记录：${x.source} 第 ${x.position} 条《${x.title||'无标题'}》 ${x.reason}`);};
  function verdict(r) {
    if (r.oldComparison) out(C.oldSummary(r.oldComparison));
    if (r.ignored) out(ignoredMessage(r.ignored));
    if (r.warns?.length) { out('\n提醒，需人工判断：'); r.warns.forEach((w) => out(`- ${w}`)); }
    if(r.issues.length){out('\n问题：');for(const msg of C.displayIssues(r.issues))out('- '+msg);}
    const s = C.blocked(r) ? '不通过' : C.ok(r) ? '通过' : '有差异，不影响继续整理，入库前一次说明';
    out(`\n结论：${s}`);
    exitCode = C.blocked(r) ? 1 : 0;
  }

  // 整理阶段不用停下来问，但工作目录已停止时只能核对，不能往下走。
  const onward=(r,next)=>{
    const s=state(runDir()).stopped;
    if(s){error('工作目录已停止，原因是'+s.reason+'。以上只供核对，不能继续往下做。'+s.question);exitCode=1;}
    else if(!C.blocked(r)&&next)out(next);
  };
  const approved = (run,settled=true) => {
    const p = C.gate(run,settled);
    if (p.length) throw new UserError(p.join('，'));
  };
  function allowList(ledger) {
    const supplied = o['no-link-ok'] ? readText(o['no-link-ok']).split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
    return uniq([...(ledger?.no_link_ok ?? []), ...supplied]);
  }
  function finalStamp(run) {
    return hash([runId(run),privacyProof(run,'final'),...['params','readback-after','sample','sample-review','search-results','legacy-review','confirmation','first-write'].map((s) => readJSONIf(path.join(run, s+'.json')))]);
  }

  const committed=s=>s.events.findLast(e=>e.type==='commit'&&e.run_id===s.run_id);
  // 预先登记提交后就冻结这一轮。即使底账已落盘但 commit 事件尚未写入，也不能改写验收。
  const hasCommit=run=>{const s=state(run);return !!committed(s)||s.unfinished?.run_id===s.run_id;};
  const commands = {
    privacy(){
      const run=runDir(),phase=must('phase');
      if(hasCommit(run)){
        // 已提交的记录不替换，但新看到的情况不能忽略。显示对外可见时在这里停机。
        if(o.evidence!==undefined)screenPrivacy(run,o.evidence);
        throw new UserError('本轮已提交，不能替换验收所用的私有记录。'+(o.evidence===undefined?'如发现可见范围有变，不用领码，直接用 --evidence 传入新资料，对外可见时会停机。':'这份新资料没有发现对外可见的迹象，未登记。')+'新任务须另开轮次。');
      }
      if(phase!=='before')approved(run,false);
      if(o.evidence===undefined){
        if(o.readback!==undefined)throw new UserError('领取核对码时不带 --readback，登记结果时再给出。');
        const open=openPrivacy(run,phase);
        out('核对码 '+open.code+'，10 分钟内有效，只能用一次。'+(phase==='resume'?'先重新全量导出，再':'')+'现在重新打开空间设置，把平台原样返回的分享设置或页面文字另存为文件，写好证据后登记。');
        return;
      }
      const {id,data}=recordPrivacy(run,phase,must('evidence'),o.readback);
      out('已登记'+phases[phase]+'的私有核对，记录号 '+id+'\n'+privacySummary(data));
    },
    stop(){
      const quote=must('quote');
      if(!quote.trim())throw new UserError('停止原话或原因不能为空');
      out(stop(runDir(),quote,{quote}).question);
    },
    unstop(){out(unstop(runDir(),must('asked'),must('quote'),readJSON(must('evidence'))));},
    status(){
      const s=state(runDir(),true);out('轮次 '+s.run_id+(s.version===VERSION?'':'，旧版 '+s.version+'，只能查看和恢复'));
      out(s.stopped?'已停止。'+s.stopped.question:'未登记停止。操作仍需分别核实授权。');
      if(s.unfinished)out('未完成的底账提交，原轮次 '+s.unfinished.run_id+'。核对后在原轮次重试 commit，禁止重写底账。');
      for(const x of s.pending.values())out('未决作品 '+x.work_id+'，原轮次 '+x.run_id+'。禁止重试。');
    },
    convert() {
      const dest = path.resolve(must('out')), number = must('total');
      if (!/^(0|[1-9]\d*)$/.test(number) || !Number.isSafeInteger(+number)) throw new UserError('--total 必须是平台全库总卡数');
      if (path.extname(dest).toLowerCase() !== '.json' || fs.existsSync(dest)) throw new UserError('--out 请选择尚不存在的 JSON 文件，不覆盖已有导出');
      if(!!o.pages===!!o.kb)throw new UserError('请在 --pages 和 --kb 中选择一种来源');
      const rb = C.readbackSummary(o.pages?readPages(o.pages,+number):must('kb'));
      if(rb.duplicateInternal.length)throw new UserError('字段问题。平台内部编号重复 '+rb.duplicateInternal.join('、')+'。请核对分页和同号卡片。');
      if(o.pages&&rb.items.some(x=>!x.internalId))throw new UserError('字段问题。分页转换须有每一张的内部编号。');
      if (rb.total !== +number) throw new UserError(`平台总卡数 ${number}，输入只有 ${rb.total} 行，请核对并翻完所有分页`);
      out(ignoredMessage(rb.ignored));
      const allow=allowList(o.root?readJSONIf(path.join(path.resolve(o.root),'ledger.json')):null);
      const problems=[];
      for (const it of rb.items) {
        const ref=`第 ${it.rowNumber} 行，内部编号 ${it.internalId||'无'}，${nm(it)}`;
        for (const err of it.fieldErrors) problems.push(ref+'：'+err);
        if (!hasBody(bodyOf(it))) problems.push(ref+'：正文为空。旧卡例外需用原始导出逐张核实，不能在转换时填补');
        if (it.url && !it.id && externalSource(it) && !knownLinkless(it,allow)) problems.push(ref+'：外部资料需要以内部编号和原始网址登记');
      }
      if (problems.length) throw new UserError('字段问题。转换前发现问题，未生成文件：\n'+problems.join('\n'));
      const cards = rb.items.map((it) => {
        if (((it.url || it.hasWork) && !it.id && !knownLinkless(it,allow)) || (it.id && !it.url) || it.short || it.problem?.includes('不一致')) throw new UserError(`${nm(it)} 链接或 ID 有冲突，请对原导出运行 audit，不能静默丢行`);
        return {
          internal_id:it.internalId ?? null, id:it.id, url:it.url, title:it.title, author:it.author, source_fields:it.sourceFields,
          category:it.category, risk:it.riskKnown ? it.risk : undefined, text:bodyOf(it),
          published:pick(it.raw,'published') || undefined, folders:it.folders,tags:it.labels??undefined,keywords:it.keywords,
        };
      });
      if (cards.length !== rb.total) throw new UserError('转换前后卡片数量不一致');
      writeJSON(dest,{page_receipt:rb.pageReceipt,source_total:rb.total, converted_total:cards.length, ignored_fields:rb.ignored,cards});
      const back = C.readbackSummary(dest);
      const signature = (r) => hash(r.items.map((x) => [readbackIdentity(x),x.sourceFields]));
      if (back.total !== rb.total || hash(back.pageReceipt??null)!==hash(rb.pageReceipt??null) || back.items.some(x=>x.fieldErrors.length || !hasBody(bodyOf(x))) || hash(back.ignored)!==hash(rb.ignored) || signature(back) !== signature(rb)) throw new UserError('转换后回读不一致，本次文件不可使用');
      if(rb.pageReceipt)out('已核实 '+rb.pageReceipt.pages+' 页，空间 '+rb.pageReceipt.space_id+'，清单 SHA-256 '+rb.pageReceipt.manifest_sha256);
      out(`平台 ${number} 张，转换前 ${rb.total} 张，转换后 ${back.total} 张，逐行回读一致。无作品 ID ${back.noId.length} 张，仍保留在全库导出中。`);
    },

    init() {
      const root = path.resolve(must('root'));
      const name = must('name').replace(/[\\/:*?"<>|\s]+/g, '-');
      if (!name || /^\.+$/.test(name)) throw new UserError('无效的本轮名称');
      const dir = path.join(root, 'runs', name);
      if (fs.existsSync(dir)) throw new UserError(`已经有同名的一轮：${dir}。要继续它就直接用 --run`);
      fs.mkdirSync(path.join(dir, 'batches'), { recursive: true });
      register(dir);
      const known = readJSONIf(path.join(root, 'ledger.json'))?.no_link_ok ?? [];
      writeJSON(path.join(dir, 'params.json'), {
        scope: '', expected_count: null, depth: '标准卡', materials: [], filing:{mode:'muse_only'},
        target: { platform: 'Muse', space_id:'',space_name: '', mode: '', existing_categories: null },
        authorizations: { new_space: '', existing_space: '', organize_folders: '', delete_space: '' },
        cards_without_link: known,
      });
      out(`已建立：${dir}`);
    },

    ledger() {
      const root = path.resolve(must('root'));
      assertLedgerWritable(root);
      const file = path.join(root, 'ledger.json');
      const ledger = readJSONIf(file, { items: {}, unresolved: [] });
      if (o.empty) {
        if (Object.keys(ledger.items).length || ledger.linkless?.length || ledger.no_link_ok?.length || ledger.unresolved?.length) throw new UserError('底账里已有内容，不能当作空库处理');
        writeJSON(file, { updated_at: now(), items: {}, unresolved: [], no_link_ok: [] });
        return out('已建立空底账');
      }
      const files = [...(o.import ?? []), ...rest];
      if (!files.length && !o.kb) throw new UserError('请用 --import 给出旧批次文件，或用 --kb 给出知识库导出');
      const map = new Map();
      if (o.links) for (const r of parseCSV(readText(o.links))) { const s = parseLink(r.short)?.short; const u = parseLink(r.url); if (s && u?.id) map.set(s, u); }
      ledger.no_link_ok = allowList(ledger);
      const unresolved = [], linkless = [];
      const take = (src, kb = false) => loadItems(src,kb?{ignored:[]}:undefined).map((it) => {
        if (kb && it.fieldErrors.length) throw new UserError('第 '+it.rowNumber+' 行 '+nm(it)+'：'+it.fieldErrors.join('、')+'，底账未更新');
        if (!kb && !it.id && it.short && map.has(it.short)) return { ...it, ...map.get(it.short), problem: null };
        return it;
      }).filter((it) => {
        if (it.id && (!kb || (parseLink(it.url, true)?.id === it.id && !it.short))) return true;
        if (knownLinkless(it, ledger.no_link_ok)) {
          if (kb) linkless.push(C.linklessKey(it));
          return false;
        }
        unresolved.push({ title:it.title, url:it.url, reason:it.problem ?? '缺少可核对的完整作品链接', source:path.basename(src) });
        return false;
      });
      const put = (it, status, src) => {
        const old = ledger.items[it.id] ?? { id: it.id, status };
        if (status === 'in_kb' || old.status === 'skipped') old.status = status;
        old.url = it.type && it.type !== 'unknown' ? it.url : old.url ?? it.url;
        old.title = it.title || old.title || ''; old.author = it.author || old.author || '';
        old.category = it.category[0] ?? old.category ?? ''; old.risk = it.riskKnown ? it.risk : status==='in_kb'?null:old.risk ?? null; if (it.internalId) old.internalId = it.internalId;
        old.sources = uniq([...(old.sources ?? []), path.basename(src)]);
        ledger.items[it.id] = old;
      };
      const notes = [], batchIds = new Set();
      let rows = 0;
      for (const src of files) { const list = take(src); rows += list.length; list.forEach((it) => { batchIds.add(it.id); if (it.note) notes.push(`${nm(it)}：${it.note}`); put(it, 'batch_only', src); }); }
      if (o.kb) {
        const kb = take(o.kb,true), kbIds = new Set(kb.map((i) => i.id));
        if (kb.length !== kbIds.size) throw new UserError(`库内有重复卡 ${kb.length-kbIds.size} 张，请先运行 audit，底账未更新`);
        if (new Set(linkless).size !== linkless.length) throw new UserError('无链接卡有重复身份，底账未更新');
        if (ledger.linkless?.length && hash(ledger.linkless.slice().sort()) !== hash(linkless.slice().sort())) throw new UserError('已登记的无链接卡名单发生变化，请核对，底账未更新');
        ledger.linkless = linkless;
        kb.forEach((it) => put(it, 'in_kb', o.kb));
        // 以知识库实际导出为准：旧记录说有、导出里没有的，单独标出，可能没写成功，也可能被用户删过
        for (const x of Object.values(ledger.items)) if (['in_kb', 'batch_only'].includes(x.status) && !kbIds.has(x.id)) x.status = 'not_in_kb';
        out(`知识库导出 ${kb.length} 张可识别，去重后 ${kbIds.size} 张`);
        if (kb.length !== kbIds.size) out(`- 库内有重复卡 ${kb.length - kbIds.size} 张`);
        if (files.length) out(`- 库里有、旧批次没有：${[...kbIds].filter((id) => !batchIds.has(id)).length} 条`);
      }
      ledger.unresolved = unresolved;
      ledger.updated_at = now();
      if (!o.kb || !unresolved.length) writeJSON(file, ledger);
      else out('导出中有无法确认的条目，原底账未更新。以下为本轮预览');
      const all = Object.values(ledger.items);
      if (files.length) out(`旧批次共 ${rows} 条记录，去重后 ${batchIds.size} 条`);
      out(`底账现有 ${all.length} 条：已确认入库 ${all.filter((x) => x.status === 'in_kb').length}，旧记录有但库里没有 ${all.filter((x) => x.status === 'not_in_kb').length}，未与知识库核对 ${all.filter((x) => x.status === 'batch_only').length}，此前跳过 ${all.filter((x) => x.status === 'skipped').length}`);
      if (linkless.length) out(`另有 ${linkless.length} 张已知没有抖音链接的卡，不计入底账`);
      if (notes.length) { out('\n提醒：'); notes.slice(0, 20).forEach((n) => out(`- ${n}`)); if (notes.length > 20) out(`- 另有 ${notes.length - 20} 条同类提醒`); }
      if (unresolved.length) { out(`\n身份不明 ${unresolved.length} 条，没有计入底账：`); unresolved.slice(0, 30).forEach((u) => out(`- ${u.title || u.url || '无标题'}：${u.reason}（${u.source}）`)); exitCode = 1; }
    },

    inventory() {
      const r = C.checkInventory(runDir());
      const rows = r.folders.map((d) => [d.name, d.folder_id ?? '待核', d.total ?? '待核', d.seen, d.gap ?? '—', d.unavailable, d.complete ? '是' : '否']);
      if (r.all) rows.push(['收藏总列表', '—', r.all.total ?? '待核', r.all.seen, r.all.gap ?? '—', r.all.unavailable, r.all.complete ? '是' : '否']);
      out(`### 盘点表（${r.inv.taken_at ?? '时间未记录'}）\n`);
      out(table(['名称', '收藏夹 ID', '页面标示', '实际读到', '差额', '已失效', '读全'], rows));
      showUnavailable(r.unavailableRows);
      const types=[...r.works.values()].map(w=>parseLink(w.url,true)?.type??'unknown');
      out(Object.entries({video:'视频',note:'图文',article:'文章',unknown:'类型待核'}).map(([k,v])=>v+' '+types.filter(t=>t===k).length+' 条').join('，'));
      out(`\n独立作品 ${r.unique} 条；收藏夹内共出现 ${r.occurrences} 次；跨夹重复 ${r.cross.length} 条；未入夹 ${r.all && r.inv.scope === 'all' ? r.unfoldered.length : '本轮未查'}`);
      verdict(r);
      onward(r,'盘点可用，直接继续只读对账，不用停下来问。');
    },

    targets() {
      const r = C.checkTargets(runDir());
      out('### 对账结果\n');
      out(table(['项目', '条数'], [['名单条数', r.total], ['新增，准备提取', r.new.length], ['扩卡，准备重看', r.update.length], ['已入库，跳过', r.existing.length], ['排除', r.excluded.length], ['无法访问', r.inaccessible.length], ['盘点到但本轮不处理', r.left]]));
      showUnavailable(r.unavailableRows);
      if (r.extract.length) { out('\n准备提取：'); r.extract.forEach((x, i) => out(`${i + 1}. ${nm(x)}${parseLink(x.url,true)?.type==='article'?'，文章':''}${x.folders.length > 1 ? `，同时在 ${x.folders.map((d) => d.name).join('、')}` : ''}`)); }
      if (r.inaccessible.length) { out('\n无法访问：'); r.inaccessible.forEach((x) => out(`- ${nm(x)}：${x.reason ?? '未写原因'}`)); }
      verdict(r);
      onward(r,r.extract.length?'对账可用，直接继续逐条观看和制卡，不用停下来问。':'没有可新增的作品，如实报告零项后结束本轮。');
    },

    cards() {
      const r = C.checkCards(runDir());
      out(`共 ${r.batches} 批，${r.cards.length} 张卡，跳过 ${r.skipped.length} 条，未处理 ${r.todo.length} 条`);
      if (r.invalid.size) out(`有 ${r.invalid.size} 张卡未通过核对，不计入已看进度`);
      if (articleProgress(r)) out(articleProgress(r));
      out(Object.entries(r.levels).map(([k, n]) => `${C.LEVELS[k]} ${n}`).join('；'));
      for (const c of r.cards) if(!r.invalid.has(c.id)) {
        const progress=c.kind==='article'?(c.watch.level==='full'?'完整读完':'未读完'):C.LEVELS[c.watch.level];
        out(`${nm(c)} ${progress}，${c.summary}，拟归入 ${c.category}${c.watch.note?'，'+c.watch.note:''}`);
      }
      verdict(r);
      onward(r,r.todo.length?'还有 '+r.todo.length+' 条没有处理，继续整理，不用停下来问。':'全部整理完毕。核实私有后运行 plan，把完整清单展示给用户，只问这一次。');
    },

    plan() {
      const run = runDir();
      // 清单要展示给用户看，展示前的私有核对不能是几天前的。用户已经确认过的清单不受影响。
      const fresh=!C.loadConfirmation(run);
      if(readJSONIf(path.join(run,'privacy','before.json')))try{privacyProof(run,'before',{current:fresh,recent:fresh});}
        catch(e){throw new UserError('没有证据证明目标空间是私有的。'+e.message);}
      const r = C.buildPlan(run), p = r.plan;
      writeJSON(path.join(run, 'write-plan.json'), p);
      out(ignoredMessage(p.ignored_fields));
      showUnavailable(p.unavailable_rows);
      if (r.pendingLegacy.length) {
        writeJSON(path.join(run,'legacy-pending.json'),{items:r.pendingLegacy});
        out('旧卡缺项清单已生成 legacy-pending.json。按实际核实结果填写 legacy-review.json，不得预填同意或复制旧证据。');
      }
      if (C.blocked(r)) out('清单仍有必须解决的问题，以下仅为草稿，不得写入');
      out(`### 分类与写入清单\n\n目标：${p.target.platform || '未填'} / ${p.target.space_name || '未填'}（${r.proof ? '已核实仅本人可见' : '私有未核实，不能写入'}）\n空间编号：${p.target.space_id || '未填'}，${p.target.mode==='new_space'?'新建空间':'已有空间'}`);
      if(r.proof)out(privacySummary(r.proof));
      out(configSummary);
      const inv=r.inventory,tg=r.targets;
      out(`盘点 ${inv.unique} 条，对账后新增 ${tg.new.length}，已有 ${tg.existing.length}，排除 ${tg.excluded.length}，不可访问 ${tg.inaccessible.length}`);
      for(const [what,list] of [['排除',tg.excluded],['不可访问',tg.inaccessible]])for(const x of list)out(`- ${what} ${nm(x)}：${x.reason}`);
      out(`写入前 ${p.before_total} 张，新增 ${p.new.length} 张，更新 ${p.update.length} 张，写入后应为 ${p.before_total + p.new.length} 张`);
      if (articleProgress(r)) out(articleProgress(r));
      out(`实际完整看完 ${r.levels.full} 条；${Object.entries(r.levels).filter(([k]) => k !== 'full').map(([k, n]) => `${C.LEVELS[k]} ${n}`).join('；')}\n`);
      out(table(['标题', '摘要', '拟分类', '观看情况', '动作', '风险'], r.cards.map((c) => [c.title, c.summary, c.category + (p.new_categories.includes(c.category) ? '（新分类）' : ''), r.invalid.has(c.id) ? '未通过核对' : c.kind==='article' ? (c.watch?.level==='full'?'文章完整读完':'文章未读完') : C.LEVELS[c.watch?.level] ?? '未填', c.action === 'update' ? '更新' : '新增', isRisk(c.risk) ? `⚠️不要碰：${c.risk.reason ?? ''}` : ''])));
      out('本次只向知识库新增卡片。不扩写或删除旧卡，不改可见范围，不动抖音。写入后的核对结果直接写进报告，不再追加询问。');
      for (const change of p.changes) {
        out('\n### 扩写 '+nm(change)+'，内部编号 '+(change.internal_id??'未提供'));
        out('保留字段：'+(change.keep.map(x=>x.field).join('、')||'无'));
        for (const x of change.keep) out('保留 '+x.field+' '+JSON.stringify(x.value));
        for (const x of change.replace) out('替换 '+x.field+'\n旧值 '+JSON.stringify(x.old)+'\n新值 '+JSON.stringify(x.new));
        if (change.risk_review) out('请用户决定是否按保留方案继续。原卡 ⚠️不要碰 及原因继续保留：'+change.risk_review);
        out('原卡保留内容共 '+change.retained_paragraphs.length+' 段');
        change.retained_paragraphs.forEach((para,i)=>out('旧段落 '+(i+1)+'\n'+para));
      }
      if (r.skipped.length) { out('\n没有制卡：'); r.skipped.forEach((s) => out(`- ${nm(s)}：${s.reason ?? '未写原因'}`)); }
      verdict(r);
      if (!C.blocked(r)) out('\n全程只问这一次。把上面的清单和差异连同下面的问题一起展示，然后结束回复，等用户真实答复。答“同意”即可'+(p.differences.count?'，同时接受上列差异':'')+'。用户要求改动名单时，改完重新运行 plan 再展示。没有答复不算同意。\n'+p.question);
    },

    render() {
      const run = runDir(), prepared = C.buildPlan(run), dir = path.join(run,'rendered');
      if (C.blocked(prepared)) throw new UserError('卡片或写入清单校验失败，不能生成正文');
      // 答复可能隔了几天才来。首次写入前必须刚刚重新核实过私有，停机恢复后还要重新确认清单。
      const s=live(run);
      if(C.loadConfirmation(run).epoch!==s.epoch&&!s.events.some(x=>x.type==='first'&&x.run_id===s.run_id))
        throw new UserError('确认之后停过机，须重新核实私有、重新展示清单并确认。');
      const {cards}=prepared;
      const before=C.readbackSummary(path.join(run,'readback-before.json'));
      const {fields,manifest}=C.plannedRender(prepared,before);
      C.inspectPlanFile(run,manifest);
      privacyProof(run,'write',{current:true,recent:true,consume:true});
      for (const c of cards) {
        writeFileSafe(path.join(dir,`${c.id}.md`), C.renderCard(c));
        writeJSON(path.join(dir,`${c.id}.json`),fields.get(c.id));
      }
      writeJSON(path.join(dir,'manifest.json'),manifest);
      out(`已生成 ${cards.length} 份本地正文：${dir}。仅使用本次 manifest.json 列出的文件，未写入平台。`);
    },

    audit() {
      const ledger = o.root ? readJSONIf(path.join(path.resolve(o.root),'ledger.json')) : null;
      const r = C.audit(must('kb'),allowList(ledger),ledger?.legacy_exceptions);
      out(ignoredMessage(r.ignored));
      for (const g of r.gaps) out('旧卡缺项 '+g.id+'《'+g.title+'》 '+g.missing.join('、')+(r.approved.some(x=>x.version===g.version)?'（用户已接受，仍有缺项）':'（需在写入前逐张核实）'));
      out(`全库 ${r.total} 张，风险卡 ${r.risk} 张，没有作品 ID 的 ${r.noId.length} 张，已登记无链接 ${r.known.length} 张`);
      const show = (title,a,fmt) => { if (a.length) { out(`\n${title}（${a.length}）：`); a.forEach((x) => out(`- ${fmt(x)}`)); exitCode = 1; } };
      show('需核对的字段、链接或内部编号',r.issues,(i) => i.msg);
      show('同一作品 ID 有多张卡',r.dup,(id) => id);
      show('同标题不同 ID，可能是重复或配错链接',r.twins,([a,b]) => `${nm(a)} 与 ${nm(b)}，${matchReason(a,b)}`);
      show('发布日期与作品 ID 对不上，可能配错链接',r.dates,(x) => `${nm(x)}：${x.problem}`);
      show('卡片正文标注与链接不一致',r.wrongBody,nm);
      if (ledger?.linkless?.length && hash(ledger.linkless.slice().sort()) !== hash(r.known.map(C.linklessKey).sort())) {
        out('无链接卡与原底账名单不符'); exitCode = 1;
      }
      if (r.unknownDates.length) out(`日期待核 ${r.unknownDates.length} 张，缺少完整年月日或 ID 时间线索：${r.unknownDates.map(nm).join('、')}`);
      out(r.dated ? `日期核对覆盖 ${r.dated} 张。` : '原作发布日期未核对（覆盖 0 张，导出和可识别正文中没有可用的原作日期或作品时间线索）。');
      out(`以上都是疑点，需核对实际链接，不能据此自动合并或删除。仅检查本地文件，未打开原片。`);
    },

    confirm() {
      const run = runDir(), quote = must('quote'), asked=o.asked;
      const r = C.buildPlan(run);
      if (C.blocked(r)) throw new UserError(`还有必须解决的问题，不能记录确认：\n${r.issues.filter((i) => i.hard).map((i) => `- ${i.msg}`).join('\n')}`);
      const problem=C.replyProblem(quote,asked,C.writeCount(r.plan),r.plan.before_total,C.differences(r.issues).map(d=>d.kind));
      if(problem)throw new UserError('--quote 需要填用户明确同意的原话。'+problem+'。请重新询问，不得改写原话。用户可以答“同意”。');
      const questionError=C.questionProblem(asked,r.plan);
      if (questionError) throw new UserError(questionError);
      C.inspectPlanFile(run,{plan:hash(r.plan)});
      privacyProof(run,'before',{current:true});
      const accepted=C.acceptance(r,quote,asked);
      if(accepted===undefined)throw new UserError('答复没有覆盖清单里的全部差异，请重新询问，不得改写原话。\n'+C.displayIssues(r.issues).join('\n'));
      // 固定本轮去重依据，写入后更新底账也不影响复核
      const snap = path.join(run, 'ledger-snapshot.json');
      if (!fs.existsSync(snap)) fs.copyFileSync(path.join(run, '..', '..', 'ledger.json'), snap);
      const record={ run_id:runId(run), at: now(), asked, quote, accepted, stamp: hash(r.plan), approval_id:crypto.randomUUID(), epoch:state(run).epoch };
      if(/添加到.*收藏夹/.test(quote))out('所述入夹意愿只记录在原话中，必须在提交后单独询问，当前未授权抖音操作。');
      writeJSON(path.join(run, 'confirmation.json'), {...record,seal:C.confirmationSeal(record)});
      out('已记录入库确认。下一步先运行 privacy --phase write 重新核实私有，再运行 render，然后只写第一张。后面不再询问，出现异常才停下。');
    },

    gate() {
      const p = C.gate(runDir());
      if (p.length) { out(`不能写入：${p.join('；')}`); exitCode = 1; } else out('入库确认有效，可以重新核实私有并写入。');
    },

    resume() {
      const state = C.resumeAndRecord(runDir(),must('readback'));
      for (const [action,label] of [['new','新增'],['update','更新']]) {
        const relevant = (xs) => xs.filter((c) => c.action === action);
        const total = relevant(state.cards).length, todo = relevant(state.todo);
        if (!total) continue;
        out(`${label} ${total} 张：${action === 'new' ? '已在库' : '已更新'} ${relevant(state.done).length}，未写入 ${todo.length}`);
        relevant(state.done).forEach((c) => out(`- 已核对：${nm(c)}`));
        todo.forEach((c) => out(`- 待写：${nm(c)}`));
      }
      if (state.issues.length) out('发生冲突，停止补写，先核实差异');
      else if (state.saved) out('首张回读已记录，后续只能按已确认清单处理余下作品。');
      if (state.first) out(C.firstSummary(state.first));
      verdict(state);
    },

    verify() {
      const r = C.verify(runDir());
      if (r.first) out(C.firstSummary(r.first));
      out(`写入前 ${r.before}，新增 ${r.added}，更新 ${r.updated}，写入后 ${r.after}；风险卡 ${r.risk} 张，标签未知 ${r.unknownRisk} 张\n`);
      out(table(['主分类', '卡数'], Object.entries(r.categories)));
      for (const line of r.classifications) out(line);
      verdict(r);
    },

    sample() {
      const run = runDir(), file = path.join(run, 'sample.json'), old = readJSONIf(file);
      if (old && !o.reroll?.trim()) throw new UserError('已经抽过题了。修卡后按原题复验；确需重抽，用 --reroll "<原因>"，旧题会留档');
      if (!C.ok(C.verify(run))) throw new UserError('写后逐条比对没有通过，不能抽题');
      const { cards } = C.buildPlan(run), after = C.readbackSummary(path.join(run, 'readback-after.json'));
      if (!cards.length) throw new UserError('本轮没有卡片可抽');
      const draw = (a) => a[crypto.randomInt(a.length)];
      const shuffle = [...cards];
      for (let i = shuffle.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [shuffle[i], shuffle[j]] = [shuffle[j], shuffle[i]]; }
      const n = Math.min(cards.length, Math.max(3, Math.ceil(cards.length * 3 / 20)));
      const chosen = uniq([...shuffle.slice(0, n), ...cards.filter((c) => isRisk(c.risk))]);
      if (C.legacyGaps(after).length) out('存在已获接受的旧卡缺项，只按实际可核实的内容出题。');
      const pool = after.items.map((it) => ({ id:hitId(it), text:searchText(it.sourceFields).toLowerCase() }));
      const seg = new Intl.Segmenter('zh', { granularity: 'word' });
      const words = (s) => uniq([...seg.segment(s ?? '')].filter((w) => w.isWordLike && w.segment.length >= 2 && !/^\d+$/.test(w.segment)).map((w) => w.segment));
      const keyword = (field,get) => {
        const options = uniq(cards.flatMap((c) => {
          const src = get(c);
          return field === '作者' ? [src].filter((s) => s && !/^(未提及|待核|未看清)/.test(s)) : words(src);
        }));
        if (!options.length) throw new UserError(`抽不出${field}关键词，请检查卡片内容`);
        const hits = (k) => uniq(pool.filter((p) => p.text.includes(k.toLowerCase())).map((p) => p.id));
        // 命中太多的常用词要翻很多页，既费时也容易读漏。有更具体的词时优先用它。
        const narrow = options.filter((k) => hits(k).length <= 20);
        const k = draw(narrow.length ? narrow : options), expected = hits(k);
        if (!expected.length) throw new UserError(`本应命中的关键词“${k}”在导出中找不到`);
        return { field, keyword:k, mode:'fields', expected_ids:expected };
      };
      const s = {
        input_stamp:C.sampleStamp(run), drawn_at: now(), rule: `每 20 张抽 3 张，至少 3 张；风险卡全部回看`,
        review: chosen.map((c) => { const p = draw(c.key_points); return { id: c.id, title: c.title, url: c.url, at: p.at, claim: p.text, risk: isRisk(c.risk) }; }),
        keywords: [keyword('标题', (c) => c.title), keyword('作者', (c) => c.author), keyword('知识点', (c) => c.key_points.map((p) => p.text).join('\n'))],
        no_result_keyword: `无此内容${crypto.randomBytes(4).toString('hex')}`,
        history: old ? [...(old.history ?? []), { reason: o.reroll, replaced_at: now(), review: old.review, keywords: old.keywords }] : [],
      };
      s.seal = hash(s);
      writeJSON(file, s);
      for (const [f, blank] of Object.entries(blankAnswers(s))) {
        const p = path.join(run, f);
        if (fs.existsSync(p)) fs.renameSync(p, path.join(run, f.replace('.json', `.旧-${Date.now()}.json`)));
        writeJSON(p, blank);
      }
      out('空白答题表已生成：sample-review.json、search-results.json。照着填，不要改字段名\n');
      out(`回看 ${s.review.length} 张：`);
      s.review.forEach((q, i) => out(`${i + 1}. ${nm(q)} ${q.at}：${q.claim}${q.risk ? '（风险卡）' : ''}`));
      out('\n搜索关键词（在'+mapping.search.entry+'实际输入，应命中数按可查字段计算）：');
      s.keywords.forEach((k) => out(`- ${k.field}：“${k.keyword}”，应命中 ${k.expected_ids.length} 张`));
      out(`- 无结果测试：“${s.no_result_keyword}”`);
    },

    search() {
      const r=C.checkSearch(runDir());
      out(table(['搜索项', '应命中', '实际命中'], r.rows.map(x=>[x.label,x.expected,x.actual])));
      verdict(r);
    },
    review() { const r = C.checkReview(runDir()); out(`应回看 ${r.total} 张`); verdict(r); },

    commit() {
      const run = runDir();
      for (const [label, fn] of [['写后比对', C.verify], ['搜索', C.checkSearch], ['回看', C.checkReview]]) { const r = fn(run); if (!C.ok(r)) throw new UserError(`${label}还没有通过，不能更新底账`); }
      const begun=state(run);
      // 中断后重试时已不能重新核对，沿用当时的记录。
      try{privacyProof(run,'final',{current:true,recent:!begun.unfinished&&!committed(begun)});}catch(e){throw new UserError('交付前未复核私有，不能更新底账或沿用验收记录。'+e.message);}
      const receipt = readJSONIf(path.join(run,'acceptance.json'));
      const md = path.join(run,'acceptance.md');
      if (!receipt?.passed || receipt.input_stamp !== finalStamp(run) || !fs.existsSync(md) || receipt.report_hash !== hash(readText(md)))
        throw new UserError('没有对应当前结果的完整验收记录，请重新运行 report');
      const s=live(run), prior=committed(s), intent=s.unfinished;
      const file=path.join(s.root,'ledger.json'), current=readJSONIf(file);
      if(!current)throw new UserError('没有找到当前底账，停止提交。');
      if(intent && intent.run_id!==s.run_id)throw new UserError('其他轮次有未完成的底账提交。先在原轮次重试 commit。');
      const accepted=digest(receipt), actual=digest(current);
      if(prior){
        if(prior.receipt!==receipt.input_stamp||prior.report_hash!==receipt.report_hash||prior.acceptance_hash!==accepted||
           prior.ledger_hash!==actual||current.run_id!==s.run_id)
          throw new UserError('提交后的底账或验收记录已经变化，停止，不覆盖。');
        return out('本轮已提交，底账保持不变');
      }
      // 从冻结的写前快照重建预期值。永远不拿待核实的当前底账作为生成依据。
      const ledger=readJSON(path.join(run,'ledger-snapshot.json')), original=digest(ledger);
      if(!intent && actual!==original)throw new UserError('本轮确认后底账已被其他操作修改，请核对，不覆盖');
      if(intent && (intent.source_hash!==original||intent.receipt!==receipt.input_stamp||
          intent.report_hash!==receipt.report_hash||intent.acceptance_hash!==accepted))
        throw new UserError('中断前的底账快照或验收记录已变化，禁止补记提交。');
      const {cards,skipped}=C.checkCards(run),t=C.checkTargets(run);
      const after = C.readbackSummary(path.join(run,'readback-after.json'));
      ledger.no_link_ok = uniq([...(ledger.no_link_ok ?? []), ...(C.loadParams(run).cards_without_link ?? [])]);
      ledger.linkless = after.noId.map(C.linklessKey);
      const conf=C.loadConfirmation(run), plan=C.buildPlan(run).plan;
      ledger.legacy_exceptions=plan.legacy_exceptions.filter(x=>!plan.update.includes(x.id)).map(x=>x.quote?x:{...x,quote:conf.accepted.quote,decision:conf.accepted});
      if (plan.unavailable_rows.length) {
        ledger.unavailable_history ??= [];
        ledger.unavailable_history.push({run:path.basename(run),items:plan.unavailable_rows,quote:conf.accepted.quote,decision:conf.accepted});
      }
      ledger.last_run = path.basename(run);
      ledger.run_id=plan.run_id;
      ledger.receipt = receipt.input_stamp;
      for (const c of cards) ledger.items[c.id] = { ...ledger.items[c.id], id: c.id, status: 'in_kb', internalId: after.byId.get(c.id).internalId, url: c.url, title: c.title, author: c.author, category: c.category, risk: isRisk(c.risk), sources: uniq([...(ledger.items[c.id]?.sources ?? []), path.basename(run)]) };
      for (const s of [...skipped, ...t.excluded, ...t.inaccessible]) if (!ledger.items[s.id]) ledger.items[s.id] = { id: String(s.id), status: 'skipped', title: s.title ?? '', reason: s.reason, sources: [path.basename(run)] };
      ledger.updated_at=intent?.ledger_time??now();
      const expected=digest(ledger);
      if(intent && (intent.ledger_hash!==expected || (actual!==original && actual!==expected)))
        throw new UserError('提交中断后，当前底账与已登记的写前、写后内容均无法核对，禁止覆盖或补记。');
      const summary={receipt:receipt.input_stamp,ledger_hash:expected,report_hash:receipt.report_hash,acceptance_hash:accepted};
      const prepared=intent??append(s,'commit-intent',{...summary,source_hash:original,ledger_time:ledger.updated_at});
      const active=live(run);
      if(active.unfinished?.id!==prepared.id||digest(readJSON(file))!==actual)
        throw new UserError('提交期间工作目录或底账已变化，请核对后重试 commit。');
      // 只在底账仍为原快照时写入。已写完的重试只补事件，不重复追加任何历史项。
      if(actual===original)writeJSON(file,ledger);
      if(digest(readJSON(file))!==expected)throw new UserError('写后底账与预期不符，不能登记已提交。');
      append(active,'commit',{...summary,intent_id:prepared.id});
      out((intent?'已核对中断记录并补记提交。':'')+`底账已更新，共 ${Object.keys(ledger.items).length} 条`);
    },

    report() {
      const run = runDir(), conf = C.loadConfirmation(run), g = C.gate(run);
      const attempt = (label, fn, prior=false) => {
        try {
          const r = fn(run), accepted = prior && conf?.accepted && !g.length;
          const status = C.blocked(r) ? '失败' : C.ok(r) ? '通过' : accepted ? '通过，差异已由用户接受' : '有差异，入库前一次说明';
          const counts = [];
          if (fn===C.checkInventory) for(const x of r.unavailableRows) counts.push(`不可访问且无链接，保留原记录：${x.source} 第 ${x.position} 条《${x.title||'无标题'}》 ${x.reason}`);
          if (fn === C.checkInventory) counts.push(`独立作品 ${r.unique}，夹内出现 ${r.occurrences} 次，跨夹重复 ${r.cross.length} 件。见 inventory.json`);
          if (fn === C.checkTargets) counts.push(`拟新增 ${r.new.length}，拟扩卡 ${r.update.length}，已有 ${r.existing.length}，排除 ${r.excluded.length}，不可访问 ${r.inaccessible.length}。见 targets.json`);
          if (fn===C.checkCards && articleProgress(r)) counts.push(articleProgress(r));
          if (fn === C.checkCards) counts.push(`${Object.entries(r.levels).map(([k,n]) => C.LEVELS[k]+' '+n).join('，')}，跳过 ${r.skipped.length}，待处理 ${r.todo.length}。见 batches/`);
          if (fn===C.buildPlan) {
            counts.push('写前'+ignoredMessage(r.plan.ignored_fields));
            for (const x of r.plan.legacy_exceptions) counts.push(`旧卡 ${x.id}《${x.title}》缺 ${x.missing.join('、')}，依据：${x.evidence}，接受记录：${x.quote ?? (accepted?conf?.accepted?.quote:'尚未接受')}`);
          }
          if (fn===C.verify) counts.push(...r.classifications);
          if (fn===C.verify && r.first) counts.push(C.firstSummary(r.first));
          if (fn===C.verify) counts.push(C.oldSummary(r.oldComparison),'写后'+ignoredMessage(r.ignored)+'。标签未知 '+r.unknownRisk+' 张');
          if (fn === C.buildPlan) counts.push(`目标 ${r.plan.target.platform} / ${r.plan.target.space_name}，空间编号 ${r.plan.target.space_id}，本轮风险卡 ${r.plan.risk.length} 张`,...(r.proof?[privacySummary(r.proof)]:[]),configSummary);
          if (fn === C.verify) counts.push(`写前 ${r.before}，新增 ${r.added}，更新 ${r.updated}，写后 ${r.after}，全库风险卡 ${r.risk}。按主分类 ${JSON.stringify(r.categories)}，见 readback-after.json`);
          if (fn === C.checkSearch) counts.push(...r.rows.map((x) => `${x.label}，预期 ${x.expected}，实际 ${x.actual}。见 search-results.json`));
          if (fn === C.checkReview) counts.push(`应回看 ${r.total} 张，见 sample-review.json`);
          return { label, status, pass: status.startsWith('通过'), detail: [...(fn===C.buildPlan?C.displayIssues(r.issues):r.issues.map(i=>(i.hard?'【必须解决】':'差异：')+i.msg)), ...(r.warns ?? []).map((w) => `提醒：${w}`), ...counts] };
        } catch (e) { if (!(e instanceof UserError)) throw e; return { label, status: '未执行', pass: false, detail: [e.message] }; }
      };
      const rows = [attempt('盘点', C.checkInventory, true), attempt('对账名单', C.checkTargets, true), attempt('卡片字段与证据', C.checkCards, true), attempt('分类与写入清单', C.buildPlan, true)];
      rows.push({ label: '入库前用户确认', status: g.length ? '失败' : '通过', pass: !g.length, detail: g });
      if(state(run).stopped)rows.push({label:'工作目录已停止',pass:false,status:'待复核',detail:['禁止提交或写入']});
      const p3=readJSONIf(path.join(run,'write-plan.json'));
      if(p3?.new?.length+p3?.update?.length>0){
        const first=readJSONIf(path.join(run,'first-write.json'));
        rows.push({label:'首张单独导出并续写核对',pass:!!first,status:first?'已留证，见写后逐条比对':'缺少首张回读记录',detail:first?[C.firstSummary(first)]:['禁止事后补签。']});
      }
      rows.push(attempt('写后逐条比对', C.verify), attempt('搜索与风险筛选', C.checkSearch), attempt('回看原片', C.checkReview));
      try {
        const v=privacyProof(run,'final',{current:true});
        rows.push({label:'交付前复核私有',status:'通过',pass:true,detail:[v.space_name+' '+v.space_id+'，'+privacySummary(v)+'，导出 SHA-256 '+v.readback_sha256]});
      } catch(e) { rows.push({label:'交付前复核私有',status:'未通过',pass:false,detail:[e.message]}); }
      const done = rows.every((r) => r.pass);
      const compared=rows.find(r=>r.label==='写后逐条比对')?.pass, waiting=rows.filter(r=>!r.pass).map(r=>r.label);
      const wrote=(p3?.new?.length??0)+(p3?.update?.length??0);
      const partial=compared&&wrote?`${wrote} 张已写入并逐条核对，但验收还没有完成，底账未更新。待完成：${waiting.join('、')}。不要重复写卡。`:'还没有全部通过，不能说已完成。';
      const md = [`# 验收记录：${path.basename(run)}`, '', `生成时间：${now()}`, '', `**${done ? '知识库验收全部通过。须再提交底账。抖音未在此报告内授权或验收。' : partial}**`, '',
        ...rows.flatMap((r) => [`- [${r.pass ? 'x' : ' '}] ${r.label}：${r.status}`, ...r.detail.map((d) => `  - ${d.replace(/\n/g, ' ')}`)]), '', '## 用户确认记录', '',
        ...(conf ? [`- ${conf.at}`, `  - 当时的问题：“${conf.asked}”`, `  - 用户原话：“${conf.quote}”`, ...(conf.accepted ? [`  - 同时接受的差异：${conf.accepted.entries.map(d=>d.id+' '+d.msg).join('；')}（${conf.accepted.digest}）`] : [])] : ['- 无'])].join('\n') + '\n';
      if(state(run).unfinished?.run_id===runId(run))out('本轮提交中断。以下为只读复核预览，请核对后重试 commit，原始验收记录不变。');
      else if(hasCommit(run))out('本轮已提交。以下仅为当前复核预览，保留提交时的原始验收记录。');
      else {
        writeFileSafe(path.join(run, 'acceptance.md'), md);
        writeJSON(path.join(run, 'acceptance.json'),{passed:done, input_stamp:done ? finalStamp(run) : null, report_hash:hash(md), rows});
      }
      out(md);
      exitCode = done ? 0 : 1;
    },
  };

  const folderCommands=['folder-plan','folder-confirm','folder-next','folder-record','folder-check','folder-decline','folder-reconcile'];
  function checkedCommit(run){
    const s=live(run),ledger=readJSONIf(path.join(s.root,'ledger.json')),receipt=readJSONIf(path.join(run,'acceptance.json'));
    const event=committed(s);
    if(s.unfinished)throw new UserError('存在未完成的底账提交，先在原轮次重试 commit，禁止申请入夹。');
    if(!event||!receipt?.passed||digest(receipt)!==event.acceptance_hash||receipt.input_stamp!==event.receipt||receipt.input_stamp!==finalStamp(run)
      ||receipt.report_hash!==event.report_hash||receipt.report_hash!==hash(readText(path.join(run,'acceptance.md'))))
        throw new UserError('需要本轮知识库验收通过并提交底账 commit 后才可申请入夹，原记录不得更改。');
    if(ledger?.run_id!==s.run_id||digest(ledger)!==event.ledger_hash)throw new UserError('底账已经变化，不能从旧轮次继续申请或放行入夹。');
    const check=C.verify(run);
    if(!C.ok(check))throw new UserError('写后逐卡复核未通过，不能入夹。');
  }
  for (const name of folderCommands) commands[name]=()=>{
    const run=runDir();
    // 拒绝和断线核实不发放任何操作权限。即使底账已更新，仍可在原轮次关闭未决项。
    if(['folder-reconcile','folder-decline'].includes(name))
      return folderAction(run,{run_id:runId(run)},null,name,o,null).forEach(s=>out(s));
    checkedCommit(run);
    const prepared=C.buildPlan(run),issues=[];
    const noAddition=name==='folder-check'&&refusal(state(run),C.loadConfirmation(run));
    const filing=prepareFiling(run,C.loadParams(run),C.checkInventory(run),prepared,issues,noAddition);
    if(issues.length)throw new UserError(issues.map(x=>x.msg).join('\n'));
    const lines=folderAction(run,prepared.plan,C.loadConfirmation(run),name,o,filing);
    lines.forEach(s=>out(s));
  };

  if (!cmd || o.help) { out(HELP); return result(o.help ? 0 : 2); }
  if (!Object.hasOwn(commands,cmd)) { error(`没有这个命令：${cmd}\n\n${HELP}`); return result(2); }
  try {
    if(o.run&&!['stop','unstop','status','audit','convert','init','ledger'].includes(cmd)){
      const run=runDir();
      if(!['inventory','targets','cards','verify','search','review','report'].includes(cmd))live(run);
      const unfinished=state(run).unfinished;
      if(unfinished?.run_id===runId(run)&&['privacy','confirm','plan','render','resume','sample'].includes(cmd))
        throw new UserError('底账提交中断，本轮已冻结。先核对原始记录并重试 commit，禁止改写。');
      if(['confirm','plan','render','resume','sample'].includes(cmd)&&hasCommit(run))throw new UserError('本轮已提交。不得改写确认、计划、首张证据或抽样记录，须另开轮次。');
      const reason=accountIncident(readJSONIf(path.join(run,'inventory.json'))?.account_confirmed);
      if(reason)incident(run,reason);
    }
    if(['targets','cards'].includes(cmd)){
      const p=C.readyFor(runDir(),cmd);
      if(p.length)throw new UserError('前一步还有必须解决的问题，先处理再继续。\n'+p.map(x=>'- '+x).join('\n'));
    }
    const needed=folderCommands.includes(cmd)?!['folder-decline','folder-reconcile'].includes(cmd):['render','resume','verify','sample','search','review','commit'].includes(cmd);
    if (needed) {
      try { approved(runDir()); }
      catch (e) {
        if (['verify','resume'].includes(cmd) && e instanceof UserError && /入库确认之后.*变/.test(e.message))
          throw new UserError(e.message+'。停止写入，重新确认后重新运行 render。');
        throw e;
      }
    }
    const cardStep=['cards','plan','report','commit'].includes(cmd)||cmd==='confirm';
    const reviewStep=['review','report','commit'].includes(cmd);
    const mismatch=(cardStep&&C.wrongLanding(runDir()))||(reviewStep&&C.wrongLanding(runDir(),true));
    if(mismatch){
      const stopped=stop(runDir(),mismatch);
      if(!['cards','review','report'].includes(cmd))throw new UserError('已停止。'+stopped.reason);
    }
    commands[cmd]();
    if(mismatch){out('已登记错链，必须先核实并恢复。');exitCode=1;}
  } catch (e) {
    if (!(e instanceof UserError) && !(e instanceof TypeError) && !e.code) throw e;
    error(`未完成：${e instanceof TypeError ? '请检查输入字段格式。' : ''}${e.message}`);
    exitCode = 1;
  }
  return result(exitCode);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const result=runCli(process.argv.slice(2));
  if(result.stdout)process.stdout.write(result.stdout);
  if(result.stderr)process.stderr.write(result.stderr);
  process.exitCode=result.code;
}
