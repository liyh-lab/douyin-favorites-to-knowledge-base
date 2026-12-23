// 在注入任何内部字段之前校验原始批次。字段白名单按层级定义。
import {UserError,toSeconds} from './lib.mjs';
import {exactKeys,uncertain} from './state.mjs';
import {credible,outside} from './observations.mjs';
const array=x=>Array.isArray(x)?x:[];
const keys=(x,list,where)=>{
  const allowed=list.split(' ');
  if(!exactKeys(x,allowed))throw new UserError(where+' 字段格式异常或有未识别字段 '+Object.keys(x??{}).filter(k=>!allowed.includes(k)).join('、'));
};
export function validateBatch(b,file){
  keys(b,'batch cards skipped',file);
  if(b.batch!=null&&!['string','number'].includes(typeof b.batch))throw new UserError(file+' batch 字段只能是批次号');
  for(const k of ['cards','skipped'])if(k in b&&!Array.isArray(b[k]))throw new UserError(file+' '+k+' 字段须为数组');
  for(const [i,c] of array(b.cards).entries()){
    const tag=file+' 第 '+(i+1)+' 张';
    keys(c,'id url title author published kind duration pages paragraphs folders category summary watch key_points steps scenarios limits claims risk keywords tags promptText action',tag);
    if(c.watch!=null)keys(c.watch,'opened_url level audio_heard audio_evidence text_source text_ranges frames chapters pages_read paragraphs_read end_reached end_evidence end_seen gaps note',tag+' watch');
    if(c.watch?.end_seen!=null)keys(c.watch.end_seen,'at seen',tag+' watch.end_seen');
    for(const x of array(c.watch?.chapters))keys(x,'title at read',tag+' watch.chapters');
    for(const x of array(c.folders))if(typeof x!=='string')keys(x,'folder_id name',tag+' folders');
    if(c.risk!=null)keys(c.risk,'avoid reason',tag+' risk');
    for(const k of ['steps','key_points','claims'])for(const x of array(c[k]))if(typeof x!=='string')
      keys(x,k==='claims'?'text at status source checked_at scope':'text at',tag+' '+k);
  }
  for(const x of array(b.skipped))keys(x,'id url title author reason',file+' skipped');
}
const marker=/^[ \t]*(?:(?:[-+*•]|\d+[.)])[ \t]+)?(\x60{3,}|~{3,})/;
export function closed(text) {
  if(typeof text!=='string')return true;
  let close;
  for(const line of text.split(/\r\n?|\n/)){
    if(close){if(close.test(line))close=null;continue;}
    const match=line.match(marker);
    if(match)close=new RegExp('^[ \\t]*'+match[1][0]+'{'+match[1].length+',}[ \\t]*$');
  }
  return !close;
}
export function contentErrors(c) {
  const errors=[];
  for(const key of ['summary','scenarios','limits','promptText','key_points','steps','claims','risk']){
    const x=c[key],lines=Array.isArray(x)?x.map(y=>y?.text):[key==='risk'?x?.reason:x];
    if(lines.some(x=>!closed(x)))errors.push(key+' 有未闭合的代码围栏，先核实原文，不要自行补齐');
  }
  return errors;
}
export function renderEntry(x) {
  const detail=[x.source&&'来源 '+x.source,x.checked_at&&'核验日期 '+x.checked_at,x.scope&&'支持范围 '+x.scope].filter(Boolean);
  if(/[\r\n]/.test(x.text)||marker.test(x.text)){
    const title=[x.at&&'位置 '+x.at,...detail].filter(Boolean).join('，');
    return (title?'- '+title+'\n\n':'')+x.text;
  }
  return ['- '+x.text+(x.at?'（'+x.at+'）':''),...detail].join('，');
}
export const renderList=v=>Array.isArray(v)?v.map(renderEntry).join('\n'):v;
const doubt=s=>!credible(s,'watch');
export function watchErrors(c){
  const w=c.watch??{},errors=[],full=w.level==='full',e=w.end_seen;
  if(!Array.isArray(w.gaps)||w.gaps.some(x=>typeof x!=='string'||x.trim().length<2||/^(?:待核|无|未知)$/.test(x.trim())))
    errors.push('watch.gaps 必填具体缺口数组，没有缺口写 []');
  if(full){
    if(w.gaps?.length)errors.push('有缺口不能标为完整');
    if([w.note,w.end_evidence,w.text_source,w.audio_evidence].some(x=>x!=null&&x!==''&&(!credible(x,'detail')||/(?:仅|只)(?:看|读|听|核对)|漏掉|未完整/.test(outside(x)))))errors.push('说明存在缺口或推测，不能标为完整');
  }else if(!w.gaps?.length)errors.push('未完整看完须逐项写明 watch.gaps');
  if(e===null&&!full){
    if(w.end_reached===true)errors.push('已到文末仍须写明末段观察');
    return errors;
  }
  if(!exactKeys(e,['at','seen'])||typeof e.at!=='string'||doubt(e.seen)||uncertain(outside(e.seen))||e.seen.trim().length<4||
    /^(?:已|看到|看见)?(?:结束|到达文末|已读完|完整看完|片尾|结尾|最后一页|最后一段)[。！!]*$/.test(e.seen.trim()))
    errors.push('watch.end_seen 须填写末尾位置和实际所见，不能用推测或空白代替');
  if(c.kind==='video'&&(!toSeconds(c.duration)||toSeconds(e?.at)!==toSeconds(c.duration)))errors.push('片尾位置必须与视频时长相符');
  if(c.kind==='note'&&(e?.at!=='第'+c.pages+'页'||!array(w.pages_read).includes(c.pages)))errors.push('末页位置必须与图文实际读到的最后一页相符');
  if(c.kind==='article'&&(e?.at!=='第'+c.paragraphs+'段'||!array(w.paragraphs_read).includes(c.paragraphs)||w.end_reached!==true))
    errors.push('末段位置必须与文章实际读到的末段相符');
  return errors;
}
