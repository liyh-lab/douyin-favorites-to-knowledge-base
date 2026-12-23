// 仅处理本地导出。这里的分组名由配置映射，原始正文永远不从待写入卡片补齐。
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {createHash} from 'node:crypto';
export const mapping = JSON.parse(fs.readFileSync(new URL('../config/muse-fields.json', import.meta.url), 'utf8').replace(/^\uFEFF/,''));
if(['private_texts','fixture_private_texts'].some(k=>Object.hasOwn(mapping,k)))
  throw Error('本版不再用文案名单判断私有，请换回发布版 config/muse-fields.json');
// 发布时的配置摘要。改过字段或搜索口径会在清单和报告里写明，不影响正常使用。
export const RELEASE_CONFIG='015d575fefae6c9a';
export const configHash=createHash('sha256').update(JSON.stringify(mapping)).digest('hex').slice(0,16);
export const configSummary=configHash===RELEASE_CONFIG?'字段配置与发布版一致（'+configHash+'）':'字段配置与发布版不同（现用 '+configHash+'，发布版 '+RELEASE_CONFIG+'）';
const key = (s) => String(s).toLowerCase().replace(/[\s_\-（）()]/g,'');
const clean = (s) => String(s ?? '').trim();
const headers = { summary:'一句话摘要', base:'基础信息', core:'核心知识点', steps:'关键步骤或模板',
  prompt:'可复用提示词', scenes:'适用场景', limits:'局限与时效', facts:'事实核查', riskText:'风险标注' };
const columns = { id:'id', internal:'internal_id', work:'work_id', sourceUrl:'sourceUrl', url:'url', title:'title',
  author:'author', category:'category', published:'published', tags:'tags', risk:'risk', folders:'folders', keywords:'keywords' };
const allowed = new Set([...Object.keys(columns),'markdown',...Object.keys(headers)]);
const rules = new Map();
function addRule(k,role,reason) {
  const name=key(k);
  if (!name || rules.has(name)) throw Error('字段映射为空或重复：'+k);
  if (role === 'ignore') {
    if (typeof reason!=='string' || !reason.trim()) throw Error('忽略字段须写明原因：'+k);
    if (/正文|摘要|原文|内容|步骤|模板|提示词|场景|知识|风险|核查|观点|局限|markdown|content|text|body|summary|points?|steps?|usecase|prompt|claim|risk|limit|description|note|detail|^tags$|sourceurl/i.test(name))
      throw Error('疑似正文、标签或链接的字段不能列为忽略项：'+k);
  } else if (!allowed.has(role)) throw Error('未知的字段用途：'+role);
  rules.set(name,{role,reason});
}
for (const [k,role] of Object.entries(mapping.fields)) addRule(k,role);
for (const [k,why] of Object.entries(mapping.ignore)) addRule(k,'ignore',why);

const writable=['title','author','category','sourceUrl','keywords','core','steps','scenes','prompt','markdown','tags'];
if (Object.keys(mapping.write).length!==writable.length || writable.some(k=>rules.get(key(mapping.write[k]))?.role!==k))
  throw Error('写入字段必须全部有同用途的读取映射，请复核 config/muse-fields.json');
// 平台列表页的搜索只查部分字段。验收按这些字段计算应命中的卡，全文是否存好由逐列比对负责。
const searchRoles=new Set(mapping.search?.fields);
if(!['title','author','core'].every(k=>searchRoles.has(k))||[...searchRoles].some(k=>!allowed.has(k)))
  throw Error('搜索口径 search.fields 须列出实际可查的字段用途，至少含标题、作者和核心知识点');
const flatten=v=>Array.isArray(v)?v.map(flatten).join('\n'):v!==null&&typeof v==='object'?flatten(Object.values(v)):String(v??'');
export const searchText=fields=>Object.entries(fields??{}).filter(([k])=>searchRoles.has(rules.get(key(k))?.role))
  .map(([,v])=>flatten(v).split(/\r?\n/).map(plainLine).join('\n')).join('\n');
export const outputFields=(data)=>Object.fromEntries(writable.map(k=>[mapping.write[k],data[k]]));

// 原始 Markdown 可能和专用字段重复。保留各段及其顺序，在比较时才去掉完全相同的重复段。
export function mapExport(row) {
  const mapped = {}, errors = [], ignored = [], parts = new Map();
  for (const [name,v] of Object.entries(row)) {
    const rule=rules.get(key(name));
    if (!rule) { errors.push('未识别字段 '+name+'，请核实后配置映射'); continue; }
    const {role,reason}=rule;
    if (role==='ignore') {
      if (v!=null && typeof v==='object') errors.push('忽略项 '+name+' 含未识别的嵌套内容');
      else ignored.push({name,reason});
      continue;
    }
    if (Object.hasOwn(columns,role)) {
      const dest = columns[role];
      if (v!=null && typeof v==='object') {
        const valid=Array.isArray(v) && (role==='folders' || (role==='category' && v.every(s=>typeof s==='string')) ||
          (role==='tags' && v.every(t=>typeof t==='string'|| (t && typeof t==='object' &&
          Object.keys(t).length===1 && Object.entries(t).every(([k,x])=>['label','name','title','text'].includes(k) && typeof x==='string')))));
        if (!valid) errors.push('字段 '+name+' 含未识别的对象或列表，不能扁平化丢弃');
      }
      if (Object.hasOwn(mapped,dest) && JSON.stringify(mapped[dest])!==JSON.stringify(v)) errors.push('多个字段映射到 '+dest+' 且值不一致（'+name+'）');
      else mapped[dest]=v;
      continue;
    }
    if (v==null || v==='') continue;
    if (typeof v!=='string') { errors.push('正文字段 '+name+' 应为字符串，不能丢弃嵌套内容'); continue; }
    const value=v.trim();
    if (!value) continue;
    if (parts.has(role) && parts.get(role)!==value) errors.push('正文字段 '+name+' 与同用途字段冲突');
    else parts.set(role,value);
  }
  const block=[];
  const backup=splitBackup(parts.get('markdown'));
  if (backup.main) block.push(backup.main);
  for (const [role,label] of Object.entries(headers)) {
    if (parts.has(role)) block.push('## '+label+'\n'+parts.get(role));
  }
  // 检索保留旧段落，当前内容核对时则只评估分隔线之前的部分。
  if (backup.tail) block.push(backup.tail);
  mapped.text=block.join('\n\n');
  if (mapped.keywords!=null && typeof mapped.keywords!=='string') errors.push('keywords 应是单个字符串');
  return {mapped,errors,ignored};
}

export function ignoredFields(items,inherited=[]) {
  const all=new Map();
  for (const {name,reason,count=1} of [...inherited,...items.flatMap(x=>x.ignored ?? [])]) {
    const k=JSON.stringify([name,reason]);
    const prev=all.get(k);
    all.set(k,{name,reason,count:(prev?.count ?? 0)+count});
  }
  return [...all.values()];
}

// 先剥离行首列表符与成对的排版标记，保留数字、负号、原文位置、URL 和事实归属。
export function plainLine(input) {
  let s=clean(input).replace(/\uFE0F/g,'').replace(/^(?:>\s*)+/,'')
    .replace(/^(?:#{1,6}\s*|[-*+•·▪◦●‣]\s+|[•▪◦●‣]\s*|\d{1,3}(?:[.．]\s+|[、)）]\s*))/,'').trim();
  s=s.replace(/^\*\s+/,'').replace(/<((?:https?:\/\/)[^<>\s]+)>/g,'$1')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g,(_,label,url)=>label===url || /^(?:原链接|来源|查看原作|链接)$/.test(label)?url:label+' '+url);
  for (const re of [/\*\*([^*\n]+?)\*\*/g,/__([^_\n]+?)__/g,/`([^`\n]+?)`/g,/(?:^|(?<=\s|[：:（(]))\*([^*\n]+?)\*(?=$|[\s：:）)])/g])
    s=s.replace(re,'$1');
  return s.replace(/^#{1,6}\s*/,'').trim();
}
const compact = (s) => clean(s).replace(/\s+/g,'').replaceAll('\uFE0F','');
const labels = {
  一句话摘要:'summary', 摘要:'summary', 基础信息:'base', 基本信息:'base', 核心知识点:'core', 核心要点:'core', 知识点:'core',
  关键步骤或模板:'steps','关键步骤/模板':'steps',关键步骤:'steps',操作步骤:'steps',步骤:'steps',可复用提示词:'prompt',提示词:'prompt',
  适用场景:'scenes',应用场景:'scenes', 局限与时效:'limits','局限/时效':'limits',限制与时效:'limits',局限:'limits',限制:'limits',时效:'limits',
  事实核查:'facts',事实核验:'facts',风险标注:'riskText',风险提示:'riskText',风险:'riskText'
};
const baseNames = new Set(['标题','作者','发布日期','篇幅','时长','原链接','作品ID','来源收藏夹','主分类','观看情况','阅读情况','所据材料','检索关键词','标签']);
const statuses = new Set(['作者宣称','已核实事实','已核实','待核','冲突','未看清']);
const fieldName = (name) => name.startsWith('base:') ? name.slice(5) : name.startsWith('facts:') ? '事实核查·'+name.slice(6) : headers[name] || '未分组正文';

export const RETAINED='## 原卡保留内容';
export function splitBackup(value) {
  const s=String(value??'');
  const at=s.search(/^## 原卡保留内容[ \t]*\r?$/m);
  return at<0 ? {main:s,tail:''} : {main:s.slice(0,at).trimEnd(),tail:s.slice(at)};
}

// 只剥离全文最上面的一行同名标题。不能用 plainLine 做标题相等判断，它还会剥掉列表符。
export function withoutTitle(value,title) {
  const text=lf(String(value??'')).replace(/\n+$/,'');
  const pos=text.indexOf('\n');
  if (pos<0 || typeof title!=='string' || !title.trim()) return text;
  const first=text.slice(0,pos).trim();
  const heading=first.replace(/^#{1,6}[ \t]+/,'');
  return first===title.trim() || heading===title.trim() ? text.slice(pos+1).replace(/^\n+/,'') : text;
}

// 旧卡从未获准改写。按原始列名比较联合键集，绝不折叠同用途的两列。
const lf = value => value.replace(/\r\n/g,'\n');
function oldCell(name,value) {
  const role=rules.get(key(name))?.role;
  if (role==='tags' && Array.isArray(value))
    return value.map(x=>JSON.stringify(x)).sort();
  const textColumn=role && !['id','internal','work','risk','tags','folders'].includes(role);
  if (textColumn && value==null) return '';
  return typeof value==='string' ? lf(value) : value;
}
export function changedColumns(before,after) {
  const names=new Set([...Object.keys(before),...Object.keys(after)]);
  return [...names].filter(name=>!isDeepStrictEqual(oldCell(name,before[name]),oldCell(name,after[name])));
}

// 只规范化普通正文。围栏按开头的符号及最短长度配对，未闭合时一直保护到字段末尾。
// 提示词在整卡内也按原行数取成独立块，避免无围栏代码的缩进或空行被当成排版。
export function textBlocks(value,prompt='') {
  const lines=lf(value).split('\n'),blocks=[];
  const promptLength=prompt ? lf(prompt).split('\n').length : 0;
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    const start=line.match(/^[ \t]*(?:(?:[-+*•]|\d+[.)])[ \t]+)?(`{3,}|~{3,})/);
    if (start) {
      const from=i, fence=start[1];
      const end=new RegExp('^[ \\t]*'+fence[0]+'{'+fence.length+',}[ \\t]*$');
      do { i++; } while (i<lines.length && !end.test(lines[i]));
      blocks.push(['code',lines.slice(from,i+1).join('\n')]);
      continue;
    }
    const plain=plainLine(line);
    if (plain) blocks.push(plain.replace(/^([^：:]{1,32})\s*[:：]\s*/, (full,prefix)=>
      baseNames.has(compact(prefix)) || Object.hasOwn(labels,compact(prefix)) || statuses.has(compact(prefix))
        ? compact(prefix)+'：' : full));
    if (promptLength && plain==='可复用提示词') {
      blocks.push(['prompt',lines.slice(i+1,i+1+promptLength).join('\n')]);
      i+=promptLength;
    }
  }
  return blocks;
}
const tagValue=t=>t==='⚠不要碰'?'⚠️不要碰':t;
const emptyText=v=>v==null || v==='';
const meaningful=v=>Array.isArray(v) ? v.length>0 : v!=null && clean(v)!=='';
// 行列从 1 起算，避免把整段回读、代码或提示词写进错误信息。
function firstDiff(left,right){
  const as=x=>lf(typeof x==='string'?x:JSON.stringify(x)??'');
  const a=as(left),b=as(right);
  let i=0;
  while(i<Math.min(a.length,b.length)&&a[i]===b[i])i++;
  const lines=a.slice(0,i).split('\n');
  return '，首处差异在第 '+lines.length+' 行第 '+(Array.from(lines.at(-1)).length+1)+' 列';
}
// 只用回读的具体列核对。空标签数组仍是必备的数组列，不等于标签列缺失。
export function fieldProblems(expected,actual) {
  const errors=[];
  for (const [role,keyName] of Object.entries(mapping.write)) {
    const want=expected[keyName], got=actual?.[keyName];
    if (role==='tags') {
      if (!Array.isArray(want) || !Array.isArray(got) ||
          !isDeepStrictEqual(want.map(tagValue).sort(),got.map(tagValue).sort()))
        errors.push(keyName+' 字段与本轮渲染值不同，实际为 '+JSON.stringify(got)+firstDiff(want,got));
      continue;
    }
    if (emptyText(want)) {
      if (!emptyText(got)) errors.push(keyName+' 应为空，实际为 '+JSON.stringify(got)+firstDiff(want,got));
      continue;
    }
    if (!meaningful(got)) {errors.push(keyName+' 字段漏写或为空'+firstDiff(want,got));continue;}
    let same=false,leftValue=want,rightValue=got;
    if (role==='prompt') {
      same=typeof got==='string' && lf(want)===lf(got);
    } else if (typeof got==='string' && ['markdown','core','steps','scenes'].includes(role)) {
      const full=role==='markdown';
      const left=full?splitBackup(lf(want)):{main:want,tail:''};
      const right=full?splitBackup(lf(got)):{main:got,tail:''};
      if (left.tail!==right.tail) {
        errors.push(keyName+' 原卡保留内容丢失、多出或被改动'+firstDiff(left.tail,right.tail));
        continue;
      }
      const incoming=full ? withoutTitle(right.main,expected[mapping.write.title]) : got;
      const prompt=full?expected[mapping.write.prompt]:'';
      leftValue=lf(left.main).replace(/\n+$/,'');
      rightValue=lf(incoming).replace(/\n+$/,'');
      const a=textBlocks(leftValue,prompt), b=textBlocks(rightValue,prompt);
      same=isDeepStrictEqual(a,b);
      // 普通小节仍允许整节调序。代码或提示词存在时不得重排受保护块。
      if (!same && full && !a.some(Array.isArray) && !b.some(Array.isArray) && a.length===b.length &&
          isDeepStrictEqual([...a].sort(),[...b].sort()))
        same=JSON.stringify(bodySignature(want))===JSON.stringify(bodySignature(incoming));
    } else same=typeof got===typeof want && got===want;
    if (!same) errors.push(keyName+' 字段与本轮渲染值不同'+firstDiff(leftValue,rightValue));
  }
  return errors;
}

// 不把同一词在别处出现当成已核对。每个段落在所属栏目比较，位置始终跟随原条目。
export function sections(text) {
  const result=new Map();
  let group='other', lines=[];
  function flush() {
    if (!lines.length) return;
    const record=lines.map(compact).filter(Boolean);
    if (record.length) {
      const bucket=result.get(group) ?? [];
      if (!bucket.some(row=>JSON.stringify(row)===JSON.stringify(record))) bucket.push(record);
      result.set(group,bucket);
    }
    lines=[];
  }
  function start(k) { flush();group=k; }
  for (const line of splitBackup(text).main.split(/\r?\n/)) {
    const s=plainLine(line);
    if (!s || /^(?:[-*+•▪◦●‣]|---+|===+|\*\*\*+|```(?:md|markdown|text)?)$/.test(s)) continue;
    const m=s.match(/^([^：:]{1,32})[：:]\s*(.*)$/);
    const name=compact(m ? m[1] : s).replace(/^(?:[一二三四五六七八九十\d]{1,3}[、.．）)])/, '');
    const value=m?.[2] ?? '';
    if (Object.hasOwn(labels,name)) {
      start(labels[name]); if (value) lines.push(value);
    } else if (m && baseNames.has(name) && (group==='base' || group.startsWith('base:') || group==='other' || group==='summary')) {
      start('base:'+name); if (value) lines.push(value);
    } else if (statuses.has(name) && (group==='facts' || group.startsWith('facts:')) && !(group==='facts' && name==='未看清' && !m)) {
      start('facts:'+(name==='已核实'?'已核实事实':name)); if (value) lines.push(value);
    } else lines.push(s);
  }
  flush();
  return result;
}
export const hasBody = (text) => sections(text).size > 0;
export const bodySignature = (text) => [...sections(text)].sort(([a],[b])=>a.localeCompare(b));
export function baseValues(text,name) {
  return (sections(text).get('base:'+name) ?? []).map(x=>x.join(''));
}
export function compareFields(expected, actual, columns={}) {
  const want=sections(expected), got=sections(actual);
  const mismatched=[];
  // 有些导出把摘要放在知识点的首行，或作为全文第一行。只认完整相同的首句。
  const summary=want.get('summary')?.[0]?.[0];
  for (const k of ['core','other']) {
    for (const block of got.get(k) ?? []) {
      if (!summary || !block[0]?.startsWith(summary)) continue;
      if (block[0]===summary) block.shift();
      else if (/[。！？.!?]$/.test(summary)) block[0]=block[0].slice(summary.length);
      else continue;
      if (!got.has('summary')) got.set('summary',[[summary]]);
    }
    if (got.has(k)) {
      const nonempty=got.get(k).filter(x=>x.length);
      if (nonempty.length) got.set(k,nonempty); else got.delete(k);
    }
  }
  for (const [k,groups] of want) {
    if (!got.has(k) && k.startsWith('base:') && columns[k.slice(5)] && compact(columns[k.slice(5)])===groups[0].join('')) continue;
    const actualGroups=got.get(k) ?? [];
    const need=groups.flat();
    const equals=(a,b)=>a.length===b.length && a.every((v,i)=>v===b[i]);
    const same=actualGroups.length && (actualGroups.every(part=>equals(part,need)) || equals(actualGroups.flat(),need));
    if (!same) mismatched.push(fieldName(k));
  }
  for (const k of got.keys()) if (!want.has(k)) mismatched.push(fieldName(k)+'（多出）');
  return {mismatched,watch:got.get('base:观看情况') ?? got.get('base:阅读情况') ?? []};
}
