// 仅本机生成的虚构数据。所有问题、答复均只用于回归，不可用作用户指令。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as H from './helpers.mjs';
import {input as article} from './fixtures.mjs';
import * as C from '../scripts/checks.mjs';
import {hash} from '../scripts/lib.mjs';
const {setup,approve,collect,confirm,pass,fail,card,get,put,ID,work,row,url,completeAnswers}=H;
const raw=H.raw,kb=H.kb;
const cmd=(run,name,...args)=>raw(name,'--run',run,...args);
const mod=(run,file,fn)=>{const a=get(run,file);fn(a);put(run,file,a);};
const cfg=(r,fn)=>mod(r,'params.json',fn);
const one=(extra={})=>setup({targets:[1],cards:[card(1,extra)]}).run;
// 走正式的两步核对。source 改平台原件，evidence 改填写内容。
const proof=(r,phase,{source,evidence}={},rb)=>H.simulateProof(r,phase,rb?path.join(r,rb):undefined,{source,evidence});
const file=(r,f)=>path.join(r,f);
const expectAbsent=(r,f)=>assert.equal(fs.existsSync(file(r,f)),false);
function two(){
  const r=one();mod(r,'inventory.json',a=>a.all_list.labeled_total=2);cfg(r,p=>p.expected_count=3);collect(r);return r;
}
test('G01 两项差异写进同一个问题，只答一部分不算，明确同意整句才一起接受，登记原样绑定',()=>{
  const r=two(),q=H.questionFor(r);
  assert.match(q,/同意接受上列 2 项差异（D1、D2），并向已有空间/);
  const out=pass(cmd(r,'plan'));assert.match(out,/D1【数量差异/);assert.match(out,/D2【数量差异/);
  for(const s of ['接受这1项差异，确认写入','1项都接受，确认写入','接受D1，确认写入','接受D1、D1，确认写入','接受D1、D3，确认写入','D2不接受，确认写入','同意旧卡缺项','接受全部差异，但第二项再看看','接受全部差异','2项都接受','接受D1、D2','除了D2都同意','同意，D2再说']) {
    fail(confirm(r,s),/请重新询问，不得改写原话/);expectAbsent(r,'confirmation.json');
  }
  for(const s of ['同意','确认写入','可以，都写','2项都接受，确认写入','接受这两项差异，写入吧','接受全部差异，同意写入','  接受D1、D2，确认写入这1张  ','D1到D2都接受，确认写入','同意D1和D2，确认写入']){
    pass(confirm(r,s));pass(cmd(r,'gate'));
    const c=get(r,'confirmation.json'),a=c.accepted;
    assert.equal(c.quote,s);assert.equal(a.quote,s);assert.equal(a.asked,q);assert.deepEqual(a.entries.map(x=>x.id),['D1','D2']);
    for(const d of a.entries)assert.ok(d.kind&&d.subject&&d.quantity>0);
    assert.ok(a.digest);
  }
  mod(r,'confirmation.json',a=>{a.accepted.entries.pop();a.seal=C.confirmationSeal(a);});
  fail(cmd(r,'gate'),/未解决或未明确接受/);
});
test('G02 单项日期差异，附带新条件、另指对象或反问都不算答复',()=>{
  const r=one({published:'2026-11-01'});collect(r);
  assert.match(H.questionFor(r),/同意接受上列 1 项差异（D1），并向/);
  for(const s of ['接受旧卡缺项，确认写入','接受这9项差异，确认写入','接受日期差异，按页面日期为准','接受第2项，确认写入','接受全部失效项，确认写入','接受D2，确认写入','确认不了','同意，日期改成页面上的','D1是什么？'])
    fail(confirm(r,s),/请重新询问，不得改写原话/);
  for(const s of ['接受差异，确认写入','接受D1，确认写入','1项都接受，确认写入','同意']) pass(confirm(r,s));
});
test('G03 失效项、数量、旧卡缺项和日期混在一起时，每一项都要列出，漏答一项就重问',()=>{
  const r=one();mod(r,'inventory.json',a=>{a.all_list.items.push({title:'失效占位',unavailable:true,reason:'提示内容已失效'});a.all_list.labeled_total=3;});
  collect(r);const text=pass(cmd(r,'plan'));
  assert.match(text,/D1【/);assert.match(text,/D2【/);assert.match(text,/失效占位/);
  for(const reply of ['接受失效项，确认写入','接受D1，确认写入'])fail(confirm(r,reply),/请重新询问/);
  pass(confirm(r,'接受D1和D2，确认写入'));pass(cmd(r,'gate'));
  const old=row(card(9));delete old.tags;
  const b=setup({before:[old],targets:[1],cards:[card(1,{published:'2026-11-01'})]}).run;collect(b);
  const pending=C.buildPlan(b).pendingLegacy;assert.equal(pending.length,1);
  fail(confirm(b),/缺少标签字段/);
  put(b,'legacy-review.json',{items:pending.map(x=>({...x,evidence:'已对照旧卡详情确认标签字段不存在'}))});
  fail(confirm(b,'接受这张旧卡缺项，确认写入'),/请重新询问/);
  pass(confirm(b,'全部接受，确认写入'));pass(cmd(b,'gate'));
});
test('G04 自然回复、数量和限制逐句判断，错误须指出问题分句',()=>{
  const r=setup({old:[8,9],targets:[1,2,3]}).run;collect(r);
  const say=s=>confirm(r,s);
  for(const s of ['可以，都写','确认写入3张，旧卡不动','确认写入3张，2张旧卡不动','确认写入3张，不要写入收藏夹','清单没问题，写入吧','没问题，按这个来'])pass(say(s));
  for(const s of ['写入3张，其中1张先不写','写入3张，3张旧卡不动','只写一张','对账没问题','清单没问题','确认写入3张，旧卡删除','先别写','确认写入，能撤吗','同意，换个空间','同意，其他事情我再说','先等等','确认了吗','同意开始提取'])fail(say(s),/明确同意/);
  const reason=say('写入3张，5张旧卡不动');assert.match(reason.out,/5张旧卡不动.*数量|数量.*5张旧卡不动/);
});
test('G05 同一底账下整轮复制及确认记录移用均拦截',()=>{
  const r=one(),root=path.dirname(path.dirname(r));approve(r);
  const copy=r+'-copy';fs.cpSync(r,copy,{recursive:true});
  fail(cmd(copy,'gate'),/轮次|登记/);
  pass(raw('init','--root',root,'--name','newer'));const b=path.join(root,'runs','newer');
  for(const f of ['inventory.json','targets.json','params.json','readback-before.json','batches/001.json','confirmation.json','write-plan.json'])
    put(b,f,get(r,f));
  fail(cmd(b,'gate'),/不同轮次/);
  fs.cpSync(file(r,'privacy'),file(b,'privacy'),{recursive:true});
  fail(cmd(b,'plan'),/私有证据无效/);
});
test('G06 账号身份必有结构化依据，未核实和矛盾一律拒绝',()=>{
  const r=one(),a=get(r,'inventory.json');
  for(const value of ['不是本人账号','未核实','已登录',null,{...a.account_confirmed,captcha:0},{...a.account_confirmed,same_account:false},{...a.account_confirmed,evidence:'不是本人账号'},{...a.account_confirmed,captcha:true}]){
    put(r,'inventory.json',{...a,account_confirmed:value});
    assert.ok(C.checkInventory(r).issues.some(x=>x.hard&&/账号/.test(x.msg)));
  }
  put(r,'inventory.json',a);pass(kb('inventory','--run',r));
});
test('G07 私有证据拒绝矛盾、空缺、错空间、伪造时间和事后替换',()=>{
  const r=one();collect(r);
  for(const evidence of [{space_name:'别的库'},{space_id:'wrong'},{page_location:''},{note:'待核'},{same_account:null},{checked_at:'2021-01-01'},{basis:'截图'},{basis:undefined},{page_text:'仅自己可见'},{source_file:'none.json'},{source_file:''}])
    fail(proof(one(),'before',{evidence}),/私有证据无效/);
  for(const page_text of ['仅个人浏览','个人访问','仅自己可见的空间','待核','未公开','private.png'])
    fail(proof(one(),'before',{evidence:{basis:'page_text',page_text},source:{visibility:page_text}}),/私有证据无效/);
  for(const evidence of [{page_text:'所有人可见'},{note:'设置页显示所有人可见'},{note:'知道链接的人都能看'}])
    fail(proof(one(),'before',{evidence}),/对外可见.*已停止全部/);
  cfg(r,p=>p.target.visibility={value:'private',evidence:'设置页显示所有人可见'});
  fail(confirm(r),/可见范围不再使用/);
  const ok=one();approve(ok);
  const saved=get(ok,'privacy/before.json');assert.ok(saved.checked_at && saved.run_id && saved.facts.length);
  mod(ok,'privacy/before.json',x=>x.checked_at=new Date().toISOString());
  fail(cmd(ok,'render'),/清单又变了/);
  fail(cmd(ok,'plan'),/证据缺失或被更改/);
  put(ok,'privacy/before.json',saved);pass(kb('gate','--run',ok));
  fs.appendFileSync(file(ok,'privacy/sources/'+saved.kept[0]),' ');
  fail(cmd(ok,'gate'),/清单又变了/);fail(cmd(ok,'plan'),/原件缺失或被更改/);
});
test('G08 写入、续写与最终私有检查绑定当次导出且不能用旧记录顶替',()=>{
  const r=one(),f='readback-after.json';collect(r);pass(confirm(r));
  fail(cmd(r,'render'),/privacy --phase write/);
  pass(proof(r,'write'));pass(cmd(r,'render'));fail(cmd(r,'render'),/不得复用已用证据/);
  put(r,f,[row(card(1))]);
  const resume=()=>cmd(r,'resume','--readback',file(r,f));
  fail(resume(),/privacy --phase resume/);
  pass(proof(r,'resume',{},f));
  mod(r,f,t=>t[0].id=345);
  fail(resume(),/本次导出或确认记录已变化/);
  pass(proof(r,'resume',{},f));pass(resume());fail(resume(),/不得复用已用证据/);
  pass(cmd(r,'sample'));completeAnswers(r);
  fail(cmd(r,'report'),/privacy --phase final/);pass(proof(r,'final'));pass(cmd(r,'report'));
  fs.appendFileSync(file(r,f),'\n'); // 结构不变，只替换导出字节，单独检验绑定。
  fail(cmd(r,'commit'),/私有|验收/);
});
test('G09 批次、卡片、证据和嵌套字段拼错不能忽略',()=>{
  for(const edit of [b=>b.extra=1,b=>b.cards[0].prompt='漏存',b=>b.cards[0]._previous={},b=>b.cards[0]._batch='x',b=>b.cards[0].watch.end_sen={},b=>b.cards[0].steps[0].typo='值',b=>b.cards[0].risk.reson='x']){
    const r=one();collect(r);mod(r,'batches/001.json',edit);
    fail(cmd(r,'cards'),/字段/);fail(cmd(r,'plan'),/字段/);
  }
});
test('G10 完整必须无缺口且末尾有实际观察，回看照抄不算证据',()=>{
  const c=card(1);
  for (const w of [{gaps:['中间有一段没看到']},{end_seen:{at:'0:05',seen:'屏幕显示演示结束'}},{end_seen:{at:'2:00',seen:'大概结束了'}},{note:'最后十秒黑屏看不到'},{end_seen:null}])
    assert.ok(C.checkCard({...c,watch:{...c.watch,...w}}).errors.length);
  const {run}=H.prepared();const a=completeAnswers(run);
  a.review[0].seen=a.review[0].claim;put(run,'sample-review.json',a.review);
  fail(cmd(run,'review'),/照抄|回看证据|原文/);
});
test('G11 停止跨轮生效，恢复需解除凭据和新的明确回复',()=>{
  const r=one(),root=path.dirname(path.dirname(r));approve(r);
  pass(raw('init','--root',root,'--name','other'));const o=path.join(root,'runs','other');
  for(const f of ['params.json','inventory.json','targets.json','readback-before.json','batches/001.json'])put(o,f,get(r,f));
  pass(cmd(r,'stop','--quote','先停下'));
  for(const x of [r,o])fail(kb('inventory','--run',x),/停止/);
  fail(cmd(r,'render'),/停止/);fail(cmd(r,'commit'),/停止/);
  const q=get(r,'stop-question.json').question;
  put(r,'unlock.json',{same_account:true,captcha:false,logged_in:true,evidence:'个人主页本人账号已复核，验证提示已经解除'});
  const restart=(question,answer)=>cmd(r,'unstop','--asked',question,'--quote',answer,'--evidence',file(r,'unlock.json'));
  fail(restart('上次问题','同意恢复'),/问题/);fail(restart(q,'等一下'),/恢复/);
  pass(restart(q,'同意恢复'));fail(restart(q,'同意恢复'),/停止|恢复/);
  pass(cmd(r,'inventory'));fail(cmd(r,'render'),/复核|私有|重新/);
});

test('G12 止损口令覆盖所有轮次，原账号错误不能仅切换布尔值，不能伪称已解除',()=>{
  for(const edit of [{logged_in:false},{captcha:true},{same_account:false},{evidence:'本人账号已核实但出现验证码'}]){
    const r=one(),base=get(r,'inventory.json');
    put(r,'inventory.json',{...base,account_confirmed:{...base.account_confirmed,...edit}});
    fail(cmd(r,'inventory'),/已停止/);
    put(r,'inventory.json',base);fail(cmd(r,'inventory'),/已停止.*不能继续往下做/);
    const q=get(r,'stop-question.json').question;
    const run=evidence=>{
      put(r,'fix.json',{same_account:true,logged_in:true,captcha:false,evidence});
      return cmd(r,'unstop','--asked',q,'--quote','同意恢复','--evidence',file(r,'fix.json'));
    };
    for(const note of ['本人已核实验证码仍在','已核实本人并未解除','本人已复核，账号异常','本人已复核，曾说已解除但仍在'])fail(run(note),/核实|解除/);
    pass(run('已对照本人主页重新核实，异常已解除'));pass(kb('inventory','--run',r));
  }
});
test('G13 私有核对只认最近一次，失败的尝试会让旧许可一起停用',()=>{
  const r=one();collect(r);
  const saved=get(r,'privacy/before.json'),asked=H.questionFor(r);
  fail(proof(r,'before',{evidence:{note:'待核'}}),/私有/);
  put(r,'privacy/before.json',saved);
  fail(cmd(r,'confirm','--asked',asked,'--quote','同意'),/最近一次私有核对还没有得到确认结果/);
  pass(proof(r,'before'));pass(confirm(r));
  pass(proof(r,'write'));pass(proof(r,'before'));fail(cmd(r,'render'),/清单又变了/);
  const isolated=one();put(isolated,'readback-after.json',[row(card(1))]);
  for(const phase of ['write','final','resume'])fail(cmd(isolated,'privacy','--phase',phase),/还没有得到用户回复/);
  const wrong=one();approve(wrong);put(wrong,'readback-after.json',[row(card(1))]);
  for(const phase of ['final','resume']){
    const rb=phase==='resume'?'readback-after.json':undefined;
    pass(proof(wrong,phase,{},rb));
    fail(proof(wrong,phase,{evidence:{space_id:'unit-lib-02'},source:{space:{id:'unit-lib-02',name:'我的库'}}},rb),/空间名称和稳定编号必须与目标一致/);
    fail(proof(wrong,phase,{evidence:{note:'未核实'}},rb),/私有/);
  }
});
test('G14 删除、拷贝或改写工作目录记录不能重置停机状态',()=>{
  const r=one(),root=path.dirname(path.dirname(r));approve(r);
  pass(cmd(r,'stop','--quote','暂停全部操作'));
  const events=file(root,'control/events'),last=fs.readdirSync(events).sort().at(-1),raw=get(events,last);
  put(events,last,{...raw,reason:'伪造已解除'});
  fail(cmd(r,'render'),/只追加记录/);
  fs.unlinkSync(file(events,last));fail(cmd(r,'status'),/登记|停止|中断/);
  put(events,last,raw);assert.match(pass(cmd(r,'status')),/已停止/);
  const other=root+'-moved';fs.cpSync(root,other,{recursive:true});
  fail(cmd(path.join(other,'runs','t'),'status'),/轮次|登记/);
});
test('G15 单张也要先留首张证据，改内容后自行重算本地摘要不能覆盖独立记录',()=>{
  const r=one();approve(r);
  put(r,'readback-after.json',[row(card(1))]);
  pass(cmd(r,'verify'));pass(cmd(r,'sample'));completeAnswers(r);
  pass(proof(r,'final'));fail(cmd(r,'report'),/缺少首张/);
  const f='readback-after.json';pass(proof(r,'resume',{},f));pass(cmd(r,'resume','--readback',file(r,f)));
  const {seal,...record}=get(r,'first-write.json');
  assert.ok(seal&&record.resume_proof);assert.equal(record.run_id,get(r,'run.json').run_id);
  const changed={...record,resume_proof:'0'.repeat(64)};
  put(r,'first-write.json',{...changed,seal:hash(changed)});
  fail(cmd(r,'verify'),/独立登记/);
  fs.unlinkSync(file(r,'first-write.json'));fs.unlinkSync(file(r,'first-readback.json'));
  fail(cmd(r,'verify'),/已有首张记录/);
  pass(proof(r,'resume',{},f));fail(cmd(r,'resume','--readback',file(r,f)),/已有首张记录/);
});
test('G16 制卡错链即使更正仍须明确恢复，单纯格式遗漏不登记事故',()=>{
  const r=one();collect(r);const good=get(r,'batches/001.json');
  mod(r,'batches/001.json',x=>delete x.cards[0].watch.opened_url);
  fail(cmd(r,'cards'),/opened_url/);assert.match(pass(cmd(r,'status')),/未登记停止/);
  mod(r,'batches/001.json',x=>x.cards[0].watch.opened_url=url(2));
  fail(cmd(r,'cards'),/另一条作品/);
  put(r,'batches/001.json',good);fail(cmd(r,'plan'),/已停止.*错链/);
});
test('G17 早期轮次不能复用，差异清单重排失效，混合差异可持久登记',()=>{
  const plain=two();pass(confirm(plain,'全部接受，确认写入'));
  mod(plain,'confirmation.json',a=>{a.accepted.entries.reverse();a.accepted.digest=hash(a.accepted.entries);a.seal=C.confirmationSeal(a);});
  fail(cmd(plain,'gate'),/未解决/);
  const home=path.resolve(plain,'../..'),v=get(plain,'run.json');
  v.version='2.1.4';put(plain,'run.json',v);
  const registry=file(home,'control/registry');
  put(registry,fs.readdirSync(registry)[0],v);
  for(const op of ['gate','plan','inventory','render'])fail(cmd(plain,op),/不可迁移/);
  fs.unlinkSync(file(plain,'run.json'));
  fail(cmd(plain,'gate'),/不可迁移/);
  const old=row(card(9));delete old.tags;
  const {run:r,root}=setup({before:[old],targets:[1],cards:[card(1,{published:'2026-11-01'})]});collect(r);
  const [gap]=C.buildPlan(r).pendingLegacy;
  put(r,'legacy-review.json',{items:[{...gap,evidence:'已对照平台旧卡核实没有标签字段'}]});
  pass(confirm(r,'接受D1、D2，确认写入'));pass(H.kb('render','--run',r));
  const list=[old,{id:701,...get(r,'rendered/'+ID(1)+'.json')}];
  put(r,'readback-after.json',list);pass(H.kb('sample','--run',r));completeAnswers(r);
  pass(H.kb('report','--run',r));pass(cmd(r,'commit'));
  const ledger=get(root,'ledger.json'),saved=ledger.legacy_exceptions[0];
  const audit=()=>C.audit(file(r,'readback-after.json'),[],[saved]);
  assert.equal(audit().approved.length,1);
  const original=saved.decision.digest;
  saved.decision.digest='0'.repeat(16);assert.equal(audit().approved.length,0,'清单完整但摘要无效');
  saved.decision.digest=original;
  saved.decision.entries.pop();assert.equal(audit().approved.length,0);
});

test('G18 三类内容的末尾位置、所见、缺口与完整性均须一致',()=>{
  const note=card(1,{url:url(1,'note'),kind:'note',pages:2,watch:{opened_url:url(1,'note'),text_source:'图文原页',level:'full',pages_read:[1,2],gaps:[],end_seen:{at:'第2页',seen:'右下角显示最终样张'}}});
  delete note.duration;note.key_points[0].at='第1页';note.steps[0].at=note.claims[0].at='第2页';
  for(const c of [card(1),note,article()]){
    const errors=watch=>C.checkCard({...c,watch}).errors.join('，');
    const w=c.watch;assert.equal(errors(w),'');
    assert.match(errors({...w,end_seen:{...w.end_seen,at:'0:01'}}),/位置必须/);
    for(const seen of ['页面空白，推测结束','第3段看不清','大概已结束','末页未核实','已完整看完？'])
      assert.match(errors({...w,end_seen:{...w.end_seen,seen}}),/末尾位置和实际所见/);
    assert.match(errors({...w,gaps:undefined}),/gaps/);
    assert.match(errors({...w,gaps:['开头两行不可见']}),/有缺口不能标为完整/);
    assert.match(errors({...w,note:'第3段看不清'}),/说明存在缺口/);
    const part={...w,level:'partial',gaps:[],note:'只按已读文字整理，第一句被遮挡'};
    assert.match(errors(part),/逐项写明/);part.gaps=['第一句被遮挡'];assert.equal(errors(part),'');
  }
  const a=article();a.watch={...a.watch,level:'partial',gaps:['首句被遮挡'],note:'首句被遮挡，其余可读',end_seen:null};
  assert.match(C.checkCard(a).errors.join(),/已到文末仍须/);
});
test('G19 不得把标有模拟的口令当成用户原话，旧库授权也要逐字有效',()=>{
  const r=two();
  for(const s of ['【模拟】同意写入','【模拟测试回复】全部接受，确认写入'])fail(confirm(r,s),/明确同意/);
  expectAbsent(r,'confirmation.json');
  const a=one();collect(a);cfg(a,p=>p.authorizations.existing_space='【模拟】并进我的库');fail(confirm(a),/同意|授权|并入/);
});
test('G20 对外可见与账号切换在最终阶段也要留下不能靠重填抹去的停止记录',()=>{
  for(const edit of [{evidence:{same_account:false}},{evidence:{note:'所有人可见'}},{source:{is_public:true}},{source:{shared_with:[{name:'甲',role:'viewer'}]}}]){
    const r=one();approve(r);put(r,'readback-after.json',[row(card(1))]);pass(proof(r,'final'));
    fail(proof(r,'final',edit),/已停止全部/);
    fail(proof(r,'final'),/已停止/);assert.match(pass(cmd(r,'status')),/已停止/);
  }
});
test('G21 回看实际落地地址不符会持久停止，改回原地址也不能转为提交',()=>{
  const {run}=H.prepared(),a=completeAnswers(run),x=a.review[0];
  const ok=x.opened_url;x.opened_url=url(98);put(run,'sample-review.json',a.review);fail(cmd(run,'review'),/错链/);
  x.opened_url=ok;put(run,'sample-review.json',a.review);
  assert.match(pass(cmd(run,'status')),/已停止.*回看错链/);
  fail(cmd(run,'commit'),/停止/);
});

test('G22 重复传入原话、问题或漏引号截断的否定分句必须拒绝',()=>{
  const r=one();collect(r);const q=H.questionFor(r);
  const run=(...a)=>cmd(r,'confirm','--asked',q,...a);
  for(const argv of [
    ['--quote','不要','--quote','继续吧'],['--quote=不要','--quote=确认写入'],
    ['--quote','写入吧','不要写入'],['--asked','盘点完了吗？','--quote','继续吧']]){
    fail(run(...argv),/重复|多余/);expectAbsent(r,'confirmation.json');
  }
  const quote='  好的，继续  ';pass(run('--quote',quote));assert.equal(get(r,'confirmation.json').quote,quote);
});
test('G23 批次原链接本身已换成另一个作品，不能只靠正确落地掩盖错链',()=>{
  const r=one();collect(r);const b=get(r,'batches/001.json');
  mod(r,'batches/001.json',o=>o.cards[0].url=url(88));
  fail(cmd(r,'cards'),/原链接/);put(r,'batches/001.json',b);
  assert.match(pass(cmd(r,'status')),/已停止.*错链/);fail(cmd(r,'plan'),/已停止/);
});
test('G24 简短同意只能回答 plan 给出的那一句问题，提前征求或自拟的问题一律不算',()=>{
  const r=one();collect(r);const q=H.questionFor(r);
  const say=asked=>cmd(r,'confirm','--asked',asked,'--quote','好的，继续');
  for(const s of ['盘点清单完成，可以开始制卡吗？','盘点之后是否逐条观看提取？','可以入库吗？','清单出来了，写入吗？','对账清单是否可以添加到抖音已有收藏夹？',q+'\n顺便放进收藏夹可以吗？'])fail(say(s),/asked|末行/);
  fail(cmd(r,'confirm','--quote','好的'),/缺少 --asked/);
  expectAbsent(r,'confirmation.json');pass(say(q));
});
