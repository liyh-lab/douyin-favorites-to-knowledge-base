// 自检：node --test tests/selftest.mjs。全部用虚构数据，在系统临时目录里运行，结束后清理。
import {runCli} from '../scripts/kb.mjs';
import { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hitId } from '../scripts/lib.mjs';
import { renderCard,renderFields,readbackSummary } from '../scripts/checks.mjs';

const KB = fileURLToPath(new URL('../scripts/kb.mjs', import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dykb-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

export const subprocess = (...a) => { const r = spawnSync(process.execPath, [KB, ...a], { encoding: 'utf8' }); if (r.error) throw r.error; assert.equal(r.signal,null); return { code: r.status, out: r.stdout + r.stderr }; };
const raw=(...a)=>process.env.DYKB_TEST_PROCESS==='1'?subprocess(...a):runCli(a);
const account=()=>({same_account:true,logged_in:true,captcha:false,page_location:'本人主页头像区',evidence:'已与本人核对头像一致'});
// 旧用例共用的虚构平台。这里走的是与正式使用完全相同的核对，脚本没有任何测试专用通道。验证缺项的用例一律直接用 raw。
const SPACE='unit-lib-01';
const sourceOf=(t,over={})=>({space:{id:t.space_id,name:t.space_name},shared_with:[],public_link:null,is_public:false,...over});
const evidenceOf=(t,code,over={})=>({code,basis:'share_state',space_id:t.space_id,space_name:t.space_name,same_account:true,page_location:'空间设置的分享页',source_file:'space-source.json',...over});
function openCode(run,phase){return raw('privacy','--run',run,'--phase',phase).out.match(/核对码 ([0-9a-f]+)/)?.[1];}
function simulateProof(run,phase,rb,over={}){
  assert.ok(path.resolve(run).startsWith(TMP+path.sep));
  const opened=raw('privacy','--run',run,'--phase',phase);
  if(opened.code)return opened;
  const t=get(run,'params.json').target;
  put(run,'space-source.json',sourceOf(t,over.source));
  put(run,'private-evidence.json',evidenceOf(t,opened.out.match(/核对码 ([0-9a-f]+)/)[1],over.evidence));
  return raw('privacy','--run',run,'--phase',phase,'--evidence',path.join(run,'private-evidence.json'),...(rb?['--readback',rb]:[]));
}
function kb(...a){
  const [op]=a,run=a.includes('--run')?a[a.indexOf('--run')+1]:null;
  if(run&&path.resolve(run).startsWith(TMP+path.sep)){
    if(op==='resume'&&a.includes('--readback'))simulateProof(run,'resume',a[a.indexOf('--readback')+1]);
    if(op==='report')simulateProof(run,'final');
    if(op==='render'&&fs.existsSync(path.join(run,'confirmation.json')))simulateProof(run,'write');
    if(op==='sample'&&fs.existsSync(path.join(run,'write-plan.json'))&&!fs.existsSync(path.join(run,'first-write.json'))){
      const plan=get(run,'write-plan.json'),file=path.join(run,'readback-after.json');
      if(plan.new.length+plan.update.length===1&&fs.existsSync(file))kb('resume','--run',run,'--readback',file);
    }
  }
  return raw(...a);
}
const pass = (r) => { assert.equal(r.code, 0, r.out); return r.out; };
const fail = (r, re) => { assert.notEqual(r.code, 0, r.out); assert.match(r.out, re); return r.out; };
const ID = (n) => String((BigInt(Date.parse('2026-12-01T04:00:00Z') / 1000) << 32n) + BigInt(n) * 1000003n);
const url = (n, t = 'video') => `https://www.douyin.com/${t}/${ID(n)}`;
const work = (n) => ({ id: ID(n), url: url(n), title: `作品${n}`, author: `作者${n}` });
const steady = (h = 900) => Array.from({ length: 5 }, () => ({ at_bottom: true, loading: false, new_ids: 0, height: h }));
const list = (ns, extra = {}) => ({ labeled_total: ns.length, items: ns.map(work), scan: { stopped_by: 'bottom', rounds: steady() }, ...extra });
const put = (dir, f, d) => fs.writeFileSync(path.join(dir, f), typeof d === 'string' ? d : JSON.stringify(d));
const get = (dir, f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

const card = (n, over = {}) => ({
  ...work(n), published: '2026-12-01', kind: 'video', duration: '2:00', category: '工具', summary: `第${n}条的摘要`,
  watch: { gaps:[],end_seen:{at:'2:00',seen:'片尾出现已保存的表格'},opened_url:url(n), audio_heard:false, level: 'full', text_ranges: [['0:00', '2:00']], text_source: '字幕', frames: ['0:00', '0:30', '1:00', '1:30', '1:55'] },
  key_points: [{ text: `要点甲${n}：先列清单再动手`, at: '0:40' }], steps: [{ text: `第一步打开设置${n}`, at: '1:10' }],
  scenarios: '新手', limits: '只适用于当前版本', claims: [{ text: `作者说效率翻倍${n}`, status: '作者宣称', at: '1:30' }], risk: { avoid: false }, ...over,
});
const text = renderCard;
const row = (c) => ({ id: c.id, ...renderFields(c) });

let seq = 0;
function setup({ old = [], targets = [1, 2, 3, 4], cards, before, ready = true, noLink=[] } = {}) {
  const root = path.join(TMP, `r${++seq}`);
  fs.mkdirSync(root);
  const oldRows = before ?? old.map((n) => row(card(n)));
  put(root, 'kb.json', oldRows);
  if (noLink.length) put(root,'known.txt',noLink.join('\n'));
  if (oldRows.length) pass(kb('ledger', '--root', root, '--kb', path.join(root, 'kb.json'), ...(noLink.length ? ['--no-link-ok',path.join(root,'known.txt')] : []))); else pass(kb('ledger', '--root', root, '--empty'));
  pass(kb('init', '--root', root, '--name', 't'));
  const run = path.join(root, 'runs', 't');
  const p = get(run, 'params.json');
  p.scope = '全部收藏';
  p.filing={mode:'muse_only'}; // 原回归只整理私有库，双端用例单独构造逐条证据。
  if (ready) {
    p.target = { platform: '测试平台', space_id:SPACE, space_name: '我的库', mode: 'existing_space', existing_categories: ['工具'] };
    p.authorizations.existing_space = '并进我的库';
  }
  put(run, 'params.json', p);
  put(run, 'inventory.json', { taken_at: '2026-12-22 10:00', account_confirmed: account(), scope: 'all', all_list: list(targets), folders: [] });
  put(run, 'targets.json', { items: targets.map(work) });
  put(run, 'readback-before.json', oldRows);
  put(run, 'batches/001.json', { cards: cards ?? targets.map((n) => card(n)) });
  if(ready)pass(simulateProof(run,'before'));
  return { root, run, oldRows };
}
// 测试只在本进程新建的临时目录模拟用户回复。永远不能拿这些模拟回复运行真实批次。
function questionFor(run) {
  assert.ok(path.resolve(run).startsWith(TMP + path.sep));
  const result=kb('plan','--run',run);
  // 负例的 plan 可能被前置确认挡住。保留 confirm 自己的错误，不伪造有效问题。
  const plan=path.join(run,'write-plan.json');
  if (!fs.existsSync(plan)) {assert.notEqual(result.code,0);return '尚未生成清单';}
  return get(run,'write-plan.json').question;
}
const confirm = (run,quote='同意') => {
  assert.ok(path.resolve(run).startsWith(TMP + path.sep), '只允许临时测试轮次');
  return kb('confirm','--run',run,'--asked',questionFor(run),'--quote',quote);
};
// 盘点和对账只作自动检查，不停下来问。
const collect = run => { for (const step of ['inventory','targets']) pass(kb(step,'--run',run)); };
function approve(run) {
  collect(run); pass(confirm(run)); pass(kb('render','--run',run));
}
function answers(run) {
  const s = get(run,'sample.json');
  const details=['清单各行前面有方形勾选框','第二栏显示逐行操作提示','右侧用箭头指出第一步的位置','示意图按编号分行列出项目','表格下方标了本次整理的结果','左上角有返回箭头','标题用蓝色加粗','底部留着白色空档','人物用手指向屏幕','进度条停在中段','封面换成深色背景','列表末尾有分隔线'];
  const review = s.review.map((q,i) => ({ ...q, reopened:true, opened_url:q.url, matches:true, seen:q.at+' 的演示区域里，'+details[i%details.length] }));
  const risk = readbackSummary(path.join(run,'readback-after.json')).items.filter(i=>i.risk).map(hitId);
  const search = { tested_on:'page', entry:'在空间列表页的搜索框逐个输入关键词', keywords:s.keywords.map((k) => ({ field:k.field, keyword:k.keyword, ids:k.expected_ids, reported_total:k.expected_ids.length, total_source:'page', all_pages_read:true })),
    risk_filter:{ ids:risk, reported_total:risk.length, total_source:'page', all_pages_read:true }, no_result:{ keyword:s.no_result_keyword, empty_state_shown:true } };
  return { s,review,search };
}
function completeAnswers(run) {
  const a = answers(run);
  put(run,'sample-review.json',a.review); put(run,'search-results.json',a.search);
  return a;
}
function prepared() {
  const x = setup({targets:[1]});
  approve(x.run);
  put(x.run,'readback-after.json',[row(card(1))]);
  pass(kb('sample','--run',x.run));
  return x;
}
export { TMP,raw,account,simulateProof,kb,pass,fail,ID,url,work,steady,list,put,get,card,text,row,setup,questionFor,confirm,collect,approve,SPACE,sourceOf,evidenceOf,openCode,answers,completeAnswers,prepared };
