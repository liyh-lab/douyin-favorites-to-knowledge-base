// 整理阶段不停下来问。全部整理完、入库前只问一次，写入后不再追加询问。
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {setup,collect,confirm,approve,questionFor,pass,fail,card,get,put,row,raw,kb,work,ID,answers,completeAnswers,prepared,TMP} from './helpers.mjs';
import {checkCards} from '../scripts/checks.mjs';
import {acceptance,matchesAcceptance} from '../scripts/decisions.mjs';
const cmd=(r,name,...args)=>raw(name,'--run',r,...args);
const mod=(r,f,fn)=>{const x=get(r,f);fn(x);put(r,f,x);};

test('W01 全流程只有 plan 提一个问题，其余命令都不要求用户答复，事件里只有一条确认',()=>{
  const {run,root}=setup({old:[9],targets:[1,2,3]}),log=[];
  const go=(name,...args)=>{const out=pass(kb(name,'--run',run,...args));log.push([name,out]);return out;};
  for(const step of ['inventory','targets','cards','plan'])go(step);
  assert.match(log[2][1],/全部整理完毕。核实私有后运行 plan，把完整清单展示给用户，只问这一次/);
  const q=get(run,'write-plan.json').question;
  assert.ok(log[3][1].includes(q));assert.match(log[3][1],/全程只问这一次/);
  assert.match(log[3][1],/已核实仅本人可见/);assert.ok(!/未证实|未核实/.test(log[3][1]));
  go('confirm','--asked',q,'--quote','同意');go('render');
  const old=row(card(9)),rows=[1,2,3].map(n=>row(card(n)));
  put(run,'part.json',[old,rows[0]]);go('resume','--readback',path.join(run,'part.json'));
  put(run,'readback-after.json',[old,...rows]);
  for(const step of ['verify','sample'])go(step);
  completeAnswers(run);for(const step of ['review','search','report','commit'])go(step);
  const asking=log.filter(([,out])=>/吗？/.test(out)).map(([name])=>name);
  assert.deepEqual(asking.filter(n=>n!=='report'),['plan'],'除报告照录原问题外，只有 plan 出现问题');
  for(const [name,out] of log)if(!['plan','report'].includes(name))assert.ok(!/请用户|--accept|第.次确认|等待(?:用户|答复)/.test(out),name+' '+out);
  assert.equal(fs.readdirSync(run).filter(n=>/confirm/.test(n)).join(),'confirmation.json');
  assert.equal(get(root,'ledger.json').items[ID(2)].status,'in_kb');
});
test('W02 盘点、对账和制卡的差异汇总到同一个问题，一句同意全部登记并写进报告',()=>{
  const before=[row(card(8,{title:'作品1',author:'作者1'}))];
  const {run}=setup({before,targets:[1,2],cards:[card(1),card(2,{published:'2026-11-01'})]});
  mod(run,'inventory.json',i=>i.all_list.labeled_total=3);
  assert.match(pass(cmd(run,'inventory')),/缺 1 条[\s\S]*直接继续/);
  assert.match(pass(cmd(run,'targets')),/标题作者相同、ID 不同[\s\S]*直接继续/);
  assert.match(pass(cmd(run,'cards')),/经验推算[\s\S]*全部整理完毕/);
  const text=pass(cmd(run,'plan')),q=get(run,'write-plan.json').question;
  for(const re of [/D1【数量差异/,/D2【相似作品/,/D3【日期差异/])assert.match(text,re);
  assert.match(q,/^清单 [0-9a-f]{16}：同意接受上列 3 项差异（D1、D2、D3），并向已有空间「我的库」（空间编号 unit-lib-01）新增 2 张、扩写 0 张，合计写入 2 张吗？$/);
  pass(confirm(run,'同意'));
  assert.deepEqual(get(run,'confirmation.json').accepted.entries.map(x=>x.kind),['count','twin','date']);
  pass(kb('render','--run',run));put(run,'part.json',[...before,row(card(1))]);pass(kb('resume','--run',run,'--readback',path.join(run,'part.json')));
  put(run,'readback-after.json',[...before,row(card(1)),row(card(2,{published:'2026-11-01'}))]);
  pass(kb('sample','--run',run));completeAnswers(run);
  const report=pass(kb('report','--run',run));for(const id of ['D1','D2','D3'])assert.ok(report.includes(id),id);
});
test('W03 只有一类差异时可以按种类接受，混有别的差异就必须全部点到',()=>{
  const {run}=setup({targets:[1],cards:[card(1,{published:'2026-11-01'})]});collect(run);
  pass(confirm(run,'接受日期差异，确认写入'));pass(confirm(run,'接受这1项日期差异，确认写入'));
  fail(confirm(run,'接受2项日期差异，确认写入'),/差异项数不符/);fail(confirm(run,'接受日期差异'),/缺少对写入的明确同意/);
  mod(run,'inventory.json',i=>i.all_list.labeled_total=2);
  fail(confirm(run,'接受日期差异，确认写入'),/只覆盖一部分差异，其余没有答复/);
  pass(confirm(run,'都接受，确认写入'));
});
test('W04 旧的分阶段参数直接报错并说明新用法，不留下任何记录',()=>{
  const {run}=setup();collect(run);const q=questionFor(run);
  for(const args of [['--stage','3','--asked',q,'--quote','同意'],['--asked',q,'--quote','同意','--accept','接受D1'],['--stage','1','--quote','继续']]){
    const r=cmd(run,'confirm',...args);assert.equal(r.code,2);assert.match(r.out,/只在入库前确认一次/);
  }
  assert.equal(raw('search','--run',run,'--accept','接受').code,2);
  assert.ok(!fs.existsSync(path.join(run,'confirmation.json')));
});
test('W05 没有作品链接的旧卡按标题作者提醒，不自动跳过，也不改旧卡',()=>{
  const old={id:'m1',sourceUrl:null,title:'作品1 #清单',author:'作者1',category:'工具',tags:[],corePoints:'旧笔记'};
  const other={...old,id:'m2',author:'别人'},blank={...old,id:'m3',author:''};
  for(const [before,n] of [[[old],1],[[other],0],[[blank],1]]){
    const {run}=setup({before,targets:[1],noLink:['muse:'+before[0].id]});collect(run);
    const text=pass(cmd(run,'plan'));
    assert.equal(/没有作品链接的旧卡.*标题作者相同，可能是同一内容/.test(text),n===1,JSON.stringify(before));
    assert.equal(get(run,'write-plan.json').differences.count,n);assert.deepEqual(get(run,'write-plan.json').new,[ID(1)]);
  }
});
test('W06 列表标题被截断只作提醒，标题真的不同仍列为差异',()=>{
  const full='三步整理手机相册并按日期归档到移动硬盘';
  const {run}=setup({targets:[1],cards:[card(1,{title:full})]});
  const title=t=>{mod(run,'inventory.json',i=>i.all_list.items[0].title=t);put(run,'targets.json',{items:[{...work(1),title:t}]});};
  title(full.slice(0,12)+'…');collect(run);
  assert.match(pass(cmd(run,'plan')),/列表标题被截断，开头一致/);assert.equal(get(run,'write-plan.json').differences.count,0);
  mod(run,'inventory.json',i=>i.all_list.items[0].title=full.slice(0,12)+'…');put(run,'targets.json',{items:[{...work(1),title:full}]});collect(run);
  assert.match(pass(cmd(run,'plan')),/列表标题被截断，开头一致/);assert.equal(get(run,'write-plan.json').differences.count,0);
  title('完全不同的另一个标题');collect(run);cmd(run,'plan');
  assert.ok(checkCards(run).issues.length>0);
});
test('W07 问题展示后换空间、改名单、改分类或改差异，旧答复都不能用',()=>{
  const edits=[r=>mod(r,'params.json',p=>p.target.existing_categories=['工具','学习']),r=>mod(r,'inventory.json',i=>i.all_list.labeled_total=5),
    r=>mod(r,'batches/001.json',b=>b.cards[0].category='学习'),r=>put(r,'readback-before.json',[row(card(7))]),r=>mod(r,'targets.json',t=>t.items[3]&&(t.excluded=[{...t.items.pop(),reason:'用户不要'}]))];
  for(const edit of edits){
    const {run}=setup();collect(run);const q=questionFor(run);pass(cmd(run,'confirm','--asked',q,'--quote','同意'));edit(run);
    fail(cmd(run,'gate'),/清单又变了|无法核对|资料变了/);fail(kb('render','--run',run),/清单又变了|无法核对|资料变了/);
    fail(cmd(run,'confirm','--asked',q,'--quote','同意'),/asked|必须解决|write-plan/);
  }
});
test('W08 搜索必须在平台页面实测，导出复算、门面搜索和没写入口的都不算',()=>{
  const {run}=prepared(),{search}=answers(run);
  for(const [edit,re] of [
    [x=>delete x.tested_on,/没有在平台页面实测/],[x=>x.tested_on='export',/没有在平台页面实测/],[x=>x.entry='',/没有在平台页面实测/],
    [x=>x.entry='按导出数据复算',/没有在平台页面实测/],[x=>x.entry='用脚本在导出上搜索',/没有在平台页面实测/],[x=>x.entry='3D 门面搜索框',/门面搜索只显示前几条/]]){
    const s=structuredClone(search);edit(s);put(run,'search-results.json',s);fail(cmd(run,'search'),re);
  }
  put(run,'search-results.json',search);pass(cmd(run,'search'));
});
test('W09 没有重新打开原链接的回看不通过，报告如实写已写入但验收未完成，底账不更新',()=>{
  const {run,root}=prepared(),{review}=completeAnswers(run);
  for(const value of [undefined,false,'是']){
    put(run,'sample-review.json',review.map(x=>({...x,reopened:value})));fail(cmd(run,'review'),/没有重新打开原链接/);
  }
  for(const seen of ['加载太慢，按之前记录填','沿用上次的结果，画面为三个步骤','参照旧卡片内容写，画面有三个步骤','照搬提取时看到的三个步骤画面']){
    put(run,'sample-review.json',review.map(x=>({...x,seen})));fail(cmd(run,'review'),/具体回看证据/);
  }
  assert.match(fail(kb('report','--run',run),/底账未更新/),/1 张已写入并逐条核对，但验收还没有完成.*不要重复写卡/);
  fail(cmd(run,'commit'),/回看还没有通过/);assert.deepEqual(get(root,'ledger.json').items,{});
});
test('W10 停机后整理命令仍可查看，但退出码非零且不再说可以继续',()=>{
  const {run}=setup();approve(run);pass(cmd(run,'stop','--quote','页面出现异常'));
  for(const step of ['inventory','targets','cards']){
    const out=fail(cmd(run,step),/工作目录已停止.*不能继续往下做/);assert.ok(!/直接继续|只问这一次/.test(out),step);
  }
  for(const step of ['plan','render','gate','confirm'])fail(cmd(run,step,...(step==='confirm'?['--quote','同意']:[])),/工作目录已停止/);
});
test('W11 字段对照表在确认后被换掉，确认立即失效',()=>{
  const {run}=setup();collect(run);pass(confirm(run));
  const plan=get(run,'write-plan.json');assert.match(plan.mapping_hash,/^[0-9a-f]{16}$/);
  assert.match(pass(cmd(run,'plan')),/字段配置与发布版一致/);
  const dir=fs.mkdtempSync(path.join(TMP,'mapping-'));
  for(const n of ['scripts','config'])fs.cpSync(new URL('../'+n,import.meta.url),path.join(dir,n),{recursive:true});
  const go=op=>{const x=spawnSync(process.execPath,[path.join(dir,'scripts','kb.mjs'),op,'--run',run],{encoding:'utf8'});return {code:x.status,out:x.stdout+x.stderr};};
  pass(go('gate'));
  const file=path.join(dir,'config','muse-fields.json'),c=JSON.parse(fs.readFileSync(file,'utf8'));
  c.search.fields=c.search.fields.slice(0,-1);fs.writeFileSync(file,JSON.stringify(c));
  fail(go('gate'),/清单又变了/);assert.match(go('plan').out,/字段配置与发布版不同/);
});
test('W12 并入已有空间写在唯一的问题里，不必提前另问，新建空间仍须先有用户原话',()=>{
  const {run}=setup();mod(run,'params.json',p=>p.authorizations.existing_space='');collect(run);
  pass(confirm(run));pass(cmd(run,'gate'));
  mod(run,'params.json',p=>p.target.mode='new_space');fail(cmd(run,'plan'),/还没有明确同意“新建空间”/);
  mod(run,'params.json',p=>p.authorizations.new_space='同意新建这个私有空间');
  pass(cmd(run,'plan'));assert.match(get(run,'write-plan.json').question,/并?向新建空间「我的库」/);
});
test('W13 旧版底账里登记过的接受原话仍按原差异逐项复核，编号、项数和种类对不上就不沿用',()=>{
  const item=(kind,n)=>({hard:false,kind,subject:'s'+n,quantity:1,msg:'差异'+n});
  const one=[item('legacy',1)],two=[item('legacy',1),item('legacy',2)],mixed=[item('legacy',1),item('date',2)];
  const check=(issues,good,bads)=>{
    const saved=acceptance({issues},good);assert.ok(saved,good);assert.ok(matchesAcceptance({issues},saved),good);
    for(const quote of bads)assert.ok(!matchesAcceptance({issues},{...saved,quote}),quote);
  };
  check(two,'接受D1、D2',['接受D1、D1','接受D1、D3','三项都接受','接受旧卡缺项','接受三项旧卡缺项','接受两项旧卡缺项，不过要补齐']);
  check(mixed,'两项差异都接受',['接受D2','接受两项旧卡缺项','接受日期差异','五项都接受']);
  check(one,'接受旧卡缺项',['接受日期差异','同意','接受两张旧卡缺项']);
  assert.ok(!matchesAcceptance({issues:mixed},{...acceptance({issues:two},'接受D1、D2')}),'差异换了');
});
