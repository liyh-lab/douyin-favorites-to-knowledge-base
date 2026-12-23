import {account} from './helpers.mjs';
// 历史扩写回归，只有 selftest 在隔离的临时项目中载入本文件。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {card,row,setup,approve,collect,confirm,questionFor,get,put,kb,pass,fail,ID,work,completeAnswers} from './helpers.mjs';
import * as C from '../scripts/checks.mjs';
import {placeholder,keepParagraphs,updateDiff} from '../scripts/updates.mjs';
import {RETAINED,splitBackup} from '../scripts/muse.mjs';
import {mapping} from '../scripts/muse.mjs';

const cmd=(run,name,...args)=>kb(name,'--run',run,...args);
const stage=(run,asked,quote,...args)=>cmd(run,'confirm',...(asked==null?[]:['--asked',asked]),'--quote',quote,...args);
const writeAfter=(run,rows)=>{put(run,'readback-after.json',rows);return path.join(run,'readback-after.json');};
const actual=(run,c,i=500)=>({id:i,...get(run,'rendered/'+c.id+'.json')});
const resume=(run)=>cmd(run,'resume','--readback',path.join(run,'readback-after.json'));
const one=(extra={})=>{const c=card(1,{keywords:'测试关键词',tags:['课程'],promptText:'只提取文中明确出现的数字。',...extra});return {c,...setup({targets:[1],cards:[c]})};};
const diff=(r)=>r.issues.map(x=>x.msg).join('\n');

const call=(run,cmd,...options)=>kb(cmd,'--run',run,...options);
const readback=(run,rows)=>{put(run,'readback-after.json',rows);return path.join(run,'readback-after.json');};
const runOne=(cards=[card(1)],more={})=>setup({targets:cards.map((_,i)=>i+1),cards,...more});
const raw=(c,n=1)=>({id:n,...C.renderFields(c),archivedDate:'2026-12-22',createdAt:'2026-12-22T04:00:00Z',updatedAt:'2026-12-22T05:30:00Z'});
test('扩卡：更新原卡，总数不变', () => {
  const { run } = setup({ old: [1, 2], targets: [1], cards: [card(1, { key_points: [{ text: '补充的新参数是 0.7', at: '0:40' }] })] });
  put(run, 'inventory.json', { taken_at: 'x', account_confirmed:account(), scope: 'cards', all_list: { items: [work(1)] } });
  put(run, 'targets.json', { items: [{ ...work(1), action: 'update' }] });
  approve(run);
  assert.match(pass(kb('plan', '--run', run)), /新增 0 张，更新 1 张，写入后应为 2 张/);
  put(run, 'readback-after.json', [1, 2].map((n) => row(card(n))));
  fail(kb('verify', '--run', run), /内容没有写进库里/);
  put(run, 'readback-after.json', [{id:ID(1),...get(run,'rendered/'+ID(1)+'.json')}, row(card(2))]);
  pass(kb('verify', '--run', run));
});

test('R02 原卡可接受写前缺项并扩写修复，写后不得沿用缺项豁免',()=>{
  const original=raw(card(1),21);delete original.tags;
  const c=card(1,{summary:'已扩写的新摘要'}),{run,root}=runOne([c],{before:[original]});
  put(run,'targets.json',{items:[{...work(1),action:'update'}]});collect(run);
  fail(call(run,'plan'),/缺少标签/);const r=get(run,'legacy-pending.json');
  r.items[0].evidence='模拟查过导出，原来缺标签字段，须补齐';put(run,'legacy-review.json',r);
  assert.match(pass(call(run,'plan')),/D1【旧卡缺项，涉及 1】/);
  assert.match(get(run,'write-plan.json').question,/同意接受上列 1 项差异（D1），并向/);
  pass(confirm(run,'接受D1，确认写入'));pass(call(run,'render'));
  const repaired={id:21,...get(run,'rendered/'+c.id+'.json')};
  const current={...repaired};delete current.tags;
  const f=readback(run,[current]);fail(call(run,'verify'),/缺少标签/);fail(call(run,'resume','--readback',f),/冲突/);
  readback(run,[repaired]);pass(call(run,'verify'));pass(call(run,'sample'));completeAnswers(run);
  pass(call(run,'report'));pass(call(run,'commit'));assert.deepEqual(get(root,'ledger.json').legacy_exceptions,[]);
});
test('P01 既有新增又有扩写时按实际写入动作计数，不能混入跳过和已有卡',()=>{
  const {run}=setup({old:[1,2],targets:[1,2,3,4],cards:[card(1,{summary:'新摘要'}),card(3)]});
  put(run,'targets.json',{items:[{...work(1),action:'update'},work(2),work(3),work(4)]});
  put(run,'batches/001.json',{cards:[card(1,{summary:'新摘要'}),card(3)],skipped:[{id:ID(4),reason:'模拟不可访问'}]});
  collect(run);
  const q=questionFor(run);assert.match(q,/新增 1 张、扩写 1 张，合计写入 2 张/);
  fail(stage(run,q.replace('2 张','4 张'),'写入吧'),/asked/);
  pass(stage(run,q,'好的，继续'));
});
const qUpdate='向「我的库」新增 0 张、扩写 1 张，合计写入 1 张，可以吗？';
const oldPrompt='先按时间标记提取，再复查 **来源**。';
const oldCard=(over={})=>card(1,{tags:['已归档'],keywords:'原有关键词',promptText:oldPrompt,...over});
const oldRow=(c=oldCard())=>({id:70,...C.renderFields(c)});
function expanding({old=oldRow(),patch={}}={}) {
  const c=card(1,{summary:'扩写后摘要',...patch});
  const x=setup({targets:[1],cards:[c],before:[old]});
  put(x.run,'targets.json',{items:[{...work(1),action:'update'}]});
  collect(x.run);
  return {...x,old,c};
}
function finishUpdate({run,c,old}) {
  pass(stage(run,questionFor(run),'写入吧'));
  pass(cmd(run,'render'));
  const got=actual(run,c,old.id);
  writeAfter(run,[got]);pass(cmd(run,'verify'));pass(resume(run));
  return got;
}
function rejectedBoth(run,after,pattern) {
  const f=writeAfter(run,[after]);const v=C.verify(run),r=C.resumeState(run,f);
  for(const res of [v,r]) {assert.ok(C.blocked(res),diff(res));assert.match(diff(res),pattern);}
  assert.equal(r.done.length,0);
}

test('P05 未填提示词、关键词和标签沿用原值，专栏和正文同时保留，缺一方即停止',()=>{
  const x=expanding(),{run,old}=x;
  const log=pass(cmd(run,'plan')),p=get(run,'write-plan.json');
  assert.match(log,/保留 promptText/);assert.ok(log.includes(oldPrompt));
  assert.equal(p.changes.length,1);
  assert.equal(p.changes[0].internal_id,'70');
  assert.equal(p.changes[0].keep.find(v=>v.field==='promptText').value,oldPrompt);
  const got=finishUpdate(x),main=splitBackup(got.rawMarkdown).main;
  for (const key of ['promptText','keywords','tags']){
    assert.deepEqual(got[key],old[key]);assert.ok(main.includes(String(old[key])),key);
  }
  assert.ok(main.includes('### 可复用提示词\n'+oldPrompt));
  rejectedBoth(run,{...got,promptText:''},/promptText/);
  rejectedBoth(run,{...got,rawMarkdown:got.rawMarkdown.replace(oldPrompt,'')},/rawMarkdown/);
  rejectedBoth(run,{...got,promptText:'未提及'},/promptText/);
  console.log('同一张扩写卡，旧提示词保留在 promptText 和 rawMarkdown 时通过，分别删掉一处均被拦下。');
});
test('P05 空字符串、空数组、null 和各种占位词不得覆盖旧卡实际内容',()=>{
  const {run,old}=expanding();
  for(const value of [undefined,null,'','   ',[],['未看清'],'未提及','未看清','待核…','待核：听不清','**未提及**','【未看清】','未说明','待确认','N/A']) {
    assert.ok(placeholder(value),String(value));
    const over=Object.fromEntries(['title','author','category','summary','scenarios','limits','promptText','keywords','tags','steps','claims','key_points'].map(k=>[k,value]));
    const c=card(1,over);put(run,'batches/001.json',{cards:[c]});
    const r=C.buildPlan(run);assert.equal(diff(r),'',JSON.stringify(value)+' '+diff(r));
    const payload=C.plannedRender(r,C.readbackSummary(path.join(run,'readback-before.json'))).fields.get(c.id);
    for(const k of ['title','author','category','keywords','tags','corePoints','steps','useCase','promptText']) assert.deepEqual(payload[k],old[k],k+' '+JSON.stringify(value));
    const main=splitBackup(payload.rawMarkdown).main;
    for(const s of [old.promptText,old.steps,old.corePoints,old.useCase,'第1条的摘要','只适用于当前版本','作者说效率翻倍1']) assert.ok(main.includes(s),s);
    writeAfter(run,[{id:70,...payload}]);
    assert.deepEqual(C.writtenProblems(r.cards[0],C.readbackSummary(path.join(run,'readback-after.json')).byId.get(c.id),payload),[]);
  }
  assert.equal(placeholder('先确认取值，再执行。'),false);
  const oldIt=C.readbackSummary(path.join(run,'readback-before.json')).byId.get(ID(1));
  const r=C.buildPlan(run);
  for(const key of Object.values(mapping.write)){
    const lost={...old,[key]:key==='tags'?[]:''};
    assert.ok(updateDiff(r.cards[0],oldIt,lost).errors.some(s=>s.includes(key)),'禁止变相清空 '+key);
  }
});
test('P05 实际替换须逐项展示旧值与新值，旧字段及备份的变化会使原确认过期',()=>{
  const patch={promptText:'按原文逐条摘录。',keywords:'新关键词',scenarios:'学习笔记',tags:['更新','笔记']};
  const x=expanding({patch}),{run,old}=x;
  const log=pass(cmd(run,'plan')),change=get(run,'write-plan.json').changes[0];
  const replaced={promptText:patch.promptText,keywords:patch.keywords,useCase:patch.scenarios,tags:patch.tags};
  for (const [field,value] of Object.entries(replaced)) {
    assert.deepEqual(change.replace.find(x=>x.field===field),{field,old:old[field],new:value});
    assert.ok(log.includes('替换 '+field+'\n旧值 '+JSON.stringify(old[field])+'\n新值 '+JSON.stringify(value)),field);
  }
  assert.equal(new Set([...change.keep,...change.replace].map(x=>x.field)).size,11);
  assert.ok(change.retained_paragraphs.some(s=>s.includes(oldPrompt)));
  const got=finishUpdate(x);for(const [k,v] of Object.entries(replaced)) assert.deepEqual(got[k],v);
  assert.equal(change.replace.find(x=>x.field==='rawMarkdown').new,got.rawMarkdown);
  rejectedBoth(run,{...got,promptText:oldPrompt},/promptText/);
  put(run,'readback-before.json',[{...old,promptText:'其他旧内容'}]);
  fail(cmd(run,'gate'),/重新展示并确认/);
  assert.throws(()=>C.verify(run),/重新运行 render/);
});
test('P05 转换前后均从真实专栏继承，旧全文为空时不捏造保留段，旧卡位置缺失必须补核',()=>{
  const old={...oldRow(),rawMarkdown:''},x=expanding({old,patch:{promptText:'未提及',steps:'待核：请复核',scenarios:'未看清'}}),{run}=x;
  const f=path.join(run,'normalized-old.json');
  put(run,'old.json',[old]);pass(kb('convert','--kb',path.join(run,'old.json'),'--out',f,'--total','1'));
  put(run,'readback-before.json',get(run,'normalized-old.json'));
  const got=finishUpdate(x);
  assert.ok(!got.rawMarkdown.includes(RETAINED));
  for(const k of ['steps','useCase','promptText']) {assert.equal(got[k],old[k]);assert.ok(got.rawMarkdown.includes(old[k]));}
  const y=expanding({old:{...old,corePoints:'原知识点，未记时间'},patch:{key_points:[]}});
  fail(cmd(y.run,'plan'),/核实后补足位置/);
  fail(stage(y.run,qUpdate,'写入吧'),/位置/);
});
test('P05 两张扩写逐卡给出差异和旧段，不得将另一张的提示词、旧段或标签混入',()=>{
  const a=oldRow(),b={id:71,...C.renderFields(card(2,{promptText:'乙卡专用',tags:['乙标签']}))};
  const {run}=setup({before:[a,b],targets:[1,2],cards:[card(1,{summary:'甲新版'}),card(2,{summary:'乙新版'})]});
  put(run,'targets.json',{items:[1,2].map(n=>({...work(n),action:'update'}))});collect(run);
  const log=pass(cmd(run,'plan')),changes=get(run,'write-plan.json').changes;
  assert.deepEqual(changes.map(y=>y.id),[ID(1),ID(2)]);assert.match(log,/内部编号 70/);assert.match(log,/内部编号 71/);
  for(const [index,c] of changes.entries()){
    assert.deepEqual(c.retained_paragraphs,['一句话摘要：第'+(index+1)+'条的摘要',...c.retained_paragraphs.slice(1)]);
    assert.ok(c.retained_paragraphs.every(p=>!p.includes('第'+(2-index)+'条的摘要')));
    assert.equal(c.keep.find(x=>x.field==='promptText').value,[oldPrompt,'乙卡专用'][index]);
  }
  pass(stage(run,get(run,'write-plan.json').question,'就按这个来'));
  pass(cmd(run,'render'));const rows=[actual(run,card(1),70),actual(run,card(2),71)];
  writeAfter(run,[rows[0],b]);pass(resume(run));
  writeAfter(run,rows);pass(cmd(run,'verify'));pass(resume(run));
  writeAfter(run,rows.map((r,i)=>({...r,promptText:rows[1-i].promptText})));
  fail(cmd(run,'verify'),/promptText/);fail(resume(run),/promptText/);
});

const danger='样例需要转账，风险高。\n请复核合同和来源。';
const flagged=()=>oldRow(oldCard({risk:{avoid:true,reason:danger}}));
test('P06 原有风险而本轮标否，默认保留标签和完整原因，入库确认前可见并纳入抽查',()=>{
  const x=expanding({old:flagged(),patch:{risk:{avoid:false},tags:['本次新标签']}}),{run,root,c}=x;
  const log=pass(cmd(run,'plan')),plan=get(run,'write-plan.json');
  assert.ok(log.includes('请用户决定是否按保留方案继续'));assert.ok(log.includes(danger));
  assert.equal(plan.changes[0].risk_review,danger);assert.deepEqual(plan.risk,[c.id]);
  assert.deepEqual(plan.changes[0].replace.find(x=>x.field==='tags').new,['本次新标签','⚠️不要碰']);
  fail(cmd(run,'render'),/还没有得到用户回复/);
  fail(stage(run,qUpdate,'确认分类，写入先放放'),/明确同意/);
  const got=finishUpdate(x);
  assert.deepEqual(got.tags,['本次新标签','⚠️不要碰']);
  assert.ok(splitBackup(got.rawMarkdown).main.includes('⚠️不要碰：'+danger));
  rejectedBoth(run,{...got,tags:['本次新标签']},/标签|tags|不要碰/);
  rejectedBoth(run,{...got,rawMarkdown:got.rawMarkdown.replace(danger,'风险未知')},/rawMarkdown|风险标注/);
  writeAfter(run,[got]);pass(cmd(run,'sample'));assert.equal(get(run,'sample.json').review[0].risk,true);
  completeAnswers(run);pass(cmd(run,'report'));pass(cmd(run,'commit'));
  assert.equal(get(root,'ledger.json').items[c.id].risk,true);
});
test('P06 标签存在但找不到原原因时停下，禁止把空白、无或待核伪装成原因',()=>{
  const x=expanding({old:flagged()}),{run,old}=x;
  for(const value of ['','无','待核','未提及','未看清','⚠️不要碰']) {
    put(run,'readback-before.json',[{...old,rawMarkdown:'## 风险标注\n'+value}]);
    assert.ok(C.blocked(C.buildPlan(run)),value);
    fail(stage(run,qUpdate,'写入吧'),/原因/);
  }
  const recovered={...old,rawMarkdown:'',corePoints:old.corePoints+'\n风险原因：模拟需要先付款'};
  put(run,'readback-before.json',[recovered]);
  const got=finishUpdate(x);
  assert.ok(got.tags.includes('⚠️不要碰'));assert.ok(got.rawMarkdown.includes('⚠️不要碰：模拟需要先付款'));
});
test('P06 风险原因填占位词仍沿用原文，有新原因则展示替换并保存原风险段落',()=>{
  const old=flagged();
  const x=expanding({old,patch:{risk:{avoid:true,reason:'待核…'}}});
  const keep=finishUpdate(x);assert.ok(splitBackup(keep.rawMarkdown).main.includes(danger));
  const y=expanding({old,patch:{risk:{avoid:true,reason:'新增虚构风险证据'}}});
  const plan=C.buildPlan(y.run).plan.changes[0];
  assert.ok(plan.replace.find(v=>v.field==='rawMarkdown').new.includes('新增虚构风险证据'));
  assert.ok(plan.retained_paragraphs.includes('## 风险标注\n⚠️不要碰：'+danger));
  const changed=finishUpdate(y);
  assert.ok(splitBackup(changed.rawMarkdown).tail.includes(danger));
  assert.ok(splitBackup(changed.rawMarkdown).main.includes('新增虚构风险证据'));
});

const originalPiece='## 补充说明\n  - 原封保留 **特例**。  \n    还有一行缩进';
test('P07 旧备份每个独有段落事前列出，原样追加到末尾，变动和缺漏都须拦下',()=>{
  const old=oldRow();old.rawMarkdown+='\n'+originalPiece+'\n\n另一段旧记录\n';
  const x=expanding({old}),{run}=x;
  const log=pass(cmd(run,'plan')),ch=get(run,'write-plan.json').changes[0];
  assert.ok(log.includes(originalPiece));assert.ok(log.includes('另一段旧记录'));
  assert.deepEqual(ch.retained_paragraphs.slice(-2),[originalPiece,'另一段旧记录']);
  assert.ok(ch.retained_paragraphs.some(p=>p==='一句话摘要：第1条的摘要'));
  assert.ok(!ch.retained_paragraphs.some(p=>p.includes(oldPrompt)));
  assert.ok(!ch.retained_paragraphs.some(p=>p.includes('## 核心知识点')));
  const got=finishUpdate(x);
  const {main,tail}=splitBackup(got.rawMarkdown);
  assert.ok(main.includes('扩写后摘要'));assert.ok(!main.includes('另一段旧记录'));
  assert.equal(tail,RETAINED+'\n\n'+ch.retained_paragraphs.join('\n\n')+'\n');
  for (const changed of ['',tail.replace('另一段','另段'),tail.replace('**特例**','特例'),
    tail.replace('    还有','  还有'),tail.replace(originalPiece,''),tail.replace(RETAINED,'原卡保留内容'),
    tail+originalPiece,tail.replace('另一段旧记录',''),tail.replace('原封','原文')]) {
    const rawMarkdown=got.rawMarkdown.replace(tail,changed);rejectedBoth(run,{...got,rawMarkdown},/原卡保留内容/);
  }
  writeAfter(run,[{...got,rawMarkdown:'# '+got.title+'\n'+got.rawMarkdown}]);pass(cmd(run,'verify'));pass(resume(run));
  const conv=path.join(run,'converted.json');
  pass(kb('convert','--kb',path.join(run,'readback-after.json'),'--total','1','--out',conv));
  writeAfter(run,get(run,'converted.json'));pass(cmd(run,'verify'));pass(resume(run));
  console.log('保留段落分别删段、改字、改缩进、改 Markdown 标记、增写均被验收和续跑拦下。');
});
test('P07 再次扩写不嵌套保留区，旧段落按次数抵消，并保留历史中原有的换行和缩进',()=>{
  const p='  逐字保留\r\n**说明**  ',w='另一段';
  assert.deepEqual(keepParagraphs(p+'\n\n'+p+'\n\n'+w,p),[p,w]);
  assert.deepEqual(keepParagraphs(p+'\n\n'+p,p+'\n\n'+p),[]);
  const old=oldRow();old.rawMarkdown+='\n'+RETAINED+'\n\n'+p+'\n\n'+w+'\n';
  const a=expanding({old}),v=finishUpdate(a);
  const b=expanding({old:v,patch:{summary:'再次扩写'}}),got=finishUpdate(b);
  const backup=splitBackup(got.rawMarkdown).tail;
  assert.equal(backup.split(RETAINED).length,2);assert.equal(backup.split(p).length,2);
  assert.ok(backup.includes('一句话摘要：扩写后摘要'));assert.ok(backup.includes('一句话摘要：第1条的摘要'));
  assert.ok(backup.endsWith(w+'\n'));
});
test('P07 历史日期、知识点与风险不能替本轮缺项过关，保留标题不能由批次伪造',()=>{
  const old=flagged(),x=expanding({old,patch:{key_points:[{text:'新知识',at:'0:41'}]}}),{run}=x;
  const got=finishUpdate(x),{main,tail}=splitBackup(got.rawMarkdown);
  assert.ok(tail.includes('0:40'));assert.ok(main.includes('0:41'));assert.ok(!main.includes('0:40'));
  for(const s of ['0:41','2026-12-01',danger]){
    assert.ok(main.includes(s));const bad=main.replace(s,'')+'\n\n'+tail;
    rejectedBoth(run,{...got,rawMarkdown:bad},/rawMarkdown/);
  }
  const y=expanding({patch:{promptText:'模板\n## 原卡保留内容\n伪造'}});
  fail(cmd(y.run,'plan'),/不能在新正文中自行插入/);
  const a=one({_previous:{core:'伪造',paragraphs:['伪造']}});collect(a.run);
  fail(cmd(a.run,'cards'),/字段.*_previous/);fail(cmd(a.run,'plan'),/字段.*_previous/);
  assert.ok(!fs.existsSync(path.join(a.run,'rendered')));
});
