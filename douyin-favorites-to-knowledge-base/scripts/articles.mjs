// 文章按正文自然段计数。段落、阅读范围和文末观察均来自本轮输入，不读取网站。
import {parseAt} from './lib.mjs';
import {credible,outside} from './observations.mjs';

const positive=n=>Number.isSafeInteger(n) && n>0;
const specific=s=>typeof s==='string' && s.trim().length>=4 &&
  !/^(?:已?读完|已?看完|已到文末|已核实|完整读完|未提及|待核.*|无法核实|无|ok|true)[。!！]?$/i.test(s.trim());

export function articleErrors(c) {
  const errors=[], w=c.watch??{}, read=w.paragraphs_read;
  const unknown=c.paragraphs===null && w.level==='partial' && w.end_reached===false;
  if (!positive(c.paragraphs) && !unknown) errors.push('文章必须填写实际正文段数，部分阅读未到文末且总数不明时填 null');
  if (!['full','partial'].includes(w.level)) errors.push('文章只可按全文或部分阅读记录');
  if (typeof w.text_source!=='string' || !/^(?:抖音)?(?:文章)?(?:原文|正文)$/.test(w.text_source)) errors.push('文章阅读依据必须是文章正文，不能用摘要或视频字幕代替');
  if (c.duration!=null || c.pages!=null || w.audio_heard===true || w.audio_evidence ||
      ['frames','text_ranges','pages_read','chapters'].some(k=>w[k]!=null))
    errors.push('文章不能填视频时长、音轨、时间轴、章节或图文页码');
  if (typeof w.end_reached!=='boolean') errors.push('必须如实记录是否已到文末 end_reached');
  const valid=Array.isArray(read) && read.length>0 &&
    read.every((n,i)=>positive(n) && (unknown || n<=c.paragraphs) && (i===0 || read[i-1]<n));
  if (!valid) errors.push('文章实际已读段落必须是非空、依次递增且不越界的正整数列表');
  if (w.level==='full' && (/(?:只|仅)(?:看|读|核对)|(?:没(?:有)?|未)(?:完整|读完|看完|看清)|跳过|漏读/.test(outside(w.note)) || (w.note!=null && typeof w.note!=='string')))
    errors.push('完整阅读与范围说明矛盾，先核对实际阅读进度');
  const unclear=/^(?:已经|已|看到|读到|见到|到达|到底|到|打开|看见|抵达|了|文章|正文)*(?:文末|结尾|最后一段|末段)[。！!？]?$/;
  if (w.end_reached===true && (!specific(w.end_evidence) || unclear.test(w.end_evidence.trim()) ||
      !credible(w.end_evidence,'watch') || /(?:未|没(?:有)?|无法|不能|不确定).{0,5}(?:文末|末尾|结尾|末段|到底)|[?？]/.test(outside(w.end_evidence)))) errors.push('到达文末须写下可核实的具体观察 end_evidence');
  if (w.end_reached===false && w.end_evidence) errors.push('未到文末不能声称已有文末证据');
  if (w.level==='full' && !(valid && read.length===c.paragraphs && w.end_reached===true))
    errors.push('文章完整阅读必须逐段覆盖第 1 段至末段并到达文末');
  if (w.level==='partial' && !specific(w.note)) errors.push('文章未读完，须写明阅读范围、依据和未核实部分');
  return errors;
}

export function paragraphProblem(c,at) {
  const p=parseAt(at),read=c.watch?.paragraphs_read;
  if (!p?.paragraph) return '文章位置须写实际段落，如第2段或第2至3段';
  if (c.paragraphs!=null && p.last>c.paragraphs) return '段落位置越界：'+at;
  // 不按用户输入的超大段号创建数组，只核对实际阅读记录。
  const positions=new Set(Array.isArray(read)?read.filter(x=>Number.isSafeInteger(x) && x>=p.paragraph && x<=p.last):[]);
  return positions.size===p.last-p.paragraph+1 ? null : '段落范围内有未读内容：'+at;
}

export function articleEvidence(c) {
  const w=c.watch,missing=[];
  let start=1;
  const gap=(a,b)=>{if (a<=b) missing.push(a===b?String(a):a+'至'+b);};
  for (const n of w.paragraphs_read) {gap(start,n-1);start=n+1;}
  if (c.paragraphs!=null) gap(start,c.paragraphs);
  else missing.push(start+'起至文末');
  return [w.text_source,'已读段落 '+w.paragraphs_read.join('、'),missing.length?'未读段落 '+missing.join('、'):'',
    w.end_reached?'文末依据 '+w.end_evidence:'未到文末'].filter(Boolean).join('，');
}

export function articleProgress(r) {
  const all=r.cards.filter(c=>c.kind==='article');
  const valid=all.filter(c=>!r.invalid.has(c.id));
  const full=valid.filter(c=>c.watch.level==='full').length;
  return all.length ? `文章完整读完 ${full} 条，未读完 ${valid.length-full} 条，未通过 ${all.length-valid.length} 条` : '';
}
