import {account,simulateProof} from './helpers.mjs';
// 第二版回归。所有文件、授权和回读均为隔离的虚构样本，不调用浏览器或平台。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as C from '../scripts/checks.mjs';
import { parseLink,identify,checkDate,day,idTime,calendar,sameWork,loadItems,hitId } from '../scripts/lib.mjs';
import { TMP,raw as bare,kb,pass,fail,ID,url,work,steady,list,put,get,card,row,setup,confirm,approve,collect,answers,completeAnswers,prepared } from './helpers.mjs';

const errors = (c) => C.checkCard(c).errors.join('，');
const write = (run,data) => put(run,'batches/001.json',{cards:data});
const invoke = (run,action,...args) => kb(action,'--run',run,...args);
const file = (root,name,data) => { put(root,name,data);return path.join(root,name); };
const runOne = () => setup({targets:[1]});
// 保留两种日期差与错链语义，不在新发行版中带入历史作品的真实编号。
const syntheticId=(s,n)=>String((BigInt(Date.parse(s+'T04:00:00Z')/1000)<<32n)+BigInt(n));
const NO=syntheticId('2025-11-30',113), OLD=syntheticId('2026-12-05',217);
const direct = (id) => 'https://www.douyin.com/video/'+id;

test('01 制卡缺少 opened_url、短链、仅分享文案或推荐页均拒绝', () => {
  for (const opened_url of [undefined,'','https://v.douyin.com/abC/','https://www.douyin.com/recommend','点击 '+url(1),'/video/'+ID(1)]) {
    const c=card(1); c.watch.opened_url=opened_url;
    assert.match(errors(c),/opened_url/,String(opened_url));
  }
  assert.equal(errors(card(1)),'');
});
test('01 制卡拦截跳转后的另一条作品', () => {
  const c=card(1); c.watch.opened_url=url(2);
  assert.match(errors(c),/另一条作品/);
  c.watch.opened_url='https://www.douyin.com/user/self?modal_id='+ID(1);
  assert.equal(errors(c),'');
});
test('01 不能用伪站、别的 ID 参数或两个 modal_id 冒充作品页', () => {
  for(const a of ['https://notdouyin.com/video/'+ID(1),'https://site.test/douyin.com/video/'+ID(1),
    url(1)+'?modal_id='+ID(2), url(1)+'?modal_id='+ID(1)+'&modal_id='+ID(2), url(1)+'garbage']) assert.equal(parseLink(a,true),null,a);
  assert.equal(parseLink(url(1)+'?from=profile',true).id,ID(1));
  assert.equal(parseLink(url(2,'note'),true).type,'note');
});
test('01 原链接和卡片 ID 分别必填，类型不可错', () => {
  for (const x of [{url:''},{id:''},{id:ID(2)},{url:url(1,'note')},{url:'https://v.douyin.com/xyz/'}])
    assert.match(errors(card(1,x)),/原链接|kind/);
});
test('01 回看时要另录打开地址，即使填 matches=true 也要检查', () => {
  const {run}=prepared(),a=answers(run).review;
  for(const opened of ['',url(2),'https://www.douyin.com/']) {
    a[0].opened_url=opened;put(run,'sample-review.json',a);
    fail(invoke(run,'review'),/opened_url|另一条作品/);
  }
});
test('02 两个交接场景的模拟 ID 时间只作经验线索，日历按北京时间', () => {
  assert.equal(day(idTime(NO)),'2025-11-30');
  assert.equal(day(idTime(OLD)),'2026-12-05');
  assert.match(checkDate(NO,'2026-12-06').problem,/371 天.*线索/);
  assert.deepEqual(checkDate(OLD,'2026-12-06'),{});
  assert.equal(idTime('abc'),null);
  assert.ok(checkDate('100000000000000','2026-12-06').unknown);
});
test('02 年份和日历日期为硬要求，不替作者补年', () => {
  for (const p of ['12月6日','2026-02-29','2026-19-01','待核','2026-12-99','12-06','']) assert.match(errors(card(1,{published:p})),/四位年份/);
  assert.equal(calendar('2024年2月29日'),'2024-02-29');
  assert.equal(calendar('2026-12-01T12:00:00+08:00'),'2026-12-01');
});
test('02 时间窗口边界与人工核实机制，不能自动断定重复', () => {
  for (const p of ['2026-11-30','2026-12-04']) assert.deepEqual(checkDate(ID(1),p),{});
  for (const p of ['2026-11-29','2026-12-05']) assert.match(checkDate(ID(1),p).problem,/经验/);
  const {run}=runOne();const c=card(1,{published:'2026-11-01'});write(run,[c]);
  assert.deepEqual(C.checkCard(c).errors,[]);assert.equal(C.checkCard(c).asks.length,1);
  collect(run); assert.match(pass(invoke(run,'plan')),/D1【日期差异.*经验推算/);
  pass(confirm(run,'接受日期差异，确认写入'));
  pass(invoke(run,'gate'));
});
test('03 短标题和话题词也能比对，作者明确不同不误报', () => {
  assert.ok(sameWork({id:'a',title:'步骤',author:'甲'},{id:'b',title:'步骤 #课',author:'甲'}));
  assert.ok(sameWork({id:'a',title:'同名',author:'甲'},{id:'b',title:'同名'}));
  assert.equal(sameWork({id:'a',title:'同名',author:'甲'},{id:'b',title:'同名',author:'乙'}),false);
  assert.equal(sameWork(work(1),work(1)),false);
});
test('03 对账保留盘点作者，已有同题同作者写进入库前的差异，不能自动合并', () => {
  const before=[row(card(10,{title:'作品1',author:'作者1'}))];
  const {run}=setup({targets:[1],before});
  put(run,'targets.json',{items:[{id:ID(1),url:url(1)}]});
  pass(kb('inventory','--run',run));assert.match(pass(invoke(run,'targets')),/标题作者相同、ID 不同/);
  assert.match(pass(invoke(run,'plan')),/D1【相似作品/);
  fail(confirm(run,'   '),/未收到答复/);
  pass(confirm(run,'接受D1，确认写入'));
  assert.deepEqual(C.buildPlan(run).plan.new,[ID(1)]);
});
test('03 相同标题不同作者与本轮内同题异 ID 分开判断', () => {
  const {run}=setup({targets:[1,2]});
  const inv=get(run,'inventory.json'), t=get(run,'targets.json');
  for (const arr of [inv.all_list.items,t.items]) arr[1].title=arr[0].title;
  put(run,'inventory.json',inv);put(run,'targets.json',t);
  assert.equal(C.checkTargets(run).twins.length,0);
  for (const arr of [inv.all_list.items,t.items]) arr[1].author=arr[0].author;
  put(run,'inventory.json',inv);put(run,'targets.json',t);
  assert.equal(C.checkTargets(run).twins.length,1);
});
test('03 对账后才出现的同题卡，在写前列入差异', () => {
  const {run}=runOne(); collect(run);
  put(run,'readback-before.json',[row(card(8,{title:'作品1',author:'作者1'}))]);
  assert.match(pass(invoke(run,'plan')),/D1【相似作品.*拟分别保留/);
  assert.match(get(run,'write-plan.json').question,/同意接受上列 1 项差异/);
});
test('04 触底只稳 3 轮，任何答复都不能越过；4 轮才行', () => {
  const {run}=runOne(),inv=get(run,'inventory.json');
  inv.all_list.scan.rounds=steady().slice(0,3);put(run,'inventory.json',inv);
  assert.ok(C.blocked(C.checkInventory(run)),'连续三轮不足四轮必须是硬错误');
  fail(kb('inventory','--run',run),/必须解决[\s\S]*还差 1 轮/);
  fail(kb('targets','--run',run),/还差 1 轮/);
  fail(confirm(run,'接受差异，确认写入'),/还差 1 轮/);
  inv.all_list.scan.rounds.push(steady()[0]);put(run,'inventory.json',inv);
  pass(kb('inventory','--run',run));
});
test('04 加载、新增、离底、缺高度都令连续计数失效，无 JS 时用末项证据', () => {
  for(const change of [{loading:true},{at_bottom:false},{new_ids:2},{height:920},{height:undefined},{height:0}])
    assert.equal(C.stableTail([...steady(),{...steady()[0],...change}]),0);
  const tails=steady().map((x)=>({...x,height:null,tail_ids:[ID(1)],bottom_evidence:'第 1 项后可见页尾并已停止加载'}));
  assert.equal(C.stableTail(tails,[ID(1)]),5);
  assert.equal(C.stableTail(tails,[ID(2)]),0);
  delete tails[4].bottom_evidence; assert.equal(C.stableTail(tails,[ID(1)]),0);
});
test('04 非增量不能借边界提前停止，未入库记录不能充当旧收藏', () => {
  const {run,root}=setup({old:[1,2,3],targets:[1,2,3]});
  const inv=get(run,'inventory.json');inv.all_list.scan={stopped_by:'boundary',rounds:[]};
  put(run,'inventory.json',inv);fail(kb('inventory','--run',run),/不能证明/);
  const ledger=get(root,'ledger.json');ledger.items[ID(3)].status='skipped';
  put(root,'ledger.json',ledger);fs.copyFileSync(path.join(root,'ledger.json'),path.join(run,'ledger-snapshot.json'));
  inv.scope='recent';put(run,'inventory.json',inv);fail(invoke(run,'inventory'),/不能证明/);
});
test('05 同一口径差额只报一次，不同预期仍要报告', () => {
  const {run}=runOne();const inv=get(run,'inventory.json'),p=get(run,'params.json');
  inv.all_list.labeled_total=2; p.expected_count=2;put(run,'inventory.json',inv);put(run,'params.json',p);
  const once=C.checkInventory(run); assert.equal(once.issues.length,1);assert.match(once.issues[0].msg,/缺 1 条/);
  p.expected_count=3;put(run,'params.json',p);assert.equal(C.checkInventory(run).issues.length,2);
});

test('06 空白、结构错误、字符串布尔值和内容不符四种结果分开报告', () => {
  const {run}=prepared(), a=answers(run).review;
  fail(invoke(run,'review'),/还没有回看/);
  put(run,'sample-review.json',{other:[]});
  fail(invoke(run,'review'),/回看记录格式不对/);
  a[0].matches='false';put(run,'sample-review.json',a);
  const fmt=fail(invoke(run,'review'),/记录格式不对/);
  assert.doesNotMatch(fmt,/与原片不符/);
  a[0].matches=false; put(run,'sample-review.json',a);
  const mismatch=fail(invoke(run,'review'),/与原片不符/);
  assert.doesNotMatch(mismatch,/记录格式不对/);
  a[0].matches=true; a[0].seen='一致';put(run,'sample-review.json',a);
  fail(invoke(run,'review'),/具体回看证据/);
  put(run,'sample-review.json',[a[0],a[0]]);fail(invoke(run,'review'),/重复/);
});
test('07 自动生成两份真正空白的答题表，不预填实际结果', () => {
  const {run}=prepared(),s=get(run,'sample.json'),review=get(run,'sample-review.json'),res=get(run,'search-results.json');
  assert.equal(review.length,1);
  assert.deepEqual([review[0].opened_url,review[0].seen,review[0].matches],['','',null]);
  assert.equal(review[0].claim,s.review[0].claim);
  assert.equal(res.keywords.length,3);
  for(const x of [...res.keywords,res.risk_filter]) {
    assert.deepEqual(x.ids,[]);assert.equal(x.reported_total,null);assert.equal(x.all_pages_read,false);assert.equal(x.total_source,'');
  }
  assert.equal(res.no_result.empty_state_shown,false);
  fail(invoke(run,'search'),/没有确认全部分页/);
  fail(invoke(run,'review'),/还没有回看/);
});
test('07 原题不能换成空数组，带原因重抽要保留旧答题表', () => {
  const {run}=prepared();completeAnswers(run);const s=get(run,'sample.json');
  fail(invoke(run,'sample','--reroll','   '),/已经抽过/);
  pass(invoke(run,'sample','--reroll','【模拟】修复回读后重抽'));
  assert.equal(get(run,'sample.json').history.length,1);
  assert.equal(fs.readdirSync(run).filter((f)=>f.includes('.旧-')).length,2);
  s.review=[];s.keywords=[];put(run,'sample.json',s);
  fail(invoke(run,'review'),/抽题文件/);fail(invoke(run,'search'),/抽题文件/);
});
test('08 Muse 数字内部编号和 sourceUrl 分离，标签数组支持文本和对象', () => {
  const data=['⚠️不要碰',{name:'⚠ 不要碰'},{label:'不要碰'}].map((t,i)=>({id:ID(90+i),sourceUrl:url(i+1),tags:[t],content:'原文'}));
  data.push({id:'uuid-4',sourceUrl:url(4),tags:[]});
  const r=loadItems(file(TMP,'muse-tags.json',data));
  assert.deepEqual(r.map((x)=>x.risk),[true,true,true,false]);assert.ok(r.every((x)=>x.riskKnown));
  assert.equal(r[0].id,ID(1));assert.equal(r[0].internalId,ID(90));
  assert.equal(r[3].internalId,'uuid-4');assert.equal(r[3].id,ID(4));
  assert.equal(identify({id:ID(90),sourceUrl:null}).id,null);
  assert.equal(identify({id:'m1',work_id:ID(2),sourceUrl:url(1)}).id,null);
  assert.equal(identify({id:'m1',url:url(2),sourceUrl:url(1)}).id,null);
  assert.equal(identify({id:ID(2),url:url(1)}).id,null);
});
test('08 listcards 全量转换保留内部编号、无链接卡与风险标签，转换前后逐行回读', () => {
  const rows=[{id:'m1',sourceUrl:url(1),title:'课程视频',content:'正文一',category:'课程',tags:['⚠️不要碰']},
    {id:'m2',title:'课程首页',sourceUrl:null,content:'正文二',category:'课程',tags:[]}];
  const source=file(TMP,'listcards.json',{data:{cards:rows,total:2}}),dest=path.join(TMP,'converted.json');
  const before=fs.readFileSync(source);
  fail(kb('convert','--kb',source,'--out',dest,'--total','3'),/平台总卡数/);assert.ok(!fs.existsSync(dest));
  assert.match(pass(kb('convert','--kb',source,'--out',dest,'--total','2')),/转换前 2 张，转换后 2 张/);
  const t=get(TMP,'converted.json');assert.equal(t.cards.length,2);
  assert.deepEqual([t.cards[0].internal_id,t.cards[0].risk,t.cards[1].id],['m1',true,null]);
  assert.equal(hitId(loadItems(dest)[1]),'muse:m2');
  fail(kb('convert','--kb',source,'--out',source,'--total','2'),/不覆盖/);
  assert.deepEqual(fs.readFileSync(source),before);
  t.cards.pop();put(TMP,'converted.json',t);fail(kb('audit','--kb',dest),/总数.*实际行数/);
  put(TMP,'listcards.json',{items:rows,total:2,hasMore:true});fail(kb('audit','--kb',source),/下一页/);
});
test('08 转换不得按作品去重丢掉原卡，内部编号重复和作品重复均能体检', () => {
  const t={id:'m1',sourceUrl:url(1),tags:[],title:'课',content:'有效示例正文'}, source=file(TMP,'rep.json',[t,t]);
  const dest=path.join(TMP,'twice.json');
  fail(kb('convert','--kb',source,'--out',dest,'--total','2'),/内部编号重复/);
  assert.ok(!fs.existsSync(dest));assert.equal(loadItems(source).length,2);
  const audit=fail(kb('audit','--kb',source),/同一作品 ID/);
  assert.match(audit,/内部编号重复/);
  put(TMP,'rep.json',[t,{...t,id:'m2'}]);
  pass(kb('convert','--kb',source,'--out',dest,'--total','2'));
  assert.equal(loadItems(dest).length,2);fail(kb('audit','--kb',dest),/同一作品 ID/);
});
const special = (i) => ({id:'m'+i,sourceUrl:null,title:'补充资料'+i,content:'课程首页 '+i,category:'课程',tags:[]});
test('09 十二张已知无链接卡跨轮留存，不占作品 ID，不丢失', () => {
  const before=Array.from({length:12},(_,i)=>special(i));
  const {run,root}=setup({before,noLink:before.map((x)=>x.title),targets:[1]});
  const params=get(run,'params.json');assert.equal(params.cards_without_link.length,12);
  assert.equal(Object.keys(get(root,'ledger.json').items).length,0);
  const src=path.join(root,'kb.json');
  assert.match(pass(kb('audit','--kb',src,'--root',root)),/已登记无链接 12 张/);
  pass(kb('ledger','--root',root,'--kb',src));pass(kb('init','--root',root,'--name','t2'));
  assert.equal(get(path.join(root,'runs','t2'),'params.json').cards_without_link.length,12);
  approve(run);
  const after=[...before,row(card(1))];put(run,'readback-after.json',after);
  assert.match(pass(invoke(run,'verify')),/写入后 13/);
  after[0]={...after[0],id:'replacement'};put(run,'readback-after.json',after);
  fail(invoke(run,'verify'),/无链接卡.*变化/);
});
test('09 未知空链、同名错链与原有无链接卡不能互相冒充', () => {
  const {run,root}=setup({before:[special(1)],noLink:['补充资料1'],targets:[1]});approve(run);
  const orig=fs.readFileSync(path.join(root,'ledger.json'));
  for(const i of [special(2),{...special(1),sourceUrl:'https://example.com/wrong'}]) {
    const x=file(run,'readback-after.json',[i,row(card(1))]);
    fail(invoke(run,'verify'),/空链接或错链/);fail(kb('audit','--kb',x,'--root',root),/错链/);
    fail(kb('ledger','--root',root,'--kb',x),/无链接卡名单发生变化|身份不明/);
    assert.deepEqual(fs.readFileSync(path.join(root,'ledger.json')),orig);
  }
});
test('10 逐页计数必须翻完且 reported_total 为 null，不能误用全库 total', () => {
  const {run}=prepared(),r=answers(run).search;
  for (const x of [...r.keywords,r.risk_filter]) Object.assign(x,{reported_total:null,total_source:'counted'});
  put(run,'search-results.json',r);
  assert.match(pass(invoke(run,'search')),/翻完结果数出来/);
  r.keywords[0].all_pages_read=false;put(run,'search-results.json',r);
  fail(invoke(run,'search'),/没有确认全部分页/);
  Object.assign(r.keywords[0],{all_pages_read:true,reported_total:1});put(run,'search-results.json',r);
  fail(invoke(run,'search'),/不能使用全库 total/);
  Object.assign(r.keywords[0],{reported_total:null,total_source:''});put(run,'search-results.json',r);
  fail(invoke(run,'search'),/没有记录页面显示/);
});
test('10 多命中、重复分页、风险漏项和无结果未测都不能提交', () => {
  const {run}=prepared();const {search}=completeAnswers(run);
  search.keywords[0].ids.push(ID(99));search.keywords[0].reported_total=2;
  search.keywords[1].ids.push(search.keywords[1].ids[0]); search.no_result.empty_state_shown=false;
  search.risk_filter.ids=[ID(1)];search.risk_filter.reported_total=1;
  put(run,'search-results.json',search);
  const e=fail(invoke(run,'search'),/多命中/);
  assert.match(e,/名单有重复/);assert.match(e,/无结果提示/);assert.match(e,/不要碰.*多命中/);
  fail(invoke(run,'commit'),/搜索还没有通过/);
});
test('10 无链接卡也纳入搜索和风险筛选，使用 muse:内部编号', () => {
  const old={...special(1),corePoints:'作品 作者1 要点甲 先列清单',tags:['⚠️不要碰']};
  const {run}=setup({before:[old],targets:[1],noLink:['muse:m1']});approve(run);
  put(run,'readback-after.json',[old,row(card(1))]);pass(invoke(run,'sample'));
  const a=answers(run);assert.ok(a.s.keywords[1].expected_ids.includes('muse:m1'));
  a.search.risk_filter={ids:['muse:m1'],reported_total:1,all_pages_read:true};
  put(run,'search-results.json',a.search);pass(invoke(run,'search'));
  a.search.risk_filter={ids:[],reported_total:0,all_pages_read:true}; put(run,'search-results.json',a.search);
  fail(invoke(run,'search'),/漏了 1 张.*muse:m1/);
});

test('11 render 未确认不生成，确认后正文含七组、来源、日期、核实范围和真实观看情况', () => {
  const {run}=runOne(),c=card(1);
  c.claims.push({text:'示例收费 30 元',status:'已核实',source:'独立价目表',checked_at:'2026-12-18',scope:'基础版本'});
  write(run,[c]);collect(run);
  fail(invoke(run,'render'),/还没有得到用户回复/);
  assert.equal(fs.existsSync(path.join(run,'rendered')),false);
  pass(confirm(run));pass(kb('render','--run',run));
  const body=fs.readFileSync(path.join(run,'rendered',ID(1)+'.md'),'utf8');
  assert.equal((body.match(/^## /gm)??[]).length,7);
  for (const bit of ['一句话摘要','作者宣称','已核实事实','独立价目表','2026-12-18','基础版本','发布日期：2026-12-01',url(1),'0:40','观看情况：完整看完']) assert.ok(body.includes(bit),bit);
  assert.equal(get(run,'rendered/manifest.json').cards[0].sourceUrl,url(1));
  c.watch.opened_url=url(2);write(run,[c]);fail(invoke(run,'render'),/重新展示并确认/);
  assert.equal(fs.readFileSync(path.join(run,'rendered',ID(1)+'.md'),'utf8'),body);
});
test('11 audit 发现交接案例的同题和日期疑点，正文冲突单列，输入逐字节不变', () => {
  const rows=[NO,OLD].map((id,i)=>({id:'m'+i,title:'演示标题',author:'演示作者',sourceUrl:direct(id),tags:[],content:'- 发布日期：2026-12-06'}));
  const src=file(TMP,'suspects.json',rows),orig=fs.readFileSync(src);
  const o=fail(kb('audit','--kb',src),/标题作者相同、ID 不同/);
  assert.match(o,/相差 371 天/);assert.match(o,/日期核对覆盖 2 张/);assert.match(o,/不能据此自动合并或删除/);
  assert.deepEqual(fs.readFileSync(src),orig);assert.equal(C.audit(src).dates.length,1);
  rows[0].content='- 发布日期：12月6日\n- 作品 ID：'+OLD;put(TMP,'suspects.json',rows);
  const r=fail(kb('audit','--kb',src),/正文标注与链接不一致/);
  assert.match(r,/日期待核 1 张/);assert.match(r,/日期核对覆盖 1 张/);
});
test('11 audit 独立列出 ID 重复、短链与不可识别地址', () => {
  const src=file(TMP,'bad-links.json',[row(card(1)),row(card(1)),{id:'x',sourceUrl:'https://v.douyin.com/xyz/'},{id:'y',sourceUrl:'https://example.com/not'}]);
  const out=fail(kb('audit','--kb',src),/同一作品 ID/);
  assert.match(out,/短链接/);assert.match(out,/错链/);
});
test('12 缺失未完整看完说明，其他字段即使有同一句也不能抵消', () => {
  const {run}=runOne(),c=card(1); c.watch={...c.watch,level:'text_only',gaps:['未看画面'],end_seen:null,note:'仅核对原字幕，未看画面',frames:[]};
  write(run,[c]);approve(run);
  const data=row(c);put(run,'readback-after.json',[data]);pass(invoke(run,'verify'));
  data.rawMarkdown=data.rawMarkdown.replace(c.watch.note,'');data.keywords=c.watch.note;put(run,'readback-after.json',[data]);
  fail(invoke(run,'verify'),/未完整看完的说明没有写进正文/);
  fail(invoke(run,'resume','--readback',path.join(run,'readback-after.json')),/内容不完整/);
  fail(invoke(run,'sample'),/写后逐条比对没有通过/);
});
test('12 删除发布日期或证据位置、改事实分栏、遗漏风险原因都不能通过', () => {
  const {run}=runOne(), c=card(1,{risk:{avoid:true,reason:'虚构的风险原因'}});
  write(run,[c]);approve(run);
  for (const x of ['2026-12-01','0:40','作者宣称','虚构的风险原因','一句话摘要']) {
    const r=row(c);r.rawMarkdown=r.rawMarkdown.replace(x,'');r.keywords=x;put(run,'readback-after.json',[r]);
    const checked=C.verify(run);assert.ok(C.blocked(checked),x);assert.match(checked.issues.map(i=>i.msg).join(' '),/没有写进库里/);
  }
  const wrong=row(c);wrong.tags=[];put(run,'readback-after.json',[wrong]);
  fail(invoke(run,'verify'),/标识应为有/);
});
test('12 音频有依据才能声称听到，AI 总结不替代原文', () => {
  const c=card(1); c.watch.audio_heard=true;
  assert.match(errors(c),/audio_evidence/);
  c.watch.audio_evidence='示例播放器音频，0:00-2:00，听到操作讲解';
  assert.equal(errors(c),'');assert.match(C.renderCard(c),/听到操作讲解/);
  c.watch.text_source='抖音 AI 总结'; assert.match(errors(c),/AI 总结/);
});
test('红线 没有入库确认，写入及其后的每个命令都不能跳过，盘点对账制卡不需要答复', () => {
  const {run}=runOne();
  for (const cmd of ['inventory','targets','cards','plan']) pass(invoke(run,cmd));
  for (const cmd of ['gate','render','verify','sample','search','review','commit']) fail(invoke(run,cmd),/还没有得到用户回复/);
  fail(invoke(run,'resume','--readback',file(run,'readback-after.json',[])),/还没有得到用户回复/);
  for (const phase of ['write','resume','final']) fail(invoke(run,'privacy','--phase',phase),/还没有得到用户回复/);
  fail(invoke(run,'confirm','--asked',get(run,'write-plan.json').question,'--quote','  '),/未收到答复/);
  pass(confirm(run));pass(kb('render','--run',run));
});
test('红线 变更可见性证据、撤销授权、换写前名单或改批次会撤销放行', () => {
  const {run}=runOne();approve(run);const p=get(run,'params.json');
  for (const edit of [(x)=>x.target.space_id='unit-lib-02',(x)=>x.target.visibility={value:'private'},(x)=>x.authorizations.existing_space='同意并入我的库',(x)=>x.authorizations.existing_space='另一段非空内容',(x)=>x.authorizations.existing_space='',(x)=>x.target.space_name='其他空间',(x)=>x.target.existing_categories=[]]) {
    const changed=structuredClone(p);edit(changed);put(run,'params.json',changed);
    fail(invoke(run,'gate'),/清单又变了/);
  }
  put(run,'params.json',p);put(run,'readback-before.json',[row(card(9))]);
  fail(invoke(run,'render'),/重新展示并确认/);
  put(run,'readback-before.json',[]);const b=get(run,'batches/001.json');b.cards[0].watch.opened_url=url(2);put(run,'batches/001.json',b);
  fail(invoke(run,'gate'),/重新展示并确认|未解决/);
});
test('红线 无验收凭据、最终隐私缺失、验收后改答题或丢确认均拒绝提交', () => {
  const {run,root}=prepared(),a=completeAnswers(run);const file=path.join(root,'ledger.json'),orig=fs.readFileSync(file);
  fail(bare('report','--run',run),/privacy --phase final/);
  fail(bare('commit','--run',run),/privacy --phase final|验收记录/);pass(kb('report','--run',run));
  const kept=fs.readFileSync(path.join(run,'privacy/final.json'));fs.unlinkSync(path.join(run,'privacy/final.json'));
  fail(invoke(run,'commit'),/私有证据无效/);fs.writeFileSync(path.join(run,'privacy/final.json'),kept);
  a.review[0].seen+=' 新证据';put(run,'sample-review.json',a.review);fail(invoke(run,'commit'),/验收记录/);
  pass(kb('report','--run',run));fs.unlinkSync(path.join(run,'confirmation.json'));
  fail(invoke(run,'commit'),/还没有得到用户回复/);assert.deepEqual(fs.readFileSync(file),orig);
});
test('红线 写入后回读的卡片换错位置或改了旧卡，不得提交', () => {
  const {run,oldRows}=setup({old:[9],targets:[1]});approve(run);
  oldRows[0].rawMarkdown+=' 手工修改';put(run,'readback-after.json',[...oldRows,row(card(1))]);
  fail(invoke(run,'verify'),/旧卡发生变化/);
  const wrong=row(card(1));wrong.sourceUrl=url(2);wrong.work_id=ID(1);put(run,'readback-after.json',[row(card(9)),wrong]);fail(invoke(run,'verify'),/错链/);
});
test('红线 未列入对账的作品、额外跳过项、重复跳过项不能无声遗漏', () => {
  const {run}=setup({targets:[1,2]});pass(kb('inventory','--run',run));
  put(run,'targets.json',{items:[work(1)]});fail(kb('targets','--run',run),/盘点作品未对账/);
  put(run,'targets.json',{items:[work(1),work(2)]});pass(kb('targets','--run',run));
  put(run,'batches/001.json',{cards:[card(1)],skipped:[2,2,3].map((n)=>({...work(n),reason:'示例失效'}))});
  const msg=fail(invoke(run,'cards'),/跳过项不在提取名单/);assert.match(msg,/跳过项重复/);
});
test('红线 计划变更需重新抽检，重复提交同一批次不新增', () => {
  const {root,run}=prepared();completeAnswers(run);pass(kb('report','--run',run));pass(invoke(run,'commit'));
  const first=fs.readFileSync(path.join(root,'ledger.json'));assert.match(pass(invoke(run,'commit')),/保持不变/);
  assert.deepEqual(fs.readFileSync(path.join(root,'ledger.json')),first);
  const data=get(run,'readback-after.json');data[0].rawMarkdown+='变化';put(run,'readback-after.json',data);
  fail(invoke(run,'search'),/旧抽题失效/);
});

test('重演 19 条中已有 18 条，唯一新卡与旧卡同名且链接落点异常', () => {
  const title='模拟的同名教学片', author='模拟作者';
  const mk=(id) => card(1,{
    id,url:direct(id),title,author,published:'2026-12-06',duration:'0:54',
    watch:{level:'full',gaps:[],end_seen:{at:'0:54',seen:'结束字幕提示下节演示'},opened_url:direct(id),text_source:'模拟原字幕',text_ranges:[['0:00','0:54']],frames:['0:00','0:25','0:53']},
    key_points:[{at:'0:16',text:'先建立清单再核对数量'}],steps:'未提及',claims:'未提及',
  });
  const old=mk(OLD),newCard=mk(NO), others=Array.from({length:17},(_,i)=>card(i+10));
  const before=[row(old),...others.map(row)],{run,root}=setup({before,targets:[]});
  const items=[...before,row(newCard)].map(({id,sourceUrl,title,author})=>({id,url:sourceUrl,title,author}));
  put(run,'inventory.json',{taken_at:'模拟',account_confirmed:account(),scope:'all',all_list:list([],{items,labeled_total:19}),folders:[]});
  put(run,'targets.json',{items,expected_count:19});
  console.log('重演仅保持时长与日期差。编号、标题作者、跳转地址、回复、导出均系虚构。');
  pass(kb('inventory','--run',run));
  const tw=pass(invoke(run,'targets'));assert.match(tw,/标题作者相同、ID 不同/);
  assert.equal(C.checkTargets(run).existing.length,18);assert.equal(C.checkTargets(run).new.length,1);
  console.log('对账\n'+tw);
  console.log('同题疑点留到入库前一次说明。下列为分支测试，不代表用户已允许写入。');
  const jumped=structuredClone(newCard);jumped.watch.opened_url=url(50);write(run,[jumped]);
  const rejected=fail(invoke(run,'cards'),/另一条作品/);assert.match(rejected,/完整看完 0/);console.log('跳到无关作品分支\n'+rejected);
  fail(confirm(run,'同意'),/已停止.*错链/);
  fail(invoke(run,'render'),/已停止/);assert.ok(!fs.existsSync(path.join(run,'rendered')));
  write(run,[{...newCard,published:'12月6日'}]);fail(invoke(run,'cards'),/四位年份/);
  write(run,[newCard]);
  fail(invoke(run,'plan'),/已停止/);
  const evidence=file(run,'模拟复核.json',{same_account:true,logged_in:true,captcha:false,evidence:'本人主页及作品链接已经重新核实，错链已解除'});
  pass(invoke(run,'unstop','--asked',get(run,'stop-question.json').question,'--quote','同意恢复','--evidence',evidence));
  pass(simulateProof(run,'before'));
  const date=pass(invoke(run,'plan'));assert.match(date,/371 天/);assert.match(get(run,'write-plan.json').question,/2 项差异（D1、D2）/);console.log('假设落点 ID 匹配，仍保留时间疑点\n'+date);
  fail(confirm(run,'接受日期差异，确认写入'),/请重新询问/);pass(confirm(run,'接受D1、D2，确认写入'));pass(kb('render','--run',run));
  put(run,'readback-after.json',[...before,row(newCard)]);pass(kb('sample','--run',run));
  const a=completeAnswers(run);a.review[0].opened_url=direct(OLD);put(run,'sample-review.json',a.review);
  const review=fail(invoke(run,'review'),/另一条作品/);console.log('回看错链分支\n'+review);
  fail(invoke(run,'report'),/不能说已完成|已停止|私有/);fail(invoke(run,'commit'),/已停止.*回看错链/);
  assert.equal(Object.keys(get(root,'ledger.json').items).length,18);
  const log=fail(kb('audit','--kb',path.join(run,'readback-after.json')),/371 天/);console.log('模拟已有导出体检\n'+log);
  console.log('底账仍为 18 条，未提交。无线上访问、合并或删除。');
});

test('演练 五条纯模拟作品，短视频、长视频章节、图文、无字幕画面与风险项', () => {
  const normal=card(1);
  const long=card(2,{duration:'1:05:00',watch:{level:'chapters',gaps:['仅按章节核对'],end_seen:null,opened_url:url(2),note:'只按两个章节核对，未逐秒看完',
    chapters:[{title:'原理',at:'0:00-31:59',read:true},{title:'复盘',at:'32:00-1:05:00',read:true}]},
    key_points:[{text:'先核对步骤顺序',at:'章节：原理'}],steps:[{text:'核查遗漏',at:'章节：复盘'}],claims:'未提及'});
  const note=card(3,{kind:'note',url:url(3,'note'),pages:4,watch:{level:'full',gaps:[],end_seen:{at:'第4页',seen:'末页展示四种排版'},opened_url:url(3,'note'),pages_read:[1,2,3,4]},
    key_points:[{text:'识别重复项',at:'p3'}],steps:'未提及',claims:'未提及'}); delete note.duration;
  const silent=card(4,{watch:{level:'frames_only',gaps:['声音无法核对'],end_seen:null,opened_url:url(4),audio_heard:false,frames:['0:00','0:30','1:00','1:30','2:00'],note:'无字幕且无音频，仅核对可见操作'},claims:'未提及'});
  const risk=card(5,{risk:{avoid:true,reason:'收益夸大'},claims:[{text:'保证收益',status:'作者宣称',at:'1:30'}]});
  const batch=[normal,long,note,silent,risk];
  const {run,root}=setup({targets:[1,2,3,4,5],cards:batch});
  const inv=get(run,'inventory.json');inv.all_list.items[2].url=note.url;put(run,'inventory.json',inv);put(run,'targets.json',{items:inv.all_list.items});
  pass(kb('inventory','--run',run));pass(kb('targets','--run',run));const log=pass(invoke(run,'plan'));
  assert.match(log,/实际完整看完 3 条/);assert.match(log,/按章节核对 1/);assert.match(log,/仅画面 1/);
  pass(confirm(run));pass(kb('render','--run',run));
  const rendered=get(run,'rendered/manifest.json');
  const raw=rendered.cards.map((m,i)=>({id:'platform-'+i,...get(run,'rendered/'+m.fields)}));
  const first=file(run,'first.json',{items:[raw[0]],total:1});
  pass(kb('resume','--run',run,'--readback',first));
  const source=file(run,'listcards.json',{items:raw,total:5});
  const after=path.join(run,'readback-after.json');
  pass(kb('convert','--kb',source,'--out',after,'--total','5'));
  pass(kb('audit','--kb',after));pass(invoke(run,'verify'));pass(invoke(run,'sample'));
  const a=completeAnswers(run);assert.ok(a.s.review.some((q)=>q.id===risk.id));
  for(const x of [...a.search.keywords,a.search.risk_filter]) Object.assign(x,{reported_total:null,total_source:'counted'});
  put(run,'search-results.json',a.search);pass(invoke(run,'search'));pass(invoke(run,'review'));
  assert.match(pass(kb('report','--run',run)),/\*\*知识库验收全部通过/);pass(invoke(run,'commit'));
  assert.equal(Object.keys(get(root,'ledger.json').items).length,5);
  console.log('模拟流程 5 张：完整 3、章节 1、仅画面 1，风险 1。渲染、转换、回读、抽题、风险筛选、提交均使用本地虚构数据。');
});

test('红线 空白、占位、明确拒绝不能作为用户回复或目标授权', () => {
  const {run}=runOne();
  collect(run);const asked=(pass(invoke(run,'plan')),get(run,'write-plan.json').question);
  for(const q of ['用户原话','拒绝','不同意，请先停下','先别写入','暂停','未授权']) {
    assert.equal(C.replyPresent(q),false);
    fail(invoke(run,'confirm','--asked',asked,'--quote',q),/明确同意的原话/);
  }
  const p=get(run,'params.json');p.authorizations.existing_space='不同意并入';put(run,'params.json',p);
  fail(confirm(run),/还没有明确同意/);
});

test('补测 同 ID 视频与图文错配，需要回到原作确认', () => {
  const c=card(1);c.watch.opened_url=url(1,'note');assert.match(errors(c),/类型与原链接不一致/);
  c.watch.opened_url=url(1);assert.equal(errors(c),'');
});
test('补测 步骤和事实核查不能用任意字符串绕开结构检查', () => {
  assert.match(errors(card(1,{steps:'这是一段没有证据的步骤'})),/关键步骤需/);
  assert.match(errors(card(1,{claims:'作者保证翻倍。'})),/事实核查需/);
  assert.equal(errors(card(1,{claims:'未提及',steps:'待核：画面太小'})),'');
});
test('补测 时间段须连续覆盖，不能只读头尾', () => {
  const c=card(1,{key_points:[{text:'完整示例',at:'0:00-2:00'}],steps:'未提及',claims:'未提及'});
  c.watch={...c.watch,level:'partial',gaps:['中间步骤未核对'],text_ranges:[['0:00','0:05'],['1:55','2:00']],frames:[],note:'漏了中间的步骤'};
  assert.match(errors(c),/中间缺少连续/);
  c.watch.text_ranges.push(['0:05','1:55']);assert.equal(errors(c),'');
});
