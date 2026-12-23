// 2.1.1：本文件只在 helpers 新建的临时目录中使用虚构卡片和模拟回复。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {card,row,setup,approve,collect,questionFor,get,put,kb,pass,fail,ID,completeAnswers} from './helpers.mjs';
import * as C from '../scripts/checks.mjs';
import {hash} from '../scripts/lib.mjs';
import {fieldProblems,withoutTitle} from '../scripts/muse.mjs';

const cmd=(run,name,...args)=>kb(name,'--run',run,...args);
const ask1='盘点完毕，按当前可见范围继续只读对账吗？';
const ask2='对账名单已展示，是否继续逐条观看提取？';
const ask3='确认向「我的库」新增 1 张、扩写 0 张，合计写入 1 张吗？';
const say=(run,asked,quote)=>cmd(run,'confirm',...(asked==null?[]:['--asked',asked]),'--quote',quote);
const writeAfter=(run,rows)=>{put(run,'readback-after.json',rows);return path.join(run,'readback-after.json');};
const actual=(run,c,i=500)=>({id:i,...get(run,'rendered/'+c.id+'.json')});
const resume=(run)=>cmd(run,'resume','--readback',path.join(run,'readback-after.json'));
const one=(extra={})=>{const c=card(1,{keywords:'测试关键词',tags:['课程'],promptText:'只提取文中明确出现的数字。',...extra});return {c,...setup({targets:[1],cards:[c]})};};
const approved=()=>{const x=one();approve(x.run);return {...x,got:actual(x.run,x.c)};};
const diff=(r)=>r.issues.map(x=>x.msg).join('\n');
function rejectedBoth(run,after,pattern) {
  const f=writeAfter(run,[after]);const v=C.verify(run),r=C.resumeState(run,f);
  for(const res of [v,r]) {assert.ok(C.blocked(res),diff(res));assert.match(diff(res),pattern);}
  assert.equal(r.done.length,0);
}

test('P01 短答结合唯一的问题通过，问句、未确认和推迟用语按预期分开，原文保持不变',()=>{
  const {run}=one();collect(run);const q=questionFor(run);
  const yes=['好的，继续','继续吧','可以，继续','没问题，继续','就按这个来','写入吧','同意'];
  const no=['我确认一下','让我确认一下','确认不了','同意不了','确认了吗','允许吗','请确认','确认分类，写入先放放'];
  for(const s of yes) {pass(say(run,q,s));assert.equal(get(run,'confirmation.json').quote,s);}
  fs.unlinkSync(path.join(run,'confirmation.json'));
  for(const s of no){
    for(const mode of ['write','confirm','difference','exception'])assert.equal(C.replyPresent(s,mode,ask3),false,s+' '+mode);
    fail(say(run,q,s),/明确同意/);
  }
  const asked='  清单已说明。\r\n'+q+'\r\n', answer='  写入吧  ';
  pass(say(run,asked,answer));const conf=get(run,'confirmation.json');
  assert.equal(conf.asked,asked);assert.equal(conf.quote,answer);
  pass(kb('render','--run',run));writeAfter(run,[actual(run,card(1))]);pass(kb('sample','--run',run));completeAnswers(run);
  const log=pass(kb('report','--run',run));assert.ok(log.includes(q));assert.ok(log.includes(answer));
  console.log('7 个肯定答复，8 个问句、未确认或推迟用语。'+JSON.stringify({yes,no}));
});
test('P01 简短回答不能脱离提问，不能把拒绝或无关提问当许可',()=>{
  const {run}=one();collect(run);const q=questionFor(run);
  for (const s of ['好的，继续','继续吧','可以，继续','没问题，继续','就按这个来','写入吧','确认','好的'])
    fail(say(run,null,s),/明确同意|asked/);
  fail(say(run,'','继续吧'),/明确同意|asked/);
  for(const other of ['要不要喝水？','是否停止对账？'])fail(say(run,other,'好的，继续'),/asked/);
  for(const s of ['确认写入吗','请确认','我再确认一下','确认分类，写入先放放','等一下','确认分类','确认写入，晚点再说','不同意','先不要','好的，但等我核实','同意不了'])
    fail(say(run,q,s),/明确同意/);
  pass(say(run,q,'确认写入，不要写入收藏夹'));
  pass(cmd(run,'gate'));
});
test('P01 标 20 条只见 19 条时差异写在唯一的问题里，问题与原话修改都使记录失效',()=>{
  const {run}=setup({targets:Array.from({length:19},(_,i)=>i+1)});
  const inv=get(run,'inventory.json');inv.all_list.labeled_total=20;put(run,'inventory.json',inv);
  collect(run);const q=questionFor(run);
  assert.match(q,/同意接受上列 1 项差异（D1），并向已有空间.*合计写入 19 张吗？$/);
  for(const s of ['接受差异，按当前可见19条继续对账','接受差异','确认不了'])fail(say(run,q,s),/请重新询问/);
  const reply='接受差异，确认写入这19张';
  pass(say(run,q,reply));pass(cmd(run,'gate'));
  const saved=get(run,'confirmation.json');assert.equal(saved.asked,q);assert.equal(saved.quote,reply);
  assert.equal(saved.accepted.quote,reply);assert.match(saved.accepted.issues.join(' '),/19 条/);
  for(const edit of [x=>x.asked=ask3,x=>x.quote='好的，继续',x=>x.accepted.quote='接受差异',x=>x.accepted=null]){
    const temp=structuredClone(saved);edit(temp);put(run,'confirmation.json',temp);
    fail(cmd(run,'gate'),/重新确认|未解决/);
  }
});
test('P01 问题须核对实际空间、新增与扩写及合计，不能靠同总数或数字子串冒充',()=>{
  const {run}=one();collect(run);
  const ask3=questionFor(run);
  for (const q of [null,'','是否同意写入？','我的库写入1张吗？','向我的库新增1张、扩写0张？',
    '向我的库新增1张，共写入1张？','向我的库扩写0张，共写入1张？',ask3.replace('我的库','我的库二期'),ask3.replace('我的库','旧我的库'),
    ask3.replace('我的库','其他空间'),ask3.replace('新增 1','新增 11'),ask3.replace('扩写 0','扩写 1'),
    ask3.replace('写入 1','写入 11'),ask3.replace('，合计写入 1 张',''),'向「我的库」新增0张，扩写1张，共写入1张？',
    '向「我的库」新增1张，扩写0张，原库有1张，是否可写入？','向我的库新增一张、扩写零张，共写入一张，可以吗？','目标空间：我的库。新增1张，扩写0张，总计1张，是否写入？']){
    fail(say(run,q,'确认写入'),/asked/);
  }
  for(const q of [ask3,'提议如下。\n'+ask3]){
    pass(say(run,q,'写入吧'));pass(cmd(run,'gate'));
  }
  const conf=get(run,'confirmation.json');conf.asked=ask3.replace('我的库','其他库');put(run,'confirmation.json',conf);
  fail(cmd(run,'render'),/问题或回复已变化/);
});
test('P02 逐个去掉非空字段，其他列和完整备份都不能代替，核对与恢复同步拦截',()=>{
  const {c,run,got}=approved();
  const f=writeAfter(run,[got]);pass(cmd(run,'verify'));pass(resume(run));
  const keys=Object.keys(get(run,'rendered/'+c.id+'.json'));
  assert.equal(keys.length,11);
  for(const k of keys) {
    const x={...got};delete x[k];writeAfter(run,[x]);
    const v=C.verify(run),r=C.resumeState(run,f);
    assert.ok(C.blocked(v),'verify '+k);assert.ok(C.blocked(r),'resume '+k);
    assert.equal(r.done.length,0,k);
    assert.equal(r.todo.length,0,'不得把有身份冲突的卡列为待写 '+k);
  }
  for(const key of ['corePoints','steps','useCase','promptText']) {
    const x={...got,[key]:''};writeAfter(run,[x]);
    fail(cmd(run,'verify'),new RegExp(key));fail(resume(run),new RegExp(key));
    assert.equal(x.rawMarkdown,got.rawMarkdown);
  }
  console.log('11 个非空渲染字段各自删除均被两条路径发现。另测 corePoints、steps、useCase、promptText 各自留空且全文备份完整。');
});
test('P02 转换文件保留原字段来源，不能从合并正文补值或替换字段值',()=>{
  const {run,got}=approved();
  const source=path.join(run,'original.json');
  for (const [i,key] of ['','corePoints','steps','useCase','promptText','rawMarkdown'].entries()){
    const x={...got};if(key)x[key]='';put(run,'original.json',[x]);
    const dest=path.join(run,'normalized'+i+'.json');
    pass(kb('convert','--kb',source,'--out',dest,'--total','1'));
    const rb=get(run,'normalized'+i+'.json');
    const observed=rb.cards[0].source_fields;
    assert.ok(observed);assert.equal(observed.corePoints,x.corePoints);
    const f=writeAfter(run,rb);
    if(!key) {
      pass(cmd(run,'verify'));pass(resume(run));
      rb.cards[0].source_fields.steps='替换后的文字';writeAfter(run,rb);
      fail(cmd(run,'verify'),/字段明细和合并行不一致/);
      delete rb.cards[0].source_fields;writeAfter(run,rb);
      fail(cmd(run,'verify'),/字段漏写/);
    } else {
      assert.ok(diff(C.verify(run)).includes(key),key);
      assert.ok(diff(C.resumeState(run,f)).includes(key),key);
    }
  }
});
test('P02 专用字段互换、丢字、多字和模板改写均失败，列表与加粗等排版可变',()=>{
  const {run,got}=approved();
  for(const field of ['corePoints','steps','useCase','promptText']){
    const modified={...got,[field]:got[field]+'（非排版改动）'};
    const errors=fieldProblems(got,modified);
    assert.equal(errors.length,1,field);assert.match(errors[0],new RegExp('^'+field+' 字段与本轮渲染值不同，首处差异在第 [0-9]+ 行第 [0-9]+ 列$'));
    rejectedBoth(run,modified,new RegExp(field+' 字段与本轮渲染值不同'));
  }
  const clean={...got,corePoints:got.corePoints.replace('- ','• '),steps:got.steps.replace('- ','1. '),
    useCase:'**'+got.useCase+'**',rawMarkdown:got.rawMarkdown.replace(/\*\*/g,'').replace(/^- /gm,'* ')};
  const f=writeAfter(run,[clean]);pass(cmd(run,'verify'));pass(resume(run));
  for(const x of [{...got,steps:got.corePoints,corePoints:got.steps},{...got,steps:got.steps.slice(0,-1)},
    {...got,useCase:got.useCase+'多出的限制'},{...got,promptText:'另一套提示词'},{...got,tags:['其他']},
    {...got,rawMarkdown:got.rawMarkdown.replace(got.corePoints,'')}]) {
    writeAfter(run,[x]);assert.ok(C.blocked(C.verify(run)));assert.ok(C.blocked(C.resumeState(run,f)));
  }
});

test('P03 全文只允许首行多一个完全相同的标题，其他增补不能冒充格式差异',()=>{
  const {run,c,got}=approved(), title=c.title;
  const f=writeAfter(run,[got]);
  for (const line of [title,'# '+title,'## '+title,'### '+title]) {
    const full=line+'\r\n\r\n'+got.rawMarkdown;
    assert.equal(withoutTitle(full,title),got.rawMarkdown.trim());
    writeAfter(run,[{...got,rawMarkdown:full}]);
    assert.equal(diff(C.verify(run)),'',line);assert.equal(C.resumeState(run,f).done.length,1,line);
  }
  for (const text of ['# '+title+'（补充）\n','# '+title+'X\n',title+'\n'+title+'\n','- '+title+'\n',
    '写入完成\n'+title+'\n','## '+title+'\n额外说明\n','## 适用场景\n'+got.useCase+'\n']) {
    writeAfter(run,[{...got,rawMarkdown:text+got.rawMarkdown}]);
    assert.match(diff(C.verify(run)),/rawMarkdown/);assert.ok(C.blocked(C.resumeState(run,f)));
  }
  for (const x of [{...got,rawMarkdown:got.rawMarkdown+'\n# '+title},
    {...got,steps:title+'\n'+got.steps},{...got,rawMarkdown:got.rawMarkdown.replace('## 核心知识点',title+'\n## 核心知识点')}]){
    writeAfter(run,[x]);assert.ok(C.blocked(C.verify(run)));assert.ok(C.blocked(C.resumeState(run,f)));
  }
});
test('P03 转换后的同名首行也能通过，不能借它删改全文内容',()=>{
  const {run,c,got}=approved();const src=path.join(run,'in.json'),dest=path.join(run,'readback-after.json');
  put(run,'in.json',[{...got,rawMarkdown:'# '+c.title+'\n'+got.rawMarkdown}]);
  pass(kb('convert','--kb',src,'--total','1','--out',dest));pass(cmd(run,'verify'));pass(resume(run));
  const changed={...got,rawMarkdown:'# '+c.title+'\n'+got.rawMarkdown.replace('0:40','0:41')};
  writeAfter(run,[changed]);fail(cmd(run,'verify'),/rawMarkdown/);fail(resume(run),/rawMarkdown/);
});
test('P04 缺少渲染清单、字段文件或全文文件均先停止，不自动补写',()=>{
  const {run,c}=one();collect(run);pass(say(run,questionFor(run),'写入吧'));writeAfter(run,[row(c)]);
  const dir=path.join(run,'rendered');assert.equal(fs.existsSync(dir),false);
  fail(cmd(run,'verify'),/manifest.*render/);fail(resume(run),/manifest.*render/);assert.equal(fs.existsSync(dir),false);
  pass(cmd(run,'render'));
  for (const file of [c.id+'.json',c.id+'.md','manifest.json']) {
    const original=path.join(dir,file),saved=original+'.saved';fs.renameSync(original,saved);
    try {
      fail(cmd(run,'verify'),/重新运行 render/);fail(resume(run),/重新运行 render/);
      assert.equal(fs.existsSync(original),false);
    } finally {fs.renameSync(saved,original);}
  }
  pass(cmd(run,'verify'));pass(resume(run));
});
test('P04 清单或渲染文件改动均不得放行，重做摘要也不能替代当前计划',()=>{
  const {run,c,got}=approved();const f=writeAfter(run,[got]);
  const mfile='rendered/manifest.json', name='rendered/'+c.id, m=get(run,mfile),fields=get(run,name+'.json');
  const cases=[
    ()=>put(run,mfile,{...m,plan:'过期'}),
    ()=>put(run,mfile,{...m,cards:[]}),
    ()=>put(run,mfile,{...m,cards:[...m.cards,...m.cards]}),
    ()=>put(run,name+'.md','另一张卡，不能自动修复'),
    ()=>put(run,name+'.json',{...fields,corePoints:''}),
    ()=>{const changed={...fields,steps:'其他步骤'};const tampered=structuredClone(m);tampered.cards[0].fields_digest=hash(changed);
      put(run,name+'.json',changed);put(run,mfile,tampered);writeAfter(run,[{...got,...changed}]);},
  ];
  for(const change of cases) {
    change();const saved=fs.readFileSync(path.join(run,mfile));
    assert.throws(()=>C.verify(run),/重新运行 render/);assert.throws(()=>C.resumeState(run,f),/重新运行 render/);
    assert.deepEqual(fs.readFileSync(path.join(run,mfile)),saved);
    writeAfter(run,[got]);pass(cmd(run,'render'));
  }
  pass(cmd(run,'verify'));pass(cmd(run,'sample'));completeAnswers(run);pass(cmd(run,'report'));
  put(run,name+'.json',{...fields,keywords:'意外变更'});
  fail(cmd(run,'commit'),/重新运行 render/);fail(cmd(run,'report'),/不能说已完成/);
});


test('P08 只写第一张后续跑，首张备份漏存或实质变更要停，不能判已写',()=>{
  const {run}=setup({targets:[1,2,3]});approve(run);
  const first=actual(run,card(1),101),f=writeAfter(run,[]);
  fail(resume(run),/尚未写首张/);
  writeAfter(run,[first]);const state=C.resumeState(run,f);
  assert.equal(diff(state),'');assert.deepEqual(state.done.map(i=>i.id),[ID(1)]);
  assert.deepEqual(state.todo.map(i=>i.id),[ID(2),ID(3)]);
  const log=pass(resume(run));assert.ok(log.includes('已核对：'));assert.ok(log.includes(ID(1)));
  for(const rawMarkdown of [undefined,'',first.rawMarkdown.replace('新手','熟手'),first.rawMarkdown+'意外多出一句话']) {
    writeAfter(run,[{...first,rawMarkdown}]);const r=C.resumeState(run,f);
    assert.ok(C.blocked(r));assert.equal(r.done.length,0);assert.match(diff(r),/rawMarkdown/);
    fail(resume(run),/停止补写/);
  }
  writeAfter(run,[first,actual(run,card(2),102),actual(run,card(3),103)]);
  pass(cmd(run,'verify'));pass(resume(run));
});

test('P01 目标空间名须完整对应，不能指向相似库或把参考库当成写入目标',()=>{
  const {run}=one();collect(run);
  const ask3=questionFor(run);
  for (const bad of ['我的库2','我的库 2','我的库内部','我的库里层','我的库 新版']) {
    fail(say(run,ask3.replace('我的库',bad),'写入吧'),/目标空间/);
  }
  fail(say(run,'「我的库 2」新增1张、扩写0张，合计写入1张吗？','写入吧'),/目标空间/);
  fail(say(run,'参考「我的库」的分类，向「另一空间」新增1张、扩写0张，合计写入1张吗？','写入吧'),/目标空间/);
  fail(say(run,'向我的库2新增1张、扩写0张，合计写入1张吗？','写入吧'),/目标空间/);
  fail(say(run,'同意按上面的保留和替换清单向「我的库」新增 1 张、扩写 0 张，合计写入 1 张吗？','就按这个来'),/asked/);
  pass(say(run,'上面是本次清单。\n'+ask3,'就按这个来'));
});
test('P01 整理阶段的话不能当作对写入问题的答复，整理阶段本身也没有可答复的问题',()=>{
  const {run}=one();
  fail(say(run,'盘点完毕，是否继续对账？','继续吧'),/asked/);
  collect(run);const q=questionFor(run);
  for(const s of ['继续对账','继续观看','对账没问题','开始制卡'])fail(say(run,q,s),/明确同意/);
  assert.ok(!fs.existsSync(path.join(run,'confirmation.json')));
  pass(say(run,q,'写入吧'));
});
test('P04 已展示的计划也须一致，原计划丢失或被改后禁止复用清单和自动修复',()=>{
  const {c,run}=one();collect(run);
  pass(cmd(run,'plan'));pass(say(run,get(run,'write-plan.json').question,'写入吧'));pass(kb('render','--run',run));
  writeAfter(run,[actual(run,c)]);pass(cmd(run,'verify'));pass(resume(run));
  const file=path.join(run,'write-plan.json'),p=get(run,'write-plan.json');
  put(run,'write-plan.json',{...p,update:p.new,new:[]});
  assert.throws(()=>C.verify(run),/write-plan\.json/);
  assert.throws(()=>C.resumeState(run,path.join(run,'readback-after.json')),/write-plan\.json/);
  fail(cmd(run,'verify'),/write-plan.json.*重新运行 render/);
  fail(resume(run),/write-plan.json.*重新运行 render/);
  fail(cmd(run,'render'),/write-plan.json/);
  assert.deepEqual(get(run,'write-plan.json').new,[]);
  fs.renameSync(file,file+'.test-copy');
  try {
    fail(cmd(run,'verify'),/write-plan.json.*重新运行 render/);
    fail(resume(run),/write-plan.json.*重新运行 render/);
    assert.equal(fs.existsSync(file),false);
  } finally {fs.renameSync(file+'.test-copy',file);}
  pass(cmd(run,'plan'));pass(cmd(run,'render'));pass(resume(run));
  put(run,'batches/001.json',{cards:[{...c,summary:'另一次修改'}]});
  fail(cmd(run,'verify'),/重新确认.*重新运行 render/);fail(resume(run),/重新确认.*重新运行 render/);
});
