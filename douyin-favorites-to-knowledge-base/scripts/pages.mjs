// 按本地清单读取只读保存的原始 JSON 页，不从屏幕转录或补齐缺页。
import fs from 'node:fs';
import path from 'node:path';
import {UserError,parseJSON,envelopeRows} from './lib.mjs';
import {digest,uncertain,exactKeys} from './state.mjs';
const bad=msg=>{throw new UserError('分页问题。'+msg);};
const specific=s=>!uncertain(s)&&s.trim().length>=4;
function read(dir,name,expected) {
  if(typeof name!=='string'||!/^[^\\/:*?"<>|\x00-\x1f]+\.json$/i.test(name)||name.startsWith('.'))bad('文件名必须是当前目录里的普通 JSON 文件');
  const file=path.join(dir,name);
  if(!fs.existsSync(file)||!fs.lstatSync(file).isFile()||path.dirname(fs.realpathSync.native(file))!==dir)bad('文件不存在、为链接或位置越界 '+name);
  const data=fs.readFileSync(file);
  if(expected&&digest(data)!==expected)bad(name+' 文件 SHA-256 与清单不符');
  try{return {value:parseJSON(new TextDecoder('utf-8',{fatal:true}).decode(data),name),sha:digest(data)};}
  catch(e){bad(name+' 不是原始 UTF-8 JSON。'+e.message);}
}
export function readPages(input,total){
  if(!fs.existsSync(input)||!fs.statSync(input).isDirectory())bad('请提供含 manifest.json 的目录');
  const dir=fs.realpathSync.native(input);
  const {value:m,sha}=read(dir,'manifest.json');
  if(!exactKeys(m,['space_id','total_before','total_after','total_source','end_evidence','pages'])||!Array.isArray(m.pages)||!m.pages.length||
    uncertain(m.space_id)||!specific(m.total_source)||!specific(m.end_evidence))bad('缺空间编号、总数来源、末页证据或页清单，或有未知字段');
  if(m.total_before!==total||m.total_after!==total)throw new UserError('总数问题。翻页前、翻页后与 --total 须完全一致');
  const seen=new Set(['manifest.json']),hashes=new Set(),pageRows=[],report={ignored:[]};
  for(const [i,p] of m.pages.entries()){
    const last=i===m.pages.length-1;
    if(!exactKeys(p,['page','rows','last','file','sha256'])||p.page!==i+1||p.last!==last||
      !Number.isSafeInteger(p.rows)||p.rows<(total===0&&m.pages.length===1?0:1)||typeof p.file!=='string'||typeof p.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(p.sha256))
      bad('第 '+(i+1)+' 页页码、行数、末页标记或摘要格式不正确');
    const name=p.file.toLowerCase(),sum=p.sha256.toLowerCase();
    if(seen.has(name)||hashes.has(sum))bad('重复分页文件或重复页内容 '+name);
    seen.add(name);hashes.add(sum);
    const {value}=read(dir,p.file,sum);
    let rows;
    try{rows=envelopeRows(value,p.file,report,{last,total});}
    catch(e){throw new UserError((/分页|总数/.test(e.message)?'':'字段问题。')+p.file+' '+e.message);}
    if(rows.length!==p.rows)bad(p.file+' 实际行数与清单不符');
    if(rows.some(x=>x&&Object.hasOwn(x,'source_fields')))bad(p.file+' 有转换后的字段，缺原始页');
    for(const row of rows)pageRows.push(row);
  }
  if(pageRows.length!==total)throw new UserError('总数问题。各页合计 '+pageRows.length+' 与总数 '+total+' 不符');
  const extras=fs.readdirSync(dir).filter(n=>/\.json$/i.test(n)&&!seen.has(n.toLowerCase()));
  if(extras.length)bad('目录里还有未登记的 JSON 页 '+extras.join('、'));
  return {pageRows,ignored:report.ignored,receipt:{space_id:m.space_id,pages:m.pages.length,manifest_sha256:sha,total}};
}
