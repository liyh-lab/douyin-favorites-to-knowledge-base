// 预期正文逐字手写。没有调用渲染器生成回读。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ID,url,card,setup,approve,collect,confirm,kb,put,get,fail,pass,TMP,SPACE} from './helpers.mjs';
import {checkCard,renderFields} from '../scripts/checks.mjs';
import {fieldProblems} from '../scripts/muse.mjs';
const fence=['```python','if foo:','    first()','','    second()','```'].join('\n');
const fixed=(key,body)=>{
  const c=card(1), tag={key_points:'0:40',steps:'1:10',claims:'1:30'};
  if(key==='promptText')c.promptText=body;else c[key][0].text=body;
  const part=(k,original)=>key===k?'- 位置 '+tag[k]+'\n\n'+body:original;
  const corePoints=part('key_points','- 要点甲1：先列清单再动手（0:40）');
  const steps=part('steps','- 第一步打开设置1（1:10）');
  const claims=part('claims','- 作者说效率翻倍1（1:30）');
  const promptText=key==='promptText'?body:'';
  const rb={id:101,title:'作品1',author:'作者1',category:'工具',sourceUrl:url(1),keywords:'',tags:[],corePoints,steps,useCase:'新手',promptText,
    rawMarkdown:`一句话摘要：第1条的摘要

## 基础信息
- 标题：作品1
- 作者：作者1
- 发布日期：2026-12-01
- 时长：2:00
- 原链接：${url(1)}
- 作品 ID：${ID(1)}
- 来源收藏夹：未入夹
- 主分类：工具
- 观看情况：完整看完
- 所据材料：字幕

## 核心知识点
${corePoints}

## 关键步骤或模板
${steps}${promptText?'\n\n### 可复用提示词\n'+promptText:''}

## 适用场景
新手

## 局限与时效
只适用于当前版本

## 事实核查
**作者宣称**
${claims}

**已核实事实**
无

## 风险标注
无
`};
  return {c,rb};
};
test('J01 围栏居中及收尾四个位置，逐列手写预期，首张和最终回读一致',()=>{
  for(const key of ['key_points','steps','claims','promptText'])for(const code of [fence,'说明\n'+fence+'\n尾注']){
    const {c,rb}=fixed(key,code),{run}=setup({targets:[1],cards:[c]});approve(run);
    const fields=get(run,'rendered/'+ID(1)+'.json');
    assert.ok(fields.rawMarkdown===rb.rawMarkdown,key+' 位置或原文变化');
    for(const k of ['corePoints','steps','promptText'])assert.equal(fields[k],rb[k]);
    assert.deepEqual(fieldProblems(fields,{...fields,rawMarkdown:rb.rawMarkdown.trimEnd()}),[]);
    for(const k of [key==='key_points'?'corePoints':key,'rawMarkdown']){
      if(k==='claims')continue;
      for(const [a,b] of [['    first','  first'],['\n\n    second','\n    second']]){
        const errors=fieldProblems(fields,{...fields,[k]:rb[k].replace(a,b)});
        assert.ok(errors.some(x=>x.includes(k)&&x.includes('首处')),k+' 差异定位');
      }
    }
    put(run,'first.json',[rb]);pass(kb('resume','--run',run,'--readback',path.join(run,'first.json')));
    put(run,'readback-after.json',[rb]);pass(kb('verify','--run',run));
  }
});
test('J02 未闭合围栏、不同长度和标记，普通条目保留旧格式',()=>{
  for(const key of ['key_points','steps','claims','promptText']){
    for(const text of ['```\ncode','````js\nx\n```','~~~test\nx\n```']){
      const {c}=fixed(key,text);assert.ok(checkCard(c).errors.some(x=>x.includes('围栏')));
    }
  }
  assert.equal(renderFields(card(1)).steps,'- 第一步打开设置1（1:10）');
  const m=card(1);m.steps[0].text='第一行\n第二行';
  assert.equal(renderFields(m).steps,'- 位置 1:10\n\n第一行\n第二行');
});
const sha=data=>createHash('sha256').update(data).digest('hex');
function pages(){
  const dir=fs.mkdtempSync(path.join(TMP,'pages-'));
  const index={space_id:SPACE,total_before:3,total_after:3,total_source:'空间顶部全库总数',end_evidence:'第三页底部已没有下一页',pages:[]};
  for(let n=1;n<=3;n++){
    const file='page-'+n+'.json', card={...fixed('steps',fence).rb,id:100+n,sourceUrl:url(n),title:'模拟'+n};
    const data=JSON.stringify({cards:[card],total:3});
    put(dir,file,data);index.pages.push({file,page:n,rows:1,last:n===3,sha256:sha(data)});
  }
  return {dir,index};
}
test('J03 分页原样合并，核实页序、数量、末页、摘要、跨页重复编号',()=>{
  const {dir,index}=pages(),out=path.join(TMP,'pages-out.json');
  const run=()=>kb('convert','--pages',dir,'--out',out,'--total','3');
  for(const edit of [a=>a.pages[1].page=4,a=>a.pages[2].last=false,a=>a.pages[0].last=true,a=>a.total_after=2,
    a=>a.total_before=2,a=>a.end_evidence='待核',a=>a.pages[0].rows=3,a=>a.pages[0].sha256='0'.repeat(64),a=>a.pages[0].file='../x.json',
    a=>a.pages[0].file=a.pages[1].file]){
    const copy=structuredClone(index);edit(copy);put(dir,'manifest.json',copy);
    fail(run(),/分页|总数/);assert.equal(fs.existsSync(out),false);
  }
  const second=fs.readFileSync(path.join(dir,index.pages[1].file),'utf8');
  const duplicate=JSON.stringify({...JSON.parse(second),cards:[{...JSON.parse(second).cards[0],id:101}]});
  const copy=structuredClone(index);put(dir,copy.pages[1].file,duplicate);copy.pages[1].sha256=sha(duplicate);
  put(dir,'manifest.json',copy);fail(run(),/重复.*编号|编号.*重复/);
  put(dir,index.pages[1].file,second);put(dir,'manifest.json',index);
  pass(run());assert.equal(get(TMP,'pages-out.json').cards.length,3);
});
test('J04 单文件 convert 同一内部编号不得出现两张，转前报错',()=>{
  const {dir}=pages(),a=fixed('steps',fence).rb,b={...a,sourceUrl:url(9)};
  put(dir,'flat.json',{cards:[a,b],total:2});
  fail(kb('convert','--kb',path.join(dir,'flat.json'),'--total','2','--out',path.join(dir,'new.json')),/编号.*重复/);
  assert.equal(fs.existsSync(path.join(dir,'new.json')),false);
});

test('J05 分页来源必须是未转换的全量原件，页内状态、摘要、余页及内部编号须核对',()=>{
  for(const [edit,re] of [
    [x=>x.has_more=false,/分页末页/],[x=>x.next_cursor=null,/分页游标/],[x=>x.total=5,/总数/],
    [x=>x.ignored_fields=[],/原始导出/],[x=>x.cards[0].source_fields={},/缺原始页/],
    [x=>delete x.cards[0].id,/内部编号/],[x=>x.extra=true,/字段问题/]
  ]){
    const {dir,index}=pages(),page=get(dir,'page-1.json');edit(page);
    const bytes=JSON.stringify(page);index.pages[0].sha256=sha(bytes);
    put(dir,'page-1.json',bytes);put(dir,'manifest.json',index);
    const out=dir+'-out.json';fail(kb('convert','--pages',dir,'--total','3','--out',out),re);
    assert.equal(fs.existsSync(out),false);
  }
  const {dir,index}=pages(),invoke=()=>kb('convert','--pages',dir,'--total','3','--out',dir+'-converted.json');
  const second=index.pages[1].sha256;index.pages[1].sha256=index.pages[0].sha256;
  put(dir,'manifest.json',index);fail(invoke(),/重复页内容/);
  index.pages[1].sha256=second;
  put(dir,'manifest.json',index);put(dir,'extra.json',[]);fail(invoke(),/未登记/);
});
test('J06 分页合并须核对实际空间，计划、首张、写后均不得挪用其他空间',()=>{
  const {c,rb}=fixed('steps',fence);
  const wrap=(space_id,cards)=>({cards,page_receipt:{space_id,pages:1,manifest_sha256:'a'.repeat(64),total:cards.length}});
  const {run}=setup({targets:[1],cards:[c]});collect(run);
  put(run,'readback-before.json',wrap('wrong',[]));fail(confirm(run),/写前分页来自其他空间/);
  put(run,'readback-before.json',wrap(SPACE,[]));pass(confirm(run));pass(kb('render','--run',run));
  const resume=()=>kb('resume','--run',run,'--readback',path.join(run,'first.json'));
  put(run,'first.json',wrap('wrong',[rb]));fail(resume(),/续写分页来自其他空间/);
  put(run,'first.json',wrap(SPACE,[rb]));pass(resume());
  put(run,'readback-after.json',wrap('wrong',[rb]));fail(kb('verify','--run',run),/写后分页来自其他空间/);
  put(run,'readback-after.json',wrap(SPACE,[rb]));pass(kb('verify','--run',run));
});
test('J07 已核实说法的来源和日期不得接在围栏后，首张须指出具体列和差异位置',()=>{
  const {c,rb}=fixed('claims',fence);
  Object.assign(c.claims[0],{status:'已核实',source:'虚构说明书第三节',checked_at:'2026-12-02',scope:'仅示例代码版本'});
  const complete='**作者宣称**\n无\n\n**已核实事实**\n- 位置 1:30，来源 虚构说明书第三节，核验日期 2026-12-02，支持范围 仅示例代码版本\n\n'+fence;
  rb.rawMarkdown=rb.rawMarkdown.replace('**作者宣称**\n- 位置 1:30\n\n'+fence+'\n\n**已核实事实**\n无',complete);
  const {run}=setup({targets:[1],cards:[c]});approve(run);
  assert.equal(get(run,'rendered/'+ID(1)+'.json').rawMarkdown,rb.rawMarkdown);
  const read=()=>kb('resume','--run',run,'--readback',path.join(run,'first.json'));
  put(run,'first.json',[{...rb,rawMarkdown:rb.rawMarkdown.replace('    second',' second')}]);
  fail(read(),/rawMarkdown.*首处差异在第 \d+ 行第 \d+ 列/);assert.ok(!fs.existsSync(path.join(run,'first-write.json')));
  put(run,'first.json',[rb]);pass(read());put(run,'readback-after.json',[rb]);pass(kb('verify','--run',run));
});
test('J08 原始文件不能混合两种输入，页合计不能只相信封面上的数字',()=>{
  const {dir,index}=pages(),out=dir+'-out.json';
  index.total_before=index.total_after=4;
  for(const page of index.pages){
    const row=get(dir,page.file);row.total=4;const bytes=JSON.stringify(row);
    put(dir,page.file,bytes);page.sha256=sha(bytes);
  }
  put(dir,'manifest.json',index);
  const run=(...extra)=>kb('convert','--pages',dir,'--total','4','--out',out,...extra);
  fail(run('--kb',path.join(dir,'page-1.json')),/选择一种/);
  fail(run(),/总数问题.*各页合计/);assert.equal(fs.existsSync(out),false);
});
