// 独立手写的三段示例与回读。没有真实文章、用户原话或账号。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {kb,ID,url,work,list,put,get,pass,fail,setup,approve,collect,confirm,completeAnswers} from './helpers.mjs';
import * as C from '../scripts/checks.mjs';
import {parseLink,parseAt} from '../scripts/lib.mjs';

import {link,id,item,input,incoming} from './fixtures.mjs';
const make=(c=input())=>{
  const x=setup({targets:[8],cards:[c]});
  const inv=get(x.run,'inventory.json');inv.all_list.items=[item];put(x.run,'inventory.json',inv);
  put(x.run,'targets.json',{items:[item]});return x;
};
const cmd=(run,name,...args)=>kb(name,'--run',run,...args);
const errors=c=>C.checkCard(c).errors.join('，');
const closed=(run,data,regex)=>{
  put(run,'readback-after.json',[data]);
  fail(cmd(run,'verify'),regex);fail(cmd(run,'resume','--readback',path.join(run,'readback-after.json')),regex);
};
test('E01 文章从盘点、对账、制卡、渲染、转换到回读、抽题、搜索和底账',()=>{
  const {run,root}=make();
  assert.equal(parseLink(link,true).type,'article');
  assert.match(pass(cmd(run,'inventory')),/文章 1/);
  pass(kb('inventory','--run',run));assert.match(pass(cmd(run,'targets')),/文章/);
  pass(kb('targets','--run',run));assert.match(pass(cmd(run,'cards')),/文章完整读完 1/);
  const plan=pass(cmd(run,'plan'));assert.match(plan,/文章完整读完 1/);assert.match(plan,/为样张建立索引/);
  pass(confirm(run));pass(cmd(run,'render'));
  const {id:internal,...payload}=incoming();
  assert.deepEqual(get(run,'rendered/'+id+'.json'),payload);
  assert.doesNotMatch(payload.rawMarkdown,/时长|undefined|已读页/);
  put(run,'orig.json',{cards:[incoming()],total:1});
  pass(kb('convert','--kb',path.join(run,'orig.json'),'--total','1','--out',path.join(run,'readback-after.json')));
  pass(cmd(run,'resume','--readback',path.join(run,'readback-after.json')));
  pass(cmd(run,'verify'));pass(cmd(run,'sample'));const {review,s,search}=completeAnswers(run);
  assert.equal(s.review[0].at,'第1段');assert.equal(s.review[0].url,link);
  assert.ok(search.keywords.every(q=>q.ids.includes(id)));pass(cmd(run,'search'));
  put(run,'sample-review.json',[{...review[0],opened_url:url(8)}]);fail(cmd(run,'review'),/类型/);
  put(run,'sample-review.json',[{...review[0],opened_url:url(9,'article')}]);fail(cmd(run,'review'),/另一条/);
  put(run,'sample-review.json',[{...review[0],at:'第2段'}]);fail(cmd(run,'review'),/格式/);
  const blank={...review[0]};delete blank.at;put(run,'sample-review.json',[blank]);fail(cmd(run,'review'),/段落|格式/);
  put(run,'sample-review.json',[{...review[0],seen:'第1段说明样张选择条件，已对照原文'}]);pass(cmd(run,'review'));
  fail(cmd(run,'report'),/工作目录已停止/);fail(cmd(run,'commit'),/已停止/);
  put(run,'unlock.json',{logged_in:true,captcha:false,same_account:true,evidence:'本人已复核文章链接和原文，错链已解除'});
  pass(cmd(run,'unstop','--asked',get(run,'stop-question.json').question,'--quote','同意恢复','--evidence',path.join(run,'unlock.json')));
  pass(cmd(run,'review'));assert.match(pass(cmd(run,'report')),/文章完整读完 1/);pass(cmd(run,'commit'));
  const entry=get(root,'ledger.json').items[id];assert.equal(entry.url,link);assert.equal(entry.internalId,String(internal));
});
test('E02 文章逐段覆盖和文末证据不可互相替代，禁止伪造视频或图文观看记录',()=>{
  assert.equal(errors(input()),'');
  for(const [key,v] of [['paragraphs_read',[1,3]],['paragraphs_read',[1,1,3]],['paragraphs_read',[1,2,3,4]],
    ['paragraphs_read',[]],['paragraphs_read',[1,'2',3]],['paragraphs_read',[3,2,1]],['paragraphs_read',null],
    ['end_reached',false],['end_reached','true'],['end_evidence',''],['end_evidence','已读完'],['text_source','AI 总结'],
    ['text_source','视频字幕'],['level','text_only'],['level','chapters'],['pages_read',[1]],['frames',['0:00']],
    ['text_ranges',[['0:00','0:15']]],['audio_heard',true]]){
    const a=input();a.watch[key]=v;assert.ok(errors(a),key+' '+JSON.stringify(v));
  }
  // 不引用漏掉的中段，避免位置校验替完整覆盖测试兜底。
  const missing=input();missing.watch.paragraphs_read=[1,3];missing.steps='未提及';missing.claims='未提及';
  assert.match(errors(missing),/逐段覆盖/);
  const noEnd=input();noEnd.watch.end_reached=false;delete noEnd.watch.end_evidence;
  assert.match(errors(noEnd),/到达文末/);
  for(const extra of [{paragraphs:0},{paragraphs:2.5},{paragraphs:null},{duration:'0:10'},{pages:3}]){
    assert.ok(errors({...input(),...extra}),JSON.stringify(extra));
  }
});
test('E03 段落范围逐段核实，不许把时间、页码、待核、章节当作文章位置',()=>{
  assert.deepEqual(parseAt('第2段'),{paragraph:2,last:2});
  assert.deepEqual(parseAt('第1段至第3段'),{paragraph:1,last:3});
  for(const field of ['steps','key_points','claims'])for(const at of ['p2','第2页','章节：示例','0:05','第0段','第4段','第3至2段','待核','',undefined,'第1至9007199254740992段']){
    const a=input();a[field][0].at=at;assert.match(errors(a),/位置|段落|第.+段|没有写/,field+' '+at);
  }
  const b=input();b.watch.level='partial';b.watch.gaps=['第2段未读取'];b.watch.note='只核对开头和末尾';b.watch.paragraphs_read=[1,3];
  b.claims='未提及';b.steps[0].at='第1至3段';assert.match(errors(b),/未读|未核对|已读/);
  b.steps[0].at='第3段';assert.equal(errors(b),'');
  for(const kind of ['video','note']) {
    const a={...input(),kind,url:url(8,kind),pages:2,duration:'0:10',watch:{level:'partial',note:'只看一部分',opened_url:url(8,kind),pages_read:[1]}};
    assert.match(errors(a),/段落.*文章|文章.*段落/);
  }
});
test('E04 文章部分阅读写出缺口，段数未知不造总数，不得误报完整',()=>{
  const a=input();a.watch={...a.watch,level:'partial',gaps:['第3段起没有读到'],end_seen:null,paragraphs_read:[1,2],end_reached:false,note:'只读了前两段，文末未打开'};
  delete a.watch.end_evidence;a.steps='未提及';
  assert.equal(errors(a),'');
  const {run}=make(a);approve(run);
  const expected=incoming();
  expected.steps='未提及';
  expected.rawMarkdown=expected.rawMarkdown.replace('完整读完','未读完。只读了前两段，文末未打开')
    .replace('已读段落 1、2、3，文末依据 末段以“另存索引表”结束，下面是评论区','已读段落 1、2，未读段落 3，未到文末')
    .replace('- 另存索引表（第2至3段）','未提及');
  assert.equal(get(run,'rendered/'+id+'.json').rawMarkdown,expected.rawMarkdown);
  put(run,'readback-after.json',[expected]);pass(cmd(run,'verify'));
  for(const remove of ['未读段落 3','只读了前两段，文末未打开','未到文末'])
    closed(run,{...expected,rawMarkdown:expected.rawMarkdown.replace(remove,'')},/rawMarkdown|阅读情况/);
  assert.match(pass(cmd(run,'cards')),/文章完整读完 0.*未读完 1/);
  const b={...a,paragraphs:null};assert.equal(errors(b),'');assert.match(C.renderCard(b),/总段数待核/);
  b.watch.note='';assert.match(errors(b),/说明|写明/);
});
test('E05 文章 ID 与类型贯穿盘点和回读，禁止同号视频替代、模糊落地或短链',()=>{
  const unknown='https://www.douyin.com/?modal_id='+id;
  for(const u of [url(8),url(8,'note'),url(9,'article'),unknown,'https://v.douyin.com/short/']){
    const a=input();a.watch.opened_url=u;assert.ok(errors(a),u);
    assert.ok(errors({...input(),url:u}),u);
  }
  const {run}=make();let inv=get(run,'inventory.json');
  inv.folders=[{name:'试验',folder_id:'11',...list([8])}];put(run,'inventory.json',inv);
  fail(cmd(run,'inventory'),/类型/);
  inv.folders=[];put(run,'inventory.json',inv);pass(kb('inventory','--run',run));
  put(run,'targets.json',{items:[work(8)]});fail(cmd(run,'targets'),/类型/);
  put(run,'targets.json',{items:[item]});pass(kb('targets','--run',run));
  const fake={...input(),url:url(8),kind:'video',duration:'0:10',watch:{level:'full',opened_url:url(8),text_source:'字幕',frames:['0:00','0:10'],text_ranges:[['0:00','0:10']]}};
  delete fake.paragraphs;
  for(const k of ['key_points','claims','steps'])fake[k][0].at='0:01';
  put(run,'batches/001.json',{cards:[fake]});fail(cmd(run,'cards'),/类型/);
  put(run,'batches/001.json',{cards:[input()]});pass(confirm(run));pass(cmd(run,'render'));
  closed(run,{...incoming(),sourceUrl:url(8)},/类型|sourceUrl/);
  closed(run,{...incoming(),rawMarkdown:incoming().rawMarkdown.replace('第1段','第2段')},/rawMarkdown|知识点/);
  closed(run,{...incoming(),rawMarkdown:incoming().rawMarkdown.replace('下面是评论区','')},/rawMarkdown/);
});
test('E06 旧轮次跳过的文章可以重新走三次确认，已有同 ID 卡不能重复新增',()=>{
  const {root,run}=make(),ledger=get(root,'ledger.json');
  ledger.items[id]={id,status:'skipped',reason:'当时不支持文章'};put(root,'ledger.json',ledger);
  pass(kb('inventory','--run',run));assert.equal(C.checkTargets(run).new.length,1);pass(kb('targets','--run',run));pass(confirm(run));
  pass(cmd(run,'render'));put(run,'readback-after.json',[incoming()]);pass(cmd(run,'verify'));
  const b=make(),p=get(b.root,'ledger.json');p.items[id]={id,url:link,status:'in_kb',internalId:'308'};
  put(b.root,'ledger.json',p);put(b.run,'readback-before.json',[incoming()]);
  collect(b.run);assert.equal(C.checkTargets(b.run).existing.length,1);
  fail(cmd(b.run,'cards'),/提取名单/);
});

test('E07 近期增量里旧底账跳过的文章按待补条目计数，不拿它作已入库边界',()=>{
  const {root,run}=make(),ledger=get(root,'ledger.json');
  ledger.items[id]={id,status:'skipped',reason:'上次未支持文章'};put(root,'ledger.json',ledger);
  const p=get(run,'params.json');p.expected_count=1;put(run,'params.json',p);
  const inv=get(run,'inventory.json');inv.scope='recent';put(run,'inventory.json',inv);
  assert.deepEqual(C.checkInventory(run).issues,[]);pass(kb('inventory','--run',run));pass(kb('targets','--run',run));
  assert.equal(C.buildPlan(run).plan.new[0],id);
});
test('E08 自相矛盾的完读记录、模糊文末、非文字正文来源与畸形证据均须拦住',()=>{
  const conflict=input();conflict.watch.note='只读了文章的前半部分';
  assert.match(errors(conflict),/完整阅读与范围说明矛盾/);
  for(const over of [{note:'只读了文章的前半部分'},{note:'文章还没有读完'},{end_evidence:'还未到文末，未看到结尾'},
      {end_evidence:'已经到达文末'},{end_evidence:'看到了文末'},{text_source:['文章正文']},{frames:123},
      {chapters:1},{text_ranges:{}},{paragraphs_read:[1,2,2]}]){
    const a=input();Object.assign(a.watch,over);assert.ok(errors(a),JSON.stringify(over));
  }
  const a=input();a.watch.end_evidence='末段小标题是“本次练习”，下方出现作者信息';
  assert.equal(errors(a),'');
  const b=input();b.watch={...b.watch,level:'partial',gaps:['第2段起未核对'],end_seen:null,paragraphs_read:[1],note:'只看了几段，没有核对结尾',end_reached:false};
  delete b.watch.end_evidence;b.steps=b.claims='未提及';b.paragraphs=1000000000;
  assert.equal(errors(b),'');assert.match(C.renderCard(b),/未读段落 2至1000000000/);
});
