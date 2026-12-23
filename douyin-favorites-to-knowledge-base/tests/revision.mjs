// 2.1 回归。所有资料、平台编号、回复、搜索、标签和网址均在测试目录虚构。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { TMP,kb,pass,fail,ID,url,work,list,put,get,card,row,setup,confirm,approve,collect,completeAnswers } from './helpers.mjs';
import * as C from '../scripts/checks.mjs';
import {hash,bodyOf,externalSource,knownLinkless,hitId} from '../scripts/lib.mjs';
import {mapping,compareFields,sections} from '../scripts/muse.mjs';

const call=(run,cmd,...options)=>kb(cmd,'--run',run,...options);
const readback=(run,rows)=>{put(run,'readback-after.json',rows);return path.join(run,'readback-after.json');};
const runOne=(cards=[card(1)],more={})=>setup({targets:cards.map((_,i)=>i+1),cards,...more});
const raw=(c,n=1)=>({id:n,...C.renderFields(c),archivedDate:'2026-12-22',createdAt:'2026-12-22T04:00:00Z',updatedAt:'2026-12-22T05:30:00Z'});
const set=(run,name,rows)=>{put(run,name,rows);return path.join(run,name);};
const convert=(src,dst,total=1,...args)=>kb('convert','--kb',src,'--out',dst,'--total',String(total),...args);
const snippet=(c)=> {
  const m=raw(c);
  const [summary,base,core,steps,scenes,limits,facts,risk]=m.rawMarkdown.trim().split(/\n\n(?=## )/);
  m.rawMarkdown=summary+'\n'+base+'\n'+risk;
  m.corePoints=core+'\n'+facts;
  m.steps=steps;
  m.useCase=scenes+'\n'+limits;
  return m;
};
const form=(s)=>s.replace(/^## /gm,'### ').replace(/^- /gm,'• ').replace(/\*\*/g,'')
  .replace('发布日期：','**发布日期**: ').replace('核心知识点','**核心知识点**').replace('0:40','`0:40`');
const partial=()=> {
  const c=card(1,{risk:{avoid:true,reason:'样例存在虚构收益承诺'}});
  c.watch={...c.watch,level:'text_only',gaps:['画面未核实'],end_seen:null,frames:[],note:'只看字幕，画面未核实'};
  c.key_points.push({text:'务必留存第二个知识点',at:'1:22'});
  c.claims.push({status:'已核实',text:'演示金额为 18 元',source:'虚构价目表',checked_at:'2026-12-22',scope:'月费'});
  return c;
};
test('R01 分字段和全文各自完整，Markdown 列表变动，断线续跑与验收结论一致',()=>{
  const c=partial(),{run}=runOne([c]);approve(run);
  const a=raw(c);
  for(const k of ['corePoints','steps','useCase','rawMarkdown']) a[k]=form(a[k]);
  a.steps=a.steps.replace('• ','1. ');
  const mid=readback(run,[a]);
  assert.equal(C.resumeState(run,mid).done.length,1);
  pass(call(run,'verify'));pass(call(run,'resume','--readback',mid));
  const dst=path.join(run,'merged.json');pass(convert(mid,dst));
  const all=get(run,'merged.json');readback(run,all);
  pass(call(run,'verify'));assert.equal(C.resumeState(run,mid).done.length,1);
  const reformatted=raw(c);reformatted.rawMarkdown=form(reformatted.rawMarkdown).replace(/^### /gm,'');
  readback(run,[reformatted]);pass(call(run,'verify'));
});
test('R01 逐项拒绝遗漏或错放，不能靠关键词、归档日或另一栏目同一句补齐',()=>{
  const c=partial(),{run}=runOne([c]);approve(run);
  for(const [key,token,expected] of [
    ['corePoints','务必留存第二个知识点','核心知识点'],['corePoints','1:22','核心知识点'],
    ['rawMarkdown',c.published,'发布日期'],['rawMarkdown',c.watch.note,'未完整看完'],
    ['rawMarkdown',c.risk.reason,'风险标注'],['corePoints','作者宣称','事实核查'],
    ['corePoints','虚构价目表','已核实事实'],['steps','1:10','关键步骤'],['useCase',c.limits,'局限与时效'],
  ]) {
    const a=snippet(c);a.archivedDate=c.published;a.keywords=token;
    assert.ok(a[key].includes(token));a[key]=a[key].replace(token,'');
    const f=readback(run,[a]);
    assert.match(C.verify(run).issues.map(i=>i.msg).join(' '),new RegExp(expected),token);
    const r=C.resumeState(run,f);
    assert.equal(r.done.length,0);assert.equal(r.todo.length,0);assert.ok(C.blocked(r),token);
  }
});
test('R01 多字段重叠不得掩盖知识点改写或位置互换，旧卡纯排版变化也拦截',()=>{
  const c=partial(),old=raw(card(9),9),{run}=runOne([c],{before:[old]});approve(run);
  const copy={...old,rawMarkdown:form(old.rawMarkdown),corePoints:form(old.corePoints)};
  const valid=raw(c);
  const f=readback(run,[copy,valid]);
  assert.ok(C.blocked(C.verify(run)));assert.ok(C.blocked(C.resumeState(run,f)));
  readback(run,[old,valid]);assert.ok(C.ok(C.verify(run)));assert.equal(C.resumeState(run,f).done.length,1);
  for(const x of [valid.corePoints.replace('留存','删除'),valid.corePoints.split('\n')[0],valid.corePoints.replace('0:40','X').replace('1:22','0:40').replace('X','1:22')]){
    readback(run,[old,{...valid,corePoints:x}]);
    const full=bodyOf(C.readbackSummary(path.join(run,'readback-after.json')).byId.get(c.id));
    assert.ok(compareFields(C.renderCard(c),full).mismatched.includes('核心知识点'));
    assert.ok(C.blocked(C.verify(run)));assert.ok(C.blocked(C.resumeState(run,f)));
  }
});
test('R01 无 rawMarkdown 时旧卡可按专用字段核查，本轮写入仍须按渲染字段交付',()=>{
  const c=partial(),{run}=runOne([c]);approve(run);
  const a=snippet(c);
  a.corePoints=a.rawMarkdown+'\n'+a.corePoints;
  a.rawMarkdown='';
  const f=readback(run,[a]);assert.equal(C.legacyGaps(C.readbackSummary(f)).length,0);
  assert.match(C.verify(run).issues.map(x=>x.msg).join(' '),/rawMarkdown/);
  a.corePoints=a.corePoints.replace('作者宣称','已核实事实');
  readback(run,[a]);assert.ok(C.blocked(C.verify(run)));
  const title=C.renderCard(c).trim();
  const noSummary=title.split('\n').slice(1).join('\n').replace('## 核心知识点','## 核心知识点\n'+c.summary);
  assert.deepEqual(compareFields(title,noSummary).mismatched,[]);
});
test('R01 render 生成实际字段和全文，含提示词、关键词、标签，正文缺真实提示词即拒绝',()=>{
  const c=card(1,{promptText:'只用提供的三段材料归纳。',keywords:'归纳 练习',tags:['练习']});
  const {run}=runOne([c]);approve(run);pass(call(run,'render'));
  const spec=get(run,'rendered/manifest.json').cards[0];
  const data=get(run,'rendered/'+spec.fields);
  assert.deepEqual(data,C.renderFields(c));assert.equal(spec.fields_digest,hash(data));
  assert.equal(data.promptText,c.promptText);assert.equal(data.keywords,c.keywords);assert.deepEqual(data.tags,c.tags);
  assert.equal(data.rawMarkdown,fs.readFileSync(path.join(run,'rendered',spec.body),'utf8'));
  readback(run,[{id:1,...data}]);pass(call(run,'verify'));
  readback(run,[{id:1,...data,keywords:''}]);fail(call(run,'verify'),/检索关键词不一致/);
  data.promptText='';data.rawMarkdown=data.rawMarkdown.replace(c.promptText,'');
  readback(run,[{id:1,...data}]);fail(call(run,'verify'),/提示词/);
});
const brokenOld=()=>{
  const a=raw(card(9),90),b=raw(card(8),80);
  delete a.tags;
  for(const k of ['rawMarkdown','steps','corePoints','useCase','promptText']) b[k]='';
  return [a,b];
};
function legacyRun() {
  const before=brokenOld(),r=runOne([card(1)],{before});collect(r.run);
  const plan=fail(call(r.run,'plan'),/缺少标签字段/);assert.match(plan,/缺少正文/);
  const pending=get(r.run,'legacy-pending.json');
  assert.equal(pending.items.length,2);
  for(const g of pending.items) g.evidence='模拟线下核对原记录 '+g.id+'，已核实该项旧缺口';
  return {...r,pending,before};
}
test('R02 audit 和入库确认前同时逐卡列出缺标签与缺正文，空标签数组正常',()=>{
  const {run,root,before}=legacyRun();
  const o=fail(kb('audit','--kb',path.join(root,'kb.json')),/90.*缺少标签字段/);
  assert.match(o,/80.*缺少正文/);
  fail(confirm(run,'接受旧卡缺项，确认写入'),/必须解决/);
  const a=raw(card(1));assert.deepEqual(a.tags,[]);
  const f=set(run,'fresh.json',[a]);pass(kb('audit','--kb',f));
  assert.equal(C.legacyGaps(C.readbackSummary(f)).length,0);
  const wrong=set(run,'wrong.json',before);const dest=path.join(run,'bad-out.json');
  fail(convert(wrong,dest,2),/正文为空/);assert.ok(!fs.existsSync(dest));
});
test('R02 旧卡逐张核实和专门接受后才能通过，保留范围、原话与下一轮登记',()=>{
  const {run,root,pending,before}=legacyRun();
  put(run,'legacy-review.json',{items:pending.items.slice(0,1)});
  fail(confirm(run,'接受这两项，确认写入'),/必须解决/);
  put(run,'legacy-review.json',pending);
  // 此处专门保留核实前的旧计划，不能通过助手重跑 plan。
  fail(call(run,'confirm','--asked',C.buildPlan(run).plan.question,'--quote','同意'),/write-plan\.json/);
  assert.match(pass(call(run,'plan')),/D1【旧卡缺项，涉及 1】[\s\S]*D2【旧卡缺项，涉及 1】/);
  fail(confirm(run,'等一下'),/明确同意/);
  fail(confirm(run,'接受D2，确认写入'),/差异 D1 没有答复/);
  pass(confirm(run,'接受D1和D2，确认写入'));pass(kb('render','--run',run));
  const mid=readback(run,[...before,raw(card(1))]);
  pass(call(run,'resume','--readback',mid));assert.match(pass(call(run,'verify')),/标签未知 1/);
  pass(call(run,'sample'));completeAnswers(run);const report=pass(call(run,'report'));
  assert.match(report,/接受D1和D2，确认写入/);assert.match(report,/标签未知/);assert.match(report,/createdAt/);
  pass(call(run,'commit'));
  const ledger=get(root,'ledger.json');
  assert.equal(ledger.legacy_exceptions.length,2);assert.equal(ledger.items[ID(9)].risk,null);
  assert.match(pass(kb('audit','--kb',mid,'--root',root)),/已接受/);
  const altered=structuredClone(before);altered[0].title='更名';
  readback(run,[...altered,raw(card(1))]);
  fail(kb('audit','--kb',mid,'--root',root),/缺少标签字段/);fail(call(run,'verify'),/旧卡发生变化/);
});
test('R02 旧卡缺项获准后，新卡缺标签、空正文或旧卡被替换仍硬失败',()=>{
  const {run,pending,before}=legacyRun();put(run,'legacy-review.json',pending);
  fail(confirm(run,'接受已核实的旧卡缺项'),/明确同意/);
  pass(confirm(run,'同意'));pass(kb('render','--run',run));
  for(const edit of [a=>delete a.tags,a=>{a.corePoints=a.rawMarkdown=a.steps=a.useCase='';}]) {
    const a=raw(card(1));edit(a);
    const f=readback(run,[...before,a]);assert.ok(C.blocked(C.verify(run)));assert.ok(C.blocked(C.resumeState(run,f)));
    fail(call(run,'sample'),/没有通过/);
  }
  pending.items[0].evidence='已替换为另一份证据';put(run,'legacy-review.json',pending);
  fail(call(run,'gate'),/重新展示并确认/);
});
test('R02 旧卡核实记录不可复用于另一个编号或新缺项',()=>{
  const {run,pending,before}=legacyRun();put(run,'legacy-review.json',pending);
  before[0].id='替换';put(run,'readback-before.json',before);
  fail(confirm(run),/多余|变化/);
  before[0].id=90;delete before[1].tags;put(run,'readback-before.json',before);
  fail(confirm(run),/多余|变化/);
});
test('R03 空正文或未知字段即报具体卡号和字段，禁止回读成功假象和落盘',()=>{
  const dir=fs.mkdtempSync(path.join(TMP,'unknown-')),dst=path.join(dir,'dest.json');
  const blank=brokenOld()[1];
  for(const [r,pattern] of [
    [blank,/内部编号 80.*正文为空/],
    [{...blank,corePoints:'### 核心知识点\n  '},/正文为空/],
    [{...raw(card(1)),lostText:'额外描述'},/内部编号 1.*未识别字段 lostText/],
    [{...raw(card(1)),mystery:''},/未识别字段 mystery/],
    [{...raw(card(1)),corePoints:{text:'未映射'}},/corePoints.*字符串/],
    [{...raw(card(1)),createdAt:{other:'不能被吞掉'}},/忽略项 createdAt/],
  ]) {
    const src=set(dir,'in.json',[r]),orig=fs.readFileSync(src);
    const o=fail(convert(src,dst),pattern);
    assert.doesNotMatch(o,/逐行回读一致/);assert.ok(!fs.existsSync(dst));assert.deepEqual(fs.readFileSync(src),orig);
    fail(kb('audit','--kb',src),/未识别|缺少正文|正文字段|忽略项/);
  }
  const src=set(dir,'in.json',{cards:[raw(card(1))],total:1,extraBody:'？'});
  fail(convert(src,dst),/汇总中有未识别字段 extraBody/);
});
test('R03 显式配置可改字段名、登记已知元数据，禁止忽略正文，报告仅列名和原因',()=>{
  const src=fileURLToPath(new URL('..',import.meta.url)),dir=fs.mkdtempSync(path.join(TMP,'cfg-'));
  for(const name of ['scripts','config']) fs.cpSync(path.join(src,name),path.join(dir,name),{recursive:true});
  const cfg=structuredClone(mapping);
  cfg.fields.newInstruction='prompt';cfg.ignore.readsTotal='已核实为阅读计数';
  put(dir,'config/muse-fields.json',cfg);
  const m=raw(card(1));delete m.promptText;m.newInstruction='虚构指令';m.readsTotal=987654321;
  const input=set(dir,'in.json',[m]),dest=path.join(dir,'out.json');
  const run=()=>spawnSync(process.execPath,[path.join(dir,'scripts/kb.mjs'),'convert','--kb',input,'--out',dest,'--total','1'],{encoding:'utf8'});
  const result=run();assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/readsTotal.*已核实为阅读计数/);assert.doesNotMatch(result.stdout,/987654321/);
  const output=get(dir,'out.json');assert.match(output.cards[0].text,/虚构指令/);
  assert.ok(output.ignored_fields.some(x=>x.name==='readsTotal' && x.count===1));
  cfg.ignore.futureBodyText='绝不能默认忽略';put(dir,'config/muse-fields.json',cfg);
  const rejected=run();assert.notEqual(rejected.status,0);assert.match(rejected.stderr,/不能列为忽略项/);
});
test('R03 兼容 15 个字段和汇总包装，5 个正文字段均保留，标签与正文风险字样区分',()=>{
  const a={...raw(card(2)),rawMarkdown:'这是备份 ⚠️ 风险',corePoints:'知识点的独有内容',steps:'步骤的独有内容',
    promptText:'独有模板',useCase:'独有场景',keywords:'检索示范',tags:[],viewCount:57};
  const dir=fs.mkdtempSync(path.join(TMP,'five-'));
  const source=set(dir,'in.json',{cards:[a],total:1,categories:[{name:'工具',count:1}],tags:[]});
  const out=path.join(dir,'out.json'),result=pass(convert(source,out));
  for(const k of ['createdAt','updatedAt','archivedDate','viewCount','汇总.categories','汇总.tags']) assert.ok(result.includes(k));
  const saved=C.readbackSummary(out),it=saved.items[0];
  for(const k of ['corePoints','steps','promptText','useCase','rawMarkdown']) assert.ok(bodyOf(it).includes(a[k]),k);
  assert.equal(it.risk,false);assert.equal(it.riskKnown,true);assert.equal(it.keywords,a.keywords);
  assert.equal(C.audit(out).unknownDates.length,1);
});
test('R04 失效无链接保留来源、位置与接受记录，普通确认不足，不伪造作品或底账 ID',()=>{
  const {run,root}=runOne();const inv=get(run,'inventory.json');
  inv.all_list.items.push({unavailable:true,title:'失效项',reason:'画面显示已下架'});
  inv.all_list.labeled_total=2;put(run,'inventory.json',inv);
  const p=get(run,'params.json');p.expected_count=2;put(run,'params.json',p);
  const r=C.checkInventory(run);assert.equal(r.all.seen,2);assert.equal(r.unique,1);assert.equal(r.issues.length,1);
  assert.equal(r.unavailableRows[0].position,2);assert.equal(C.blocked(r),false);
  assert.match(pass(kb('inventory','--run',run)),/失效项/);
  assert.match(pass(call(run,'targets')),/第 2 条.*失效项/);
  assert.match(pass(kb('plan','--run',run)),/D1【失效项/);
  pass(confirm(run,'接受D1，确认写入'));pass(kb('render','--run',run));
  readback(run,[row(card(1))]);pass(call(run,'sample'));completeAnswers(run);
  const msg=pass(call(run,'report'));assert.match(msg,/失效项/);assert.match(msg,/画面显示已下架/);
  pass(call(run,'commit'));const ledger=get(root,'ledger.json');
  assert.deepEqual(Object.keys(ledger.items),[ID(1)]);assert.ok(Array.isArray(ledger.unavailable_history));assert.equal(ledger.unavailable_history[0].items.length,1);
  assert.match(ledger.unavailable_history[0].quote,/接受D1/);
  inv.all_list.items[1].title='另一项';put(run,'inventory.json',inv);fail(call(run,'gate'),/清单又变了/);
});
test('R04 正常缺链接、失效但有短链或错链、伪造 ID、触底不足都不可放行',()=>{
  const {run}=runOne(),inv=get(run,'inventory.json'),base=inv.all_list;
  for (const x of [{title:'普通项'},{id:ID(7)},{unavailable:'true'},{unavailable:true,url:'https://v.douyin.com/a/'},
    {unavailable:true,url:'https://www.douyin.com/'},{unavailable:true,id:ID(7),url:url(8)}]) {
    base.items=[work(1),x];base.labeled_total=2;put(run,'inventory.json',inv);
    assert.ok(C.blocked(C.checkInventory(run)),JSON.stringify(x));
    fail(kb('inventory','--run',run),/【必须解决】/);fail(kb('targets','--run',run),/前一步还有必须解决的问题/);fail(confirm(run),/必须解决/);
  }
  base.items=[work(1),{unavailable:true,id:ID(7)}];put(run,'inventory.json',inv);
  const r=C.checkInventory(run);assert.ok(!r.works.has(ID(7)));assert.equal(r.all.seen,2);
  base.scan.rounds=base.scan.rounds.slice(0,3);put(run,'inventory.json',inv);
  fail(confirm(run),/还差 1 轮/);
});
const external='https://x.com/example/status/123456';
const ref=(url=external,id=123)=>({id,title:'外部资料',author:'案例作者',sourceUrl:url,corePoints:'样例正文',category:'外部',tags:[]});
test('R05 外部资料以内部编号和完整链接配对，跨轮保留并计入全库与搜索',()=>{
  const known='muse:123\t'+external,old=ref();
  const {run,root}=runOne([card(1)],{before:[old],noLink:[known]});
  const input=path.join(root,'kb.json'),out=path.join(run,'converted.json');
  fail(convert(input,out),/外部资料/);
  pass(convert(input,out,1,'--root',root));
  pass(kb('audit','--root',root,'--kb',out));pass(kb('ledger','--root',root,'--kb',out));
  assert.equal(C.readbackSummary(out).noId[0].url,external);
  assert.equal(Object.keys(get(root,'ledger.json').items).length,0);
  approve(run);readback(run,[old,row(card(1))]);pass(call(run,'verify'));
  pass(call(run,'sample'));completeAnswers(run);pass(call(run,'report'));pass(call(run,'commit'));
  assert.ok(get(root,'ledger.json').linkless[0].includes(external));
  pass(kb('init','--root',root,'--name','again'));
  assert.ok(get(path.join(root,'runs','again'),'params.json').cards_without_link.includes(known));
  readback(run,[ref(external+'?ref=changed'),row(card(1))]);fail(call(run,'verify'),/错链|无链接卡.*变化/);
});
test('R05 外部资料不能只看标题或编号，短链、仿冒域名、抖音错链和作品 ID 冲突不可豁免',()=>{
  const dir=fs.mkdtempSync(path.join(TMP,'external-'));
  const load=x=>C.readbackSummary(set(dir,'x.json',[x])).items[0];
  const ok=load(ref());assert.ok(externalSource(ok));assert.ok(knownLinkless(ok,[{internal_id:123,url:external}]));
  for (const x of [['外部资料'],['muse:123'],['muse:124\t'+external],['muse:123\t'+external+'1'],[{internal_id:124,url:external}]]) assert.equal(knownLinkless(ok,x),false);
  const wrong=['https://www.douyin.com/','https://v.douyin.com/bb/','https://douyin.com.evil.test/example',
    'https://www.iesdouyin.com/other','https://t.co/Ab','https://x.com/video/'+ID(1),'https://x.com/go?next=https%3A%2F%2Fv.douyin.com%2Fabc',
    'javascript:alert(1)','https://not.valid@x.com/example'];
  for (const u of wrong) assert.equal(knownLinkless(load(ref(u)),['muse:123\t'+u]),false,u);
  for(const x of [{...ref(),rawMarkdown:'## 基础信息\n- 作品 ID：'+ID(5)},{...ref(),rawMarkdown:'- 原链接：https://v.douyin.com/abc/'},{...ref(),work_id:ID(2)},{...ref(url(1)),work_id:ID(2)},ref(external,null),{...ref(),url:url(5)}])
    assert.equal(knownLinkless(load(x),['muse:123\t'+x.sourceUrl]),false);
});
test('R06 多个待核编号不冲突，真正的重复编号和同名未区分仍阻断',()=>{
  const {run}=runOne(),inv=get(run,'inventory.json');inv.scope='folders';delete inv.all_list;
  inv.folders=[{name:'甲',folder_id:'待核',...list([1])},{name:'乙',folder_id:' 待核 ',...list([1])}];
  put(run,'inventory.json',inv);let r=C.checkInventory(run);
  assert.ok(C.ok(r));assert.equal(r.works.get(ID(1)).folders.length,2);
  inv.folders[1].name='甲';put(run,'inventory.json',inv);
  assert.match(C.checkInventory(run).issues.map(i=>i.msg).join(' '),/同名夹没有/);
  inv.folders[1].name='乙';inv.folders.forEach(x=>x.folder_id='a1');put(run,'inventory.json',inv);
  fail(confirm(run),/编号重复/);
});
test('R07 多种拒绝与暂停都不能授权，带收藏夹限制的明确写入同意可以通过',()=>{
  const {run}=runOne();
  for (const q of ['不行','不要','别写','等一下','算了','不行，确认','同意，但等一下','确认写入，不要写入知识库','不要写入收藏夹','确认写入，不要写入收藏夹和知识库','确认写入吗？','先别操作','可以吗','收到','嗯','确认不写','不接受']) {
    for (const mode of ['confirm','difference','exception','existing_space','new_space']) assert.equal(C.replyPresent(q,mode),false,q+' '+mode);
  }
  collect(run);
  for(const q of ['不行','不要','别写','等一下','算了']) fail(confirm(run,q),/明确同意/);
  assert.ok(!fs.existsSync(path.join(run,'confirmation.json')));
  const q='确认写入，不要写入收藏夹';assert.ok(C.replyPresent(q));
  pass(call(run,'plan'));
  pass(call(run,'confirm','--asked',get(run,'write-plan.json').question,'--quote',q));
  pass(call(run,'gate'));
  const record=get(run,'confirmation.json');record.quote='等一下';put(run,'confirmation.json',record);
  fail(call(run,'render'),/未获明确同意/);
});
test('R07 仅同意写知识库不能授权改收藏夹或新建空间，旧授权和私有约束仍检查',()=>{
  const {run}=runOne();collect(run);
  const p=get(run,'params.json');p.authorizations.existing_space='不要';
  p.authorizations.organize_folders='确认写入';put(run,'params.json',p);
  fail(confirm(run),/还没有明确同意/);
  p.target.mode='new_space';p.authorizations.new_space='确认写入，不要写入收藏夹';put(run,'params.json',p);
  fail(confirm(run),/新建空间/);
  p.authorizations.new_space='同意新建这个私有空间';put(run,'params.json',p);
  pass(confirm(run));
  p.target.visibility={value:'private'};put(run,'params.json',p);
  fail(confirm(run),/可见范围不再使用/);
});
const searchSet=()=>{
  const before=[8,9].map(n=>({id:n,sourceUrl:url(n),title:'条目'+n,author:'不同讲师'+n,category:'工具',tags:[],rawMarkdown:'历史记录'+n}));
  const {run,root}=runOne([card(1)],{before});approve(run);readback(run,[...before,row(card(1))]);pass(call(run,'sample'));
  const {search}=completeAnswers(run);const q=search.keywords[0];
  assert.deepEqual(q.ids,[ID(1)]);
  q.ids.push(ID(8),ID(9));q.reported_total=q.ids.length;
  q.extra_reviews=[8,9].map(n=>({id:ID(n),evidence:'虚构复查，在第 '+n+' 行观察到检索近义匹配，核对过卡号'}));
  put(run,'search-results.json',search);
  return {run,root,search,q};
};
test('R08 搜索多命中逐张核实后写进报告和底账依据，不再追加询问，改了依据旧报告即失效',()=>{
  const {run,search,q}=searchSet();
  const review=structuredClone(q.extra_reviews);
  q.extra_reviews=[];put(run,'search-results.json',search);
  const msg=fail(call(run,'search'),/逐张记录一次实际核实依据/);assert.match(msg,new RegExp(ID(9)));
  fail(kb('report','--run',run),/1 张已写入并逐条核对，但验收还没有完成，底账未更新/);fail(call(run,'commit'),/搜索还没有通过/);
  q.extra_reviews=review;put(run,'search-results.json',search);
  const done=pass(call(run,'search'));assert.match(done,/额外命中 2 张，已逐张核实/);
  assert.ok(!/请用户|需用户|接受/.test(done),'搜索结果不得再要求用户答复');
  const report=pass(kb('report','--run',run));assert.match(report,/近义匹配/);
  q.extra_reviews[1].evidence='其他依据，原记录应失效';put(run,'search-results.json',search);
  pass(call(run,'search'));fail(call(run,'commit'),/验收记录/);
  pass(kb('report','--run',run));pass(call(run,'commit'));
});
test('R08 缺一份证据、重复、漏命中、库外、错误风险筛选和未读完均不可接受',()=>{
  const {run,search}=searchSet();
  for (const [edit,pattern] of [
    [q=>q.extra_reviews.pop(),/逐张/],[q=>q.extra_reviews[0].evidence='已核实',/逐张/],
    [q=>q.extra_reviews.push({...q.extra_reviews[0]}),/逐张/],
    [q=>q.ids.push(q.ids[0]),/名单有重复/],[q=>{q.ids.shift();q.reported_total--;},/漏了 1 张/],
    [q=>{q.ids[1]=ID(777);q.extra_reviews[0].id=ID(777);},/不在已回读全库/],
    [q=>q.all_pages_read=false,/没有确认全部分页/],
    [(q,r)=>Object.assign(r.risk_filter,{ids:[ID(8)],reported_total:1,extra_reviews:[q.extra_reviews[0]]}),/已知风险标签矛盾/],
  ]) {
    const s=structuredClone(search);edit(s.keywords[0],s);put(run,'search-results.json',s);
    fail(call(run,'search'),pattern);
  }
});
test('R08 逐页计数与已登记的旧卡缺项可以共存，风险标签未知不计作无风险',()=>{
  const {run,before,pending}=legacyRun();put(run,'legacy-review.json',pending);pass(confirm(run,'2项都接受，确认写入'));pass(kb('render','--run',run));
  readback(run,[...before,raw(card(1))]);pass(call(run,'sample'));
  const {search}=completeAnswers(run);
  const risk=search.risk_filter;Object.assign(risk,{total_source:'counted',reported_total:null,ids:[ID(9)],extra_reviews:[{id:ID(9),evidence:'独立核对该旧卡原界面显示风险标记'}]});
  put(run,'search-results.json',search);assert.match(pass(call(run,'search')),/额外命中 1 张/);
  const log=pass(call(run,'report'));assert.match(log,/标签未知/);assert.match(log,/翻完结果数出来/);
});
test('R09 408 张平铺虚构卡，复现字段计数、空值、标签与 11 加 1 张资料',()=>{
  const dir=fs.mkdtempSync(path.join(TMP,'sim408-'));
  const cards=Array.from({length:408},(_,i)=>({
    id:i+1,title:'离线条目'+(i+1),author:'虚构作者'+(i+1),category:'栏目'+(i%4),
    sourceUrl:i<11?'':i===11?external:url(i+100),archivedDate:i?'2026-12-22':'',
    createdAt:'2026-12-22T03:30:00Z',updatedAt:'2026-12-22T04:30:00Z',keywords:i?'检索词'+i:'',
    corePoints:'第'+(i+1)+'项知识点'+(i<36?'\n局限：当期样例':'')+(i<130?'\n事实核查：模拟':''),
    steps:i<95?'':'步骤'+i,useCase:i<63?'':(i<292?'适用场景：':'')+'使用示例'+i+(i>=63&&i<157?'\n局限与时效：模拟':'')+(i>=63&&i<93?'\n事实核查：模拟':''),
    promptText:i<302?'':'模板'+i,rawMarkdown:i<65?'':(i<372?'## 基础信息\n':'')+(i<317?'- ':'')+'条目'+i+(i<138?'\n风险说明见原始证据':''),
    tags:i<3?[]:['模拟标签'+(i%39),...(i<30?['⚠️不要碰']:[])],
  }));
  const tally=(xs)=>Array.from(new Set(xs),name=>({name,count:xs.filter(x=>x===name).length}));
  const input={cards,categories:tally(cards.map(x=>x.category)),tags:tally(cards.flatMap(x=>x.tags)),total:408};
  assert.equal(input.tags.length,40);assert.ok(cards.every(x=>Object.keys(x).length===15));
  for(const [k,n] of Object.entries({sourceUrl:11,archivedDate:1,keywords:1,corePoints:0,steps:95,useCase:63,promptText:302,rawMarkdown:65,tags:3}))
    assert.equal(cards.filter(x=>!x[k].length).length,n,k);
  for (const [field,token,n] of [['rawMarkdown','##',307],['rawMarkdown','- ',252],['rawMarkdown','风险',73],['useCase','适用场景',229],['useCase','局限',94],['useCase','事实核查',30],['corePoints','局限',36],['corePoints','事实核查',130]])
    assert.equal(cards.filter(x=>x[field].includes(token)).length,n,token);
  const allow=Array.from({length:11},(_,i)=>'muse:'+(i+1)).concat('muse:12\t'+external);
  const known=set(dir,'known.txt',allow.join('\n')),src=set(dir,'export.json',input),dest=path.join(dir,'normalized.json');
  const log=pass(convert(src,dest,408,'--no-link-ok',known));assert.match(log,/平台 408 张，转换前 408 张，转换后 408 张/);
  const auditLog=pass(kb('audit','--kb',dest,'--no-link-ok',known));
  assert.match(auditLog,/原作发布日期未核对（覆盖 0 张/);assert.doesNotMatch(auditLog,/日期.*(?:0 个问题|没有问题|均通过)/);
  console.log(auditLog.split('\n').find(s=>s.includes('原作发布日期未核对')));
  const a=C.audit(dest,allow);assert.equal(a.issues.length,0);assert.equal(a.risk,27);assert.equal(a.gaps.length,0);
  assert.equal(a.known.length,12);assert.equal(a.noId.length,12);assert.equal(a.total,408);assert.equal(a.dated,0);
  const rb=C.readbackSummary(dest);assert.equal(rb.byId.size,396);assert.equal(rb.items.filter(x=>x.labels.length===0).length,3);
  assert.equal(rb.ignored.find(x=>x.name==='createdAt').count,408);
  pass(kb('ledger','--root',dir,'--kb',dest,'--no-link-ok',known));
  assert.equal(Object.keys(get(dir,'ledger.json').items).length,396);
  assert.equal(get(dir,'ledger.json').linkless.length,12);
  console.log('纯虚构 408 张 × 每卡 15 字段，396 条作品，11 张空链接，1 张登记的 x.com 资料。3 张空标签数组，27 张风险标签，65 张无全文备份。没有连接 Muse。');
  console.log(log.trim());
  const {root,run}=runOne([card(1)],{before:get(dir,'normalized.json').cards,noLink:allow});
  approve(run);pass(call(run,'render'));
  const plan=get(run,'rendered/manifest.json').cards[0], fields=get(run,'rendered/'+plan.fields);
  const all=[...cards,{id:410,...fields,archivedDate:'2026-12-22',createdAt:'2026-12-22T06:00:00Z',updatedAt:'2026-12-22T06:30:00Z'}];
  const post=set(dir,'after.json',{cards:all,total:409}),out=path.join(run,'readback-after.json');
  pass(convert(post,out,409,'--root',root));
  assert.match(pass(call(run,'resume','--readback',out)),/已在库 1，未写入 0/);
  assert.match(pass(call(run,'verify')), /写入后 409.*风险卡 27/);pass(call(run,'sample'));
  const answers=completeAnswers(run);assert.equal(answers.search.risk_filter.ids.length,27);
  pass(call(run,'search'));pass(call(run,'review'));
  const report=pass(call(run,'report'));assert.match(report,/createdAt × 409/);pass(call(run,'commit'));
  const ledger=get(root,'ledger.json');assert.equal(Object.keys(ledger.items).length,397);assert.equal(ledger.linkless.length,12);
  console.log('模拟追加 1 张分字段新卡后，409 张回读无误。恢复确认已在库 1 张，抽检、关键词与 27 张风险筛选通过，底账为 397 条作品和 12 张资料。');
});

test('R07 仅确认分类不得当作同意写入，接受差异要与缺项相关',()=>{
  const {run}=runOne();collect(run);
  pass(call(run,'plan'));
  fail(call(run,'confirm','--asked',get(run,'write-plan.json').question,'--quote','确认分类'),/明确同意/);
  assert.equal(C.replyPresent('同意写入','exception'),false);
  assert.equal(C.replyPresent('不接受这两张旧卡缺项','exception'),false);
  assert.ok(C.replyPresent('确认分类和写入，别动收藏夹','write'));
});
test('R03 未识别嵌套值不应静默变成字符串，不能借标签吞掉附加字段',()=>{
  const dir=fs.mkdtempSync(path.join(TMP,'shape-')),out=path.join(dir,'merged.json');
  for(const extra of [{tags:[{name:'标签',secretText:'原文'}]},{category:{name:'分类'}},{title:{text:'标题'}}]){
    const input=set(dir,'in.json',[{...raw(card(1)),...extra}]);
    const result=fail(convert(input,out),/未识别的对象或列表/);assert.doesNotMatch(result,/逐行回读一致/);
  }
});
