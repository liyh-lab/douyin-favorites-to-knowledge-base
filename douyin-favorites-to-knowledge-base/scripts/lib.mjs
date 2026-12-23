// 公共函数：读文件、识别作品 ID、解析时间点。只用 Node 自带模块，不联网。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { mapExport, mapping, baseValues } from './muse.mjs';

export class UserError extends Error {}

// ---------- 读写 ----------
export function readText(file) {
  if (!fs.existsSync(file)) throw new UserError(`找不到文件：${file}`);
  const buf = fs.readFileSync(file);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder('gb18030').decode(buf); // 中文 Windows 的 Excel 常存成 GBK
  }
  return text.replace(/^\uFEFF/, '');
}

// 作品 ID 有 19 位，超出 JS 整数精度。写成数字会被悄悄改掉末几位，这里取原文还原。
export function parseJSON(text, file = 'JSON') {
  try {
    return JSON.parse(text, (key, value, ctx) => {
      if (typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)) {
        if (ctx?.source && /^\d+$/.test(ctx.source)) return ctx.source;
        throw new UserError(`${file} 里的 ${key} 是超长数字，请把作品 ID 加引号写成文字`);
      }
      return value;
    });
  } catch (e) {
    if (e instanceof UserError) throw e;
    throw new UserError(`${file} 不是有效的 JSON：${e.message}`);
  }
}

export const readJSON = (file) => parseJSON(readText(file), path.basename(file));
export const readJSONIf = (file, fallback = null) => (fs.existsSync(file) ? readJSON(file) : fallback);

export function writeFileSafe(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}
export const writeJSON = (file, data) => writeFileSafe(file, JSON.stringify(data, null, 2) + '\n');
export const hash = (data) =>
  crypto.createHash('sha256').update(typeof data === 'string' ? data : JSON.stringify(data)).digest('hex').slice(0, 16);

export function parseCSV(text, sep = ',') {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

// ---------- 作品身份 ----------
// 严格模式用于最终地址和原链接，不接受分享文案、短链或推荐页里嵌入的链接。
const ALLOWED = new Set(['douyin.com', 'www.douyin.com', 'm.douyin.com', 'iesdouyin.com', 'www.iesdouyin.com']);
export const workId = (x) => typeof x === 'string' && /^\d{15,20}$/.test(x);
export function parseLink(raw, strict = false) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let u;
  const addr = strict ? s : (s.match(/https?:\/\/[^\s"'<>，。、）)】\]]+/i)?.[0] ?? s);
  if (strict && (!/^https?:\/\//i.test(addr) || /[\s\\]/.test(addr))) return null;
  try { u = new URL(addr, !strict && /^\/(?:video|note|article|share)\//.test(addr) ? 'https://www.douyin.com' : undefined); }
  catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return null;
  if (!strict && u.hostname === 'v.douyin.com' && /^\/[\w-]+\/?$/.test(u.pathname))
    return { short: 'https://v.douyin.com/' + u.pathname.split('/')[1] + '/' };
  if (!ALLOWED.has(u.hostname)) return null;
  const m = u.pathname.match(/^\/(?:share\/)?(video|note|article)\/(\d{15,20})\/?$/i);
  const modals = u.searchParams.getAll('modal_id');
  if (modals.length > 1 || (modals.length && (!workId(modals[0]) || (m && m[2] !== modals[0])))) return null;
  if (m) return { id: m[2], type: m[1].toLowerCase(), url: `https://www.douyin.com/${m[1].toLowerCase()}/${m[2]}` };
  if (modals.length && !/^\/(?:share\/)?(?:video|note|article)(?:\/|$)/i.test(u.pathname))
    return { id: modals[0], type: 'unknown', url: `https://www.douyin.com/${u.pathname === '/' ? '' : u.pathname.slice(1)}?modal_id=${modals[0]}` };
  return null;
}

const ALIASES = {
  internal: ['internalid', 'platformid', 'cardid', '平台编号', '卡片编号'],
  id: ['id', 'workid', '作品id', 'awemeid', 'videoid', '视频id', 'itemid'],
  url: ['url', '原链接', '链接', 'link', '规范链接', '作品链接', '视频链接', '原视频链接', 'sourceurl', '来源链接'],
  title: ['title', '标题', '作品标题', '视频标题'],
  author: ['author', '作者', '作者昵称'],
  category: ['category', '主分类', '所属分类', '分类', '知识库分类'],
  risk: ['risk', '风险标注', '风险', '不要碰', '⚠️不要碰', '风险标识'],
  folders: ['folders', '来源夹', '收藏夹', '来源收藏夹'],
  published: ['published', '发布日期', '发布时间', 'publishedat', 'publishdate'],
  tags: ['tags', '标签', 'labels'],
  text: ['text', 'content', 'body', 'markdown', '全文', '正文', '内容', '卡片内容'],
};
const norm = (k) => String(k).toLowerCase().replace(/[\s_\-（）()]/g, '');

export function pick(row, field) {
  for (const [k, v] of Object.entries(row)) if (ALIASES[field].includes(norm(k)) && v !== '' && v != null) return v;
  return undefined;
}

export function isRisk(v) {
  if (v == null || v === false) return false;
  if (v === true) return true;
  if (typeof v === 'object') return v.avoid === true;
  const s = String(v).trim();
  return !(s === '' || /^(无|否|没有|未见|未涉及|未发现|不涉及|false|0$|no$|none|-|—)/i.test(s));
}

// Muse 的 id 是卡片编号，可能恰好也有 19 位。sourceUrl 与显式作品 ID 才说明作品身份。
const hasField = (row, field) => Object.keys(row).some((k) => norm(k) === field);
const foundValue = (row, field) => Object.entries(row).find(([k]) => norm(k) === field)?.[1];
const clean = (x) => String(x ?? '').trim();
export function identify(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new UserError('条目应为对象，不能跳过无法解析的行');
  const muse = hasField(row, 'sourceurl');
  const explicit = Object.entries(row).filter(([k,v]) => norm(k) !== 'id' && ALIASES.id.includes(norm(k)) && clean(v)).map(([,v]) => clean(v));
  const column = clean(foundValue(row, 'id'));
  const internal = clean(pick(row, 'internal')) || (muse || explicit.length || (!workId(column) && !/^[0-9.]+e\+?\d+$/i.test(column)) ? column : '');
  const rawId = clean(explicit[0] ?? (muse ? '' : column)).replace(/^'/, '');
  const rawUrl = clean(muse ? foundValue(row, 'sourceurl') : pick(row, 'url'));
  const link = parseLink(rawUrl);
  const out = {
    id: null, type: null, url: rawUrl, problem: null, note: null,
    title: clean(pick(row, 'title')), author: clean(pick(row, 'author')),
    ...(internal ? { internalId: internal } : {}),
  };
  if (new Set(explicit).size > 1 || (muse && Object.entries(row).some(([k,v]) =>
    ALIASES.url.includes(norm(k)) && norm(k) !== 'sourceurl' && parseLink(v)?.id && parseLink(v).id !== link?.id))) {
    return { ...out, problem: '多个作品 ID 或原链接字段不一致' };
  }
  const idOk = /^\d{15,20}$/.test(rawId);
  if (link?.id) {
    Object.assign(out, { id: link.id, type: link.type, url: link.url });
    if (rawId && rawId !== link.id) {
      // Excel 只保留 15 位有效数字，会把 ID 变成 7.4E+18 或末尾一串 0
      const excel = /^\d(\.\d+)?e\+?\d+$/i.test(rawId) || (idOk && rawId.slice(0, 15) === link.id.slice(0, 15) && /0{3,}$/.test(rawId));
      if (excel) out.note = 'ID 列被表格软件改坏，已改用链接里的 ID';
      else if (!idOk && !explicit.length) out.internalId = rawId; // 知识库自己的内部编号，不是作品 ID
      else Object.assign(out, { id: null, problem: `ID（${rawId}）与链接里的 ID（${link.id}）不一致` });
    }
  } else if (link?.short) {
    out.short = link.short;
    if (idOk) Object.assign(out, { id: rawId, type: 'unknown', note: '只有短链接，已用 ID 列识别' });
    else out.problem = '只有短链接，需在浏览器里打开后换成完整链接';
  } else if (idOk) {
    Object.assign(out, { id: rawId, type: 'unknown' });
    if (rawUrl) Object.assign(out, { id: null, problem: '链接不是抖音作品链接，无法与 ID 互相印证' });
    else out.note = '没有链接，仅凭 ID 识别';
  } else {
    out.problem = rawId ? `ID 无效（${rawId}），链接也识别不出` : '没有作品 ID，也没有可识别的链接';
  }
  return out;
}

// 兼容 listcards 数组及显式封装。total 只在全库导出中解释为总卡数。
export function rawItems(file, report) {
  if(typeof file==='object'&&Array.isArray(file?.pageRows)){report.ignored.push(...file.ignored);report.pageReceipt=file.receipt;return file.pageRows;}
  const ext = path.extname(file).toLowerCase();
  const text = readText(file);
  let rows;
  if (ext === '.json') {
    rows=envelopeRows(parseJSON(text,path.basename(file)),path.basename(file),report);
  } else if (ext === '.jsonl') {
    rows = text.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => parseJSON(l, `${path.basename(file)} 第 ${i + 1} 行`));
  } else if (ext === '.csv') rows = parseCSV(text);
  else if (ext === '.tsv') rows = parseCSV(text, '\t');
  else if (ext === '.md' || ext === '.txt') {
    rows = (text.match(/https?:\/\/[^\s"'<>，。、）)】\]]*douyin\.com[^\s"'<>，。、）)】\]|]*/gi) ?? [])
      .filter((u) => parseLink(u)).map((url) => ({ url }));
  } else throw new UserError(`不支持的文件类型：${path.basename(file)}（Excel 请另存为 CSV）`);
  return rows;
}

export function envelopeRows(d,label,report,page=null) {
    let rows;
    const payload = d?.data ?? d;
    rows = Array.isArray(payload) ? payload : payload?.items ?? payload?.cards ?? payload?.records;
    if (!Array.isArray(rows)) throw new UserError(`${label} 里没有条目数组（items、cards 或 records）`);
    for (const obj of new Set([d, payload])) {
      if (report && obj && !Array.isArray(obj)) {
        const recognized=['data','items','cards','records','hasMore','has_more','nextCursor','next_cursor','total','source_total','converted_total','ignored_fields','page_receipt'];
        const arrays=['items','cards','records','data'].filter(k=>Object.hasOwn(obj,k));
        if (arrays.length>1) throw new UserError('同一层有多个卡片数组或数据包装，请先核实');
        for (const k of Object.keys(obj)) {
          if (recognized.includes(k)) continue;
          const why=Object.hasOwn(mapping.envelope,k) && mapping.envelope[k];
          if (!why) throw new UserError('导出汇总中有未识别字段 '+k+'，请核实后配置映射');
          if (!Array.isArray(obj[k]) || obj[k].some(x=>!x || typeof x!=='object' || Object.keys(x).some(n=>!['name','count'].includes(n)) || typeof x.name!=='string'||!Number.isSafeInteger(x.count)||x.count<0)) throw new UserError('导出汇总 '+k+' 格式不符或含未识别字段');
          report.ignored.push({name:'汇总.'+k,reason:why,count:1});
        }
        if(Object.hasOwn(obj,'page_receipt')){
          const r=obj.page_receipt;
          if(page||report.pageReceipt||!r||typeof r.space_id!=='string'||!r.space_id.trim()||!Number.isSafeInteger(r.pages)||r.pages<1||
            !/^[0-9a-f]{64}$/.test(r.manifest_sha256)||r.total!==rows.length||Object.keys(r).length!==4)throw new UserError('分页来源记录缺损或与行数不符');
          report.pageReceipt=r;
        }
        if (Object.hasOwn(obj,'ignored_fields')) {
          if (!Array.isArray(obj.ignored_fields) || obj.ignored_fields.some(x=>typeof x?.name!=='string' || typeof x.reason!=='string' || !Number.isSafeInteger(x.count) || x.count<0 || Object.keys(x).some(n=>!['name','reason','count'].includes(n)))) throw new UserError('转换文件的忽略明细格式不对');
          report.ignored.push(...obj.ignored_fields);
        }
      }
      if(page){
        for(const key of ['hasMore','has_more'])if(obj&&Object.hasOwn(obj,key)&&obj[key]!==!page.last)throw new UserError('分页末页标记和实际导出矛盾');
        for(const key of ['nextCursor','next_cursor'])if(obj&&Object.hasOwn(obj,key)&&!!obj[key]===page.last)throw new UserError('分页游标与末页记录不符');
        if(obj?.total!=null&&obj.total!==page.total)throw new UserError('总数与分页导出不一致');
        if(obj&&['source_total','converted_total','ignored_fields'].some(k=>Object.hasOwn(obj,k)))throw new UserError('分页需要原始导出，不能用合并文件冒充');
        continue;
      }
      if (obj?.hasMore === true || obj?.has_more === true || obj?.nextCursor || obj?.next_cursor) throw new UserError('导出尚有下一页，请取全后再核对');
      for (const count of [obj?.total, obj?.source_total, obj?.converted_total]) {
        if (count != null && (!Number.isSafeInteger(count) || count !== rows.length)) throw new UserError(`导出总数 ${count} 与实际行数 ${rows.length} 不符，请检查分页或转换漏项`);
      }
    }
    return rows;
}

// 规范化摘要供全库核对，source_fields 则保留原始列界限。两个视图必须来自同一行。
export const readbackIdentity=(x)=>[x.id,x.internalId,x.url,x.title,x.author,x.category,x.risk,x.riskKnown,x.labels,x.keywords,x.folders,bodyOf(x),publication(x)];
export function loadItems(file, report) {
  return rawItems(file,report).map((input,index)=>{
    if (!input || typeof input!=='object' || !Object.hasOwn(input,'source_fields')) return readItem(input,index);
    const {source_fields,...normalized}=input;
    const outer=readItem(normalized,index);
    if (!source_fields || typeof source_fields!=='object' || Array.isArray(source_fields) ||
        !['internal_id','id','url','text'].every(k=>Object.hasOwn(normalized,k))) {
      outer.fieldErrors.push('source_fields 不是本工具生成的完整逐字段记录');
      outer.sourceFields={};
      return outer;
    }
    const inner=readItem(source_fields,index);
    outer.fieldErrors.push(...inner.fieldErrors);
    if (inner.ignored.length || hash(readbackIdentity(inner))!==hash(readbackIdentity(outer)))
      outer.fieldErrors.push('转换后的字段明细和合并行不一致，请重新从全量原件转换');
    outer.sourceFields=inner.sourceFields;
    return outer;
  });
}
function readItem(original,index) {
    if (!original || typeof original!=='object' || Array.isArray(original)) throw new UserError('第 '+(index+1)+' 行应为卡片对象');
    const {mapped:row,errors,ignored}=mapExport(original);
    const who = identify(row);
    const urls=Object.entries(original).filter(([k,v])=>ALIASES.url.includes(norm(k)) && clean(v)).map(([,v])=>clean(v));
    if (new Set(urls).size>1 && (!who.id || urls.some(u=>parseLink(u,true)?.id!==who.id))) errors.push('原链接字段不一致');
    const bodyWork=!who.id && (baseValues(row.text,'作品ID').some(workId) ||
      baseValues(row.text,'原链接').some(url=>/douyin|amemv/i.test(url)));
    if (bodyWork) errors.push('正文标明抖音作品身份，不能登记为空链接或外部资料');
    const hasWork=bodyWork || !!clean(row.work_id) || (!hasField(row,'sourceurl') && workId(clean(row.id)));
    const rawLink=clean(hasField(row,'sourceurl') ? row.sourceUrl : row.url);
    if (who.id && rawLink && parseLink(rawLink,true)?.id!==who.id) errors.push('原链接不完整或含其他文字，须提供完整地址');
    const tags = pick(row, 'tags');
    const labels = (Array.isArray(tags) ? tags : typeof tags === 'string' ? tags.split(/[、,，;；|]/) : [])
      .map((v) => clean(typeof v === 'object' ? v?.name ?? v?.label ?? v?.text ?? v?.title : v));
    const fromTag = labels.some((s) => /^(?:⚠\uFE0F?\s*)?不要碰$/.test(s));
    const value = pick(row, 'risk');
    const knownTags = (Array.isArray(tags) || typeof tags === 'string') && (labels.length === 0 || labels.every(Boolean));
    const muse=Object.hasOwn(row,'sourceUrl');
    if (tags!=null && (!knownTags || (muse && !Array.isArray(tags)))) errors.push('标签字段格式错误，不能按缺失接受');
    if (value!==undefined && knownTags && isRisk(value)!==fromTag) errors.push('风险标识和标签不一致');
    if (row.sourceUrl!=null && typeof row.sourceUrl!=='string') errors.push('sourceUrl 应为文字');
    if (row.sourceUrl!==undefined && row.internal_id!=null && row.id!=null && clean(row.internal_id)!==clean(row.id)) errors.push('Muse 平台编号字段不一致');
    const riskKnown = knownTags || (!muse && value!==undefined);
    return {
      ...who, category: categoryList(pick(row, 'category')),
      risk: isRisk(value) || fromTag, riskKnown, labels:knownTags?labels:null, hasWork,
      keywords: clean(row.keywords), rowNumber:index+1, fieldErrors:errors, ignored,
      folders: pick(row, 'folders') ?? [], raw: row,
      sourceFields:Object.fromEntries(Object.entries(original).filter(([k])=>!ignored.some(x=>x.name===k))),
    };
}

export const bodyOf = (it) => it.fieldErrors ? clean(it.raw.text) : mapExport(it.raw).mapped.text;
export function publication(it) {
  return clean(pick(it.raw, 'published')) || baseValues(bodyOf(it),'发布日期')[0] || '';
}
export const hitId = (it) => it.id || (it.internalId ? `muse:${it.internalId}` : `title:${it.title}`);
export const noLink = (it) => !it.id && !it.url && !it.short && !it.hasWork && !it.problem?.includes('不一致');
// 带非抖音链接的补充资料必须同时锁定内部编号和原始完整地址。不得把错误作品地址登记为资料。
export function externalSource(it) {
  if (it.id || it.short || it.hasWork || !it.internalId || !it.url || it.problem?.includes('不一致') || it.fieldErrors?.length) return false;
  if (!/^https?:\/\/[^\s\\]+$/i.test(it.url)) return false;
  try {
    const u=new URL(it.url);
    if (u.username || u.password || !u.hostname.includes('.') || u.port) return false;
    const decoded=decodeURIComponent(it.url);
    if (/douyin|iesdouyin|douyinvod|tiktok|douyinpic|amemv|douyinstatic|(?:[?&])(?:modal_id|aweme_id)=/i.test(decoded+' '+u.hostname)) return false;
    if (/^(?:(?:www\.)?(?:t\.cn|bit\.ly|tinyurl\.com|t\.co|s\.url\.cn|url\.cn|dwz\.cn|shorturl\.at|is\.gd))\.?$/i.test(u.hostname)) return false;
    if (/\/(?:share\/)?(?:video|note|article)\/\d{15,20}(?:[/?#]|$)/i.test(decoded)) return false;
    return true;
  } catch { return false; }
}
export const knownLinkless = (it, allow) => {
  if (externalSource(it)) return allow.some(entry=>
    typeof entry==='string' ? entry===hitId(it)+'\t'+it.url :
    String(entry?.internal_id ?? '')===it.internalId && !!entry?.url && entry.url===it.url);
  return noLink(it) && allow.some((entry) => {
    if (typeof entry === 'string') return entry.startsWith('muse:') ? !!it.internalId && entry===hitId(it) : !!it.title && entry===it.title;
    return !!entry && !entry.url && entry.title===it.title && (!entry.internal_id || String(entry.internal_id)===it.internalId);
  });
};

const categoryList = (v) =>
  (Array.isArray(v) ? v : String(v ?? '').split(/[、,，;；|]/)).map((s) => String(s).trim()).filter(Boolean);

// ---------- 发布日期 ----------
// 作品 ID 的高 32 位通常是上传时间（秒）。这是观察到的规律，不是官方说明，只用来提示疑点，不用来下结论。
export function idTime(id) {
  if (!workId(String(id ?? ''))) return null;
  const s = Number(BigInt(id) >> 32n);
  return s > 1451606400 && s < Date.now() / 1000 + 86400 * 2 ? new Date(s * 1000) : null;
}
export const day = (d) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10);
export function calendar(value) {
  const m = String(value ?? '').trim().match(/^(20\d\d)\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})日?(?:[ T]\d\d?:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/);
  if (!m) return null;
  const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return date.getUTCFullYear() === +m[1] && date.getUTCMonth() === +m[2] - 1 && date.getUTCDate() === +m[3] ? date.toISOString().slice(0, 10) : null;
}

export function checkDate(id, published) {
  const up = idTime(id), date = calendar(published);
  if (!date) return { unknown: '发布日期需含四位年份且为真实日历日期，不能用 ID 猜补年份' };
  if (!up) return { unknown: 'ID 无可用时间线索，不能独立核对发布日期' };
  const estimate = day(up);
  const diff = (Date.parse(date) - Date.parse(estimate)) / 86400e3;
  if (diff < -1 || diff > 3) return { problem: `按作品 ID 经验推算上传日约为 ${estimate}（北京时间），发布日期为 ${date}，相差 ${diff} 天。仅为待核线索，请复查原页，不据此改日期、合并或删除` };
  return {};
}

export const titleKey = (t) => {
  const raw = String(t ?? '').normalize('NFKC').trim().toLowerCase();
  const plain = (v) => v.replace(/[\s\p{P}\p{S}]/gu, '');
  return plain(raw.replace(/#[^\s#]+/g, '')) || plain(raw) || raw;
};
export function sameWork(a, b) {
  const t = titleKey(a.title);
  const missing = (s) => !s || /^(未提及|待核|未看清|未知)/.test(s);
  return !!(a.id && b.id && a.id !== b.id && t && t === titleKey(b.title) &&
    (missing(a.author) || missing(b.author) || titleKey(a.author) === titleKey(b.author)));
}
export const matchReason = (x,y) => !x.author || !y.author || /^(未提及|待核|未看清|未知)/.test(x.author) || /^(未提及|待核|未看清|未知)/.test(y.author)
  ? '同标题，作者信息不足、ID 不同' : '标题作者相同、ID 不同';

// ---------- 时间点 ----------
export function toSeconds(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  const m = String(v ?? '').trim().match(/^(?:(\d+):)?(\d{1,3}):([0-5]\d)(?:\.\d+)?$/);
  return m && (!m[1] || +m[2] < 60) ? (+(m[1] ?? 0)) * 3600 + (+m[2]) * 60 + (+m[3]) : null;
}

// 证据位置：时间点、时间段、图文页码、章节、文章自然段
export function parseAt(v) {
  const s = String(v ?? '').trim();
  const paragraph=s.match(/^第\s*([1-9]\d*)\s*(?:段?\s*(?:至|到|[-–—])\s*第?\s*([1-9]\d*)\s*)?段$/);
  if (paragraph) {
    const first=Number(paragraph[1]), last=Number(paragraph[2]??paragraph[1]);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last<first) return null;
    return {paragraph:first,last};
  }
  let m = s.match(/^(?:p|P|第)\s*(\d+)\s*(?:页|张)?$/);
  if (m) return { page: +m[1] };
  m = s.match(/^章节\s*[:：]?\s*(.+)$/);
  if (m) return { chapter: m[1].trim() };
  const parts = s.split(/\s*[-–—~至]\s*/).map(toSeconds);
  if (parts.length <= 2 && parts.every((p) => p != null)) return { start: parts[0], end: parts.at(-1) };
  return null;
}

export function coverage(ranges, duration) {
  const rs = (ranges ?? []).map(([a, b]) => [toSeconds(a), toSeconds(b)])
    .filter(([a, b]) => a != null && b != null && b > a).sort((x, y) => x[0] - y[0]);
  let sum = 0, end = 0;
  for (const [a, b] of rs) {
    const from = Math.max(a, end), to = Math.min(b, duration);
    if (to > from) sum += to - from;
    end = Math.max(end, b);
  }
  return duration > 0 ? sum / duration : 0;
}

export function maxGap(frames, duration) {
  const ts = (frames ?? []).map(toSeconds).filter((t) => t != null && t <= duration + 1).sort((a, b) => a - b);
  if (!ts.length) return Infinity;
  let gap = ts[0], prev = ts[0];
  for (const t of [...ts.slice(1), duration]) { gap = Math.max(gap, t - prev); prev = t; }
  return gap;
}

export const uniq = (a) => [...new Set(a)];
export const pct = (x) => `${(x * 100).toFixed(1).replace(/\.0$/, '')}%`;
