// 虚构样本仅供本地测试。通过的对照先于反例，逐项核对拒绝的原因和持久化结果。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {setup,approve,collect,confirm,pass,fail,card,get,put,ID,url,row,completeAnswers,prepared,kb,raw,TMP,simulateProof} from './helpers.mjs';
import {proposed,read,input} from './fixtures.mjs';
import * as C from '../scripts/checks.mjs';
import {state,accountOK,accountIncident} from '../scripts/state.mjs';
import {copied} from '../scripts/observations.mjs';
import {spawnSync} from 'node:child_process';
import {mapping} from '../scripts/muse.mjs';
const cmd=(r,name,...args)=>raw(name,'--run',r,...args);
const exists=(r,f)=>fs.existsSync(path.join(r,f));
const save=(r,f,obj)=>{put(r,f,obj);return path.join(r,f);};
const change=(r,f,edit)=>{const x=get(r,f);edit(x);put(r,f,x);};
const acceptance='acceptance.json',reviewFile='sample-review.json';
const specific=[
  '日期目录下方展示四张按拍摄日排列的样张',
  '月份标签右侧有本月的两张缩略图',
  '地点列表里按城市排列文件夹，右边是数量'
];
function three(){
  const ns=[1,2,3],cards=ns.map(n=>proposed(n)),rows=ns.map(read);
  const claims=['按日期建目录','按月份整理样张','按拍摄地点归档'];
  for(const [i,c] of cards.entries()){
    c.key_points[0].text=claims[i];
    for(const k of ['corePoints','rawMarkdown'])rows[i][k]=rows[i][k].replace('按日期建目录',claims[i]);
  }
  const {run:r,root}=setup({targets:ns,cards});approve(r);
  pass(kb('resume','--run',r,'--readback',save(r,'first.json',rows.slice(0,1))));
  put(r,'readback-after.json',rows);pass(cmd(r,'verify'));pass(cmd(r,'sample'));
  const {review}=completeAnswers(r);assert.equal(review.length,3);
  for(const x of review)x.seen=specific[claims.indexOf(x.claim)];
  put(r,reviewFile,review);pass(cmd(r,'review'));pass(cmd(r,'search'));pass(kb('report','--run',r));
  return {r,root,review};
}
test('Q01 三张勾选相符却说没看清，回看、验收与提交分别拦截，恢复真实观察可提交',()=>{
  const {r,root,review}=three(),original=get(root,'ledger.json');
  for(const seen of ['画面模糊，没看清这里','大概差不多','我没打开原片核对','可能在这里','没有看清，但确认无误','我还需要本人核实','其实我没点开原文','未仔细看便确认','没有来得及核实']){
    put(r,reviewFile,review.map(x=>({...x,seen})));
    const result=fail(cmd(r,'review'),/具体回看证据/);
    for(const x of review)assert.ok(result.includes(x.id),x.id);
  }
  put(r,reviewFile,review.map(x=>({...x,seen:'画面模糊，没看清这里'})));
  fail(cmd(r,'report'),/具体回看证据/);assert.equal(get(r,acceptance).passed,false);
  fail(cmd(r,'commit'),/回看还没有通过/);assert.deepEqual(get(root,'ledger.json'),original);
  put(r,reviewFile,review);pass(cmd(r,'report'));pass(cmd(r,'commit'));
  assert.equal(Object.keys(get(root,'ledger.json').items).length,3);
});
test('Q02 观察逐条比较，重复套话换空格和标点仍拦截，不要求同一位置的画面互相矛盾',()=>{
  const {r,review}=three(),line='页面左侧展示编号清单';
  const other='右侧按城市列出文件夹';
  for(const words of [[line,line,line],[line,line+'！','页面 左侧展示编号清单。'],[line,line,other],['0:04 '+line,'0:09 '+line,other],['第1张'+line,'第2张'+line,'第3张'+line]]){
    put(r,reviewFile,review.map((x,i)=>({...x,seen:words[i]})));
    fail(cmd(r,'review'),/写了相同的观察，或只换了时间和序号/);
    fail(cmd(r,'commit'),/回看还没有通过/);
  }
  put(r,reviewFile,review);pass(cmd(r,'review'));
});
test('Q03 去掉题干、位置和复述前缀后仍需独立观察，指出画面细节的引用可以通过',()=>{
  const {run:r}=prepared(),{review}=completeAnswers(r);const q=review[0];pass(cmd(r,'review'));
  const check=seen=>{put(r,reviewFile,[{...q,seen}]);return cmd(r,'review');};
  pass(check('画面右下角出现两列勾选框，原话为“'+q.claim+'”'));
  for(const seen of [q.claim,'看到：'+q.claim,'我看到“'+q.claim+'”。',q.at+' 原片字幕显示：'+q.claim,
    '重新打开原文，看到 '+q.claim+'，确认无误','看到：'+q.claim+'，'+q.claim]){
    assert.equal(copied(seen,q),true,seen);fail(check(seen),/照抄题目/);
  }
  for(const seen of ['“原话写完了就行”','打开后画面与卡片一致','我已核对','全部一致'])fail(check(seen),/具体回看证据/);
  pass(check('片尾字幕写着“你学会了吗？”，下面有两栏勾选框'));
});
test('Q04 引号内的字幕、图文和末段可含疑问及推测词，外部自认未读清仍拦',()=>{
  const v=card(1),a=input();
  const n=card(2,{kind:'note',url:url(2,'note'),pages:2,watch:{gaps:[],level:'full',opened_url:url(2,'note'),text_source:'图文原页',pages_read:[1,2],end_seen:{at:'第2页',seen:'末页显示双列图表'}}});
  delete n.duration;n.key_points[0].at='第1页';n.steps[0].at=n.claims[0].at='第2页';
  for(const c of [v,n,a]){
    const errors=seen=>C.checkCard({...c,watch:{...c.watch,end_seen:{...c.watch.end_seen,seen}}}).errors;
    assert.deepEqual(errors(c.watch.end_seen.seen),[]);
    for(const quote of ['“你学会了吗？”','「应该先做哪一步？」','『可能用不到』','"不到三分钟?"',"'需要验证吗？'"]){
      const line=c.kind==='article'?'末段写着':c.kind==='note'?'末页写着':'片尾字幕写着';
      assert.deepEqual(errors(line+quote),[],quote);
      assert.match(errors(line+quote+'，但我没看清').join(),/末尾位置和实际所见/);
      assert.match(errors(quote).join(),/末尾位置和实际所见/);
    }
    for(const s of ['我可能看到结尾了','片尾写着“你学会了吗？','我还没看完','没看清这里','页面空白'])assert.match(errors(s).join(),/末尾位置和实际所见/);
  }
  a.watch.text_source='原文';
  a.watch.end_evidence='最后一段写着“可能不到五分钟？”，下面是评论入口';
  a.watch.note='最后一句是“应该先做哪一步？”';assert.deepEqual(C.checkCard(a).errors,[]);
  a.watch.end_evidence+='，我没打开正文';assert.match(C.checkCard(a).errors.join(),/到达文末须写下可核实的具体观察/);
});
test('Q05 账号本人证据排除推测、待确认和昵称矛盾，异常出现时停止',()=>{
  const {run:r}=setup({targets:[1]});const original=get(r,'inventory.json').account_confirmed;
  assert.equal(accountOK(original),true);pass(kb('inventory','--run',r));
  for(const evidence of ['看起来是本人账号','核对头像后看起来是本人账号','尚需本人确认','头像一致，但昵称不同','已与本人核对，应该是同一个账号','好像与本人一致','账号和本人似乎相符','头像一致，昵称不一样','刚刚没有打开本人主页核对','本人账号是否相符？']){
    assert.equal(accountOK({...original,evidence}),false,evidence);
  }
  change(r,'inventory.json',i=>i.account_confirmed.evidence='看起来是本人账号');
  fail(kb('inventory','--run',r),/账号缺少本人核实依据/);
  change(r,'inventory.json',i=>i.account_confirmed.evidence='头像一致，但昵称不同');
  fail(kb('inventory','--run',r),/账号与本人不符.*停止/);assert.ok(state(r).stopped);
});
test('Q06 恢复须有复核与解除的具体依据，推测或引用他人解除声明均不解锁',()=>{
  const {run:r}=setup({targets:[1]});
  const start=()=>{pass(cmd(r,'stop','--quote','检查时触发提示'));return get(r,'stop-question.json').question;};
  const resume=(q,evidence)=>cmd(r,'unstop','--asked',q,'--quote','确认恢复','--evidence',
    save(r,'restore.json',{same_account:true,logged_in:true,captcha:false,evidence}));
  const good='重新核实本人主页，原验证提示已解除';
  pass(resume(start(),good));const q=start();
  for(const text of ['本人已核实，应该已解除了','已复核本人身份，好像已解决','本人主页已核实，尚需确认是否已解除','已核实本人账号，客服说“已解除”','已核实本人，验证码还在，之前提示已解除']){
    fail(resume(q,text),/解除的依据/);assert.ok(state(r).stopped);
  }
  pass(resume(q,good));assert.equal(state(r).stopped,null);
});
test('Q07 旧卡缺项必须有逐卡依据，未打开的自述和已接受字样均不能替代',()=>{
  const old=read(9);delete old.tags;
  const {run:r}=setup({before:[old],targets:[1]});collect(r);
  fail(cmd(r,'plan'),/缺少标签字段/);
  const [gap]=get(r,'legacy-pending.json').items;
  const input=evidence=>put(r,'legacy-review.json',{items:[{...gap,evidence}]});
  const good='重开旧卡详情，原始导出和详情均没有标签字段';
  input(good);assert.match(pass(cmd(r,'plan')),/D1【旧卡缺项/);
  for(const text of ['没有打开核对','没打开原卡，已经接受','已核对无误','应该没标签','这张卡没有实际核实','“已核实原记录”','本人尚需确认']){
    input(text);fail(cmd(r,'plan'),/请逐张核实/);
    fail(confirm(r),/请逐张核实/);
  }
  input(good);pass(confirm(r));
});
test('Q08 额外命中逐张打开核对后写进报告，不再追加询问，推测或没打开仍不通过',()=>{
  const old=read(9);old.title='历史照片';old.author='另一位作者';
  const {run:r}=setup({targets:[1],before:[old]});approve(r);
  put(r,'readback-after.json',[old,row(card(1))]);pass(kb('sample','--run',r));
  const {search}=completeAnswers(r),q=search.keywords.find(x=>x.ids.length===1 && x.ids[0]===ID(1));
  assert.ok(q,'选中只预期一张卡的关键词');
  assert.deepEqual(q.ids,[ID(1)]);q.ids.push(ID(9));q.reported_total=2;
  const check=evidence=>{
    q.extra_reviews=[{id:ID(9),evidence}];put(r,'search-results.json',search);
    return cmd(r,'search');
  };
  const good='已打开历史照片卡核对编号，命中原因是标题近义词';
  for(const text of ['应该是同一个词，没打开看','没打开看','没有打开核对','我已经核实','大概是同名','可能是词义相同','“应该核实这一张”']){
    fail(check(text),/逐张记录一次实际核实依据/);
  }
  assert.match(pass(check(good)),/额外命中 1 张，已逐张核实.*标题近义词/);
  fail(check('没有打开核实'),/逐张记录一次实际核实依据/);
  fail(cmd(r,'commit'),/搜索还没有通过/);
});

test('Q09 滑块、身份和安全验证、操作频繁、风控、验证码及登录失效逐项停止整目录',()=>{
  const ok='与本人核对一致，页面无验证提示';
  const warnings=['页面要求滑块验证','请滑动拼图完成验证','提示操作频繁请稍后再试','操作过于频繁','操作频繁',
    '页面要求安全验证','提示身份验证','要求验证身份','请进行人机校验','本次登录已过期','登录失效','登录过期','请重新登录，登录已过期','风控','出现验证码',
    '页面提示“异常访问”','访问频繁','请求过于频繁','请求遭到限流','风 控','请稍后再试','页面无验证提示，随后出现滑块',
    '请拖动拼图','正在进行安全检测','当前访问受限','账号存在安全风险','需要短信校验','请完成图形验证','滑块提示已解除，随后要求短信验证'];
  for(const text of warnings){
    const {run:r,root}=setup({targets:[1]});
    pass(raw('init','--root',root,'--name','other'));const b=path.join(root,'runs','other');
    const inv=get(r,'inventory.json');
    inv.account_confirmed.evidence=ok;
    for(const x of [r,b]){put(x,'params.json',get(r,'params.json'));put(x,'inventory.json',inv);pass(kb('inventory','--run',x));}
    for(const evidence of [text,ok+'，'+text]){
      const value={...inv.account_confirmed,evidence};
      assert.match(accountIncident(value)??'',/验证|过期|风控/,text);
      assert.equal(accountOK(value),false,text);
    }
    change(r,'inventory.json',i=>i.account_confirmed.evidence=ok+'，'+text);
    fail(kb('inventory','--run',r),/账号.*(?:验证|过期|风控).*已停止全部轮次/);
    const stopped=state(r).stopped;assert.ok(stopped,text);
    put(r,'inventory.json',inv);
    for(const x of [r,b]){fail(kb('inventory','--run',x),/工作目录已停止/);assert.equal(state(x).stopped.id,stopped.id);}
    fail(raw('ledger','--root',root,'--empty'),/工作目录已停止/);
  }
});
test('Q10 无提示和已解除分开判断，局部否定或错误布尔值掩盖不了后来的异常',()=>{
  const {run:r}=setup({targets:[1]});const a=get(r,'inventory.json').account_confirmed;
  for(const evidence of ['本人主页核对一致，未出现验证码','核对本人头像相符，无滑块验证','本人主页已核实，安全验证已解除','本人主页已核实，滑块验证提示已消失','本人主页已核实，滑块提示已解除','本人主页已核实，滑块已消失','本人主页核对一致，未见安全检测提示']){
    assert.equal(accountIncident({...a,evidence}),null,evidence);assert.equal(accountOK({...a,evidence}),true,evidence);
  }
  for(const data of [{captcha:true,evidence:'本人核实，未出现验证码'},{page_location:'本人主页安全验证弹窗'},
    {evidence:'本人主页已核实，没有出现验证码，但风控仍在'},{evidence:'本人头像核对一致，滑块已解除，后来要求身份验证'}]){
    assert.match(accountIncident({...a,...data})??'',/验证|风控/);
  }
  const check=evidence=>simulateProof(r,'before',undefined,{evidence});
  pass(check({note:'本人账号，页面无验证提示'}));
  fail(check({note:'昵称一致，弹出安全验证'}),/私有核对出现验证或风控.*已停止/);assert.ok(state(r).stopped);
});
// 正式包里没有任何测试专用编号、文案或开关。测试走的就是正式核对。
test('Q11 普通编号按平台原件判断，示例和虚构资料一律不能作证，改空间编号也换不来特殊待遇',()=>{
  const {run:r}=setup({targets:[1],ready:false});collect(r);
  const target=(space_id,space_name='离线演示库')=>change(r,'params.json',p=>{p.target={platform:'Muse',space_id,space_name,mode:'existing_space',existing_categories:['工具']};});
  for(const id of ['space-fixture','space-fixture-cli','space-example','workspace-fixture']){
    target(id);fail(simulateProof(r,'before'),/示例和测试资料不能作为证据/);fail(cmd(r,'plan'),/没有证据证明目标空间是私有的/);
    assert.ok(!exists(r,'privacy/before.json'));
  }
  target('s1');
  fail(simulateProof(r,'before',undefined,{source:{note:'【虚构测试空间】仅自己可见'}}),/示例和测试资料不能作为证据/);
  pass(simulateProof(r,'before'));pass(cmd(r,'plan'));pass(confirm(r));pass(kb('render','--run',r));
  const names=fs.readdirSync(new URL('../scripts/',import.meta.url)).map(n=>fs.readFileSync(new URL('../scripts/'+n,import.meta.url),'utf8')).join('\n');
  assert.ok(!/fixture_private_texts\s*[.:]|NODE_ENV|DYKB_TEST/.test(names),'正式脚本不得含测试开关');
});
test('Q12 往配置里登记文案名单不再有用，旧名单会被直接拒绝',()=>{
  assert.ok(!('private_texts' in mapping)&&!('fixture_private_texts' in mapping));
  const dir=fs.mkdtempSync(path.join(TMP,'config-'));
  for(const n of ['scripts','config'])fs.cpSync(new URL('../'+n,import.meta.url),path.join(dir,n),{recursive:true});
  const file=path.join(dir,'config','muse-fields.json'),c=JSON.parse(fs.readFileSync(file,'utf8'));
  const start=()=>spawnSync(process.execPath,[path.join(dir,'scripts','kb.mjs'),'--help'],{encoding:'utf8'});
  assert.equal(start().status,0);
  for(const key of ['private_texts','fixture_private_texts']){
    fs.writeFileSync(file,JSON.stringify({...c,[key]:['仅自己可见']}));
    const got=start();assert.notEqual(got.status,0);assert.match(got.stderr,/不再用文案名单判断私有/);
  }
});
