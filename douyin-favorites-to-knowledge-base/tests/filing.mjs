// 不访问抖音或 Muse。模拟回复只在 helpers 创建的临时工作区内使用。
// 视频、图文、文章使用手写的真实形状字段，回读不调用渲染器。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {simulateProof,kb,ID,url,work,list,put,get,pass,fail,setup,approve,collect,confirm,completeAnswers} from './helpers.mjs';
import {proposed,read,input,incoming} from './fixtures.mjs';
import {prepareFiling} from '../scripts/filing.mjs';
import {state} from '../scripts/state.mjs';
import {buildPlan,confirmationSeal,checkInventory} from '../scripts/checks.mjs';

const cmd=(run,name,...a)=>kb(name,'--run',run,...a);
const file=(run,name)=>path.join(run,name);
const has=(run,name)=>fs.existsSync(file(run,name));
const change=(run,name,fn)=>{const x=get(run,name);fn(x);put(run,name,x);};
const inv='inventory.json',batch='batches/001.json',cfg='filing.json',params='params.json',plan='write-plan.json';
const p1='folder-approval.json', request='folder-request.json';
const record=(n,when)=>'filing-evidence/'+ID(n)+'.'+when+'.json';
const kind=n=>n===8?'article':n===7?'note':'video';
const note=()=>{
  const x=proposed(7,{url:url(7,'note'),kind:'note',pages:2,watch:{gaps:[],end_seen:{at:'第2页',seen:'末页展示三张编号照片'},level:'full',opened_url:url(7,'note'),pages_read:[1,2],text_source:'图文原页'}});
  delete x.duration;
  x.key_points[0].at='第1页';x.steps[0].at=x.claims[0].at='第2页';return x;
};
const partial=()=>{
  const x=proposed(4);x.watch.level='partial';x.watch.gaps=['部分画面没有核对'];x.watch.end_seen=null;x.watch.note='只核对了可见的字幕和部分画面';return x;
};
const full=n=>n===8?input():n===7?note():n===4?partial():proposed(n);
const approvedData=n=>{
  const x=n===8?incoming():read(n);
  if(n===1)x.rawMarkdown=x.rawMarkdown.replace('未入夹','样片、资料');
  if(n===4)x.rawMarkdown=x.rawMarkdown.replace('完整看完','未看完。只核对了可见的字幕和部分画面');
  if(n===7){
    x.sourceUrl=url(7,'note');
    x.rawMarkdown=x.rawMarkdown.replace(url(7),x.sourceUrl).replace('时长：0:15','篇幅：2 页')
      .replace('所据材料：字幕','所据材料：图文原页，已读页 1、2');
    for(const k of ['rawMarkdown','corePoints','steps'])x[k]=x[k].replace('0:04','第1页').replace('0:07','第2页').replace('0:10','第2页');
  }
  return x;
};

const foldersOf=()=>[{folder_id:'a',name:'样片'},{folder_id:'b',name:'资料'},{folder_id:'t',name:'动手'}];
const panel=(ids,folders=foldersOf())=>({complete:true,control:'checkboxes',folders:folders.map(x=>({...x,checked:ids.includes(x.folder_id)}))});
const live=(n,after=false)=>({
  id:ID(n),opened_url:url(n,kind(n)),target_id:'t',target_name:'动手',
  panel:panel([...(n===1?['a','b']:[]),...(after?['t']:[])]),
  operation:after?'added':'add_only',same_account:true,logged_in:true,captcha:false,
  retains_originals:true,evidence:after?'重新打开多选框，原勾选仍在，动手已选':'可保留原勾选再添加，动手未勾选'
});
const row=n=>({id:ID(n),target_id:'t',before_ids:n===1?['a','b']:[],mapping_reason:'工具类内容放入动手夹'});
function make(ns=[1]){
  const cards=ns.map(full);
  const x=setup({targets:ns,cards}), {run}=x;
  const items=cards.map(({id,url,title,author})=>({id,url,title,author}));
  const folders=[{folder_id:'a',name:'样片'},{folder_id:'b',name:'资料'},{folder_id:'t',name:'动手'}];
  change(run,inv,a=>{
    a.all_list.items=items;
    a.folders=folders.map(d=>({...d,...list(d.folder_id!=='t' && ns.includes(1)?[1]:[])}));
  });
  put(run,'targets.json',{items});
  change(run,params,p=>{p.filing={mode:'both'};p.target.platform='Muse';});
  put(run,cfg,{operation:'add_only',evidence:'多选面板可保留原勾选并另行添加',folders,items:ns.filter(n=>n!==4).map(row)});
  return x;
}

function writeAndCommit(run,reads){
  pass(cmd(run,'render'));
  if(!reads)reads=get(run,batch).cards.map(c=>approvedData([1,2,3,4,7,8].find(n=>ID(n)===c.id)));
  put(run,rb,reads.slice(0,1));pass(resume(run));
  put(run,rb,reads);const v=pass(cmd(run,'verify'));pass(cmd(run,'sample'));completeAnswers(run);
  const report=pass(cmd(run,'report'));pass(cmd(run,'commit'));
  return {v,report};
}
const first3=(run,reads)=>{collect(run);pass(confirm(run));return writeAndCommit(run,reads);};
const authorize=(run,asked,quote='同意按清单添加到已有收藏夹')=>cmd(run,'folder-confirm','--asked',asked,'--quote',quote);
const ask=run=>{const out=pass(cmd(run,'folder-plan'));const question=get(run,request).question;assert.ok(out.includes(question));return question;};
const consent=run=>{first3(run);pass(authorize(run,ask(run)));};
const next=(run,n,over={})=>{put(run,'current.json',{...live(n),...over});return cmd(run,'folder-next','--current',file(run,'current.json'));};
const recordAfter=(run,n,over={})=>{put(run,'after.json',{...live(n,true),...over});return cmd(run,'folder-record','--after',file(run,'after.json'));};
const done=(run,n)=>{pass(next(run,n));pass(recordAfter(run,n));};
const rb='readback-after.json';
const resume=run=>cmd(run,'resume','--readback',file(run,rb));

const evaluate=run=>{
  const b=buildPlan(run),issues=[...b.issues];
  const filing=prepareFiling(run,get(run,params),checkInventory(run),b,issues);
  return {filing,issues};
};
const blocked=(run,re)=>assert.match(evaluate(run).issues.filter(i=>i.hard).map(i=>i.msg).join('\n'),re);
const reconcile=(run,n,added,over={})=>{
  put(run,'inspect.json',{...live(n,added),operation:'inspect',...over});
  return cmd(run,'folder-reconcile','--current',file(run,'inspect.json'));
};
const unlock=run=>{
  const q=get(run,'stop-question.json').question;
  put(run,'unlock.json',{logged_in:true,same_account:true,captcha:false,evidence:'本人账号已复核，已核实原夹和链接，原异常已解除'});
  return cmd(run,'unstop','--asked',q,'--quote','同意恢复','--evidence',file(run,'unlock.json'));
};
test('F01 两端逐条归类，视频、图文、文章额外授权，未完整的只按 Muse 主分类核对',()=>{
  const {root,run}=make([1,7,8,4]);
  const {v,report}=first3(run);
  assert.deepEqual(get(run,plan).filing,{mode:'both'});assert.ok(!has(run,request));
  const printed=pass(cmd(run,'folder-plan'));
  for (const label of ['样片','资料','动手','工具','未完整','工具类内容放入动手夹','文章','视频','图文']) assert.ok(printed.includes(label),label);
  const rows=get(run,request).rows;
  assert.deepEqual(rows.map(x=>x.status),['add','add','add','incomplete']);
  assert.deepEqual(rows[0].before_ids,['a','b']);
  assert.deepEqual(rows.map(x=>x.category),['工具','工具','工具','工具']);
  const asked=ask(run);assert.match(asked,/3 条/);
  const quote='  同意把这3条加入已有收藏夹。  ';
  pass(authorize(run,asked,quote));
  assert.equal(get(run,p1).quote,quote);assert.equal(get(run,p1).asked,asked);
  for(const n of [1,7,8]){
    assert.match(pass(next(run,n)),new RegExp(ID(n)));assert.ok(has(run,record(n,'before')));
    pass(recordAfter(run,n));assert.ok(has(run,record(n,'after')));
  }
  const result=pass(cmd(run,'folder-check'));assert.match(result,/已核对添加 3 条/);
  fail(next(run,4),/无待添加|没有待添加/);
  for(const n of [1,7,8,4]){
    assert.equal(get(run,'rendered/'+ID(n)+'.json').category,'工具');
    for(const msg of [v,report])assert.match(msg,new RegExp('Muse 主分类.*'+ID(n)+'.*工具.*工具.*一致'));
  }
  assert.ok(result.includes(quote));assert.match(result,/未完整.*不操作/);
  assert.ok(!report.includes(quote));assert.deepEqual(get(run,'folder-receipt.json').added,[1,7,8].map(ID));
  pass(cmd(run,'commit'));assert.equal(Object.keys(get(root,'ledger.json').items).length,4);
});
test('F02 已在目标夹只记结果，未完整不授权，不得点第二次或拿标签充当主分类',()=>{
  const {run}=make([1,4]);
  change(run,cfg,f=>{f.items[0].target_id='a';});
  first3(run);
  assert.deepEqual(evaluate(run).filing.rows.map(x=>x.status),['already','incomplete']);
  assert.match(pass(cmd(run,'folder-check')),/已在目标夹 1 条/);
  assert.match(pass(cmd(run,'folder-plan')),/无需.*授权/);
  fail(authorize(run,'批准吗'),/无待添加|无需/);
  fail(next(run,1),/无待添加|没有待添加/);
  const pre=make([1,4]).run;change(pre,cfg,f=>{f.items[0].target_id='a';});approve(pre);
  const first=approvedData(1),more=approvedData(4);put(pre,rb,[first]);pass(resume(pre));
  for(const category of ['错误','',undefined]){
    put(pre,rb,[{...first,category,tags:['工具']},more]);fail(resume(pre),/主分类|category/);fail(cmd(pre,'verify'),/主分类|category/);
  }
  put(pre,rb,[first,more]);pass(cmd(pre,'verify'));
});
test('F03 未经逐项确认不能操作，旧参数、知识库同意、问句、错数量和否定均无效',()=>{
  const {run}=make();
  change(run,params,p=>{p.authorizations.organize_folders='同意按清单添加到已有收藏夹';});
  collect(run);
  for(const name of ['folder-plan','folder-confirm','folder-next','folder-record','folder-check'])fail(cmd(run,name),/确认/);
  pass(confirm(run));
  fail(cmd(run,'folder-plan'),/commit|提交/);assert.ok(!has(run,request));writeAndCommit(run);
  assert.equal(get(run,'first-write.json').run_id,get(run,'run.json').run_id);
  fail(authorize(run,'同意吗'),/folder-plan|问题/);
  const q=ask(run);
  fail(authorize(run,get(run,plan).question),/问题/);
  fail(authorize(run,'同意移动作品吗？\n'+q),/问题/);
  fail(authorize(run,q.replace('1 条','2 条')),/问题/);
  for(const s of ['好','同意','好的，继续','确认本阶段，继续','同意写入','请确认添加到已有收藏夹','我确认一下',
    '同意把这2条加入已有收藏夹','同意把这1条移入已有收藏夹','同意按清单添加到已有收藏夹？','不同意按清单添加到已有收藏夹',
    '同意按清单添加到已有收藏夹，先别动','同意按清单添加到已有收藏夹，删掉原夹','只同意添加第一条','算了'])
    fail(authorize(run,q,s),/原话|明确同意/);
  assert.ok(!has(run,p1));fail(next(run,1),/授权/);fail(cmd(run,'folder-check'),/授权/);
  pass(authorize(run,q,'同意按清单添加到已有收藏夹'));fail(authorize(run,q),/已有|重复|已存在/);
  fail(cmd(run,'folder-check'),/未完成|待添加/);pass(cmd(run,'verify'));pass(cmd(run,'commit'));
});
test('F04 名单必须逐条对齐，操作限现有夹，保留全部原归属和完整阅读证据',()=>{
  const {run}=make([1,4]),valid=get(run,cfg);
  const bad=(patch,re)=>{const x=structuredClone(valid);patch(x,x.items[0]);put(run,cfg,x);blocked(run,re);};
  bad(x=>x.operation='move',/只能|移动|add_only/);
  bad(x=>x.operation='create',/只能|add_only/);
  bad(x=>x.evidence='只能移动，原归属会消失',/移动|保留/);
  bad(x=>x.evidence='',/依据|证据/);
  bad(x=>x.items=[],/缺少|未列/);
  bad((x,i)=>x.items.push({...i}),/重复/);
  bad(x=>x.items.push(row(4)),/未完整|范围外/);
  bad(x=>x.items.push(row(9)),/范围外|清单外/);
  bad((x,i)=>i.target_id='待核',/编号|目标/);
  bad((x,i)=>i.target_id='new',/编号|目标/);
  bad((x,i)=>i.before_ids=['a'],/原归属|原夹/);
  bad((x,i)=>i.before_ids=['a','b','t'],/原归属|原夹/);
  bad((x,i)=>i.before_ids=['a','b','b'],/重复/);
  bad((x,i)=>i.mapping_reason='待核',/映射/);
  bad((x,i)=>i.completion_evidence='已看完',/完整|看完/);
  bad(x=>x.folders.push({...x.folders[0]}),/重复/);
  bad(x=>x.folders[2].name='另一个名字',/名称|夹名/);
  bad(x=>x.folders.push({folder_id:'new',name:'虚构出来的夹'}),/已有|盘点/);
  bad((x,i)=>{x.folders.push({folder_id:'new',name:'仅在面板出现的夹'});i.panel=panel(['a','b'],x.folders);i.target_id='new';},/全量盘点/);
  bad((x,i)=>i.action='move',/未识别|禁止|移动/);
  put(run,cfg,valid);change(run,batch,x=>x.cards[0].watch.opened_url='https://www.douyin.com/?modal_id='+ID(1));
  blocked(run,/类型|原链接|落地/);
  change(run,batch,x=>x.cards[0].watch.opened_url=url(1));change(run,inv,x=>x.folders[0].folder_id='待核');
  blocked(run,/编号|原归属/);
});

test('F05 操作前复核账号、原链接、夹名编号、原归属与可添加性，遇验证码或只能移动就停',()=>{
  const inputs=[{id:ID(8)},{id:ID(4)},{opened_url:url(2)},{opened_url:url(1,'note')},
    {opened_url:'https://www.douyin.com/?modal_id='+ID(1)},{opened_url:'https://v.douyin.com/abc/'},
    {target_id:'b'},{target_name:'样片'},{panel:panel(['a'])},{panel:panel(['a','b','t'])},
    {operation:'move'},{operation:'create'},{captcha:true},{same_account:false},{logged_in:false},
    {retains_originals:false},{evidence:'只能移动，无法保留原夹'},{panel:{...panel(['a','b']),control:'radio'}}];
  for(const patch of inputs){
    const {run}=make();consent(run);
    fail(next(run,1,patch),/停止|禁止/);assert.ok(!has(run,record(1,'before')));
    assert.ok(state(run).stopped,JSON.stringify(patch));fail(next(run,1),/停止/);
  }
  const {run}=make([1,7,8]);consent(run);
  for(const patch of [{same_account:1},{captcha:null},{evidence:''},{remove_ids:['a']},{panel:panel(['b'],[foldersOf()[1],foldersOf()[1]])}]){
    fail(next(run,1,patch),/格式|未识别|重复/);assert.equal(state(run).stopped,null);
  }
  const reordered=panel(['a','b']);reordered.folders.reverse();
  pass(next(run,1,{panel:reordered}));pass(recordAfter(run,1));
  for(const n of [7,8]){
    fail(next(run,n,{opened_url:url(n)}),/类型|链接/);
    pass(unlock(run));fail(next(run,n),/授权/);
    pass(authorize(run,ask(run)));done(run,n);
  }
  pass(cmd(run,'folder-check'));
});
test('F06 中断后仅补读回执，不能重试、跳过、越序、补造或重复执行',()=>{
  const {run}=make([1,8]);consent(run);
  fail(recordAfter(run,1),/没有|先|未/);fail(next(run,8),/顺序|作品|不一致/);
  pass(unlock(run));pass(authorize(run,ask(run)));
  pass(next(run,1));const a=get(run,record(1,'before'));
  for(const result of [next(run,1),next(run,8),cmd(run,'folder-check'),cmd(run,'folder-plan')])fail(result,/中断|待回读|未回读/);
  assert.deepEqual(get(run,record(1,'before')),a);
  pass(recordAfter(run,1));fail(recordAfter(run,1),/没有|已|未/);fail(next(run,1),/顺序|作品|不一致/);
  pass(unlock(run));pass(authorize(run,ask(run)));
  done(run,8);pass(cmd(run,'folder-check'));
  put(run,record(4,'before'),a);fail(cmd(run,'folder-check'),/清单外|多余/);
});
test('F07 回读必须恰为原夹加目标，缺失、移走、意外多夹和错链后禁止继续',()=>{
  const changes=[{panel:panel(['t'])},{panel:panel(['a','b'])},
    {panel:panel(['a','b','t','z'],[...foldersOf(),{folder_id:'z',name:'意外夹'}])},
    {operation:'moved'},{id:ID(7)},{target_id:'b'},{target_name:'其他'},{opened_url:url(1,'note')},{captcha:true},
    {same_account:false},{logged_in:false},{retains_originals:false}];
  for(const patch of changes){
    const {run}=make([1,7]);consent(run);pass(next(run,1));
    fail(recordAfter(run,1,patch),/停止|禁止/);
    assert.ok(state(run).stopped);assert.ok(!has(run,record(1,'after')));
    fail(next(run,7),/停止/);fail(recordAfter(run,1),/停止/);fail(cmd(run,'render'),/停止/);
  }
  const {run}=make();consent(run);pass(next(run,1));
  for(const patch of [{panel:panel(['a','b','t'],[...foldersOf(),foldersOf()[2]])},{evidence:''}]){
    fail(recordAfter(run,1,patch),/格式|重复/);assert.equal(state(run).stopped,null);
    assert.equal(state(run).pending.size,1);fail(next(run,1),/待回读/);
  }
  pass(recordAfter(run,1));
});

test('F08 计划、授权、回读变更阻断入夹，不能污染已提交的知识库验收',()=>{
  const {run}=make();first3(run);const q=ask(run);
  change(run,cfg,a=>a.items[0].mapping_reason='改了指向类别的解释');
  fail(authorize(run,q),/问题|变化|过期/);pass(cmd(run,'gate'));
  pass(authorize(run,ask(run)));done(run,1);
  const changes=[[request,x=>x.items[0].target_id='b'],[p1,x=>x.quote='不要入夹'],[p1,x=>x.asked='这是另一个问题吗'],[p1,x=>x.approval_id='过期'],
    [record(1,'before'),x=>x.observation.panel=panel([])],[record(1,'after'),x=>x.observation.panel=panel(['t'])]];
  for(const [key,mutate] of changes){
    const good=get(run,key);change(run,key,mutate);
    fail(cmd(run,'folder-check'),/入夹|收藏夹|授权|回读/);fail(next(run,1),/入夹|授权|回读|添加/);
    pass(cmd(run,'verify'));pass(cmd(run,'commit'));
    put(run,key,good);
  }
  pass(cmd(run,'folder-check'));fail(confirm(run),/已提交/);
  change(run,'confirmation.json',a=>{a.approval_id='另一次同意';a.seal=confirmationSeal(a);});
  fail(cmd(run,'folder-check'),/验收|授权|过期|私有/);
});
test('F09 新轮默认只整理 Muse。只答应写库可以提交，禁止越权入夹',()=>{
  const {run,root}=make();pass(kb('init','--root',root,'--name','new'));
  assert.equal(get(root,'runs/new/params.json').filing?.mode,'muse_only');
  collect(run);pass(cmd(run,'plan'));
  pass(cmd(run,'confirm','--asked',get(run,plan).question,'--quote','确认写入1张，不要写入收藏夹'));
  writeAndCommit(run);fail(cmd(run,'folder-plan'),/不动|只读/);
  fail(next(run,1),/不动|只读/);assert.match(pass(cmd(run,'folder-check')),/已拒绝/);
  assert.equal(state(run).events.filter(x=>x.type==='pending').length,0);
  change(run,params,p=>p.filing.mode='muse_only');fail(cmd(run,'gate'),/清单又变了/);
  change(run,params,p=>p.filing.mode='auto');blocked(run,/mode|模式/);
});
test('F10 非全量盘点保留夹外来源，同名按编号，映射同名不用编理由，必须有可核实目标',()=>{
  const {run}=make();
  change(run,inv,x=>{x.scope='folders';x.folders=x.folders.slice(0,1);delete x.all_list;});
  change(run,cfg,x=>{x.folders[2].name=x.folders[1].name='工具';delete x.items[0].mapping_reason;});
  const folders=get(run,cfg).folders;
  change(run,batch,x=>x.cards[0].folders=folders.slice(0,2));
  blocked(run,/面板/);
  change(run,cfg,x=>x.items[0].panel=panel(['a','b'],folders));
  const before=evaluate(run);assert.deepEqual(before.issues,[]);
  assert.deepEqual(before.filing.rows[0].before_ids,['a','b']);assert.equal(before.filing.rows[0].status,'add');
  const a=approvedData(1);a.rawMarkdown=a.rawMarkdown.replace('样片、资料','样片、工具');
  first3(run,[a]);const printed=pass(cmd(run,'folder-plan'));assert.match(printed,/目标依据 逐项面板/);
  pass(authorize(run,get(run,request).question));
  pass(next(run,1,{target_name:'工具',panel:panel(['a','b'],folders)}));
  pass(recordAfter(run,1,{target_name:'工具',panel:panel(['a','b','t'],folders)}));
  const raw=get(run,'rendered/'+ID(1)+'.json').rawMarkdown;
  assert.match(raw,/来源收藏夹：样片、工具/);
  const fake=make();change(fake.run,inv,x=>{x.scope='recent';x.folders=[];});
  change(fake.run,cfg,x=>x.folders=x.folders.slice(0,2));blocked(fake.run,/目标/);
});
test('F11 只有未读完或仅字幕的作品时不需要虚构夹、证据或授权，仍逐张验收分类',()=>{
  const {run}=make([4]);fs.unlinkSync(file(run,cfg));first3(run);fail(cmd(run,'render'),/已提交/);
  assert.match(pass(cmd(run,'folder-check')),/未完整.*不操作/);
  put(run,rb,[approvedData(4)]);assert.match(pass(cmd(run,'verify')),/Muse 主分类.*一致/);
  const b=make();change(b.run,batch,x=>x.cards[0].watch.level='text_only');blocked(b.run,/未完整/);
});

test('F12 主分类互换后总数仍一致也要逐张拦下，报告逐条展示预期与回读',()=>{
  const {run}=make([1,8]);
  change(run,batch,x=>x.cards[1].category='文章工具');approve(run);
  const a=approvedData(1),b=approvedData(8);
  b.category='文章工具';b.rawMarkdown=b.rawMarkdown.replace('主分类：工具','主分类：文章工具');
  put(run,rb,[a]);pass(resume(run));
  put(run,rb,[{...a,category:b.category},{...b,category:a.category}]);
  for(const res of [resume(run),cmd(run,'verify'),cmd(run,'report')]){
    const log=fail(res,/主分类|category/);
    for(const n of [1,8])assert.ok(log.includes(ID(n)));
  }
  const wrong=fail(cmd(run,'verify'),/不一致/);
  assert.match(wrong,new RegExp('Muse 主分类 '+ID(8)+'.*文章工具.*工具.*不一致'));
  put(run,rb,[a,b]);pass(cmd(run,'verify'));
});
test('F13 不接受凭空目标、含糊证据、伪造夹名、原始批次塞入目标或偷带移动指令',()=>{
  const {run}=make();const f=get(run,cfg),b=get(run,batch);
  for(const evid of ['只能移至指定夹','只支持移动','移入后将自动取消原夹','原有收藏夹会被取消勾选','仅支持单选','只可放到一个夹','无法确认是否可多选','没有核实原夹']){
    put(run,cfg,{...f,evidence:evid});blocked(run,/依据|移动/);
  }
  for(const s of ['没看完但应该差不多','只听了声音','到片尾但中间跳过一段','未看到末尾','暂时无法确认是否读完']){
    const bad=structuredClone(b);bad.cards[0].watch.end_seen.seen=s;put(run,batch,bad);blocked(run,/完整|末尾/);
    put(run,batch,b);
  }
  put(run,cfg,f);
  for(const value of ['待核','未提及','工具\n其他']){
    put(run,batch,{cards:[{...b.cards[0],category:value}]});blocked(run,/主分类/);
  }
  put(run,batch,b);
  change(run,batch,x=>x.cards[0].folders=[...f.folders]);blocked(run,/原归属/);
  assert.ok(buildPlan(run).issues.some(i=>i.hard&&i.msg.includes('原归属与完整盘点不符')),'第三次确认前应独立识别伪造来源，不依赖入夹清单');
  put(run,batch,b);
  change(run,params,p=>p.filing.operation='move');blocked(run,/模式/);
});

test('F14 现场及授权有任一明确冲突均拒绝，不能把问题和未完成的记录当成回读',()=>{
  const {run}=make();first3(run);
  const q=ask(run);
  change(run,request,x=>x.items[0].target_id='a');fail(authorize(run,q),/问题|清单/);
  pass(authorize(run,ask(run)));
  for(const evidence of ['只支持移动','目标夹已经勾选，不能再添加','同一作品只能选择一个夹','登录已过期，已无法确认账号','页面出现验证码','目标夹还没找到','未看到原夹勾选']){
    const bad=make();consent(bad.run);
    fail(next(bad.run,1,{evidence}),/停止/);assert.ok(state(bad.run).stopped);
  }
  pass(next(run,1));fail(recordAfter(run,1,{evidence:'检查时发现目标夹没有勾选'}),/停止/);
  fail(cmd(run,'folder-check'),/停止/);
});
test('F15 仅整理 Muse 的轮次不能通过切换模式、空字段或遗留授权误操作',()=>{
  const {run}=make();change(run,params,p=>p.filing.mode='muse_only');first3(run);
  assert.match(pass(cmd(run,'folder-plan')),/抖音只读/);
  assert.equal(has(run,request),false);fail(next(run,1),/只读|无待添加/);
  change(run,params,p=>p.filing.mode='both');fail(next(run,1),/确认/);
  change(run,params,p=>delete p.filing);blocked(run,/mode|模式/);
  const b=make([4]);first3(b.run);
  put(b.run,p1,{quote:'同意按清单添加到已有收藏夹'});fail(cmd(b.run,'folder-plan'),/清单外/);
});
test('F16 模拟指标尚未到达完整观察门槛，图文缺页、文章缺段、视频缺帧不可入夹',()=>{
  const {run}=make([1,7,8]), baseCards=get(run,batch);
  for (const [i,patch] of [[0,{frames:[]}],[1,{pages_read:[1]}],[2,{paragraphs_read:[1,3]}]]){
    const c=structuredClone(baseCards);Object.assign(c.cards[i].watch,patch);
    put(run,batch,c);blocked(run,/未完整/);
    const planned=evaluate(run);
    assert.ok(!planned.filing.rows.some(r=>r.id===c.cards[i].id && r.status==='add'));
  }
});

test('F17 直接按说明文件示例完成逐项授权和现场回读，两个主分类名称有明确映射',()=>{
  const samples=name=>[...fs.readFileSync(new URL('../references/'+name+'.md',import.meta.url),'utf8')
    .matchAll(/\x60\x60\x60json\r?\n([\s\S]*?)\r?\n\x60\x60\x60/g)].map(m=>JSON.parse(m[1]));
  const examples=samples('files'), video=samples('card-format').find(v=>v.batch==='001');
  const [filing,before,after]=samples('folder-organizing');
  const {run}=setup({targets:[1]});
  change(run,params,p=>{p.filing=examples.find(v=>v.filing).filing;p.target.platform='Muse';p.target.existing_categories=['内容运营'];});
  put(run,inv,examples.find(v=>v.taken_at));put(run,'targets.json',examples.find(v=>v.excluded));
  put(run,batch,video);put(run,cfg,filing);
  collect(run);pass(confirm(run));pass(cmd(run,'render'));
  writeAndCommit(run,[{id:123,...get(run,'rendered/'+ID(1)+'.json')}]);pass(authorize(run,ask(run)));
  pass(next(run,1,before));pass(recordAfter(run,1,after));
  assert.match(pass(cmd(run,'folder-check')),/选题.*内容运营/);fail(cmd(run,'render'),/已提交/);
  const output=get(run,'rendered/'+before.id+'.json');
  assert.equal(output.category,'内容运营');assert.match(output.rawMarkdown,/来源收藏夹：运营/);
});

test('K01 合并句只记录入夹意愿。无答复、拒绝和篡改拒绝记录均不放行',()=>{
  const {run}=make();
  collect(run);pass(cmd(run,'plan'));
  const reply='同意写入知识库并添加到已有收藏夹';
  const vote=cmd(run,'confirm','--asked',get(run,plan).question,'--quote',reply);
  assert.match(pass(vote),/另行|单独/);
  assert.equal(get(run,'confirmation.json').quote,reply);
  writeAndCommit(run);
  fail(next(run,1),/授权/);assert.equal(state(run).pending.size,0);
  const q=ask(run);
  fail(authorize(run,q,reply),/合并.*单独/);
  fail(cmd(run,'folder-decline','--quote','同意'),/拒绝/);
  const refuse='  这次不入夹  ';
  pass(cmd(run,'folder-decline','--quote',refuse));assert.equal(get(run,'folder-decline.json').quote,refuse);
  fs.unlinkSync(file(run,'folder-decline.json'));
  fail(authorize(run,q),/只读/);fail(next(run,1),/只读/);
  assert.match(pass(cmd(run,'folder-check')),/拒绝/);pass(cmd(run,'commit'));
});
test('K02 断线只核实，确实已加就补回执，未添加须逐项重问，不重放成功项',()=>{
  const {run}=make([1,7,8]);first3(run);
  const q=ask(run);pass(authorize(run,q,'同意添加这3条'));
  pass(next(run,1));fail(next(run,1),/待回读/);
  assert.match(pass(reconcile(run,1,true)),/补记/);fail(reconcile(run,1,true),/没有/);
  pass(next(run,7));assert.match(pass(reconcile(run,7,false)),/没加上.*失效/);
  fail(next(run,7),/授权/);fail(authorize(run,q),/问题/);
  const renewed=pass(cmd(run,'folder-plan'));
  assert.match(renewed.split('\n').find(l=>l.includes(ID(1))),/已回读，禁止重复点击/);
  assert.equal(renewed.match(/拟添加到/g)?.length,2);
  const again=get(run,request).question;assert.ok(renewed.includes(again));
  assert.notEqual(q,again);assert.deepEqual(get(run,request).items.map(r=>r.id),[ID(7),ID(8)]);
  fail(authorize(run,again,'同意添加这3条'),/条数/);
  pass(authorize(run,again,'同意添加这2条'));
  done(run,7);done(run,8);assert.doesNotMatch(pass(cmd(run,'folder-check')),/拟添加/);
  assert.equal(state(run).pending.size,0);
  assert.equal(state(run).events.filter(x=>x.type==='pending'&&x.work_id===ID(1)).length,1);
  assert.equal(state(run).events.filter(x=>x.type==='result'&&!x.added).length,1);
  assert.equal(get(run,'folder-receipt.json').remaining.length,0);
});
test('K03 异常核实停机，解除后旧授权无效，尚未核实的点击不能丢弃',()=>{
  const {run}=make([1,8]);consent(run);pass(next(run,1));
  const wrong=panel(['a','b','t']);wrong.folders[0].name='刚被重命名的夹';
  fail(reconcile(run,1,true,{panel:wrong}),/名称.*停止/);
  assert.equal(state(run).pending.size,1);fail(reconcile(run,1,true),/已停止/);
  pass(unlock(run));fail(recordAfter(run,1),/过期/);fail(next(run,8),/待回读/);
  pass(reconcile(run,1,true));fail(next(run,8),/授权/);
  const q=ask(run);assert.match(q,/1 条/);pass(authorize(run,q));
  done(run,8);pass(cmd(run,'folder-check'));
});
test('K04 授权绑定本轮。独立轮次获得新授权仍不得重复未决作品',()=>{
  const {root,run}=make();const clean=get(root,'ledger.json');
  consent(run);pass(next(run,1));
  const a=state(run);assert.equal(a.pending.size,1);
  // 只在合成工作区模拟较早的相同底账，保留工作目录的独立只追加记录。
  put(root,'ledger.json',clean);
  pass(kb('init','--root',root,'--name','second'));
  const b=path.join(root,'runs','second');
  for(const f of [inv,batch,cfg,params,'targets.json','readback-before.json'])put(b,f,get(run,f));
  pass(simulateProof(b,'before'));first3(b);
  assert.notEqual(get(run,plan).run_id,get(b,plan).run_id);
  const q=ask(b),own=get(b,request),c=get(b,'confirmation.json');
  for(const f of [request,p1])put(b,f,get(run,f));fail(next(b,1),/单独.*授权/);
  put(b,'confirmation.json',get(run,'confirmation.json'));fail(next(b,1),/不同轮次/);
  put(b,'confirmation.json',c);put(b,request,own);pass(authorize(b,q));
  fail(next(b,1),/未决记录/);assert.equal(state(b).pending.size,1);
  pass(reconcile(run,1,false));assert.equal(state(b).pending.size,0);
  // 在其他轮次核实未加的结果也必须使先前同一作品的授权失效。
  fail(next(b,1),/授权|重新/);
  pass(authorize(b,ask(b)));done(b,1);pass(cmd(b,'folder-check'));
});
test('K05 目标夹来源和整张面板须核实，未勾选的夹也不能悄悄改动',()=>{
  const {run}=make();consent(run);
  assert.equal(get(run,request).items[0].target_source,'盘点');
  fail(next(run,1,{panel:{control:'checkboxes',complete:true,folders:[{folder_id:'a',name:'样片'}]}}),/字段/);
  assert.equal(state(run).stopped,null);
  const before=panel(['a','b']);before.folders[1].name='重命名';
  fail(next(run,1,{panel:before}),/名称/);assert.ok(state(run).stopped);
  const two=make([7]);consent(two.run);pass(next(two.run,7));
  const after=panel(['t']);after.folders.pop();after.folders[0].checked=true;
  fail(recordAfter(two.run,7,{panel:after}),/数量/);assert.ok(state(two.run).stopped);
  const x=make([8]);consent(x.run);pass(next(x.run,8));
  const renamed=panel(['t']);renamed.folders[0].name='改名';
  fail(recordAfter(x.run,8,{panel:renamed}),/名称/);assert.ok(state(x.run).stopped);
});
test('K06 只有真实提交记录和未改动的验收内容能进入入夹阶段',()=>{
  const {run}=make();
  approve(run);put(run,rb,[approvedData(1)]);pass(resume(run));
  pass(cmd(run,'sample'));completeAnswers(run);pass(cmd(run,'report'));
  fail(cmd(run,'folder-plan'),/commit/);pass(cmd(run,'commit'));
  const original=fs.readFileSync(file(run,'acceptance.md'),'utf8');
  put(run,'acceptance.md',original+'伪造验收');fail(cmd(run,'folder-plan'),/验收/);put(run,'acceptance.md',original);
  const q=ask(run);pass(authorize(run,q));
  change(run,rb,rows=>rows[0].category='别的类别');fail(next(run,1),/私有|验收|写后/);
  assert.equal(state(run).pending.size,0);
});
test('K07 提交后重复 report 不得替换原验收，复核预览也不能放行新操作',()=>{
  const {run}=make();first3(run);const before=get(run,'acceptance.json'),md=fs.readFileSync(file(run,'acceptance.md'),'utf8');
  assert.match(pass(cmd(run,'report')),/复核预览/);
  assert.deepEqual(get(run,'acceptance.json'),before);assert.equal(fs.readFileSync(file(run,'acceptance.md'),'utf8'),md);
  fail(simulateProof(run,'final'),/已提交/);
  for(const op of ['plan','render','sample','confirm','resume'])fail(cmd(run,op),/已提交/);
  pass(cmd(run,'commit'));const q=ask(run);pass(authorize(run,q));done(run,1);pass(cmd(run,'folder-check'));
  change(run,rb,a=>a[0].title='回读内容发生变化');
  fail(cmd(run,'report'),/复核预览/);assert.deepEqual(get(run,'acceptance.json'),before);fail(cmd(run,'folder-check'),/私有|验收/);
});

test('K08 未做入夹清单即明确拒绝，不必为拒绝伪造夹；没有答复则不得代填拒绝',()=>{
  const {run}=make();fs.unlinkSync(file(run,cfg));first3(run);
  fail(cmd(run,'folder-check'),/filing.json/);assert.equal(has(run,'folder-decline.json'),false);
  pass(cmd(run,'folder-decline','--quote','不入夹'));
  assert.match(pass(cmd(run,'folder-check')),/抖音只读.*[\s\S]*拒绝/);
  assert.equal(get(run,'folder-receipt.json').declined,true);
  put(run,cfg,get(make().run,cfg));fail(cmd(run,'folder-plan'),/只读/);assert.equal(state(run).pending.size,0);
  pass(cmd(run,'commit'));
});
test('K09 放行后遇拒绝只准核实现状，不得补点，提交的底账和拒绝决定均受保护',()=>{
  const {run,root}=make([1,7]);consent(run);pass(next(run,1));pass(cmd(run,'folder-decline','--quote','不要入夹'));
  fail(recordAfter(run,1),/只读/);fail(cmd(run,'folder-check'),/中断|回读/);
  pass(reconcile(run,1,true));fail(next(run,7),/只读/);
  const receipt=pass(cmd(run,'folder-check'));assert.match(receipt,/已核对添加 1 条/);assert.match(receipt,/未添加 1 条/);
  change(root,'ledger.json',x=>x.updated_at='被更改');fail(cmd(run,'folder-check'),/底账已经变化/);
});

test('K10 面板字段顺序和展示顺序可变，编号、名称与全部勾选必须逐个一致',()=>{
  const {run}=make();
  change(run,cfg,o=>{o.folders=o.folders.map(d=>({name:d.name,folder_id:d.folder_id})).reverse();});
  consent(run);const before=panel(['a','b']),after=panel(['t','a','b']);
  before.folders.reverse();after.folders=after.folders.map(x=>({checked:x.checked,name:x.name,folder_id:x.folder_id}));
  pass(next(run,1,{panel:before}));pass(recordAfter(run,1,{panel:after}));pass(cmd(run,'folder-check'));
});

test('K11 入夹现场发生滑块、操作频繁或风控立即停止，已有未决项保留且禁止重试',()=>{
  const {run}=make();consent(run);
  fail(next(run,1,{evidence:'可保留原夹，页面要求滑块验证'}),/验证或风控提示.*已停止/);
  assert.equal(state(run).pending.size,0);pass(unlock(run));fail(next(run,1),/授权/);
  pass(authorize(run,ask(run)));pass(next(run,1));
  fail(recordAfter(run,1,{evidence:'目标夹已勾选，提示操作频繁'}),/验证或风控提示.*已停止/);
  assert.equal(state(run).pending.size,1);fail(next(run,1),/已停止/);
  pass(unlock(run));fail(reconcile(run,1,true,{evidence:'面板提示风控'}),/验证或风控提示.*已停止/);
  assert.equal(state(run).pending.size,1);pass(unlock(run));pass(reconcile(run,1,true));
  assert.equal(state(run).pending.size,0);pass(cmd(run,'folder-check'));
});
