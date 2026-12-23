// 扩写时只从写前回读的同一张旧卡取值。不给新作品继承内容或观看证据。
import {mapping,plainLine,splitBackup,RETAINED} from './muse.mjs';

const names=mapping.write;
const riskLabel=t=>/^(?:⚠\uFE0F?\s*)?不要碰$/.test(String(t).trim());
export function placeholder(value) {
  if (value==null) return true;
  if (Array.isArray(value)) return value.every(v=>placeholder(v && typeof v==='object'?v.text:v));
  if (typeof value!=='string') return false;
  const s=plainLine(value).trim().replace(/^[（(【\[](.+)[）)】\]]$/,'$1');
  return !s || /^(?:未提及|未看清|未提到|未说明|未提供|未知|不详|无|暂无|无内容|无资料|未填写|不适用|略|待补充|N\/A|null|[-—…]+)[。！.!…\s]*$/i.test(s)
    || /^(?:待核|待确认|待查|待补|未核实|暂未核实)/.test(s)
    || /^(?:未提及|未看清|未提供|暂无)[：:（(]/.test(s);
}

function oldColumn(it,role) {
  const source=it.sourceFields ?? {};
  if (Object.hasOwn(source,names[role])) return source[names[role]];
  const key=Object.keys(source).find(k=>mapping.fields[k]===role);
  return key ? source[key] : undefined;
}
export function oldValues(it) {
  return {
    title:it.title,author:it.author,sourceUrl:oldColumn(it,'sourceUrl')??it.url,
    category:it.category[0],keywords:oldColumn(it,'keywords')??it.keywords,tags:it.labels??[],
    core:oldColumn(it,'core'),steps:oldColumn(it,'steps'),scenes:oldColumn(it,'scenes'),
    prompt:oldColumn(it,'prompt'),markdown:oldColumn(it,'markdown')??''
  };
}

const headings=new Set(['基础信息','核心知识点','关键步骤或模板','关键步骤/模板','可复用提示词','提示词','适用场景','局限与时效','事实核查','风险标注','风险提示','风险']);
function section(text,keys) {
  const lines=String(text??'').split(/\r?\n/);
  const start=lines.findIndex(line=>keys.includes(plainLine(line).replace(/[：:]$/,'')));
  if (start<0) return '';
  const stop=lines.findIndex((line,i)=>i>start && (headings.has(plainLine(line).replace(/[：:]$/,''))||/^#{1,3}\s+/.test(line)));
  return lines.slice(start+1,stop<0?undefined:stop).join('\n').trim();
}
function oldReason(values) {
  const area=section(values.markdown,['风险标注','风险提示','风险']);
  const marked=/^(?:风险标注[：:]\s*)?(?:(?:⚠\s*)?不要碰|风险原因|风险提示|风险|警告)\s*(?:[：:—-]\s*|\s+|$)(.*)$/;
  // 优先保留整个有标题的风险段，包括原文续行。缺失或只有一个标签时不猜原因。
  if (area) {
    const [first,...more]=area.split(/\r?\n/);
    const m=plainLine(first).match(marked);
    const reason=(m?[m[1],...more].join('\n'):area).trim().replace(/^(?:原因|风险原因)[：:]\s*/,'');
    if (!placeholder(reason) && !riskLabel(reason) && !headings.has(reason)) return reason;
  }
  for (const piece of [values.markdown,values.scenes,values.core]) {
    const lines=String(piece??'').split(/\r?\n/).map(plainLine);
    for (const [i,line] of lines.entries()) {
      const m=line.match(marked);
      if (!m) continue;
      const reason=(m[1] || lines[i+1]?.replace(/^(?:原因|风险原因)[：:]\s*/,'') || '').trim();
      if (!placeholder(reason) && !headings.has(reason)) return reason;
    }
  }
  return '';
}
const nonempty=v=>Array.isArray(v)?v.length>0:typeof v==='string'?!!v.trim():v!=null;
const choose=(now,was)=>placeholder(now) && (!placeholder(was) || (!nonempty(now) && nonempty(was))) ? was : now;
const splitParagraphs=s=>String(s??'').split(/\r?\n(?:[ \t]*\r?\n)+/).filter(x=>x.trim());
// 段落按出现次数逐一抵消，旧段不经 Markdown 规范化。再次扩写不嵌套“原卡保留内容”。
export function keepParagraphs(oldText,currentText) {
  const {main,tail}=splitBackup(oldText);
  const chunks=[...splitParagraphs(main.replace(/(?:\r?\n)+$/,'')),
    ...splitParagraphs(tail.slice(RETAINED.length).replace(/^(?:\r?\n)+|(?:\r?\n)+$/g,''))];
  const available=splitParagraphs(currentText.replace(/(?:\r?\n)+$/,''));
  return chunks.filter(p=>{
    const i=available.indexOf(p);
    if (i<0) return true;
    available.splice(i,1);
    return false;
  });
}

function restorePoints(value) {
  const parsed=String(value).split(/\r?\n/).map(plainLine).filter(Boolean).map(line=>{
    const m=line.match(/^(.+)[（(]([^（）()]+)[）)]$/);
    return m?{text:m[1],at:m[2]}:null;
  });
  return parsed.length && parsed.every(Boolean)?parsed:null;
}

export function inheritUpdate(input,original) {
  const c={...input};
  delete c._previous;
  if (!original) return c;
  const prior=oldValues(original);
  const history={};
  const main=splitBackup(prior.markdown).main;
  for (const k of ['title','author','category','keywords']) c[k]=choose(c[k],prior[k]);
  c.url=choose(c.url,prior.sourceUrl);
  c.promptText=choose(c.promptText,choose(prior.prompt,section(main,['可复用提示词','提示词'])));
  if (placeholder(c.promptText)) c.promptText=prior.prompt??'';
  if (placeholder(c.keywords)) c.keywords=prior.keywords??'';
  c.tags=placeholder(c.tags)?prior.tags:c.tags;
  if (c.keywords && c.keywords===prior.keywords) history.keywords=c.keywords;
  if (c.tags?.length && JSON.stringify(c.tags)===JSON.stringify(prior.tags)) history.tags=prior.tags;
  c.scenarios=choose(c.scenarios,choose(prior.scenes,section(main,['适用场景'])));
  c.summary=choose(c.summary,main.match(/^(?:\*\*)?一句话摘要(?:\*\*)?\s*[：:]\s*(.+)$/m)?.[1]);
  c.limits=choose(c.limits,section(main,['局限与时效']));
  const core=choose(prior.core,section(main,['核心知识点']));
  if (placeholder(c.key_points) && !placeholder(core)) {
    history.core=core;
    // 原始知识点仍需有可抽检位置，不给没有位置的旧文字编时间。
    c.key_points=restorePoints(core) ?? [];
  }
  const steps=choose(prior.steps,section(main,['关键步骤或模板','关键步骤/模板']));
  if (placeholder(c.steps) && !placeholder(steps)) {
    history.steps=steps;
    c.steps=restorePoints(steps)??steps;
  }
  const facts=section(main,['事实核查']);
  if (placeholder(c.claims) && !placeholder(facts)) {
    history.claims=facts;
    c.claims=facts;
  }
  if (original.risk) {
    const reason=oldReason({...prior,markdown:main});
    if (c.risk?.avoid!==true || placeholder(c.risk?.reason)) {
      history.riskReview=true;
      c.risk={avoid:true,reason};
    }
  }
  c._previous=history;
  return c;
}

// 旧值、新值同时留在本地写入计划中。即使没提供清空参数，也不接受变相清空。
export function updateDiff(card,original,fields) {
  const old=oldValues(original), keep=[],replace=[],errors=[];
  for(const [role,field] of Object.entries(names)) {
    const from=old[role],to=fields[field];
    if ((nonempty(from) && !nonempty(to)) || (!placeholder(from) && placeholder(to))) errors.push(field+' 将清空有效旧内容或用占位词覆盖，本版禁止清空');
    if (JSON.stringify(from??'')===JSON.stringify(to??'')) keep.push({field,value:to??''});
    else replace.push({field,old:from??null,new:to??null});
  }
  if (original.risk && (!card.risk?.avoid || !fields[names.tags].some(riskLabel) || placeholder(card.risk.reason)))
    errors.push('原卡风险标签或原因缺少保留依据，不能清空或猜填');
  return {id:card.id,internal_id:original.internalId??null,title:card.title,keep,replace,
    retained_paragraphs:card._previous?.paragraphs??[],risk_review:card._previous?.riskReview?card.risk.reason:null,errors};
}
