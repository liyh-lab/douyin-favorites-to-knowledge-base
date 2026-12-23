// 一个工作目录内的所有轮次共享事件记录。事件只追加，head 是最后一份事件的索引。
// 用 wx 独占声明序号，遇到并发或中断留下的不完整记录则拒绝继续，绝不自动清理。
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {credible} from './observations.mjs';
import {UserError,readJSON,readJSONIf,writeJSON} from './lib.mjs';
const f=path.join;
export const VERSION='2.2.1';
export const digest=data=>createHash('sha256').update(Buffer.isBuffer(data)?data:JSON.stringify(data)).digest('hex');
const once=(file,obj)=>fs.writeFileSync(file,JSON.stringify(obj,null,2)+'\n',{flag:'wx',mode:0o600,flush:true});
const real=p=>fs.realpathSync.native(p);
const indexOf=n=>String(n).padStart(10,'0')+'.json';
const bad=msg=>{throw new UserError(msg);};
const damaged=()=>bad('工作目录登记或只追加记录缺失、变化或顺序中断。停止操作，人工核对原始工作目录。');
function base(run){
  const dir=real(run),root=real(f(dir,'..','..')),control=f(root,'control');
  if(real(f(root,'runs'))!==path.dirname(dir))damaged();
  return {dir,root,control};
}
export function register(run) {
  const {dir,root,control}=base(run);
  const record={version:VERSION,run_id:randomUUID(),dir,created_at:new Date().toISOString()};
  if(!fs.existsSync(control)){
    if(fs.readdirSync(f(root,'runs')).some(n=>fs.existsSync(f(root,'runs',n,'run.json'))))damaged();
    fs.mkdirSync(control);fs.mkdirSync(f(control,'events'));fs.mkdirSync(f(control,'registry'));
    once(f(control,'head.json'),{seq:0,seal:null});
    once(f(control,'workspace.json'),{workspace:randomUUID(),root});
  }
  const info=readJSON(f(control,'workspace.json'));
  if(info.root!==root||!info.workspace)damaged();
  record.workspace=info.workspace;
  once(f(control,'registry',digest(dir)+'.json'),record);
  once(f(dir,'run.json'),record);
  return record.run_id;
}
// 旧版轮次只允许查看、停止、恢复和核对底账能否写入，不能沿用旧确认继续写卡。
export function registration(run,older=false) {
  const {dir,root,control}=base(run),r=readJSONIf(f(dir,'run.json'));
  if(!r||r.version!==VERSION&&!(older&&/^2\.[12]\.\d+$/.test(r.version)))bad('没有本版轮次编号。2.2.0 及更早的旧轮次不可迁移，须重新 init 并重新确认。已写入的卡先用全量导出更新底账。');
  const info=readJSONIf(f(control,'workspace.json'));
  if(!r.run_id||r.dir!==dir||info?.root!==root||info.workspace!==r.workspace||
    digest(readJSONIf(f(control,'registry',digest(dir)+'.json')))!==digest(r))bad('本轮次与工作目录登记不一致，不能复制、移动或复用轮次。');
  return {...r,root,control};
}
export const runId=run=>registration(run).run_id;
export function state(run,older=false){
  const info=registration(run,older),{control}=info;
  const head=readJSONIf(f(control,'head.json')),files=fs.readdirSync(f(control,'events')).sort();
  if(!head||head.seq!==files.length)damaged();
  let seal=null,stopped=null,epoch=0,unfinished=null;
  const events=[],pending=new Map();
  for(const [i,file] of files.entries()){
    if(file!==indexOf(i+1))damaged();
    const {seal:value,...e}=readJSON(f(control,'events',file));
    if(e.seq!==i+1||e.prev!==seal||e.workspace!==info.workspace||value!==digest(e))damaged();
    seal=value;events.push(e);
    if(e.type==='stop')stopped=e;
    if(e.type==='unstop'){if(e.stop_id!==stopped?.id)damaged();stopped=null;epoch=e.seq;}
    if(e.type==='commit-intent'){
      if(unfinished)damaged();
      unfinished=e;
    }
    if(e.type==='commit'){
      if(!unfinished||unfinished.id!==e.intent_id||unfinished.run_id!==e.run_id||
        unfinished.ledger_hash!==e.ledger_hash||unfinished.receipt!==e.receipt||
        unfinished.report_hash!==e.report_hash||unfinished.acceptance_hash!==e.acceptance_hash)damaged();
      unfinished=null;
    }
    if(e.type==='pending'){
      if(pending.has(e.work_id))damaged();
      pending.set(e.work_id,e);
    }
    if(e.type==='result'){
      if(pending.get(e.work_id)?.id!==e.pending_id)damaged();
      pending.delete(e.work_id);
    }
  }
  if(seal!==head.seal)damaged();
  return {...info,head,events,pending,epoch,stopped,unfinished};
}
// ledger 可以在首轮 init 前使用。有控制记录后，未完成的提交必须在原轮次处理。
export function assertLedgerWritable(root) {
  const control=f(root,'control');
  if(!fs.existsSync(control))return;
  const reg=f(control,'registry'),first=fs.readdirSync(reg).find(x=>x.endsWith('.json'));
  if(!first)damaged();
  const run=readJSON(f(reg,first)).dir;
  if(typeof run!=='string'||path.dirname(run)!==f(real(root),'runs'))damaged();
  const s=live(run,true);
  if(s.unfinished)bad('有未完成的底账提交，请先在原轮次重试 commit，不得覆盖底账。');
}
export function live(run,older=false) {
  const s=state(run,older);
  if(s.stopped)bad('工作目录已停止，原因是'+s.stopped.reason+'。须先只读复核并取得新的恢复答复。'+s.stopped.question);
  return s;
}
export function append(s,type,detail) {
  const {head,control}=s;
  if(s.stopped && type!=='unstop')bad('工作目录已停止，不能继续记录授权或操作。');
  if(digest(readJSON(f(control,'head.json')))!==digest(head))bad('工作目录有新记录，先复核最新状态。');
  const event={...detail,workspace:s.workspace,run_id:s.run_id,type,id:randomUUID(),at:new Date().toISOString(),seq:head.seq+1,prev:head.seal};
  const seal=digest(event);
  once(f(control,'events',indexOf(event.seq)),{...event,seal});
  writeJSON(f(control,'head.json'),{seq:event.seq,seal});
  return event;
}
export function stop(run,reason,detail={}) {
  const s=state(run,true);
  const question='已停止本工作目录全部轮次，编号 '+randomUUID()+'。请核实“'+reason+'”已解除。是否仅恢复只读核对，作废剩余入夹授权？';
  const entry=s.stopped??append(s,'stop',{...detail,reason,question});
  writeJSON(f(run,'stop-question.json'),entry);
  return entry;
}
export function incident(run,reason,detail) {
  const entry=stop(run,reason,detail);
  bad(reason+'。已停止全部轮次。'+entry.question);
}
export const uncertain=v=>typeof v!=='string'||!v.trim()||/待核|未核|待定|未确认|不确定|不是|不符|不一致|并非|无法|不清|未知|不明|不同账号|猜测|推测|大概|看不到|不对|过期|失效|无法确认|非本人|没核|没确认|尚未|待查|暂未|不能确认|不属于|不匹配|不相同|^无$|^[-?？]+$/.test(v);
export const exactKeys=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(k=>keys.includes(k));
// 先判断异常，再看本人核实信息。展示在引号里的弹窗文字也算报警。
// 仅排除明确说没有提示或已解除的那一段，后面新出现的异常仍须停止。
const signs=['滑块','滑动.{0,6}验证','拼图','安全验证','安全检测','安全风险','身份验证','验证身份','验证安全','安全校验','身份校验','人机(?:校验|验证|检测)','图形验证','点选验证','短信(?:校验|验证)','验证码',
  '操作(?:过于|太|过)?频繁','访问(?:过于|太|过)?频繁','请求(?:过于|太|过)?频繁','访问受限','访问限制','环境异常','风控','风险控制','风险提示','异常访问','账号(?:存在)?(?:异常|风险)','限流','请稍后再试','captcha'];
const verification=new RegExp(signs.join('|'),'i');
const sign='(?:'+signs.join('|')+')(?:验证|校验|提示|弹窗|要求|页面|窗口)*';
const absent=new RegExp('(?:无需|无须|未见|没有出现|未出现|未显示|未触发|未要求|没有|没见到|并无|已无|无)(?:任何|新的)?'+sign+'(?!仍|依然|尚|待)','gi');
const cleared=new RegExp(sign+'(?:均|都|也)?(?:已经?|不再)(?:解除|消失|解决|通过|完成|关闭|出现|显示)','gi');
const settledText=v=>v.normalize('NFKC').replace(/[\s\p{Cf}]/gu,'').replace(absent,'').replace(cleared,'');
export function verificationWarning(a) {
  const raw=[a?.page_location,a?.evidence].filter(x=>typeof x==='string').join('，');
  return verification.test(settledText(raw));
}
export function accountIncident(a) {
  if(a?.captcha===true||/出现验证码|仍需验证码|验证码.{0,6}(?:未解除|仍在|还在|待输入)/.test(a?.evidence??'')&&!/未出现验证码|没有出现验证码/.test(a?.evidence??''))return '账号出现验证码';
  if(a?.logged_in===false||/未登录|已退出登录|登录.{0,2}过期|登录失效|需重新登录/.test([a?.page_location,a?.evidence].join('，').replace(/[\s\p{Cf}]/gu,'')))return '账号登录过期';
  if(a?.same_account===false||typeof a?.evidence==='string'&&/不是本人|非本人|账号不符|不同账号|账号不一致|(?:头像|昵称|用户名).{0,4}(?:不同|不符|不一致|不一样|不匹配|不对)/.test(a.evidence))return '账号与本人不符';
  if(verificationWarning(a))return '账号出现验证或风控提示';
  return null;
}
export function accountOK(a) {
  return exactKeys(a,['same_account','logged_in','captcha','page_location','evidence'])
    && a.same_account===true&&a.logged_in===true&&a.captcha===false
    && !accountIncident(a)&&!uncertain(a.page_location)&&!uncertain(a.evidence)&&a.evidence.trim().length>=6
    && credible(settledText(a.evidence),'account');
}
export function unstop(run,asked,quote,evidence){
  const s=state(run,true),e=s.stopped;
  if(!e)bad('当前没有生效的停止记录，不能重复恢复。');
  if(e.run_id!==s.run_id||asked!==e.question)bad('请在触发停止的轮次逐字展示最新恢复问题，等待新的真实答复。');
  if(!/^(?:我)?(?:确认|同意|可以|允许)恢复(?:只读核对)?[。!！]?$/.test(quote.trim()))bad('没有明确同意恢复的原话，保持停止。');
  if(!exactKeys(evidence,['same_account','logged_in','captcha','evidence'])||
    !accountOK({...evidence,page_location:'恢复核对'})||!credible(evidence.evidence,'recovery')||
    /未解除|仍在|没有解除|还在|没解决|未解决|没恢复|未恢复|仍异常/.test(evidence.evidence))bad('须重新核实本人账号、登录和验证码状态，写清停止原因已解除的依据。');
  append(s,'unstop',{stop_id:e.id,asked,quote,evidence});
  return '恢复只读核对。重新核实私有证据。剩余入夹授权已作废，未决项先用 folder-reconcile 核实。';
}
