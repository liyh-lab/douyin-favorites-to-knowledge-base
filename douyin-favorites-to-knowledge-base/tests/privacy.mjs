// 私有证据。全部走正式的领码、保存原件、登记三步，平台原件均为虚构。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {setup,collect,confirm,approve,pass,fail,card,get,put,row,raw,kb,openCode,evidenceOf,sourceOf,simulateProof,completeAnswers,SPACE} from './helpers.mjs';
import {runCli} from '../scripts/kb.mjs';
import {state} from '../scripts/state.mjs';
import {exposed} from '../scripts/privacy.mjs';
const cmd=(r,name,...args)=>raw(name,'--run',r,...args);
const target=r=>get(r,'params.json').target;
const fresh=()=>{const x=setup({targets:[1]});collect(x.run);return x;};
// name 决定原件格式。text 为原样内容。
function record(r,phase,{name='space-source.json',text,evidence={},rb,code,run=cmd,old=0}={}){
  code??=openCode(r,phase);
  const file=path.join(r,name);
  put(r,name,text??sourceOf(target(r)));
  if(old)fs.utimesSync(file,new Date(Date.now()-old),new Date(Date.now()-old));
  put(r,'evidence.json',evidenceOf(target(r),code,{source_file:name,...evidence}));
  return run(r,'privacy','--phase',phase,'--evidence',path.join(r,'evidence.json'),...(rb?['--readback',path.join(r,rb)]:[]));
}
// 只在同一进程内拨快时钟，结束后立即恢复。
function later(ms,fn){const real=Date.now;Date.now=()=>real()+ms;try{return fn();}finally{Date.now=real;}}
const local=(r,name,...args)=>runCli([name,'--run',r,...args]);
const minutes=n=>n*60*1000;
const words=(...lines)=>['空间名称：我的库','空间编号：'+SPACE,...lines].join('\n');

test('V01 两种依据和四种原件格式都能通过，清单和报告写明依据、位置、时间和原件摘要',()=>{
  const page={basis:'page_text',page_text:'仅自己可见',page_location:'空间设置的可见范围一栏'};
  for(const x of [
    {},{text:sourceOf({space_id:SPACE,space_name:'我的库'},{shared_with:[{name:'本人',role:'owner'}],member_count:1})},
    {name:'share.txt',text:words('分享名单：空','公开链接：未开启')},
    {name:'page.txt',text:words('可见范围：仅自己可见'),evidence:page},
    {name:'page.html',text:'<h1>我的库</h1><p>'+SPACE+'</p><style>.public{}</style><div>可见范围</div><b>仅自己可见</b>',evidence:page},
    {name:'v.json',text:{id:SPACE,name:'我的库',visibility:'仅自己可见'},evidence:page},
    {name:'p.json',text:{id:SPACE,name:'我的库',visibility:'private'}}]){
    const {run}=fresh();pass(record(run,'before',x));
    const text=pass(cmd(run,'plan'));
    assert.match(text,/私有依据：.*位置 .*核对时间 .*原件 SHA-256 [0-9a-f]{16}/);assert.ok(text.includes('空间编号：'+SPACE));
    const saved=get(run,'privacy/before.json');assert.ok(fs.existsSync(path.join(run,'privacy/sources',saved.kept[0])));
  }
});
test('V02 不能自行登记。原件里没有的文字、自拟编号、缺一半依据或看不懂的值都不通过，也不误停',()=>{
  const page={basis:'page_text',page_text:'仅自己可见'};
  const cases=[
    [{evidence:{page_text:'仅自己可见'}},/页面没有的文字不能补写/],
    [{evidence:page},/原件里找不到所填的页面原文/],
    [{text:sourceOf({space_id:'别的编号',space_name:'我的库'})},/找不到本空间的编号和完整名称/],
    [{text:sourceOf({space_id:SPACE,space_name:'另一个库'})},/找不到本空间的编号和完整名称/],
    [{text:{id:SPACE,name:'我的库',shared_with:[]}},/目前缺 公开链接/],
    [{text:{id:SPACE,name:'我的库',is_public:false}},/目前缺 分享名单/],
    [{text:{id:SPACE,name:'我的库'}},/目前缺 分享名单、公开链接/],
    [{text:sourceOf({space_id:SPACE,space_name:'我的库'},{share_status:'level_2'})},/无法判断是否私有/],
    [{text:sourceOf({space_id:SPACE,space_name:'我的库'},{member_count:null})},/无法判断是否私有/],
    [{text:'{"id":"'+SPACE},/不是完整的 JSON/],
    [{name:'shot.png',text:'x'},/截图无法由脚本核对/],
    [{name:'page.txt',text:words('可见范围：仅自己可见','可选：所有人可见'),evidence:{...page}},/分不清当前选中的是哪一项|对外可见/],
    [{evidence:{basis:'fixture'}},/basis 只能是/],
    [{name:'page.txt',text:words('可见范围设置'),evidence:{...page,page_text:'可见范围设置'}},/没有直接写明仅本人可见/],
    [{text:sourceOf({space_id:SPACE,space_name:'另一个库'}),evidence:{space_name:'另一个库'}},/必须与目标一致/]];
  for(const [x,re] of cases){
    const {run}=fresh();const out=fail(record(run,'before',x),re);
    if(!/已停止/.test(out))assert.equal(state(run).stopped,null);
    fail(cmd(run,'plan'),/没有证据证明目标空间是私有的/);
  }
});
test('V03 原件、文字或备注显示对外可见，立即停掉整个工作目录，写错别的字段也掩盖不了',()=>{
  const t={space_id:SPACE,space_name:'我的库'};
  const changes=[
    {text:sourceOf(t,{is_public:true})},{text:sourceOf(t,{public_link:'https://share.test/abc'})},
    {text:sourceOf(t,{shared_with:[{name:'甲',role:'viewer'}]})},{text:sourceOf(t,{members:3})},{text:sourceOf(t,{member_count:4})},
    {text:sourceOf(t,{visibility:'org'})},{text:sourceOf(t,{visibility:'知道链接的人可见'})},{text:sourceOf(t,{share_enabled:true})},
    {name:'a.txt',text:words('分享名单：3 人','公开链接：未开启')},{name:'b.txt',text:words('分享名单：空','公开链接：已开启')},
    {evidence:{page_text:'成员可见'}},{evidence:{page_text:'拿到链接即可查看'}},{evidence:{note:'空间已对外发布'}},{evidence:{note:'共 5 位成员'}},
    {text:sourceOf(t,{is_public:true}),evidence:{code:'00000000',basis:'x'}}];
  for(const x of changes){
    const {run,root}=fresh();pass(raw('init','--root',root,'--name','other'));
    fail(record(run,'before',x),/对外可见.*已停止全部轮次/);
    for(const r of [run,path.join(root,'runs','other')])assert.match(pass(cmd(r,'status')),/已停止/);
    fail(cmd(run,'plan'),/工作目录已停止/);
  }
});
test('V04 没有分享、未公开、只有本人或分享开关已关，不误报',()=>{
  const t={space_id:SPACE,space_name:'我的库'};
  for(const over of [{share_url:'https://share.test/x'},{public_link:'未开启'},{shared_with:'无'},{sharing:{enabled:false,members:[]}},{shared_with:[{name:'我',is_owner:true}]},{note:'从未公开，也没有分享给任何人'}])
    {const {run}=fresh();pass(record(run,'before',{text:sourceOf(t,over)}));}
  for(const s of ['仅自己可见','未公开','没有分享给任何人','未被分享','不对外公开','没有分享给别人，任何人都无法访问','没有公开链接'])assert.equal(exposed(s),false,s);
  for(const s of ['所有人可见','团队成员可见','好友可见','指定用户可见','凭链接可访问','已分享','对外可见','公开','没有分享给甲，但所有人可见'])assert.equal(exposed(s),true,s);
  const {run}=fresh();
  // 分享地址单独出现、又没有开关说明已关闭时，不能替用户判断。
  fail(record(run,'before',{text:{id:SPACE,name:'我的库',shared_with:[],share_url:'https://share.test/x'}}),/无法判断是否私有/);
});
test('V05 一次返回多个空间时只看编号和名称都对得上的那个',()=>{
  const own={id:SPACE,name:'我的库',shared_with:[],is_public:false,public_link:null},other={id:'unit-lib-02',name:'公开课资料',shared_with:[{name:'乙'}],is_public:true};
  const {run}=fresh();pass(record(run,'before',{text:{spaces:[other,own]}}));
  fail(record(run,'before',{text:{spaces:[{...other,is_public:false,shared_with:[]},{...own,is_public:true}]}}),/对外可见.*已停止/);
});
test('V06 核对码一次性、限时、不跨阶段，原件必须在领码之后保存',()=>{
  const {run}=fresh();
  fail(record(run,'before',{code:'deadbeef'}),/核对码不是本次领取的/);
  const code=openCode(run,'before');pass(record(run,'before',{code}));
  fail(record(run,'before',{code}),/核对码只能用一次/);
  const first=openCode(run,'before'),second=openCode(run,'before');assert.notEqual(first,second);
  fail(record(run,'before',{code:first}),/核对码不是本次领取的/);
  for(const old of [minutes(1),30*24*60*minutes(1)])fail(record(run,'before',{old}),/保存时间早于本次核对码/);
  const late=runCli(['privacy','--run',run,'--phase','before']).out.match(/核对码 ([0-9a-f]+)/)[1];
  later(minutes(11),()=>{
    put(run,'space-source.json',sourceOf(target(run)));put(run,'evidence.json',evidenceOf(target(run),late));
    fail(local(run,'privacy','--phase','before','--evidence',path.join(run,'evidence.json')),/超过 10 分钟/);
  });
  pass(record(run,'before'));pass(confirm(run));
  fail(record(run,'write',{code:openCode(run,'before')}),/核对码不是本次领取的/);
});
test('V07 三十天前的核对换个时间重新登记也不行，写入前必须刚刚核实',()=>{
  const {run}=fresh();
  later(25*60*minutes(1),()=>fail(local(run,'plan'),/超过 24 小时，请重新核实后再展示/));
  pass(confirm(run));
  later(30*24*60*minutes(1),()=>{pass(local(run,'gate'));fail(local(run,'render'),/privacy --phase write/);});
  pass(record(run,'write'));
  later(minutes(11),()=>fail(local(run,'render'),/核对已超过 10 分钟/));
  pass(cmd(run,'render'));fail(cmd(run,'render'),/不得复用已用证据/);
  const saved=get(run,'privacy/write.json');
  put(run,'privacy/write.json',{...saved,checked_at:new Date(Date.now()+minutes(1)).toISOString()});
  fail(cmd(run,'render'),/证据缺失或被更改/);
});
test('V08 依据类型中途变化须先核实，不能把两种依据混着用',()=>{
  const {run}=fresh();pass(confirm(run));
  fail(record(run,'write',{name:'page.txt',text:words('可见范围：仅自己可见'),evidence:{basis:'page_text',page_text:'仅自己可见'}}),/依据类型与清单展示的不同/);
  fail(cmd(run,'gate'),/最近一次私有核对还没有得到确认结果/);
  pass(record(run,'write'));pass(cmd(run,'gate'));
});
function finished(){
  const {run,root}=fresh();pass(confirm(run));pass(kb('render','--run',run));
  put(run,'readback-after.json',[row(card(1))]);pass(kb('sample','--run',run));completeAnswers(run);
  pass(kb('report','--run',run));
  return {run,root,ledger:JSON.stringify(get(root,'ledger.json'))};
}
test('V09 终验之后任何一次没通过的核对都让旧终验停用，成员可见则停机，底账不得提交',()=>{
  for(const [phase,x,re] of [
    ['resume',{evidence:{note:'待核'},rb:'readback-after.json'},/还没有得到确认结果/],
    ['resume',{text:sourceOf({space_id:SPACE,space_name:'我的库'},{visibility:'成员可见'}),rb:'readback-after.json'},/已停止/],
    ['final',{evidence:{source_file:'missing.json'}},/还没有得到确认结果/]]){
    const {run,root,ledger}=finished();
    fail(record(run,phase,x),/私有证据无效|对外可见/);
    fail(cmd(run,'commit'),re);assert.equal(JSON.stringify(get(root,'ledger.json')),ledger);
  }
  // 只领了码还没有登记，也不能拿旧终验提交。
  const a=finished();assert.ok(openCode(a.run,'final'));fail(cmd(a.run,'commit'),/还没有得到确认结果/);
  // 终验之后又通过了一次续写核对，也要重做终验。
  const b=finished();pass(record(b.run,'resume',{rb:'readback-after.json'}));fail(cmd(b.run,'commit'),/重新运行 privacy --phase final/);
  pass(kb('report','--run',b.run));pass(cmd(b.run,'commit'));
  // 出过报告又重做终验，报告里的依据就旧了，要先重出报告。
  const c=finished();pass(record(c.run,'final'));fail(cmd(c.run,'commit'),/report|验收/);
  pass(kb('report','--run',c.run));pass(cmd(c.run,'commit'));
});
test('V10 提交后发现对外可见仍会停机，没有异常时不改动已提交的记录',()=>{
  const {run}=finished();pass(cmd(run,'commit'));const before=JSON.stringify(get(run,'privacy/final.json'));
  put(run,'space-source.json',sourceOf(target(run)));put(run,'evidence.json',evidenceOf(target(run),'0'));
  const say=()=>cmd(run,'privacy','--phase','final','--evidence',path.join(run,'evidence.json'));
  fail(cmd(run,'privacy','--phase','final'),/本轮已提交.*不用领码，直接用 --evidence 传入新资料/);
  fail(say(),/本轮已提交.*没有发现对外可见的迹象，未登记/);assert.equal(state(run).stopped,null);
  put(run,'space-source.json',sourceOf(target(run),{is_public:true}));
  fail(say(),/对外可见.*已停止全部轮次/);assert.ok(state(run).stopped);
  assert.equal(JSON.stringify(get(run,'privacy/final.json')),before);
});
test('V11 首张写入前停过机，恢复后要重新核实、重新展示并确认，首张之后只需重新核实',()=>{
  const restore=r=>{
    pass(cmd(r,'stop','--quote','先停一下'));
    put(r,'restore.json',{same_account:true,logged_in:true,captcha:false,evidence:'本人主页已重新核实，停止原因已解除'});
    pass(cmd(r,'unstop','--asked',get(r,'stop-question.json').question,'--quote','同意恢复','--evidence',path.join(r,'restore.json')));
  };
  const {run}=fresh();pass(confirm(run));restore(run);
  pass(record(run,'write'));fail(cmd(run,'render'),/确认之后停过机/);
  fail(cmd(run,'confirm','--asked',get(run,'write-plan.json').question,'--quote','同意'),/恢复后需要重新核实私有/);
  pass(record(run,'before'));pass(confirm(run));pass(record(run,'write'));pass(cmd(run,'render'));
  const {run:b}=setup({targets:[1,2]});approve(b);
  put(b,'part.json',[row(card(1))]);pass(kb('resume','--run',b,'--readback',path.join(b,'part.json')));
  restore(b);fail(cmd(b,'resume','--readback',path.join(b,'part.json')),/私有证据无效/);
  pass(kb('resume','--run',b,'--readback',path.join(b,'part.json')));pass(kb('render','--run',b));
});
test('V12 首张写入后、下一批之前发现对外可见，停写并保留已写记录',()=>{
  const {run}=setup({targets:[1,2]});approve(run);
  put(run,'part.json',[row(card(1))]);pass(kb('resume','--run',run,'--readback',path.join(run,'part.json')));
  fail(simulateProof(run,'resume',path.join(run,'part.json'),{source:{shared_with:['甲']}}),/对外可见.*已停止/);
  fail(cmd(run,'resume','--readback',path.join(run,'part.json')),/已停止/);fail(cmd(run,'render'),/已停止/);
  assert.ok(fs.existsSync(path.join(run,'first-write.json')));
});
test('V13 Muse 真实返回的分享字段能认出私有，名单出现他人或生成公开链接就停机',()=>{
  // 字段写法来自真实只读核实，编号和名称是假的。
  const st=(o={})=>({id:SPACE,title:'我的库',share:{people:[]},public_link:{url:null},...o});
  const cases=[
    ['ok',st()],['ok',st({shared_with:'nobody'})],['ok',st({share:{people:[{name:'甲',role:'owner'}]}})],['ok',st({shared_with:'not shared'})],
    ['ok',st({public_link:{url:null,enabled:false}})],
    ['halt',st({public_link:{url:'https://share.test/p/1'}})],['halt',st({public_link:{enabled:true}})],['halt',st({share:{people:[{name:'乙',role:'viewer'}]}})],
    ['halt',st({share:[{name:'乙'}]})],['halt',st({shared_with:'anyone'})],['halt',st({shared_with:'b@mail.test'})],['halt',st({shared_with:'3 people'})],
    ['no',st({public_link:{url:null,state:'pending'}})],['no',st({public_link:{url:'https://share.test/p/1',enabled:false}})],['no',st({shared_with:'somebody'})],
    ['no',{id:SPACE,title:'我的库',public_link:{url:null}}],['no',{id:SPACE,title:'我的库',people:[],public_link:{url:null}}],
    ['no',[{id:SPACE,title:'我的库',shared_with:'nobody'},{id:'x2',title:'别的',shared_with:'nobody'}]]];
  for(const [want,text] of cases){
    const {run}=fresh(),name=want+' '+JSON.stringify(text),r=record(run,'before',{text});
    assert.equal(state(run).stopped?'halt':r.code===0?'ok':'no',want,name+' '+(r.out??r.stdout));
  }
});
test('V14 编号和分享状态分在两次返回时须交两份并对得上，按名称生成的标识不能当编号',()=>{
  // artifact.list 有编号、名称和 slug，artifact.status 有分享名单和公开链接。写法来自真实只读核实，值是假的。
  const no='3f0c1d52-7a44-4c1e-9b0a-5d2e8c7710aa',slug='shi-fan-ku-jiao-cheng',name='示范库·教程';
  const st=(o={})=>({slug,share:{people:[]},public_link:{url:null},...o}),row=(o={})=>({space_id:no,slug,title:name,shared_with:'nobody',...o});
  const other={space_id:'9a',slug:'bie-de-ku',title:'虚构草稿',shared_with:'anyone'},one=[row(),other];
  const cases=[
    ['ok',no,st(),one],['ok',no,st({slug:undefined,space_id:no}),one],['ok',no,row(st())],['ok',no,'空间编号：'+no+'\n名称：'+name+'\n分享名单：空\n公开链接：未开启'],
    ['no',no,st()],['no',no,one],['no',no,st({slug:'bie-de-ku'}),one],['no',no,st({slug:undefined}),one],['no',no,st({title:name,slug:undefined}),one],
    ['no',slug,row(st())],['no','jiao-cheng',row(st())],['no',no.slice(0,8),row(st())],['no',no,st(),[other,{...other,space_id:'9b'}]],
    ['no',slug,'标识：'+slug+'\n名称：'+name+'\n分享名单：空\n公开链接：未开启'],['no',no.slice(0,8),'空间编号：'+no+'\n名称：'+name+'\n分享名单：空\n公开链接：未开启'],
    ['no',no,st(),null],['no',no,st(),'坏的 JSON'],['no',no,row(st()),null],
    ['halt',no,st(),[row({shared_with:'anyone'}),other]],['halt',no,st({public_link:{url:'https://share.test/1'}}),one],
    ['halt',no,st({public_link:{url:'https://share.test/1'}}),null],['halt',no,st({share:{people:[{name:'乙'}]}}),'坏的 JSON']];
  for(const [want,id,main,list] of cases){
    const {run}=fresh();const p=get(run,'params.json');Object.assign(p.target,{space_id:id,space_name:name});p.authorizations.existing_space='';put(run,'params.json',p);
    const code=openCode(run,'before'),file=typeof main==='string'?'main.txt':'main.json';put(run,file,main);if(list)put(run,'list.json',list);
    put(run,'evidence.json',{code,basis:'share_state',space_id:id,space_name:name,same_account:true,page_location:'空间分享设置',source_file:file,...(list===undefined?{}:{id_file:'list.json'})});
    const r=cmd(run,'privacy','--phase','before','--evidence',path.join(run,'evidence.json'));
    assert.equal(state(run).stopped?'halt':r.code===0?'ok':'no',want,[want,id,JSON.stringify(main),JSON.stringify(list)].join(' ')+' '+(r.out??r.stdout));
    if(want==='ok'&&list){
      const saved=get(run,'privacy/before.json');assert.equal(saved.kept.length,2);assert.match(pass(cmd(run,'plan')),/已核实仅本人可见/);
      fs.appendFileSync(path.join(run,'privacy/sources',saved.kept[1]),' ');fail(cmd(run,'plan'),/没有证据证明目标空间是私有的|原件缺失或被更改/);
    }
  }
});
