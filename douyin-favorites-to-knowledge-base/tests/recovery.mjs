// 仅在虚构临时工作目录内模拟跨轮和写入中断。故障钩子只存在于测试进程。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {TMP,ID,url,put,get,setup,approve,simulateProof,kb,pass,fail,completeAnswers,list} from './helpers.mjs';
import {proposed,read} from './fixtures.mjs';
import {state,digest} from '../scripts/state.mjs';
import {runCli} from '../scripts/kb.mjs';
const call=(r,command,...args)=>kb(command,'--run',r,...args);
const dirs=[{folder_id:'a',name:'样片'},{folder_id:'b',name:'资料'},{folder_id:'t',name:'动手'}];
const before=n=>({id:ID(n),opened_url:url(n),target_id:'t',target_name:'动手',operation:'add_only',
  panel:{complete:true,control:'checkboxes',folders:dirs.map(x=>({...x,checked:false}))},
  same_account:true,logged_in:true,captcha:false,retains_originals:true,evidence:'已确认多选可以保留原勾选再添加，动手未选中'});
function prepare(n,previous){
  const old=previous?[read(2)]:[];
  const sample=setup({targets:[n],cards:[proposed(n)],before:old});
  const root=previous?.root??sample.root;
  let run=sample.run;
  if(previous){
    const original=get(root,'ledger.json');
    pass(kb('init','--root',root,'--name','second'));
    run=path.join(root,'runs','second');
    for(const f of ['inventory.json','params.json','targets.json','batches/001.json','readback-before.json'])put(run,f,get(sample.run,f));
    pass(simulateProof(run,'before'));
    assert.deepEqual(get(root,'ledger.json'),original);
    assert.equal(original.items[ID(2)].status,'in_kb');
  }
  const inv=get(run,'inventory.json'),p=get(run,'params.json');
  inv.folders=dirs.map(d=>({...d,...list([])}));
  p.filing={mode:'both'};p.target.platform='Muse';
  put(run,'params.json',p);put(run,'inventory.json',inv);
  put(run,'filing.json',{operation:'add_only',evidence:'多选面板可以保留已选的原夹并添加',folders:dirs,
      items:[{id:ID(n),target_id:'t',before_ids:[],mapping_reason:'工具类内容放入动手夹'}]});
  approve(run);
  put(run,'readback-after.json',[...old,read(n)]);
  pass(call(run,'resume','--readback',path.join(run,'readback-after.json')));
  pass(call(run,'verify'));pass(call(run,'sample'));completeAnswers(run);pass(call(run,'report'));
  return {root,run,n};
}
function grant({run}){
  pass(call(run,'folder-plan'));
  const asked=get(run,'folder-request.json').question;
  pass(call(run,'folder-confirm','--asked',asked,'--quote','同意按清单添加到已有收藏夹'));
}
function next({run,n}){
  put(run,'now.json',before(n));
  return call(run,'folder-next','--current',path.join(run,'now.json'));
}
const commitCount=run=>{const s=state(run);return s.events.filter(e=>e.type==='commit'&&e.run_id===s.run_id).length;};

const ledger='ledger.json',receipt='acceptance.json',report='acceptance.md';
const readText=(dir,name)=>fs.readFileSync(path.join(dir,name),'utf8');
const events=(r,type)=>{const s=state(r);return s.events.filter(e=>e.run_id===s.run_id&&e.type===type);};
const direct=r=>runCli(['commit','--run',r]);
const io=message=>Object.assign(new Error(message),{code:'EIO'});
function patchIO(name,intercept,fn){
  const original=fs[name];
  try{
    fs[name]=(...args)=>intercept(original,...args);
    return fn();
  }finally{fs[name]=original;}
}
function ledgerStep({run,root},step){
  assert.ok(path.resolve(root).startsWith(TMP+path.sep));
  return patchIO('renameSync',(original,src,dest,...args)=>{
    const putLedger=()=>original(src,dest,...args);
    return dest===path.join(root,ledger)?step(putLedger):putLedger();
  },()=>direct(run));
}
function interrupt(job,at='event'){
  const {root,run}=job;
  assert.ok(path.resolve(root).startsWith(TMP+path.sep));
  let hit=0;
  const stop=()=>{hit++;throw io('模拟写入中断 '+at);};
  const result=at==='ledger'?ledgerStep(job,stop):patchIO('writeFileSync',(original,file,data,...args)=>{
    if(typeof file==='string'&&path.dirname(file)===path.join(root,'control','events')&&
       typeof data==='string'&&JSON.parse(data).type==='commit')stop();
    return original(file,data,...args);
  },()=>direct(run));
  fail(result,new RegExp('模拟写入中断 '+at));assert.equal(hit,1);
  assert.equal(commitCount(run),0);assert.ok(state(run).unfinished);
  assert.equal(events(run,'commit-intent').length,1);
}
function finished({root,run}){
  assert.equal(state(run).unfinished,null);assert.equal(commitCount(run),1);
  const intents=events(run,'commit-intent'),[evt]=events(run,'commit');
  assert.equal(intents.length,1);assert.equal(evt.intent_id,intents[0].id);
  assert.equal(evt.ledger_hash,digest(get(root,ledger)));
  assert.equal(evt.acceptance_hash,digest(get(run,receipt)));
  assert.equal(evt.report_hash,get(run,receipt).report_hash);
  assert.equal(get(root,ledger).items[ID(2)].status,'in_kb');
}
test('T01 跨轮不同作品也只有一次操作机会，原轮只读核实后新轮才可继续',()=>{
  const a=prepare(2);pass(call(a.run,'commit'));grant(a);pass(next(a));
  fail(next(a),/待回读/);assert.equal(state(a.run).pending.size,1);
  const b=prepare(3,a);assert.equal(a.root,b.root);assert.notEqual(state(a.run).run_id,state(b.run).run_id);
  pass(call(b.run,'commit'));grant(b);
  const problem=fail(next(b),/工作目录还有未决记录/);assert.ok(problem.includes(ID(2)));
  assert.deepEqual([...state(b.run).pending.keys()],[ID(2)]);
  const file=path.join(a.run,'inspect.json');put(a.run,'inspect.json',{...before(2),operation:'inspect'});
  fail(call(b.run,'folder-reconcile','--current',file),/没有.*待回读|没有.*未决/);
  assert.match(pass(call(a.run,'folder-reconcile','--current',file)),/没加上.*失效/);
  assert.equal(state(b.run).pending.size,0);
  pass(next(b));assert.deepEqual([...state(a.run).pending.keys()],[ID(3)]);
  fail(next(b),/待回读/);
});
test('T02 完整提交只记一次，重复提交不重写底账，验收后仍能申请入夹',()=>{
  const a=prepare(2),{run}=a;pass(call(run,'commit'));finished(a);
  const dup=ledgerStep(a,()=>{throw io('重写已提交底账');});
  assert.match(pass(dup),/本轮已提交/);finished(a);
  pass(call(run,'folder-plan'));fail(call(run,'plan'),/本轮已提交/);
});
test('T03 底账写完但事件没写，重试只补一次记录，保持验收并恢复入夹申请',()=>{
  const a=prepare(2),{run,root}=a;interrupt(a);
  const saved=readText(root,ledger);assert.equal(get(root,ledger).items[ID(2)].status,'in_kb');
  assert.match(pass(call(run,'status')),/未完成的底账提交/);
  fail(call(run,'folder-plan'),/未完成的底账提交/);
  const files=[receipt,report,'write-plan.json','sample.json','confirmation.json'],snapshot=files.map(f=>readText(run,f));
  for(const op of ['plan','confirm','render','resume','sample','privacy'])fail(call(run,op),/底账提交中断，本轮已冻结/);
  assert.match(pass(call(run,'report')),/本轮提交中断.*只读复核预览/);
  assert.deepEqual(files.map(f=>readText(run,f)),snapshot);
  const retry=ledgerStep(a,()=>{throw io('中断后不应重写已落盘的底账');});
  assert.match(pass(retry),/补记提交/);
  finished(a);assert.equal(readText(root,ledger),saved);
  pass(call(run,'commit'));finished(a);grant(a);pass(next(a));
  fail(call(run,'plan'),/本轮已提交/);assert.equal(readText(root,ledger),saved);
});
test('T04 底账尚未写入时中断，只能核对原快照续交，不能重建底账覆盖',()=>{
  const a=prepare(2),{run,root}=a,old=readText(root,ledger);interrupt(a,'ledger');
  assert.equal(readText(root,ledger),old);fail(kb('ledger','--root',root,'--empty'),/未完成的底账提交/);
  assert.equal(readText(root,ledger),old);
  assert.match(pass(call(run,'commit')),/补记提交/);finished(a);
  pass(call(run,'commit'));finished(a);pass(call(run,'folder-plan'));
});
test('T05 同一轮次号不能替代底账内容核对，改动作品、验收摘要、时间或删除底账均拒绝补记',()=>{
  const a=prepare(2),{run,root}=a;interrupt(a);
  const saved=readText(root,ledger);
  for(const edit of [x=>x.items[ID(2)].title='另一件作品',x=>x.items={},x=>x.receipt='其他验收',x=>x.updated_at='已经换过']){
    const x=JSON.parse(saved);edit(x);put(root,ledger,x);
    fail(call(run,'commit'),/当前底账与已登记.*禁止覆盖或补记/);
    assert.deepEqual(get(root,ledger),x);assert.equal(commitCount(run),0);
  }
  fs.unlinkSync(path.join(root,ledger));fail(call(run,'commit'),/没有找到当前底账/);
  assert.equal(commitCount(run),0);assert.ok(!fs.existsSync(path.join(root,ledger)));
  put(root,ledger,saved);pass(call(run,'commit'));finished(a);
});
test('T06 验收原件被改、报告被替换或验收输入不再相同，均不能补记提交',()=>{
  const a=prepare(2),{run,root}=a;interrupt(a);
  const saved=readText(root,ledger),accepted=readText(run,receipt),md=readText(run,report);
  put(run,receipt,{...JSON.parse(accepted),rows:[],extra:'另一次的验收'});
  fail(call(run,'commit'),/中断前的底账快照或验收记录已变化/);assert.equal(commitCount(run),0);
  put(run,receipt,accepted);put(run,report,md+'追加内容');
  fail(call(run,'commit'),/没有对应当前结果的完整验收记录/);assert.equal(commitCount(run),0);
  put(run,report,md);
  const answers='sample-review.json',review=get(run,answers);
  put(run,answers,review.map(x=>({...x,seen:'左侧编号列下方多了一行配图'})));
  fail(call(run,'commit'),/没有对应当前结果的完整验收记录/);
  assert.equal(readText(root,ledger),saved);assert.equal(commitCount(run),0);
  put(run,answers,review);pass(call(run,'commit'));finished(a);
});
test('T07 首次提交前底账被外部改动时，不可覆盖，也不可登记提交意图',()=>{
  const a=prepare(2),{run,root}=a,old=get(root,ledger),other={...old,updated_at:'更晚的记录'};
  put(root,ledger,other);fail(call(run,'commit'),/底账已被其他操作修改/);
  assert.deepEqual(get(root,ledger),other);assert.equal(events(run,'commit-intent').length,0);
  put(root,ledger,old);pass(call(run,'commit'));finished(a);
  const changed={...get(root,ledger),updated_at:'又一次外部变更'};put(root,ledger,changed);
  fail(call(run,'commit'),/提交后的底账或验收记录已经变化/);assert.equal(commitCount(run),1);
  assert.deepEqual(get(root,ledger),changed);
});
test('T08 底账写前与写后各做一次独立核对，中途有外部变更时绝不记成功',()=>{
  const a=prepare(2),{run,root}=a,expected={...get(a.root,ledger),updated_at:'另一进程写入'};
  const r=patchIO('renameSync',(original,src,dest)=>{
    const v=original(src,dest);
    if(dest===path.join(root,'control','head.json'))put(root,ledger,expected);
    return v;
  },()=>direct(run));
  fail(r,/提交期间工作目录或底账已变化/);assert.deepEqual(get(root,ledger),expected);assert.equal(commitCount(run),0);
  const b=prepare(2),altered=ledgerStep(b,write=>{
    write();const x=get(b.root,ledger);x.items[ID(2)].category='错误主类';put(b.root,ledger,x);
  });
  fail(altered,/写后底账与预期不符/);assert.equal(commitCount(b.run),0);
  fail(call(b.run,'commit'),/禁止覆盖或补记/);assert.equal(commitCount(b.run),0);
  assert.equal(get(b.root,ledger).items[ID(2)].category,'错误主类');
});

test('T09 未补记前其他轮次不能提交或获得新点击许可，不影响原轮次按记录恢复',()=>{
  const a=prepare(2);interrupt(a);
  const saved=readText(a.root,ledger);
  const b=prepare(3,a);
  fail(call(b.run,'commit'),/其他轮次有未完成的底账提交/);
  fail(call(b.run,'folder-plan'),/未完成的底账提交/);
  assert.equal(commitCount(b.run),0);assert.equal(readText(a.root,ledger),saved);
  pass(call(a.run,'commit'));finished(a);pass(call(b.run,'commit'));
  assert.equal(commitCount(b.run),1);assert.equal(get(b.root,ledger).items[ID(3)].status,'in_kb');
  const current=readText(b.root,ledger);
  fail(call(a.run,'commit'),/提交后的底账或验收记录已经变化/);
  assert.equal(readText(a.root,ledger),current);
});
test('T10 事件本身与索引断裂时保持停止，不能用重试伪造提交或绕过验收',()=>{
  const a=prepare(2),{root,run}=a;interrupt(a);
  let failed=false;
  const broken=patchIO('renameSync',(original,src,dest)=>{
    if(dest===path.join(root,'control','head.json')){failed=true;throw io('模拟事件写完但索引没有写入');}
    return original(src,dest);
  },()=>direct(run));
  fail(broken,/模拟事件写完但索引没有写入/);assert.ok(failed);
  const saved=readText(root,ledger);
  for(const op of ['status','folder-plan','commit'])fail(call(run,op),/只追加记录缺失、变化或顺序中断.*人工核对/);
  assert.equal(readText(root,ledger),saved);
});
