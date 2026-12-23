// 仅校验本地输入和记录，不连接抖音或 Muse，不能证明真实用户身份或实际点击。
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash,parseLink,readJSONIf,readJSON,writeJSON,UserError} from './lib.mjs';

const fail=msg=>{throw new UserError('抖音入夹停止。'+msg);};
const object=x=>!!x && typeof x==='object' && !Array.isArray(x);
const extra=(o,keys)=>!object(o) || Object.keys(o).some(k=>!keys.includes(k));
const text=x=>typeof x==='string' && x===x.trim() && x.length>0 &&
  !/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(x) && !/^(?:待核|未核|未提及|未看清|未知|待定)/.test(x);
const validId=x=>text(x) && /^[A-Za-z0-9_-]+$/.test(x);
const observed=x=>text(x) && x.length>=5 && !/^(?:已?完整)?(?:看完|读完|核实|核对|完成|确认|通过|无|是|ok|true)[。！!]?$/i.test(x);
// 文本只能帮助发现矛盾，页面能力、当前勾选和回读仍须逐项观察。
const unsafe=x=>!observed(x) || !/多选|保留|勾选|选中|已选|添加|原夹/.test(x) ||
  /(?:只能|必须|仅可|仅支持|只支持|需要|仅能|只可).*(?:移|替换|单选|一个夹|一个收藏夹)|(?:无法|不能|不再|不会|不支持|未|不)保留|(?:取消|移除|移出|替换|删除|清空|丢失)原|原.{0,8}(?:丢失|消失|清空|取消|移除)|move[_ -]?only/i.test(x) ||
  /无法确认|未核实|没有核实|未看到原夹|没找到|出现验证码|需要验证码|登录.{0,2}过期|无法登录|账号不符|不确定|待核|[?？]/.test(x);
const validSet=a=>Array.isArray(a) && a.every(validId) && new Set(a).size===a.length;
const same=(a,b)=>validSet(a) && validSet(b) && a.length===b.length && a.every(x=>b.includes(x));
const matches=(url,c)=>{const p=parseLink(url,true);return p?.id===c.id && p.type===c.kind;};
const kinds={video:'视频',note:'图文',article:'文章'};
const hasAction=r=>r.status==='add';
const bracket=(name,id)=>'「'+name+'」('+id+')';
const target=r=>bracket(r.target_name,r.target_id);
const base=(c,status)=>({id:c.id,title:c.title,kind:c.kind,url:c.url,category:c.category,status});


import {append,live,incident,digest,accountIncident,exactKeys,uncertain} from './state.mjs';
import {forbidsFiling} from './decisions.mjs';
import {watchErrors} from './evidence.mjs';
const request='folder-request.json',approval='folder-approval.json',log='filing-evidence';
const shape=d=>!extra(d,['folder_id','name'])&&validId(d.folder_id)&&text(d.name);
const byId=(a,b)=>a.folder_id.localeCompare(b.folder_id);
const directory=panel=>panel.folders.map(({folder_id,name})=>({folder_id,name})).sort(byId);
const selected=panel=>panel.folders.filter(x=>x.checked).map(x=>x.folder_id);
function panelFormat(p){
  if(!exactKeys(p,['control','complete','folders'])||!Array.isArray(p.folders)||!p.folders.length||
    !text(p.control)||typeof p.complete!=='boolean')return '须记录整张多选面板的控件、完整性和每个夹';
  for(const row of p.folders){
    if(!exactKeys(row,['folder_id','name','checked'])||!validId(row.folder_id)||!text(row.name)||typeof row.checked!=='boolean')
      return '面板字段须为真实编号、名称与布尔勾选状态';
  }
  if(!validSet(p.folders.map(d=>d.folder_id)))return '面板夹编号重复';
  return null;
}
const multi=p=>p.complete===true&&p.control==='checkboxes';
const samePanel=(p,folders)=>digest(directory(p))===digest(directory({folders}));
const validCategory=x=>text(x)&&!/[「」]/.test(x);
// 核对已验收的卡片，不能在此修改卡片、变更知识库分类或追加观看证据。
export const refusal=(s,conf)=>s.events.findLast(e=>e.run_id===s.run_id&&e.type==='decline')??(forbidsFiling(conf?.quote)?conf:undefined);
export function prepareFiling(run,params,inventory,batch,issues,declined=false){
  const error=msg=>issues.push({hard:true,msg:'入夹清单 '+msg});
  const mode=params.filing?.mode??'muse_only',rows=[];
  if(mode!=='both')return {mode,rows:batch.cards.map(c=>base(c,'muse_only'))};
  const eligible=new Set(batch.cards.filter(c=>!batch.invalid.has(c.id)&&c.watch?.level==='full'&&c.action==='new'&&!watchErrors(c).length).map(c=>c.id));
  const raw=readJSONIf(path.join(run,'filing.json'));
  if(raw===null&&declined)return {mode:'muse_only',rows:batch.cards.map(c=>base(c,'muse_only'))};
  if(raw===null&&!eligible.size)return {mode,rows:batch.cards.map(c=>base(c,'incomplete'))};
  if(extra(raw,['operation','evidence','folders','items'])||!Array.isArray(raw.folders)||!Array.isArray(raw.items)){
    error('缺少 filing.json 或存在未识别字段，须提供已有夹、依据和逐项清单');return {mode,rows};
  }
  if(raw.operation!=='add_only'||unsafe(raw.evidence))error('只能向已有夹添加，须有可保留原夹的具体依据，禁止移动');
  const folders=new Map(),jobs=new Map();
  const seen=new Map(inventory.folders.map(x=>[x.folder_id,x.name]));
  if(inventory.folders.some(d=>!validId(d.folder_id)||!text(d.name)))error('盘点存在未核实的夹名或编号');
  for(const d of raw.folders){
    if(!shape(d)){error('已有夹的编号或名称无效，或存在未识别字段');continue;}
    if(folders.has(d.folder_id))error('已有夹编号重复 '+d.folder_id);
    if(seen.has(d.folder_id)&&seen.get(d.folder_id)!==d.name)error('夹名与盘点不符 '+d.folder_id);
    if(inventory.inv.scope==='all'&&!seen.has(d.folder_id))error('全量盘点里没有此已有夹 '+d.folder_id);
    folders.set(d.folder_id,d.name);
  }
  if([...seen.keys()].some(id=>!folders.has(id)))error('已有夹列表没有覆盖全部盘点范围');
  for(const x of raw.items){
    if(extra(x,['id','target_id','before_ids','mapping_reason','panel'])){error('有未识别字段，禁止指定其他动作或另填完整观看依据');continue;}
    if(!eligible.has(x.id))error('未完整观看或范围外的作品禁止入夹 '+x.id);
    if(jobs.has(x.id))error('作品重复 '+x.id);
    jobs.set(x.id,x);
  }
  for(const c of batch.cards){
    if(!eligible.has(c.id)){rows.push(base(c,'incomplete'));continue;}
    const x=jobs.get(c.id),original=inventory.works.get(c.id);
    if(!x){error(c.id+' 缺少逐条目标');continue;}
    if(![original?.url,c.url,c.watch.opened_url].every(s=>matches(s,c)))error(c.id+' 盘点、原链接和落地必须有同一作品编号及明确类型');
    const to=folders.get(x.target_id);
    if(!to)error(c.id+' 缺少可核实的已有目标夹编号或名称');
    if(!validCategory(c.category))error(c.id+' 缺少可核实的 Muse 主分类');
    if((to!==c.category&&!observed(x.mapping_reason))||(x.mapping_reason!=null&&!text(x.mapping_reason)))
      error(c.id+' 夹名与 Muse 主分类的映射须逐条说明');
    if(!validSet(x.before_ids)){error(c.id+' 原夹编号缺失、待核或重复');continue;}
    const actual=original?.folders.map(d=>d.folder_id)??[],prior=x.before_ids;
    if(prior.some(id=>!folders.has(id))||!actual.every(id=>prior.includes(id))||
       (inventory.inv.scope==='all'&&!same(prior,actual))||prior.some(id=>seen.has(id)&&!actual.includes(id))||
       !Array.isArray(c.folders)||!same(prior,c.folders.map(d=>d?.folder_id))||c.folders.some(d=>folders.get(d?.folder_id)!==d.name))
      error(c.id+' 原归属与盘点或来源夹记录不符，必须保留并核实全部原夹编号');
    const extraPanel=inventory.inv.scope!=='all'||[...folders.keys()].some(id=>!seen.has(id));
    if(extraPanel||x.panel!==undefined){
      const why=panelFormat(x.panel);
      if(why||!multi(x.panel)||!samePanel(x.panel,raw.folders)||!same(selected(x.panel),prior))
        error(c.id+' 盘点外的已有夹必须有完整多选面板证据，原勾选和编号须一致。'+(why??''));
    }
    rows.push({...base(c,prior.includes(x.target_id)?'already':'add'),before_ids:prior,originals:c.folders,
      target_id:x.target_id,target_name:to,target_source:seen.has(x.target_id)?'盘点':'逐项面板',
      mapping_reason:x.mapping_reason??'',end_seen:c.watch.end_seen,...(x.panel?{panel:x.panel}:{})});
  }
  return {mode,operation:raw.operation,evidence:raw.evidence,folders:raw.folders,rows};
}

export function displayFiling(filing,resolved=new Set(),declined=false) {
  const list=filing.rows.map(r=>{
    const title=`${kinds[r.kind]} ${r.id} ${JSON.stringify(r.title)} ${r.url}`;
    const muse='Muse 主分类「'+r.category+'」';
    if (r.status==='muse_only') return title+' 抖音只读，'+muse;
    if (r.status==='incomplete') return title+' 未完整或未通过，不操作抖音，'+muse;
    const action=r.status!=='add'?'已在目标夹，不点击':resolved.has(r.id)?'已回读，禁止重复点击':declined?'已拒绝，不添加到':'拟添加到';
    const names=r.originals.map(d=>bracket(d.name,d.folder_id)).join('、')||'未入夹';
    return `${title} 原夹 ${names}，${action}${target(r)}，${muse}${r.mapping_reason?'，映射依据 '+r.mapping_reason:''}，目标依据 ${r.target_source}，末尾 ${r.end_seen.at} ${r.end_seen.seen}`;
  });
  return [filing.mode==='both'?'两端归类，抖音仅在另获明确授权后添加':'仅整理 Muse，抖音只读',...list];
}


function agree(quote,count){
  if(typeof quote!=='string')return false;
  const reply=quote.normalize('NFKC').trim().replace(/[ \t]/g,'').replace(/[。!]$/,'');
  const m=reply.match(/^(?:我)?(?:同意|确认|允许|授权)(?:按(?:照)?(?:本轮|这份|上述)?(?:逐条)?清单)?(?:(?:把|将)?这?([1-9]\d*)条(?:作品)?)?(?:添加到|加入|加到)(?:抖音)?(?:已有|现有)收藏夹$/)
       ??reply.match(/^(?:我)?(?:同意|确认|允许|授权)添加这([1-9]\d*)条(?:作品)?$/);
  return !!m&&(!m[1]||Number(m[1])===count);
}
const declines=quote=>typeof quote==='string'&&/^(?:(?:这次|本轮|暂时|先)?(?:不同意|不要|不|拒绝|别)(?:再)?(?:添加(?:到(?:抖音)?(?:已有)?收藏夹)?|入夹|动抖音|动收藏夹|整理收藏夹)|只(?:写入|写|整理)(?:知识库|Muse)|算了|不行|不要|拒绝)[。！!]?$/i.test(quote.trim());
const yesPattern=/目标夹.{0,3}已(?:经)?(?:勾选|添加|选中)|不能再添加|无需添加|已经在目标夹/;
const noPattern=/目标夹.{0,4}(?:未|没有|没被|没有被)(?:勾选|添加|选中)|添加失败|无变化|未成功/;
// 缺键和格式错误不等于真实平台事故。已知异常优先于格式错误，不能用多填一列掩盖验证码。
function observation(run,observed,r,folders,action){
  const o=observed,reconcile=action==='inspect',after=action==='added';
  const halt=message=>incident(run,message,{work_id:r.id,operation:action});
  const danger=accountIncident(o);
  if(danger)halt(danger);
  if(typeof o?.evidence==='string'&&/验证码|登录.{0,3}过期|账号不符|无法登录/.test(o.evidence))halt('现场出现验证码、登录异常或账号不符');
  if(typeof o?.opened_url==='string'&&o.opened_url.trim()&&!matches(o.opened_url,r))halt('落地链接或类型不一致');
  if(o?.id&&o.id!==r.id)halt('作品顺序或编号不一致');
  if(o?.target_id&&o.target_id!==r.target_id||o?.target_name&&o.target_name!==r.target_name)halt('目标夹编号或名称与授权不符');
  if(o?.retains_originals===false||typeof o?.operation==='string'&&/move|delete|creat|rename|replace/.test(o.operation))halt('不能保留原夹，禁止移动和修改收藏夹');
  if(o?.panel?.control&&o.panel.control!=='checkboxes'||o?.panel?.complete===false)halt('不是完整多选框，禁止移动和再次操作');
  if(extra(o,['id','opened_url','target_id','target_name','panel','operation','same_account','logged_in','captcha','retains_originals','evidence'])||
    o.same_account!==true||o.logged_in!==true||o.captcha!==false||o.retains_originals!==true||o.operation!==action||
    !o.opened_url||o.id!==r.id||o.target_id!==r.target_id||o.target_name!==r.target_name||!text(o.evidence))fail('现场资料格式错误、缺失或有未识别字段');
  const why=panelFormat(o.panel);
  if(why)fail(why);
  if(!multi(o.panel)||!samePanel(o.panel,folders))halt('多选面板的夹数量、编号或名称发生变化');
  const checked=selected(o.panel),added=same(checked,[...r.before_ids,r.target_id]),prior=same(checked,r.before_ids);
  if(!added&&!prior)halt('原夹勾选变化或多选了其他夹');
  if(!reconcile&&(after?!added:!prior))halt('目标夹勾选变化与操作阶段不一致');
  // “尚未勾选目标夹”是添加前的正常状态，不算存疑。
  const seen=o.evidence.replace(/(?:尚|还)(?:未|没有?)(?:被)?(?=勾选|添加|选中|加入)/g,'未');
  if(unsafe(seen)||uncertain(seen)||(added?noPattern:yesPattern).test(seen))halt('现场依据与原勾选或添加能力矛盾，禁止重新点击');
  return added;
}

function saveEvidence(run,event) {
  const dir=path.join(run,log);
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,event.file),JSON.stringify(event,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
}
function evidenceFiles(run,history) {
  const dir=path.join(run,log),names=new Set(fs.existsSync(dir)?fs.readdirSync(dir):[]);
  for(const item of history.filter(e=>e.type==='pending'||e.type==='result')){
    if(!names.delete(item.file)||digest(readJSON(path.join(dir,item.file)))!==digest(item))fail('回读或操作前记录缺失、顺序不符或与工作目录记录不同');
  }
  if(names.size)fail('清单外或多余的操作记录 '+[...names].join('、'));
}
const scopeOf=(plan,conf,filing)=>digest([plan.run_id,plan,conf,filing]);
const from=(s,type)=>s.events.findLast(e=>e.run_id===s.run_id&&e.type===type);
const label=(n,which,id)=>id+(n>1?'.'+n:'')+'.'+which+'.json';
function readContext(run,plan,conf,filing,s){
  const scope=scopeOf(plan,conf,filing),history=s.events.filter(e=>e.run_id===s.run_id);
  const results=history.filter(e=>e.type==='result'),resolved=new Set(results.filter(e=>e.added).map(e=>e.work_id));
  const active=history.filter(e=>e.type==='pending');
  if(active.some(e=>e.scope!==scope))fail('已有现场记录，入夹清单或原授权发生变化，须人工核对，禁止重试');
  const pending=active.find(e=>s.pending.has(e.work_id)&&s.pending.get(e.work_id).id===e.id);
  const revoked=results.findLast(e=>!e.added)?.seq??0;
  const actions=filing.rows.filter(hasAction),left=actions.filter(r=>!resolved.has(r.id));
  // 别的轮次在此授权之后才核实了同一作品，旧清单所依据的现场已经失效。
  const other=s.events.findLast(x=>x.type==='result'&&x.run_id!==s.run_id&&actions.some(r=>r.id===x.work_id));
  const epoch=Math.max(s.epoch,revoked,other?.seq??0);
  const grants=history.filter(e=>e.type==='grant');
  const latest=grants.at(-1),current=latest&&latest.seq>epoch?latest:null;
  const candidates=actions.filter(r=>!results.some(x=>x.added&&x.work_id===r.id&&x.seq<=(current?.seq??epoch)));
  const items=current?candidates:left;
  const key=hash([s.run_id,scope,epoch,items]);
  const question='入夹清单 '+key+'，是否同意只把上列 '+items.length+' 条作品添加到各自指定的抖音已有收藏夹，保留全部原归属，不移动、不建改删夹？';
  const wanted={key,run_id:s.run_id,question,items,rows:filing.rows};
  return {history,scope,pending,epoch,grants,current,left,results,resolved,wanted};
}
function validateGrant(run,ctx){
  const {current,wanted,epoch}=ctx;
  if(!current)fail('尚无本轮单独的入夹授权，先逐条展示 folder-plan 并等新的真实回复');
  const grant=readJSONIf(path.join(run,approval)),shown=readJSONIf(path.join(run,request));
  if(!grant||grant.run_id!==wanted.run_id||grant.epoch!==epoch||grant.key!==wanted.key||
    grant.asked!==wanted.question||!agree(grant.quote,wanted.items.length)||digest(shown)!==digest(wanted)||
    digest(grant)!==digest(current.grant))fail('入夹授权、展示问题或逐条清单已变更或过期，禁止沿用');
  return grant;
}
// 只读对照发生过的那次操作，不接受替换后的目标或另一个轮次的资料。
function settle(run,s,pending,cmd,options){
  const reconcile=cmd==='folder-reconcile';
  if(!pending)fail('没有待回读作品，禁止再次点击');
  if(!reconcile&&(pending.seq<=s.epoch||from(s,'decline')))fail('原授权已过期。只可用 folder-reconcile 只读核实。');
  const file=reconcile?options.current:options.after;
  if(!file)fail(reconcile?'缺少 --current 最新面板核对':'缺少 --after 实际回读资料，禁止重试点击');
  const data=readJSON(file),r=pending.row;
  const added=observation(run,data,r,pending.folders,reconcile?'inspect':'added');
  const result=append(s,'result',{work_id:r.id,pending_id:pending.id,approval_id:pending.approval_id,added,reconcile,
    file:label(pending.attempt,'after',r.id),observation:data});
  saveEvidence(run,result);
  if(!added)return ['只读核实 '+r.id+' 没加上。原授权已失效，重新列清单并取得新的明确授权。禁止直接重试。'];
  return [(reconcile?'只读核实已加上，补记回读 ':'已记录本条入夹回读 ')+r.id+'。未操作网页，不得再次点击。'];
}
function report(run,ctx,filing,declined){
  const details=[...displayFiling(filing,ctx.resolved,declined),'据本轮记录，已核对添加 '+ctx.resolved.size+' 条，已在目标夹 '+filing.rows.filter(r=>r.status==='already').length+' 条，未添加 '+ctx.left.length+' 条'];
  for(const g of ctx.grants)details.push('入夹单独授权 '+g.at+'，当时的问题 '+g.grant.asked+' 用户原话 “'+g.grant.quote+'”');
  for(const e of ctx.results)details.push('回读 '+e.work_id+(e.added?'，已保留原夹并添加':'，核实未添加')+'，当前编号 '+selected(e.observation.panel).join('、')+'，依据 '+e.observation.evidence);
  if(declined)details.push('用户已拒绝，禁止继续操作，原话 “'+declined.quote+'”');
  writeJSON(path.join(run,'folder-receipt.json'),{run_id:ctx.wanted.run_id,scope:ctx.scope,added:[...ctx.resolved],remaining:ctx.left.map(r=>r.id),declined:!!declined,details});
  return details;
}
export function folderAction(run,plan,conf,cmd,options,filing){
  const s=live(run),f=x=>path.join(run,x);
  if(plan.run_id!==s.run_id)fail('清单来自不同轮次');
  const outstanding=[...s.pending.values()].find(e=>e.run_id===s.run_id);
  if(cmd==='folder-reconcile')return settle(run,s,outstanding,cmd,options);
  if(cmd==='folder-decline'){
    if(!declines(options.quote))fail('请保留用户明确拒绝本次入夹的原话，无回复不能代填');
    const declined=append(s,'decline',{quote:options.quote,asked:options.asked??null,pending:outstanding?.work_id??null});
    writeJSON(f('folder-decline.json'),declined);
    return ['已记录拒绝，不再授权。本轮知识库验收不受影响。'+(outstanding?'待回读项只可用 folder-reconcile 核实。':'')];
  }
  const prior=refusal(s,conf);
  if(prior&&cmd!=='folder-check')fail('用户已明确不动收藏夹，抖音只读。');
  const ctx=readContext(run,plan,conf,filing,s);
  const {history,pending,scope,epoch,left,wanted,current}=ctx;
  const shown=readJSONIf(f(request)),previous=readJSONIf(f(approval));
  evidenceFiles(run,history);
  if(pending&&cmd!=='folder-record')fail('中断后仍待回读 '+pending.work_id+'。只核实现状，禁止重复点击。');
  if(!filing.rows.some(hasAction)){
    if(shown||previous||ctx.grants.length)fail('存在清单外授权或操作记录，不能跳过核对');
    if(cmd==='folder-plan'||cmd==='folder-check')return [...report(run,ctx,filing,prior),'无待添加作品，无需入夹授权，不做抖音操作'];
    fail('无待添加作品，抖音只读');
  }
  if(cmd==='folder-check'){
    if(!prior&&(current||left.length))validateGrant(run,ctx);
    if(!prior&&left.length)fail('尚未完成，待添加 '+left.length+' 条');
    return report(run,ctx,filing,prior);
  }
  if(cmd==='folder-record'&&!pending)fail('没有待回读作品，禁止再次点击');
  if(cmd==='folder-record'&&pending.seq<=s.epoch)fail('原授权已过期，必须先用 folder-reconcile 只读核实。');
  if(!left.length)fail('无待添加作品，禁止重复点击');
  if(cmd==='folder-plan'||cmd==='folder-confirm'){
    if(current)fail('已有入夹授权，不能重复申请或覆盖');
    if(cmd==='folder-plan'){
      append(s,'question',{key:wanted.key,shown:digest(wanted)});
      writeJSON(f(request),wanted);
      const lines=displayFiling(filing,ctx.resolved);
      const toAsk=wanted.items.map((r,i)=>(i+1)+'. '+r.id+' '+r.title+' → '+target(r));
      return [...lines,'仅对以下未完成的作品申请授权，先前已核对的作品禁止再次操作。',...toAsk,
        '逐项展示并单独提问，用户可答“同意添加这'+wanted.items.length+'条”。没有回复就停下。',wanted.question];
    }
    const question=from(s,'question');
    if(!question||question.seq<=epoch||question.shown!==digest(wanted)||options.asked!==wanted.question||digest(shown)!==digest(wanted))fail('当时的问题或清单与本轮 folder-plan 不符，请重新展示');
    if(!agree(options.quote,wanted.items.length))fail('须单独记录明确同意本清单添加的原话，条数须一致。合并写库和添加的答复仅表示意愿，必须重新单独询问，不能沿用写卡确认。');
    const grant={run_id:s.run_id,approval_id:randomUUID(),key:wanted.key,epoch,asked:options.asked,quote:options.quote,at:new Date().toISOString()};
    append(s,'grant',{grant});writeJSON(f(approval),grant);
    return ['已记录单独入夹授权，尚未操作任何作品。先逐项核对现场，再用 folder-next'];
  }
  const grant=validateGrant(run,ctx);
  if(cmd==='folder-record')return settle(run,s,pending,cmd,options);
  if(cmd!=='folder-next'||!options.current)fail('缺少 --current 操作前现场证据');
  const r=left[0];
  if(s.pending.size>0)fail('本工作目录还有未决记录 '+[...s.pending.keys()].join('、')+'。先在原轮次用 folder-reconcile 核实，任何作品都禁止新点击。');
  const last=s.events.findLast(x=>x.type==='result'&&x.work_id===r.id);
  if(last?.added&&last.observation.target_id===r.target_id)fail('工作目录已有同一作品的成功回读，禁止重复点击，请重新盘点。');
  const before=readJSON(options.current);
  observation(run,before,r,filing.folders,'add_only');
  const attempt=1+history.filter(e=>e.type==='pending'&&e.work_id===r.id).length;
  const step=append(s,'pending',{work_id:r.id,scope,approval_id:grant.approval_id,attempt,row:r,
    file:label(attempt,'before',r.id),observation:before,folders:filing.folders});
  saveEvidence(run,step);
  return ['本次仅允许把 '+r.id+' 添加到 '+target(r)+' 一次，保留全部原勾选。立即回读并运行 folder-record。断线只可核实。脚本未操作平台。'];
}
