// 只正向识别完整分句。判定时临时规范化，记录和展示一律使用原文。
import {hash} from './lib.mjs';
const str=v=>typeof v==='string'&&!!v.trim();
const clean=v=>str(v)?v.normalize('NFKC').replace(/\s+/g,'').replace(/[。!]+$/,''):'';
function cardCount(s) {
  if (/^\d+$/.test(s)) return Number(s);
  if (s==='零') return 0;
  const digits='零一二三四五六七八九', units={十:10,百:100,千:1000};
  if (!/^(?:[一二三四五六七八九]千)?(?:零?[一二三四五六七八九]百)?(?:零?[一二三四五六七八九]?十)?(?:零?[一二三四五六七八九])?$/.test(s.replaceAll('两','二'))) return NaN;
  let n=0,d=0;
  for(const c of s.replaceAll('两','二')) {
    if (units[c]) {n+=(d||1)*units[c];d=0;} else d=digits.indexOf(c);
  }
  return n+d;
}
function spaceReply(v,mode,target) {
  const words=v.trim().split(/[，,。!！；;、]+/).map(s=>s.trim()).filter(Boolean);
  let acted=false;
  for (const part of words) {
    if (/^(?:好的?|可以|确认|同意)$/.test(part)) continue;
    const match=part.match(/^(?:我|本人)?(?:确认|同意|允许|可以|请)?(?:把这些卡片|将这些卡片)?(并入|并进|合并到|加入|写入|新建|创建|建一个|开一个)\s*(.+)$/);
    if (!match || (mode==='new_space')!==/^(?:新建|创建|建一个|开一个)$/.test(match[1])) return false;
    const where=match[2];
    const named=typeof target==='string' && [target,'「'+target+'」','“'+target+'”','《'+target+'》'].includes(where);
    const relative=/^(?:这个|该|此|上述|目标)(?:已有的?|现有的?)?(?:私有)?(?:空间|知识库|库)$/.test(where);
    if (!named && !relative && !(target===undefined && where==='我的库')) return false;
    acted=true;
  }
  return acted;
}

const words={
  legacy:'旧卡缺项',unavailable:'失效项',date:'日期差异',count:'数量差异',
  identity:'身份差异',twin:'相似作品',missing:'历史记录差异'
};
export function differences(issues) {
  return issues.filter(i=>!i.hard).map(({kind,subject,quantity,msg},i)=>{
    if(!Object.hasOwn(words,kind)||!str(subject)||!Number.isSafeInteger(quantity)||quantity<1)
      throw new Error('差异未标注种类、对象或数量');
    return {id:'D'+(i+1),kind,subject,quantity,msg};
  });
}
export function displayIssues(issues) {
  const entries=differences(issues);
  const hard=issues.filter(i=>i.hard).map(i=>'【必须解决】'+i.msg);
  if(!entries.length)return hard;
  return [...hard,...entries.map(d=>d.id+'【'+words[d.kind]+'，涉及 '+d.quantity+'】'+d.msg),
    '共 '+entries.length+' 项差异，摘要 '+hash(entries)+'。'];
}
const typed=[
  ['legacy',/^(?:(?:原有卡|旧卡)的?)?(?:原有)?(?:缺项|缺口|缺失|无标签)$/],
  ['unavailable',/^(?:无链接)?(?:失效项|不可访问项|无法访问项)$/],
  ['date',/^(?:日期差异|日期疑点|发布日期差异)$/],
  ['count',/^(?:差额|数量差异|条数差异)$/],
  ['identity',/^身份差异$/],['twin',/^相似作品$/],['missing',/^历史记录差异$/]
];
// 只用于复核旧版底账里登记过的接受原话。新一轮的答复一律由 replyProblem 判断。
function accepts(quote,kinds) {
  const text=clean(quote),n=kinds.length;
  if (!n||!text)return false;
  const allOf=kind=>kinds.every(k=>k===kind);
  if (/^(?:我)?(?:同意|接受)(?:D[1-9]\d*)(?:(?:、|和|及|,)(?:接受|同意)?D[1-9]\d*)*$/i.test(text)) {
    const ids=text.toUpperCase().match(/D\d+/g);
    return ids.length===n && kinds.every((_,i)=>ids.includes('D'+(i+1)));
  }
  if (/^(?:全部(?:差异)?(?:都)?(?:接受|同意)|(?:同意|接受)(?:上述|这)?全部(?:差异)?)$/.test(text))return true;
  const sum=text.match(/^(?:这|以上)?([0-9零一二两三四五六七八九十百千]+)项(?:差异)?(?:都|全部)(?:接受|同意)$/);
  if(sum)return cardCount(sum[1])===n;
  if(n===1){
    if(allOf('twin') && /^(?:已复查,|先复核两条,)?(?:两(?:张|条)都保留|分别保留|暂按不同作品核对)$/.test(text))return true;
    if(allOf('date') && /^(?:已核实原页日期|已核对独立来源),(?:按原文保留|保留)$/.test(text))return true;
    if(allOf('count') && text==='少的那条我知道,已经失效了')return true;
  }
  const [first,...more]=text.split(/[,。!;]/);
  const part=first.match(/^(?:我)?(?:同意|接受|认可|准许)(?:登记|保留)?(?:已核实的|核实过的|上述|本次|这些|所列|这个)?(这|以上)?([0-9零一二两三四五六七八九十百千]+)?(张|条|项|处)?(.+)$/);
  if(!part)return false;
  const [,prefix,num,unit,object]=part;
  if(num && (!unit||cardCount(num)!==n))return false;
  if(!num && (n!==1 || (unit && prefix!=='这')))return false;
  const kind=typed.find(([,re])=>re.test(object))?.[0];
  if(kind){
    if(!allOf(kind))return false;
    if(unit && !['项','处',...(kind==='legacy'?['张']:kind==='unavailable'?['条']:[])].includes(unit))return false;
  }else if(object!=='差异'||unit && unit!=='项'||n===1&&['legacy','unavailable'].includes(kinds[0]))return false;
  return more.every(p=>{
    if(p==='已核实原因'||p==='已复查')return true;
    if(p==='保留记录')return allOf('unavailable');
    return p==='允许补齐' && allOf('legacy');
  });
}
export function exceptionFor(quote,kind,total=1) {
  return Number.isSafeInteger(total)&&total>0&&accepts(quote,Array(total).fill(kind));
}
// 入库前只问一次。问题末行同时列出差异编号和写入张数，对这一行的明确同意才算接受其中列出的差异。
const lastLine=v=>str(v)?v.replace(/\r?\n$/,'').split(/\r?\n/).at(-1):'';
const numbered=n=>Array.from({length:n},(_,i)=>'D'+(i+1)).join('、');
export const bundle=n=>n?'接受上列 '+n+' 项差异（'+numbered(n)+'），并':'';
function bundled(quote,asked,kinds) {
  const n=kinds.length;
  const line=lastLine(asked),count=line.match(/合计写入 (\d+) 张/);
  return n>0&&!!count&&line.includes('同意'+bundle(n))&&!replyProblem(quote,asked,Number(count[1]),undefined,kinds);
}
export function acceptedReply(r,quote,asked) {
  if(Array.isArray(r.issues)){
    if(r.issues.some(i=>i.hard))return false;
    const entries=differences(r.issues);
    return bundled(quote,asked,entries.map(x=>x.kind))||accepts(quote,entries.map(x=>x.kind));
  }
  if(r.unavailableRows?.length && r.inv)return exceptionFor(quote,'unavailable',r.unavailableRows.length);
  if(r.pendingLegacy?.length)return exceptionFor(quote,'legacy',r.pendingLegacy.length);
  return false;
}
export function acceptance(r,quote,asked) {
  if(!r.issues.length)return null;
  if(!acceptedReply(r,quote,asked))return undefined;
  const entries=differences(r.issues);
  return {quote,...(asked===undefined?{}:{asked}),issues:entries.map(d=>d.msg),entries,digest:hash(entries)};
}
export function matchesAcceptance(r,a) {
  if(!r.issues.length)return a===null;
  const required=acceptance(r,a?.quote,a?.asked);
  return !!required&&!!a&&hash(required)===hash(a);
}
export function legacyAccepted(gap,x) {
  if(!x.decision)return exceptionFor(x.quote,'legacy',1);
  const a=x.decision;
  return a.quote===x.quote && Array.isArray(a.entries)
    && a.entries.some(d=>d.kind==='legacy'&&d.subject===hash([gap,x.evidence]))
    && matchesAcceptance({issues:a.entries.map(d=>({...d,hard:false}))},a);
}
const restricted=/^(?:(?:请|但|同时|也|并且|并)?(?:不要|别|不得|不能|禁止|不允许|不)(?:写入|写到|写进|动|调整|更改|改动|修改|操作|整理|移入|加入|放入|改|写)(?:我的|抖音的|抖音)?收藏夹|(?:抖音的?)?收藏夹(?:别动|不要动|不动|保持不变))$/;
export const forbidsFiling=v=>clean(v).split(/[,。!;、]/).some(x=>restricted.test(x));
const assent=/^(?:我|本人)?(?:好|好的|好啊|行|可以|没问题|同意|确认|允许|批准|通过|ok|yes)(?:了|吧|啦|呀|啊|的)?$/i;
const next=/^(?:就|那就|请|可以|同意|现在)?(?:按(?:照)?(?:这(?:个|份|样)|当前|上面|上述|此|原|刚才的)(?:方案|安排|计划|范围|清单|结果|名单)?(?:来|办|做|执行|继续)|(?:接着|继续|开始)(?:执行|进行|下一步)?|往下进行)(?:了|吧|啊|就行)?$/;
const prefix=/^(?:我|本人)?(?:确认|同意|批准|允许|可以|请)(?:按(?:照)?(?:当前|上面|这个|这份|该|本次|上述)?(?:方案|清单|计划|名单|分类|结果))?/;
const number=/([0-9零一二两三四五六七八九十百千]+)(条|张)/g;
// 先取出点名差异的部分。只点名其中几项就是没有答全，须重问。
const itemList='D[1-9]\\d*(?:(?:、|和|及|,)(?:接受|同意)?D[1-9]\\d*)*';
const amount='[0-9零一二两三四五六七八九十百千]+';
const these='(?:上述|上列|以上|所列|这些|这)?';
const whole=new RegExp('^(?:我)?(?:(?:同意|接受|认可)'+these+'(?:全部|所有)?(?:('+amount+')项)?(?:的)?差异|'+
  these+'(?:('+amount+')项)?(?:差异)?(?:全部|全都|都)(?:接受|认可)|'+these+'(?:('+amount+')项)?差异(?:全部|全都|都)?(?:接受|同意|认可|没问题)|(?:接受|认可)(?:全部|所有)|全部(?:差异)?(?:都)?接受)$');
function takeDifferences(text,total) {
  const named=new Set();let any=false;
  const take=(_,list)=>{any=true;for(const d of list.toUpperCase().match(/D\d+/g))named.add(d);return ',';};
  const rest=text.replace(/D1(?:到|至|-|~)D([1-9]\d*)/gi,(m,n)=>Number(n)<=total?numbered(Number(n)):m)
    .replace(new RegExp('(?:我)?(?:同意|接受)('+itemList+')(?:这?'+amount+'项)?(?:差异)?','gi'),take)
    .replace(new RegExp('('+itemList+')(?:全部|全都|都)?(?:接受|同意)','gi'),take);
  if(!any)return {rest};
  const missing=numbered(total).split('、').filter(d=>d&&!named.has(d));
  if(missing.length)return {problem:'差异 '+missing.join('、')+' 没有答复'};
  if(named.size!==total)return {problem:'点名了清单里没有的差异编号'};
  return {rest};
}
// listed 是问题里逐项列出的差异种类，也可以只给个数。strict 为真时，简短答复必须能对上当时的问题。
// 按种类接受时，清单里的差异必须全部属于这一类，否则仍有几项没有答复。
const kindReply=/^(?:我)?(?:同意|接受|认可)(?:这|上述|上列|以上)?(?:([0-9零一二两三四五六七八九十百千]+)(?:项|条|张|处))?(?:的)?(.+)$/;
export function replyProblem(v,asked,count,before,listed=0,strict=true) {
  const kinds=Array.isArray(listed)?listed:[],total=Array.isArray(listed)?listed.length:listed;
  const taken=takeDifferences(clean(str(v)?v.replace(/[\r\n]+/g,'，'):v),total);
  if(taken.problem)return taken.problem;
  const parts=taken.rest.split(/[,。!;、]/).filter(Boolean);
  if(!parts.length)return clean(v)?'只答了差异，没有明确同意写入':'未收到答复';
  let action=false,consent=false,needsAction=false,full=false;
  for(const part of parts){
    const why=reason=>'“'+part+'”'+reason;
    if(restricted.test(part))continue;
    if(/^(?:同意|确认)写入(?:知识库)?并添加到(?:抖音)?已有收藏夹$/.test(part)){
      action=true;full=true;continue;
    }
    if(assent.test(part)){consent=true;continue;}
    if(next.test(part)){action=true;continue;}
    const all=part.match(whole);
    if(all){
      const told=all.slice(1).find(Boolean);
      if(told&&cardCount(told)!==total)return why('差异项数不符');
      needsAction=true;continue;
    }
    const byKind=part.match(kindReply),kind=byKind&&typed.find(([,re])=>re.test(byKind[2]))?.[0];
    if(kind&&kinds.length){
      if(!kinds.every(k=>k===kind))return why('只覆盖一部分差异，其余没有答复');
      if(byKind[1]&&cardCount(byKind[1])!==total)return why('差异项数不符');
      needsAction=true;continue;
    }
    if(/^(?:清单|名单)没问题$/.test(part)){needsAction=true;continue;}
    if(/^(?:[0-9零一二两三四五六七八九十百千]+张)?旧卡(?:不动|保持不变)$/.test(part)){
      if(before!==undefined&&[...part.matchAll(number)].some(m=>cardCount(m[1])!==before))return why('旧卡数量与写前总数不符');
      continue;
    }
    if(/[?？]|吗|能否|是否|请确认|确认一下|确认不了|同意不了/.test(part))return why('仍属询问或尚未确认');
    if(/先放|再说|等一下|稍后|再等|暂缓|放放|晚点|再看/.test(part))return why('含推迟条件');
    if(/不|别|禁止|拒绝|取消|暂停|停止|算了|撤销|等等|不了/.test(part))return why('含否定或限制');
    if(/^(?:(?:可以|同意|请|确认))?先写第(?:一|1)张(?:卡)?$/.test(part)){
      if(count!==1)return why('仅同意首张，数量与整批不符');
      action=true;continue;
    }
    if([...part.matchAll(number)].some(m=>cardCount(m[1])!==count))return why('数量与本阶段名单不符');
    const body=part.replace(prefix,'').replace(/(?:了|吧|啊|就行)$/,'');
    const directed=prefix.test(part);
    if(directed && /^(?:本阶段|下一步|继续|执行)$/.test(body)){action=true;full=true;continue;}
    const act=()=>{action=true;full=full||directed;};
    if(directed&&body==='清单'){needsAction=true;continue;}
    if(/^(?:(?:分类和|分类与|继续)?写入(?:知识库|这?[0-9零一二两三四五六七八九十百千]+张(?:卡片?)?(?:并验收)?)?|入库|都写)$/.test(body)){
      act();continue;
    }
    if(/对账|盘点|写入|入库|制卡|观看|提取|并入|入夹/.test(part))return why('操作范围不符，抖音添加需要单独清单和单独回复');
    return why('含未知表述，无法确定授权范围');
  }
  if(!action&&(!consent||needsAction))return '“'+parts.join('，')+'”缺少对写入的明确同意';
  if(strict&&!str(asked)&&!full)return '缺少 --asked，无法解释简短回复';
  return null;
}
export function replyPresent(v,mode='confirm',asked,count,before) {
  if(!str(v))return false;
  if(mode==='existing_space'||mode==='new_space')return spaceReply(v,mode,count);
  if(mode==='exception'||mode==='difference'){
    const kinds=mode==='exception'?['legacy','unavailable']:Object.keys(words);
    return kinds.some(k=>accepts(v,[k]));
  }
  return !replyProblem(v,asked,count,before,0,mode==='write');
}
