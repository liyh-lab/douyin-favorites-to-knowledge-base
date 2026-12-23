// 本工具不会访问平台，也证明不了原件没有被伪造。它只做三件事。
// 从平台原件里自己判断是否私有，不接受执行者登记的文案名单。
// 核对原件是本次核对码发出后保存的，不能拿旧资料重复登记。
// 最近一次核对没有得到确认结果时，此前的写入、验收、提交许可全部停用。发现对外可见立即停机。
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {UserError,readJSON,readJSONIf,writeJSON} from './lib.mjs';
import {append,digest,exactKeys,incident,live,state,uncertain,verificationWarning} from './state.mjs';
const f=path.join;
const fail=msg=>{throw new UserError('私有证据无效。'+msg);};
export const WINDOW=10*60*1000;
const DAY=24*60*60*1000;
export const phases={before:'展示清单前',write:'首次写入前',resume:'每批回读时',final:'交付前'};
const keys=['code','basis','space_id','space_name','same_account','page_location','page_text','source_file','id_file','note'];
export const bases={page_text:'设置页直接写明仅本人可见',share_state:'分享名单为空且没有公开链接'};
const local=(run,phase)=>f(run,'privacy',phase+'.json');
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const plain=v=>String(v??'').normalize('NFKC').replace(/[\s\p{Cf}]/gu,'');
const label=k=>plain(k).toLowerCase().replace(/[_-]/g,'');

// ---------- 可见范围文字 ----------
const onlyMe=/^(?:(?:可见范围|可见性|谁可以看|谁能看|访问权限|visibility|privacy)[:：]?)?(?:(?:仅|只有|只)(?:我|自己|本人)(?:自己|本人)?(?:可见|可以?看|能看|可以?访问|能访问)|仅限本人|私有|私密|private|onlyme|onlyyou)$/i;
const denial=/(?:未|没有?|无|不|并未|尚未|未曾|非)(?:被|对外|向)?(?:任何人)?(?:公开|分享|共享|发布)(?:的)?(?:链接|名单|对象|出去)?(?:(?:给|向|到)(?:任何人|别人|他人|其他人))?|任何人(?:都|均)?(?:不能|无法|不可)[^,，。]{0,6}|(?:not|un|non-?)(?:shared|public|published)/gi;
const visible=/所有人|任何人|(?:成员|好友|朋友|粉丝|团队|同事|他人|企业|组织内?)(?:都|均)?(?:可见|可以?(?:看|访问))|(?:部分|指定|共同).{0,6}可见|(?:知道|获得|拿到|拥有|持有|有|凭).{0,4}(?:网址|链接).{0,8}(?:可|能|打开|访问|查看|看)|(?:[2-9]|[1-9]\d+)(?:位|个|名)?(?:成员|协作者|访客)|已(?:经)?(?:对外)?(?:公开|分享|共享|发布)|对外可见|公开可见|^公开$|anyone|everyone|public|unlisted|shared/i;
export const exposed=v=>visible.test(plain(v).replace(denial,''));

// ---------- 平台原件 ----------
const audience=/^(?:shared?(?:with|users?|members?|list|to)|shares|sharing|collaborators?|members?|guests?|viewers?|editors?|分享名单|分享对象|共享成员|协作者|协作成员|成员)$/;
const open=/^(?:is)?(?:public|published|shared|discoverable)$|public(?:link|url|access)|(?:share|sharing)(?:link|url|token|enabled|status)|link(?:sharing|access)|^(?:公开链接|分享链接|公开访问|公开|已公开|已分享|公开状态|分享状态)$/;
// 只有所有者一人时人数为 1，不算依据也不算疑点。多于一人就是有别人能看。
const headcount=/^(?:member|collaborator|viewer|editor|guest|participant)s?(?:count|num|number|total)$|^(?:total|num)(?:members|collaborators|viewers)$|^(?:成员数|成员人数|协作者数|协作人数|分享人数|共享人数)$/;
const setting=/^(?:visibility|privacy|access|accesslevel|可见范围|可见性|访问权限|权限)$/;
const shut=v=>v===false||v===null||v===0||typeof v==='string'&&/^(?:|false|none|off|no|disabled|closed|empty|0|0人|关闭|已关闭|无|空|未开启|未设置|未公开|未分享|没有|否)$/i.test(plain(v));
const owner=x=>object(x)&&Object.entries(x).some(([k,v])=>/^(?:role|type|permission|角色|权限)$/.test(label(k))&&/^(?:owner|creator|所有者|创建者|拥有者|本人)$/i.test(plain(v))||/^(?:isowner|isself|isme)$/.test(label(k))&&v===true);
// share 这类外层里的 people、link，要连外层一起看才知道是分享名单还是公开链接。
const sharing=/^(?:share|sharing|share(?:info|settings?)|分享|共享|分享设置|共享设置)$/;
const people=/^(?:people|persons?|users?|emails?|groups?|teams?|list|人员|对象|名单)$/;
const nobody=/^(?:nobody|noone|justme|onlyme|private|(?:not|un)shared|没有人|无人|没有任何人)$/i;
const reach=/@|^(?:link|org|organization|company|team|workspace|\d+(?:people|users?|members?))$/i;
const leaves=(v,k='')=>Array.isArray(v)?v.flatMap(x=>leaves(x,k)):object(v)?Object.entries(v).flatMap(([n,x])=>leaves(x,n)):[[label(k),v]];
const count=s=>Object.values(s).reduce((n,a)=>n+a.length,0);
function scan(root) {
  const seen={audience:[],open:[],setting:[],exposed:[],unknown:[]},links=[];let disabled=false;
  const walk=(value,where,outer='')=>{
    if(Array.isArray(value))return value.forEach((v,i)=>walk(v,where+'['+i+']',outer));
    if(!object(value))return;
    for(const [k,v] of Object.entries(value)){
      const name=label(k),at=where?where+'.'+k:k;
      if(headcount.test(name)){
        const n=Number(plain(v).replace(/人$/,''));
        if(!Number.isFinite(n)||plain(v)==='')seen.unknown.push(at+'='+JSON.stringify(v));
        else if(n>1)seen.exposed.push(at+'='+JSON.stringify(v));
        continue;
      }
      const inside=sharing.test(outer);
      const kind=audience.test(name)||people.test(name)&&(inside||audience.test(outer))||sharing.test(name)&&Array.isArray(v)?'audience':
        open.test(name)||inside&&/^(?:link|url|token|enabled)$/.test(name)?'open':setting.test(name)?'setting':null;
      if(!kind){walk(v,at,name);continue;}
      const note=(state)=>seen[state].push(at+'='+JSON.stringify(v)?.slice(0,80));
      if(object(v)&&Object.keys(v).length){
        const had=count(seen)+links.length;walk(v,at,name);
        // 例如 public_link 里只有 url。里面全空才算没有公开链接，有网址就是已公开，其余看不懂的不放行。
        if(kind==='open'&&count(seen)+links.length===had){
          const flat=leaves(v),off=flat.some(([k,x])=>/enabled|active|on|status|开启|状态/.test(k)&&x===false);
          const url=flat.some(([,x])=>typeof x==='string'&&/^https?:/i.test(plain(x)));
          if(flat.every(([,x])=>shut(x)))note('open');
          else note(!off&&(url&&/public|公开/.test(name)||flat.some(([,x])=>x===true))?'exposed':'unknown');
        }
        continue;
      }
      if(kind==='audience'){
        const list=Array.isArray(v)?v.filter(x=>!owner(x)):null;
        if(list)note(list.length?'exposed':'audience');
        else if(v!==null&&(shut(v)||typeof v==='string'&&nobody.test(plain(v))||object(v)||/^(?:(?:仅|只有)?(?:我|自己|本人)|owner|self)$/i.test(plain(v))))note('audience');
        else note(typeof v==='number'&&v>1||/^[2-9]\d*人?$|^1\d+人?$/.test(plain(v))||typeof v==='string'&&(exposed(v)||reach.test(plain(v)))?'exposed':'unknown');
      }else if(kind==='open'){
        if(shut(v)||Array.isArray(v)&&!v.length||object(v)){note('open');disabled||=v===false||/关闭|未开启|off|disabled|false/i.test(plain(v));}
        // 有些平台始终返回一个分享地址。只有另有开关写明已关闭时，才不把它当成疑点。
        else if(/^https?:/i.test(plain(v))&&!/public|公开/.test(name))links.push(at+'='+JSON.stringify(v).slice(0,80));
        else note(v===true||typeof v==='number'||Array.isArray(v)||/^https?:|^(?:true|on|yes|enabled|open|active|已?开启|有|是|公开|已公开|已分享)$/i.test(plain(v))||exposed(v)?'exposed':'unknown');
      }else{
        if(typeof v==='string'&&(onlyMe.test(plain(v))||/^(?:owner|self|me)$/i.test(plain(v))))note('setting');
        else note(v===true?'unknown':exposed(v)||/^(?:公开|link|team|org|organization|workspace|members?|open)$/i.test(plain(v))?'exposed':'unknown');
      }
    }
  };
  walk(root,'');
  if(links.length&&!disabled)seen.unknown.push(...links);
  return seen;
}
// 一次返回多个空间时只看编号和名称都对得上的那一个，避免把别的空间当成本空间。
// 列表里有多个空间却没有本空间时，不拿别的空间来判断。
const catalog=/^(?:|items|list|data|artifacts|spaces|results|records)$/;
function ownPart(root,e) {
  let own=null,others=false;
  const walk=(v,k='')=>{
    if(Array.isArray(v)){
      const hits=v.filter(x=>object(x)&&Object.values(x).some(y=>String(y)===e.space_id)&&Object.values(x).includes(e.space_name));
      if(v.length>1&&hits.length===1)own??=hits[0];
      else if(v.length>1&&catalog.test(k)&&v.every(object))others=true;
      v.forEach(x=>walk(x,'#'));
    }else if(object(v))Object.entries(v).forEach(([n,x])=>walk(x,label(n)));
  };
  walk(root);
  return own??(others?[]:root);
}
const derived=/^(?:slug|handle|path|alias|name|title|spacename|url|link|href|名称|空间名称|标识|链接|网址)$/;
const whole=(text,id)=>text.split(id).length>1&&new RegExp('(?:^|[^A-Za-z0-9_-])'+id.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![A-Za-z0-9_-])').test(text);
function numbered(source,id) {
  if(source.json)return leaves(source.part).some(([k,v])=>String(v)===id&&!derived.test(k));
  return source.texts.some(s=>whole(s,id)&&!derived.test(label(s.match(/^([^:：]{1,20})[:：]/)?.[1]??'')));
}
function readSource(file,e) {
  const ext=path.extname(file).toLowerCase();
  if(!['.json','.txt','.md','.html','.htm'].includes(ext))fail('原件须为平台返回的 JSON，或另存的页面文字。截图无法由脚本核对。');
  const raw=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
  if(ext==='.json'){
    let data;
    try{data=JSON.parse(raw);}catch{fail('原件不是完整的 JSON，请重新保存平台原样返回的内容。');}
    const part=ownPart(data,e),texts=[];
    const walk=v=>{if(Array.isArray(v))v.forEach(walk);else if(object(v))Object.values(v).forEach(walk);else texts.push(String(v));};
    walk(part);
    return {raw:JSON.stringify(part),texts,part,json:true};
  }
  const text=/^\.html?$/.test(ext)?raw.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi,'\n').replace(/<[^>]*>/g,'\n').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&'):raw;
  const texts=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean),part=[];
  for(const line of texts){const m=line.match(/^([^:：]{1,20})[:：]\s*(.*)$/);if(m)part.push({[m[1].trim()]:m[2]});}
  return {raw,texts,part};
}

// 有的平台把编号和分享状态放在两次返回里。id_file 是带编号和名称的那份，两份须用平台自己的标识对得上。
function readSources(files,e) {
  const main=readSource(files[0],e);
  if(!files[1])return main;
  const own=readSource(files[1],e);
  if(!own.json||!main.json)fail('分两份提交时，两份都须是平台返回的 JSON。');
  const marks=leaves(own.part).filter(([k,v])=>/^(?:id|slug|uuid|spaceid|artifactid)$/.test(k)&&typeof v!=='object'&&String(v??'').length>=4).map(([,v])=>String(v));
  const linked=numbered(own,e.space_id)&&leaves(main.part).some(([,v])=>marks.includes(String(v)));
  return {raw:main.raw+'\n'+own.raw,texts:[...main.texts,...own.texts],part:[main.part,own.part],json:true,linked};
}

// 明确对外可见、账号不符或出现验证时直接停机。这里先于格式检查，写错一个字段也不能掩盖真实变化。
function halt(run,e,files) {
  if(e?.same_account===false)incident(run,'私有核对发现账号不一致');
  if(verificationWarning({page_location:e?.page_location,evidence:[e?.page_text,e?.note].filter(v=>typeof v==='string').join('，')}))
    incident(run,'私有核对出现验证或风控提示');
  for(const [k,v] of [['可见范围文字',e?.page_text],['备注',e?.note]])
    if(typeof v==='string'&&exposed(v))incident(run,'私有核对显示空间对外可见，'+k+'为“'+v.trim()+'”');
  // 逐份查看，另一份缺失或损坏也不能掩盖这一份里的外露。
  const found=files.flatMap(x=>{let s=null;try{s=readSource(x,e);}catch(err){if(!(err instanceof UserError))throw err;}return s?scan(s.part).exposed:[];});
  if(found.length)incident(run,'平台原件显示空间对外可见，'+found.slice(0,3).join('、'));
}
function judge(p,e,phase,source,before) {
  const t=p.target;
  if(!exactKeys(e,keys))fail('仅允许指定字段，时间由程序写入。');
  if(!t||uncertain(e.space_id)||uncertain(e.space_name)||e.space_name!==t.space_name||e.space_id!==t.space_id)
    fail('空间名称和稳定编号必须与目标一致。');
  if(e.same_account!==true)fail('不能证明是本人账号。');
  if(uncertain(e.page_location)||e.note!==undefined&&e.note!==''&&uncertain(e.note))fail('页面位置或备注为空或待核。');
  if([e.space_id,e.space_name,e.page_text,source.raw].some(v=>/虚构|fixture|space-example|示例私有库/i.test(v??'')))fail('示例和测试资料不能作为证据。');
  if(!Object.hasOwn(bases,e.basis))fail('basis 只能是 page_text 或 share_state。页面没有写明可见范围时用 share_state，不要自己补一句文字。');
  if(before&&before.basis!==e.basis)fail('依据类型与清单展示的不同，请先核实平台变化并重新展示清单。');
  if(source.linked===false)fail('两份原件对不上同一个空间。source_file 里须有 id_file 中本空间的编号或标识。');
  if(!numbered(source,e.space_id)||!source.texts.some(s=>s.includes(e.space_name)))
    fail('原件里找不到本空间的编号和完整名称。编号要取平台编号字段的完整原值，不能用按名称生成的标识、拼音或简称。编号和分享状态不在同一份返回时，另用 id_file 提交带编号的那份。');
  const found=scan(source.part);
  if(found.unknown.length)fail('原件中的 '+found.unknown.slice(0,3).join('、')+' 无法判断是否私有，请补核后重新保存。');
  if(e.basis==='page_text'){
    if(typeof e.page_text!=='string'||!onlyMe.test(plain(e.page_text)))fail('页面原文没有直接写明仅本人可见，不能当作私有依据。');
    if(!source.texts.some(s=>plain(s).includes(plain(e.page_text))))fail('原件里找不到所填的页面原文。');
    const mixed=source.texts.filter(exposed);
    if(mixed.length)fail('原件同时出现“'+mixed[0].slice(0,40)+'”，分不清当前选中的是哪一项。请只保存当前设置值，或改用 share_state。');
  }else{
    if(e.page_text)fail('share_state 不填 page_text。页面没有的文字不能补写。');
    if(!found.setting.length&&(!found.audience.length||!found.open.length))
      fail('原件须同时有分享名单为空和没有公开链接两项，目前缺 '+[!found.audience.length&&'分享名单',!found.open.length&&'公开链接'].filter(Boolean).join('、')+'。');
  }
  return {facts:[...found.setting,...found.audience,...found.open]};
}
function binding(run,phase,readback){
  if(phase==='before')return {};
  const conf=readJSONIf(f(run,'confirmation.json'));
  if(!conf?.approval_id)fail('请先完成入库前确认。');
  if(phase==='write')return {approval:digest(conf)};
  const file=phase==='final'?f(run,'readback-after.json'):readback;
  if(!file||!fs.existsSync(file))fail('找不到本次导出，续写要同时提供 --readback。');
  return {approval:digest(conf),readback_sha256:digest(fs.readFileSync(file))};
}
const trail=s=>s.events.filter(x=>x.run_id===s.run_id&&['privacy-open','privacy-attempt','privacy'].includes(x.type));
// 领了码却没有登记，或登记失败，都按没有确认处理。
export const unsettled=(run,s=state(run))=>{
  const last=trail(s).at(-1);
  return last&&last.type!=='privacy'?'最近一次私有核对还没有得到确认结果，此前的写入、验收和提交许可暂停使用。请先重新核实。':null;
};
function known(phase){if(!Object.hasOwn(phases,phase))fail('阶段必须是 before、write、resume 或 final。');}

// 每次核对先领一次性核对码。原件必须在领码之后保存。
export function openPrivacy(run,phase){
  known(phase);
  const s=live(run);
  if(phase!=='before')binding(run,phase==='resume'?'write':phase);
  return append(s,'privacy-open',{phase,code:randomBytes(4).toString('hex')});
}
function sourcePaths(file,e){
  const names=[e?.source_file,...(e?.id_file===undefined?[]:[e.id_file])];
  const files=names.filter(n=>typeof n==='string'&&n.trim()).map(n=>path.resolve(path.dirname(file),n)).filter(x=>fs.existsSync(x));
  return {files,complete:files.length===names.length};
}
// 本轮已提交后不再替换记录，但仍读一遍新资料。显示对外可见时照样停机。
export function screenPrivacy(run,file){
  const e=readJSON(file);
  halt(run,e,sourcePaths(file,e).files);
}
export function recordPrivacy(run,phase,file,readback){
  known(phase);
  if(phase!=='resume'&&readback)fail('只有 resume 接受 --readback。');
  const s=live(run);
  const attempt=append(s,'privacy-attempt',{phase});
  const e=readJSON(file),p=readJSON(f(run,'params.json')),{files:from,complete}=sourcePaths(file,e);
  halt(run,e,from);
  const source=complete?readSources(from,e):null;
  if(!source)fail('缺少 source_file、id_file 或文件不存在。请保存平台原样返回的分享设置或页面文字。');
  const issued=trail(s).findLast(x=>x.type==='privacy-open'&&x.phase===phase);
  if(!issued||issued.seq<=s.epoch||e.code!==issued.code)fail('核对码不是本次领取的。先运行 privacy --phase '+phase+' 领取，再重新核实。');
  if(trail(s).some(x=>x.type==='privacy'&&x.code===e.code))fail('核对码只能用一次，请重新领取并重新核实。');
  const at=Date.parse(issued.at);
  if(Date.now()-at>WINDOW)fail('核对码已超过 10 分钟，请重新领取并重新核实。');
  if(from.some(x=>fs.statSync(x).mtimeMs+2000<at))fail('原件保存时间早于本次核对码，不能使用旧资料。');
  const before=phase==='before'?null:readJSONIf(local(run,'before'));
  const {facts}=judge(p,e,phase,source,before);
  const kept=from.map((x,i)=>phase+'-'+attempt.seq+(i?'-id':'')+path.extname(x).toLowerCase());
  fs.mkdirSync(f(run,'privacy','sources'),{recursive:true});
  from.forEach((x,i)=>fs.writeFileSync(f(run,'privacy','sources',kept[i]),fs.readFileSync(x),{flag:'wx',mode:0o600}));
  const data={...e,...binding(run,phase,readback),facts,kept,source_sha256:from.map(x=>digest(fs.readFileSync(x))),
    run_id:s.run_id,phase,epoch:s.epoch,attempt:attempt.id,checked_at:new Date().toISOString()};
  const proof=append(live(run),'privacy',{phase,code:e.code,attempt:attempt.id,record_hash:digest(data)});
  writeJSON(local(run,phase),data);
  return {id:proof.id,data};
}
// current 要求没有经历过停机恢复，recent 要求刚刚核对，consume 表示只能用这一次。
export function privacyProof(run,phase,{readback,current=false,recent=false,consume=false,settled=true}={}){
  const s=consume?live(run):state(run);
  const e=readJSONIf(local(run,phase));
  if(!e||e.phase!==phase||e.run_id!==s.run_id)fail('先完成 privacy --phase '+phase+'，不可沿用其他阶段或轮次。');
  const events=trail(s),latest=events.at(-1);
  const open=settled&&unsettled(run,s);
  if(open)fail(open);
  const event=events.findLast(x=>x.type==='privacy'&&x.phase===phase);
  if(!event||event.record_hash!==digest(e)||event.attempt!==e.attempt)fail('证据缺失或被更改。');
  if(phase==='final'&&latest.id!==event.id)fail('交付核对之后又做过核对，请重新运行 privacy --phase final。');
  if(current&&e.epoch!==s.epoch)fail('恢复后需要重新核实私有。');
  const age=Date.now()-Date.parse(e.checked_at);
  if(recent&&(age>(phase==='before'?DAY:WINDOW)||age<-WINDOW))fail(phase==='before'?'展示清单前的核对已超过 24 小时，请重新核实后再展示。':'核对已超过 10 分钟，请重新核实。');
  const data=Object.fromEntries(Object.entries(e).filter(([k])=>keys.includes(k)));
  const kept=(Array.isArray(e.kept)?e.kept:[]).map(n=>f(run,'privacy','sources',n));
  if(!kept.length||kept.some((x,i)=>!fs.existsSync(x)||digest(fs.readFileSync(x))!==e.source_sha256?.[i]))fail('保存的平台原件缺失或被更改。');
  const {facts}=judge(readJSON(f(run,'params.json')),data,phase,readSources(kept,data),phase==='before'?null:readJSONIf(local(run,'before')));
  if(digest(facts)!==digest(e.facts))fail('原件判断结果与登记时不同。');
  for(const [k,v] of Object.entries(binding(run,phase,readback)))if(e[k]!==v)fail('本次导出或确认记录已变化，请重新核实。');
  if(consume){
    if(latest.id!==event.id)fail('之后又做过其他核对，请重新核实。');
    if(s.events.some(x=>x.type==='privacy-used'&&x.proof===event.id))fail('每次写入和回读都须重新核实，不得复用已用证据。');
    append(s,'privacy-used',{proof:event.id});
  }
  return e;
}
export const privacySummary=e=>'私有依据：'+bases[e.basis]+'（'+(e.basis==='page_text'?'页面原文“'+e.page_text+'”，':'')+e.facts.join('，')+(e.facts.length?'，':'')+
  '位置 '+e.page_location+'，核对时间 '+e.checked_at+'，原件 SHA-256 '+e.source_sha256.map(x=>x.slice(0,16)).join('、')+(e.note?'，备注：'+e.note:'')+'）';
