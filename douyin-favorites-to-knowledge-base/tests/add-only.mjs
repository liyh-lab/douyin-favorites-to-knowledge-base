// 仅新增反例。三份数据独立手写，不用 render、renderFields 或待测比较器生成期望回读。
// 所有命令只接收 helpers 新建的虚构临时目录。这里不读任何实际用户数据。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setup,ID,url,work,kb,pass,fail,put,get,completeAnswers,SPACE} from './helpers.mjs';
import * as C from '../scripts/checks.mjs';
import {fieldProblems} from '../scripts/muse.mjs';

const old=n=>({
  id:1000+n,title:'旧文'+n,author:'旧作者'+n,category:'资料',sourceUrl:url(n),
  archivedDate:'2026-12-03',createdAt:'2026-12-03T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z',
  keywords:'甲乙 归档',tags:['卡片','资料'],
  corePoints:'- 整理文件',steps:'- [ ] 开始',useCase:'课堂',promptText:'找出书中例子',
  rawMarkdown:'## 核心知识点\n- 整理文件\n\n## 关键步骤或模板\n- [ ] 开始\n\n### 可复用提示词\n找出书中例子\n\n## 适用场景\n课堂\n'
});
import {proposed,read} from './fixtures.mjs';
const cli=(run,name,...opts)=>kb(name,'--run',run,...opts);
const vote=(run,q,quote='好的，继续')=>cli(run,'confirm','--asked',q,'--quote',quote);
const pathOf=(run,name='readback-after.json')=>path.join(run,name);
const resume=run=>cli(run,'resume','--readback',pathOf(run));
const verify=run=>cli(run,'verify');
const bothFail=(run,pattern)=>[fail(resume(run),pattern),fail(verify(run),pattern)];
const bothPass=run=>[pass(resume(run)),pass(verify(run))];
// 盘点和对账只作自动检查，不征求答复。
const checked=run=>{for(const step of ['inventory','targets','cards'])pass(cli(run,step));};
function plan(run) {
  const printed=pass(cli(run,'plan'));
  const p=get(run,'write-plan.json');
  assert.ok(p.question,'必须由 plan 生成问题');return {printed,p,q:p.question};
}
function init({ns=[1],before=[],cards=ns.map(n=>proposed(n)),noLink=[]}={}) {
  return setup({targets:ns,cards,before,noLink});
}
function ready(options) {
  const x=init(options),{run}=x;
  checked(run);
  const {q}=plan(run);pass(vote(run,q,'写入吧'));pass(cli(run,'render'));
  return {...x,q};
}
const after=(run,rows)=>put(run,'readback-after.json',rows);
const hasProof=run=>fs.existsSync(pathOf(run,'first-write.json'));
const finalize=run=>{pass(cli(run,'sample'));completeAnswers(run);return pass(cli(run,'report'));};
const fmt=(s)=>s.replaceAll('\n','\r\n');

test('A01 手写回读通过，旧卡差异为零，验收记录和底账可复查',()=>{
  const {run,root}=ready({before:[old(99)]});
  after(run,[read(1),old(99)]);
  const lines=bothPass(run),report=finalize(run);
  pass(cli(run,'commit'));
  assert.equal(get(root,'ledger.json').items[ID(1)].status,'in_kb');
  for(const line of [...lines,report]) assert.match(line,/旧卡 1 张逐列比对，变化 0 张/);
});
test('A02 六十张旧卡同时丢失专用列，完整备份不能替代，四道检查都须拦下',()=>{
  const before=Array.from({length:60},(_,i)=>old(i+20));
  const {run,root}=ready({before});
  const initial=fs.readFileSync(pathOf(root,'ledger.json'),'utf8');
  after(run,[...before,read(1)]);finalize(run);
  after(run,[...before.map(r=>({...r,corePoints:'',steps:'',useCase:'',promptText:''})),read(1)]);
  for(const result of [resume(run),verify(run),cli(run,'report')]) {
    const out=fail(result,/旧卡 60 张逐列比对，变化 60 张/);
    for (const r of before) assert.ok(out.includes(String(r.id)) && out.includes(r.sourceUrl.split('/').at(-1)));
    for (const key of ['corePoints','steps','useCase','promptText']) assert.ok(out.includes(key));
  }
  fail(cli(run,'commit'),/写后比对/);
  assert.equal(fs.readFileSync(pathOf(root,'ledger.json'),'utf8'),initial);
});
test('A03 每个旧列独立比较，空白、标记、标签、备份及编号都不能暗改',()=>{
  const {run}=ready({before:[old(22)]});
  for (const [key,v] of Object.entries({corePoints:'整理文件',steps:'- [x] 开始',useCase:'课 堂',promptText:'找出书中例子 ',rawMarkdown:'',title:'旧文22 ',author:'旧作者 22',keywords:'甲乙归档',tags:['卡片'],category:' 资料',sourceUrl:url(22)+'?s=1',id:822})) {
    after(run,[{...old(22),[key]:v},read(1)]);
    const errors=C.verify(run).issues.map(x=>x.msg).join('\n');
    assert.ok(errors.includes(key),key+' '+errors);
  }
});
test('A04 空链接与非抖音资料按内部编号逐列比对，顺序无关',()=>{
  const a={...old(30),sourceUrl:''},b={...old(31),sourceUrl:'https://x.com/example/status/100'};
  const {run}=ready({before:[a,b],noLink:['muse:1030','muse:1031\t'+b.sourceUrl]});
  after(run,[b,read(1),a]);bothPass(run);
  after(run,[{...b,promptText:''},read(1),{...a,steps:''}]);
  for(const msg of bothFail(run,/旧卡 2 张逐列比对，变化 2 张/)) {
    assert.match(msg,/1031.*promptText/);assert.match(msg,/1030.*steps/);
  }
});
test('A05 旧卡只宽容 CRLF、标签排序、忽略列与空文本等价，空数组不等于缺标签',()=>{
  const base={...old(26),keywords:null,useCase:'',tags:['资料','卡片']};
  const {run}=ready({before:[base]});
  const adapt={...base,keywords:'',tags:['卡片','资料'],rawMarkdown:fmt(base.rawMarkdown),updatedAt:'2026-12-11T01:01:01Z'};
  delete adapt.useCase;
  after(run,[adapt,read(1)]);bothPass(run);
  const changed={...adapt,keywords:' '};after(run,[changed,read(1)]);bothFail(run,/keywords/);
  const x=ready({before:[{...base,tags:[]}]});
  const empty={...adapt};delete empty.tags;
  after(x.run,[empty,read(1)]);bothFail(x.run,/旧卡.*tags/);
});
test('A06 旧卡原始导出和 convert 跨格式仍按原字段逐列检查',()=>{
  const {run}=ready({before:[old(25)]});
  const file=pathOf(run,'source.json');
  function converted(row) {
    put(run,'source.json',{total:2,cards:[row,read(1)]});
    const dest=pathOf(run);if(fs.existsSync(dest))fs.unlinkSync(dest);
    pass(kb('convert','--kb',file,'--total','2','--out',dest));
  }
  converted(old(25));bothPass(run);
  converted({...old(25),steps:''});bothFail(run,/steps/);
});
test('A07 新卡应为空的字段被意外填入须逐项拦截，不可借用风险标签',()=>{
  const {run}=ready();
  for(const [k,v] of Object.entries({keywords:'自动补词',tags:['额外'],promptText:'自动填入'})){
    after(run,[{...read(1),[k]:v}]);bothFail(run,new RegExp(k));
  }
  const good={...read(1),keywords:null};delete good.promptText;after(run,[good]);bothPass(run);
  after(run,[{...read(1),promptText:' '}]);bothFail(run,/promptText/);
  after(run,[{...read(1),tags:null}]);bothFail(run,/tags/);
});
test('A08 新卡风险变体仅允许警示符的变体选择符与标签重排',()=>{
  const a={...read(1),tags:['⚠️不要碰','测试']};
  assert.deepEqual(fieldProblems(a,{...a,tags:['测试','⚠不要碰']}),[]);
  for (const tags of [['不要碰','测试'],['⚠️不要碰 ','测试'],['⚠️不要碰','测试️'],['测试'],['⚠不要碰','测试','测试']])
    assert.ok(fieldProblems(a,{...a,tags}).some(x=>x.includes('tags')));
});
test('A09 原样核对围栏里的缩进、空行、标记和次序，外部排版仍兼容',()=>{
  const b=read(1);
  for(const fence of ['```','~~~~']) {
    const code=fence+'py\nif a:\n    out(1)\n\n    out(2)\n    - a\n'+fence;
    for (const k of ['corePoints','rawMarkdown','steps','useCase']) {
      const value='## 说明\n- **示例**\n'+code+'\n';
      const a={...b,[k]:value};
      assert.deepEqual(fieldProblems(a,{...a,[k]:fmt(value.replace('- **示例**','1. 示例'))}),[]);
      for(const bad of [value.replace('    out(1)','out(1)'),value.replace('\n\n','\n'),value.replace('    - a','    a'),value.replace('out(1)','out(2)'),value.replace('py','text'),value.replace('out(1)','out(3)').replace('out(2)','out(1)').replace('out(3)','out(2)')])
        assert.ok(fieldProblems(a,{...a,[k]:bad}).some(x=>x.includes(k)),k+' '+bad);
    }
  }
});
test('A10 勾选状态不是列表排版，不得被普通列表或相反状态遮盖',()=>{
  for(const key of ['steps','corePoints','rawMarkdown']){
    const a={...read(1),[key]:'- [ ] 归档'};
    for (const change of ['- [x] 归档','- [X] 归档','- 归档'])
      assert.ok(fieldProblems(a,{...a,[key]:change}).some(x=>x.includes(key)));
    assert.deepEqual(fieldProblems(a,{...a,[key]:'1. [ ] 归档'}),[]);
  }
});
test('A11 无围栏提示词在专用字段和全文中各自保留原始缩进及空行',()=>{
  const prompt='if a:\n    print(1)\n\n    print(2)';
  const {run}=ready({cards:[proposed(1,{promptText:prompt})]});
  const r={...read(1),promptText:'if a:\n    print(1)\n\n    print(2)'};
  r.rawMarkdown=r.rawMarkdown.replace('## 适用场景','### 可复用提示词\nif a:\n    print(1)\n\n    print(2)\n\n## 适用场景');
  after(run,[{...r,promptText:fmt(r.promptText),rawMarkdown:fmt(r.rawMarkdown)}]);bothPass(run);
  for(const key of ['promptText','rawMarkdown']) {
    for(const change of [r[key].replace('    print(1)','print(1)'),r[key].replace('\n\n    print','\n    print')]) {
      after(run,[{...r,[key]:change}]);bothFail(run,new RegExp(key));
    }
  }
});

test('B01 入库确认前必须保存计划，缺失时不得推算补充',()=>{
  const {run}=init();checked(run);
  const {q}=plan(run);
  fs.unlinkSync(pathOf(run,'write-plan.json'));
  fail(vote(run,q,'确认写入'),/write-plan\.json/);
  assert.ok(!fs.existsSync(pathOf(run,'confirmation.json')));
  assert.ok(!fs.existsSync(pathOf(run,'write-plan.json')));
});
test('B02 计划编号独立复算，末行逐字匹配，前文和用户答复原样留存',()=>{
  const {run}=init();checked(run);const {printed,p,q}=plan(run);
  const {question,...base}=p;
  const code=createHash('sha256').update(JSON.stringify(base)).digest('hex').slice(0,16);
  assert.equal(question,'清单 '+code+'：同意向已有空间「我的库」（空间编号 '+SPACE+'）新增 1 张、扩写 0 张，合计写入 1 张吗？');
  assert.ok(printed.includes(q));
  const shown='第一行是模拟说明。\r\n\r\n'+q+'\r\n',reply='  可以，继续  ';
  pass(vote(run,shown,reply));
  const record=get(run,'confirmation.json');
  assert.equal(record.quote,reply);assert.equal(record.asked,shown);
  pass(cli(run,'gate'));
});
test('B03 空间歧义、旧清单编号、分项与总量改动、尾注均不放行',()=>{
  const {run}=init();checked(run);const {q}=plan(run);
  for (const wrong of [q.replace('我的库」','我的库」以外的空间'),q.replace('向已有空间「我的库」','向其他空间（备注「我的库」）'),q.replace(SPACE,'unit-lib-02'),q.replace('已有空间','新建空间'),
    q.replace(/^清单 [a-f0-9]+：/,''),q.replace(/^清单 ([a-f0-9])/,(_,c)=>'清单 '+(c==='0'?'1':'0')),
    q.replace('新增 1','新增 0').replace('扩写 0','扩写 1'),q.replace('扩写 0','扩写 2'),
    q.replace('写入 1','写入 11'),q+'\n随后写到其他空间',q+' ', ' '+q])
    fail(vote(run,wrong,'确认写入'),/asked|末行/);
  const b=get(run,'batches/001.json');b.cards[0].summary='新的虚构摘要';put(run,'batches/001.json',b);
  const fresh=plan(run);assert.notEqual(fresh.q,q);
  fail(vote(run,q,'确认写入'),/asked/);pass(vote(run,fresh.q,'确认写入'));
});
test('B04 删改清单后 gate、渲染、续跑、比对、报告和提交全部停止',()=>{
  const {run}=ready();after(run,[read(1)]);finalize(run);
  const orig=get(run,'write-plan.json');
  for (const broken of [null,{...orig,before_total:999},'{']) {
    if(broken===null)fs.unlinkSync(pathOf(run,'write-plan.json'));else put(run,'write-plan.json',broken);
    for(const r of [cli(run,'gate'),cli(run,'render'),resume(run),verify(run),cli(run,'report'),cli(run,'commit')])
      fail(r,/write-plan\.json/);
    if(broken===null)assert.ok(!fs.existsSync(pathOf(run,'write-plan.json')));
  }
  put(run,'write-plan.json',orig);
  bothPass(run);
});
test('B05 自然答复对应正确数量，原句不改写，整轮只有一条确认记录',()=>{
  const {run}=init();checked(run);
  assert.ok(!fs.existsSync(pathOf(run,'confirmation.json')),'整理阶段不产生确认记录');
  const {q}=plan(run);
  for(const s of ['确认清单，写入这1张卡并验收','确认写入，收藏夹别动','写入这一张卡并验收','可以，先写第一张','同意','  同意。 ']) {
    pass(vote(run,q,s));pass(cli(run,'gate'));
    const note=get(run,'confirmation.json');assert.equal(note.quote,s);assert.equal(note.asked,q);assert.equal(note.accepted,null);
  }
  assert.ok(!fs.existsSync(pathOf(run,'confirmations.json')));
});
test('B06 数量按实际写入计算，第一张授权不能放行五张，其他阶段的答复也不能冒充',()=>{
  const {run}=init({ns:[1,2,3,4,5]});checked(run);
  const {q}=plan(run);
  for (const s of ['写入这1张','确认清单，写入这1张卡并验收','可以，先写第一张','除了第二张都可以','写入前再给我看一遍','写入这五张，再想想','写入这2张卡','确认写入，收藏夹也改','先只写一张','好，再等一等','确认对账，继续观看提取这5条','对账没问题','开始制卡'])
    fail(vote(run,q,s),/重新询问|重新问/);
  assert.ok(!fs.existsSync(pathOf(run,'confirmation.json')));
  pass(vote(run,q,'确认清单，写入这五张卡并验收'));
  const saved=get(run,'confirmation.json');saved.quote='可以，先写第一张';
  saved.seal=C.confirmationSeal(saved);put(run,'confirmation.json',saved);
  fail(cli(run,'gate'),/未获明确同意或数量不一致/);
  saved.quote='同意';put(run,'confirmation.json',saved);
  fail(cli(run,'gate'),/入库确认的问题或回复已变化/);
});
test('B07 差异、例外、空间授权逐段识别，否定与未知附言不可忽略',()=>{
  for(const kind of ['difference','exception','existing_space','new_space']) {
    const good={difference:'接受差异',exception:'接受这条无链接失效项，保留记录',existing_space:'并进我的库',new_space:'同意新建这个私有空间'}[kind];
    assert.ok(C.replyPresent(good,kind),good);
    for (const negative of ['无法接受这个差异','没法接受这条无链接失效项','不会接受','没有同意','并没有接受差异','不太能接受旧卡缺项','难以接受这个差异','没有同意并入我的库','我没说要并入','没有同意新建这个私有空间',good+'，先看看情况',good+'，再等等看','朋友说'+good,'只是讨论'+good,'没法'+good,'不一定'+good])
      assert.equal(C.replyPresent(negative,kind),false,kind+' '+negative);
  }
  assert.ok(C.replyPresent('两张都保留','difference'));
  assert.equal(C.replyPresent('接受差异，按当前可见19条继续对账','difference',null,19),false);
});
test('B08 差异写在同一个问题里，含糊、否定和只答一半的原话不能越过确认，篡改后也不能沿用',()=>{
  const {run}=init();
  const inv=get(run,'inventory.json');inv.all_list.labeled_total=2;put(run,'inventory.json',inv);
  checked(run);const {q}=plan(run);
  assert.match(q,/同意接受上列 1 项差异（D1），并向已有空间/);
  for(const s of ['无法接受这个差异','没有同意','不会接受','接受差异，按当前可见19条继续对账','接受差异，我想想','接受D1','接受差异'])
    fail(vote(run,q,s),/请重新询问，不得改写原话/);
  const reply='  接受D1，确认写入  ';pass(vote(run,q,reply));pass(cli(run,'gate'));
  const record=get(run,'confirmation.json');assert.equal(record.accepted.quote,reply);
  assert.deepEqual(record.accepted.entries.map(d=>[d.id,d.kind,d.quantity]),[['D1','count',1]]);
  record.accepted.quote='没有同意';record.seal=C.confirmationSeal(record);put(run,'confirmation.json',record);
  fail(cli(run,'gate'),/未解决或未明确接受/);
});
test('B09 空间授权必须与目标和模式相符，拒绝、讨论或别的库都不行',()=>{
  const {run}=init();checked(run);const p=get(run,'params.json');
  for(const [mode,ok,bad] of [['existing_space','并进我的库',['我没说要并入','没有同意并入我的库','并进别的库','并入我的库，容我想想','并入我的库以外的空间']],['new_space','同意新建这个私有空间',['没说要新建我的库','并进我的库','创建别的库','同意新建这个私有空间，容我想想']]]) {
    p.target.mode=mode;
    for (const s of [...bad,ok]) {
      p.authorizations[mode]=s;put(run,'params.json',p);
      if(s===ok)pass(cli(run,'plan'));else fail(cli(run,'plan'),/用户还没有明确同意/);
    }
  }
});
test('B10 旧卡缺项登记中的否定原话要重审，不能从底账继承',()=>{
  const a=old(9);delete a.tags;
  const {run,root}=init({before:[a]});
  const ledger=get(root,'ledger.json'),g=C.legacyGaps(C.readbackSummary(pathOf(run,'readback-before.json')))[0];
  for(const quote of ['没有同意这两张旧卡缺项','无法接受旧卡缺项','接受旧卡缺项，容我想想','接受已核实的旧卡缺项']) {
    ledger.legacy_exceptions=[{...g,quote,evidence:'对照旧导出，该卡没有标签列'}];put(root,'ledger.json',ledger);
    assert.equal(C.blocked(C.buildPlan(run)),quote!=='接受已核实的旧卡缺项',quote);
  }
});

const multi=()=>ready({ns:[1,2,3],before:[old(40)]});
const rows=(...ns)=>[old(40),...ns.map(read)];
const start=run=>{after(run,rows(1));return pass(resume(run));};
test('D01 零张已写为非零退出，不生成首张记录，发现冲突也不能留证',()=>{
  const {run}=multi();after(run,rows());fail(resume(run),/尚未写首张/);assert.ok(!hasProof(run));
  for(const bad of [{...read(1),rawMarkdown:''},{...read(1),rawMarkdown:'被替换'}, {...read(1),steps:''},{...read(1),id:''}]){
    after(run,[old(40),bad]);fail(resume(run),/rawMarkdown|steps|内部编号/);assert.ok(!hasProof(run));
  }
  after(run,[{...old(40),useCase:''},read(1)]);fail(resume(run),/useCase/);assert.ok(!hasProof(run));
});
test('D02 首张留证后允许余下两张，文件重用、重复续跑、验收提交可复查',()=>{
  const {run,root}=multi();
  const msg=start(run);assert.match(msg,/首张.*已记录/);
  const saved=get(run,'first-write.json'),raw=fs.readFileSync(pathOf(run));
  const digest=x=>createHash('sha256').update(x).digest('hex');
  assert.equal(saved.work_id,ID(1));assert.equal(saved.internal_id,'2001');
  assert.equal(saved.export_sha256,digest(raw));assert.ok(Number.isFinite(Date.parse(saved.at)));
  assert.equal(saved.plan_hash,digest(JSON.stringify(get(run,'write-plan.json'))).slice(0,16));
  assert.deepEqual(fs.readFileSync(pathOf(run,'first-readback.json')),raw);
  pass(resume(run));after(run,rows(1,3));pass(resume(run));assert.deepEqual(get(run,'first-write.json'),saved);
  after(run,rows(1,2,3));bothPass(run);
  const log=finalize(run);assert.match(log,/首张/);assert.ok(log.includes(saved.export_sha256));
  pass(cli(run,'commit'));pass(cli(run,'commit'));assert.equal(get(root,'ledger.json').items[ID(3)].status,'in_kb');
});
test('D03 一次回读多张不能倒签，验收、抽题、提交均不放行',()=>{
  const {run}=multi();
  after(run,rows(1,2,3));bothFail(run,/首张/);
  fail(cli(run,'sample'),/写后比对|逐条比对/);
  fail(cli(run,'report'),/首张/);fail(cli(run,'commit'),/写后比对|首张/);
  assert.ok(!hasProof(run));assert.equal(get(run,'acceptance.json').passed,false);
});
test('D04 计划仅一张可直接核对，先前证据不能代替实际回读',()=>{
  const {run}=ready();after(run,[read(1)]);pass(verify(run));pass(resume(run));
  after(run,[{...read(1),rawMarkdown:''}]);bothFail(run,/rawMarkdown/);
  after(run,[read(1)]);finalize(run);pass(cli(run,'commit'));
  after(run,[{...read(1),rawMarkdown:''}]);fail(verify(run),/rawMarkdown/);fail(resume(run),/已提交/);
});
test('D05 首张记录不是旧计划的通行证，所有要素和原始快照必须可复核',()=>{
  const {run}=multi();start(run);assert.ok(hasProof(run));
  const record=get(run,'first-write.json'),copy=fs.readFileSync(pathOf(run,'first-readback.json'));
  after(run,rows(1,2,3));bothPass(run);
  for (const [key,bad] of Object.entries({plan_hash:'1'.repeat(16),work_id:ID(2),internal_id:'2002',export_sha256:'0'.repeat(64),at:'invalid',approval_hash:'0'.repeat(16),seal:'0'.repeat(16)})){
    const r={...record,[key]:bad};
    put(run,'first-write.json',r);bothFail(run,/首张/);
  }
  put(run,'first-write.json',record);
  put(run,'first-readback.json',rows(1,2));bothFail(run,/首张/);
  fs.unlinkSync(pathOf(run,'first-readback.json'));bothFail(run,/首张/);
  fs.writeFileSync(pathOf(run,'first-readback.json'),copy);bothPass(run);
  put(run,'first-write.json','{');bothFail(run,/首张/);
});
test('D06 首张之后旧卡变动、首张被撤回、换号或丢列，都不能继续',()=>{
  const {run}=multi();start(run);
  for(const [data,re] of [[[ {...old(40),promptText:''},read(1),read(2),read(3)],/promptText/],[rows(2,3),/首张/],[[old(40),{...read(1),id:900},read(2),read(3)],/首张/],[[old(40),{...read(1),rawMarkdown:''}],/rawMarkdown/]]) {
    after(run,data);bothFail(run,re);
  }
});
test('D07 通过报告后丢失首张证据，commit 必须重新检查并保持底账',()=>{
  const {root,run}=multi();start(run);after(run,rows(1,2,3));finalize(run);
  assert.ok(hasProof(run));
  const ledger=get(root,'ledger.json');
  fs.unlinkSync(pathOf(run,'first-write.json'));fail(cli(run,'commit'),/首张|写后比对/);
  assert.deepEqual(get(root,'ledger.json'),ledger);
  fail(cli(run,'report'),/首张/);
});
test('D08 正式包混入一张扩写即在对账拦下，制卡、计划和确认都不得通过',()=>{
  const {run}=init({ns:[1,2],before:[old(1)]});pass(cli(run,'inventory'));
  const a={...work(1),action:'update'};
  put(run,'targets.json',{items:[a,work(2)]});
  fail(cli(run,'targets'),/扩写.*锁/);
  fail(cli(run,'cards'),/扩写.*锁/);
  fail(vote(run,'是否写入？','同意'),/扩写.*锁/);
  assert.ok(C.checkCards(run).issues.some(i=>i.hard && /扩写.*锁/.test(i.msg)));
  assert.ok(C.buildPlan(run).issues.some(i=>i.hard && /扩写.*锁/.test(i.msg)));
  fail(cli(run,'plan'),/扩写.*锁/);
});
test('D09 单独指定扩写、对账后改成扩写或向批次偷塞 update 均停',()=>{
  const {run}=init({before:[old(1)]});pass(cli(run,'inventory'));
  put(run,'targets.json',{items:[{...work(1),action:'update'}]});fail(cli(run,'targets'),/扩写.*锁/);
  const x=init();checked(x.run);
  put(x.run,'batches/001.json',{cards:[{...proposed(1),action:'update'}]});
  fail(cli(x.run,'plan'),/扩写.*锁/);
  const y=ready();put(y.run,'targets.json',{items:[{...work(1),action:'update'}]});
  fail(cli(y.run,'render'),/清单又变了/);fail(cli(y.run,'plan'),/扩写.*锁/);
});

test('D10 只有一张计划且尚无卡也须非零退出',()=>{
  const {run}=ready();after(run,[]);fail(resume(run),/尚未写首张/);
});
test('D11 即使重算记录摘要也拒绝旧计划、旧同意、改快照、假卡号与事后多写',()=>{
  const {run}=multi();start(run);
  const {seal,...saved}=get(run,'first-write.json');
  const digest=x=>createHash('sha256').update(x).digest('hex');
  const save=(r)=>put(run,'first-write.json',{...r,seal:digest(JSON.stringify(r)).slice(0,16)});
  const snap=pathOf(run,'first-readback.json'),raw=fs.readFileSync(snap);
  after(run,rows(1,2,3));
  for(const [field,value] of Object.entries({plan_hash:'b'.repeat(16),approval_hash:'c'.repeat(16),work_id:ID(2),internal_id:'2002',at:'invalid'})) {
    const reason={plan_hash:/不是当前计划/,approval_hash:/不是本次入库确认/,work_id:/快照未证明/,internal_id:/快照未证明/,at:/记录时间无效/};
    save({...saved,[field]:value});bothFail(run,reason[field]);
  }
  save(saved);fs.writeFileSync(snap,Buffer.concat([raw,Buffer.from('\n')]));
  bothFail(run,/原始导出快照缺失或被改动/);
  for (const bad of [rows(1,2),rows(2),[{...old(40),steps:''},read(1)],[old(40),{...read(1),rawMarkdown:''}]]){
    const bytes=Buffer.from(JSON.stringify(bad));
    fs.writeFileSync(snap,bytes);save({...saved,export_sha256:digest(bytes)});bothFail(run,/快照未证明/);
  }
  fs.writeFileSync(snap,raw);save(saved);bothPass(run);
});
test('D12 提交不能只检验报告和记录摘要，还要重查独立首张导出',()=>{
  const {run,root}=multi();start(run);after(run,rows(1,2,3));finalize(run);
  const ledger=get(root,'ledger.json');
  put(run,'first-readback.json',rows(1,2,3));fail(cli(run,'commit'),/写后比对|首张/);
  assert.deepEqual(get(root,'ledger.json'),ledger);
});
test('D13 两次同内容计划的确认互不通用，不能跨轮复制证据',()=>{
  const x=multi(),y=multi();start(x.run);after(y.run,rows(1,2,3));
  for(const name of ['first-write.json','first-readback.json'])
    fs.copyFileSync(pathOf(x.run,name),pathOf(y.run,name));
  bothFail(y.run,/首张.*确认/);
});
test('A12 原始回读对照已转换的写前导出，仍能查出真实列损坏与风险标记丢失',()=>{
  const oldRow={...old(20),tags:['⚠️不要碰','资料']};
  const {run}=init({before:[oldRow]});
  put(run,'orig.json',[oldRow]);fs.unlinkSync(pathOf(run,'readback-before.json'));
  pass(kb('convert','--kb',pathOf(run,'orig.json'),'--out',pathOf(run,'readback-before.json'),'--total','1'));
  checked(run);pass(vote(run,plan(run).q));pass(cli(run,'render'));
  after(run,[{...oldRow,updatedAt:'2026-12-09T01:01:01Z'},read(1)]);bothPass(run);
  for(const [k,v] of Object.entries({corePoints:'',tags:['资料'],rawMarkdown:oldRow.rawMarkdown.replace('- [ ]','- [x]')})){
    after(run,[{...oldRow,[k]:v},read(1)]);bothFail(run,new RegExp(k));
  }
});

test('A13 真实回读位置分别核对风险标签、危险原因和意外填入的列值',()=>{
  const c=proposed(1,{risk:{avoid:true,reason:'有额外收费'}}),{run}=ready({cards:[c]});
  const r={...read(1),tags:['⚠不要碰'],rawMarkdown:read(1).rawMarkdown.replace('## 风险标注\n无','## 风险标注\n⚠️不要碰：有额外收费')};
  after(run,[r]);bothPass(run);
  after(run,[{...r,tags:[]}]);bothFail(run,/tags/);
  after(run,[{...r,rawMarkdown:r.rawMarkdown.replace('有额外收费','')}]);bothFail(run,/风险标注/);
  for(const [key,val] of [['tags',['⚠不要碰','甲卡多余']],['keywords','甲卡多余'],['promptText','甲卡多余']]){
    after(run,[{...r,[key]:val}]);bothFail(run,new RegExp(key+'.*甲卡多余'));
  }
});
test('A14 列表中的 YAML 围栏、孤立围栏以及提示词首尾空白都受保护',()=>{
  const b=read(1);
  for(const lead of ['- ','1. ','• ','']) {
    for(const end of ['\n```','']){
      const a={...b,steps:lead+'```yaml\nroot:\n  title: demo'+end};
      assert.deepEqual(fieldProblems(a,{...a,steps:fmt(a.steps)}),[]);
      assert.ok(fieldProblems(a,{...a,steps:a.steps.replace('  title','title')}).some(x=>x.includes('steps')));
    }
  }
  const a={...b,promptText:'  保留空白 \n'};
  assert.ok(fieldProblems(a,{...a,promptText:'保留空白'}).some(x=>x.includes('promptText')));
});
test('B11 多张额外命中须逐张有核实依据，齐全后写进报告，不再追加询问',()=>{
  const {run}=ready({before:[old(21),old(22)]});
  after(run,[old(21),old(22),read(1)]);pass(cli(run,'sample'));
  const {search}=completeAnswers(run),q=search.keywords[0];
  assert.deepEqual(q.ids,[ID(1)]);
  q.ids.push(ID(21),ID(22));q.reported_total=3;
  q.extra_reviews=[21,22].map(n=>({id:ID(n),evidence:'核实第 '+n+' 张为演示关联词命中，已核对编号'}));
  put(run,'search-results.json',search);
  const text=pass(cli(run,'search'));
  assert.match(text,/额外命中 2 张，已逐张核实/);assert.ok(text.includes('核实第 21 张')&&text.includes('核实第 22 张'));
  fail(cli(run,'search','--accept','接受这两张额外命中'),/只在入库前确认一次/);
  assert.ok(!fs.existsSync(pathOf(run,'search-acceptance.json')));
  const missing=structuredClone(search);missing.keywords[0].extra_reviews.pop();
  put(run,'search-results.json',missing);fail(cli(run,'search'),/逐张记录一次实际核实依据/);
});
test('B12 失效项和旧卡缺项的同意不能彼此冒用，缺项数量要相符',()=>{
  const p={pendingLegacy:[{},{}]},i={unavailableRows:[{}],inv:{},unique:3};
  assert.equal(C.acceptedReply(p,'接受无链接失效项'),false);
  assert.equal(C.acceptedReply(p,'接受这1张旧卡缺项'),false);
  assert.equal(C.acceptedReply(i,'接受已核实的旧卡缺项'),false);
  assert.ok(C.acceptedReply(i,'接受这条无链接失效项，保留记录'));
  assert.ok(C.acceptedReply(p,'接受这两张旧卡缺项'));
});
