// 对外可见命令全部经真实 Node 子进程启动。仅写入该次测试新建的虚构目录。
import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {sourceOf,evidenceOf,TMP,subprocess,pass,fail,get,put,list,ID,url,work,account,completeAnswers} from './helpers.mjs';
import {proposed,read} from './fixtures.mjs';
import {runCli} from '../scripts/kb.mjs';
test('L01 真实命令行启动全部命令，只问一次，含四阶段私有核对、首张和两种回读',()=>{
  const root=fs.mkdtempSync(path.join(TMP,'command-')),dir=path.join(root,'runs','fixture');
  const file=name=>path.join(dir,name),calls=new Set();
  const launch=(cmd,...args)=>{const result=pass(subprocess(cmd,...args));calls.add(cmd);return result;};
  const run=(cmd,...args)=>launch(cmd,'--run',dir,...args);
  const save=(name,value)=>{put(dir,name,value);return file(name);};
  const help=pass(subprocess('--help'));
  const declared=[...help.matchAll(/^  ([a-z][a-z-]*)\s+/gm)].map(m=>m[1]);
  launch('init','--root',root,'--name','fixture');
  launch('ledger','--root',root,'--empty');
  run('stop','--quote','模拟暂时停止');
  assert.match(run('status'),/已停止/);
  const proof=save('restore.json',{logged_in:true,captcha:false,same_account:true,evidence:'已重新核实本人账号，原异常已解除'});
  run('unstop','--asked',get(dir,'stop-question.json').question,'--quote','同意恢复','--evidence',proof);
  const opts=get(dir,'params.json');
  opts.scope='全部收藏';opts.filing.mode='both';opts.authorizations.existing_space='并进我的库';
  opts.target={platform:'Muse',space_name:'我的库',space_id:'unit-cli-07',mode:'existing_space',existing_categories:['工具']};
  save('params.json',opts);
  const dest={folder_id:'f',name:'工具'};
  save('inventory.json',{scope:'all',taken_at:'2026-12-01',account_confirmed:account(),all_list:list([1,2]),folders:[{...dest,...list([])}]});
  save('targets.json',{items:[work(1),work(2)]});
  save('batches/001.json',{cards:[proposed(1),proposed(2)]});
  assert.match(run('inventory'),/直接继续只读对账/);
  assert.match(run('targets'),/直接继续逐条观看和制卡/);
  run('cards');save('readback-before.json',[]);
  const privateCheck=(phase,...args)=>{
    const code=run('privacy','--phase',phase).match(/核对码 ([0-9a-f]{8})/)[1];
    save('space-source.json',sourceOf(opts.target));
    return run('privacy','--phase',phase,'--evidence',save('privacy-input.json',evidenceOf(opts.target,code)),...args);
  };
  privateCheck('before');run('plan');
  run('confirm','--asked',get(dir,'write-plan.json').question,'--quote','确认写入2张，旧卡不动');
  run('gate');privateCheck('write');run('render');
  const first=save('one.json',[read(1)]);
  privateCheck('resume','--readback',first);run('resume','--readback',first);
  const after=save('readback-after.json',[read(1),read(2)]);
  launch('audit','--kb',after);launch('convert','--kb',after,'--total','2','--out',file('converted.json'));
  run('verify');run('sample');completeAnswers(dir);run('review');run('search');
  privateCheck('final');run('report');run('commit');
  save('filing.json',{operation:'add_only',evidence:'有多选框并可保留原夹再添加',folders:[dest],
    items:[1,2].map(n=>({id:ID(n),target_id:'f',before_ids:[]}))});
  run('folder-plan');
  run('folder-confirm','--asked',get(dir,'folder-request.json').question,'--quote','同意添加这2条');
  const observe=(n,operation)=>save(n+'-'+operation+'.json',{operation,id:ID(n),target_id:'f',target_name:'工具',opened_url:url(n),
    logged_in:true,same_account:true,captcha:false,retains_originals:true,evidence:operation==='add_only'?'多选框现无勾选，允许保留并添加':'重新打开核实多选框只勾选了工具夹',
    panel:{control:'checkboxes',complete:true,folders:[{...dest,checked:operation!=='add_only'}]}});
  run('folder-next','--current',observe(1,'add_only'));run('folder-record','--after',observe(1,'added'));
  run('folder-next','--current',observe(2,'add_only'));run('folder-reconcile','--current',observe(2,'inspect'));
  assert.match(run('folder-check'),/已核对添加 2 条/);
  run('folder-decline','--quote','不入夹');
  assert.deepEqual([...calls].sort(),[...new Set(declared)].sort());
  console.log('真实 Node 子进程启动成功 '+calls.size+' 个命令，操作对象全部为本机虚构文件。'+[...calls].join(' '));
});
test('L02 同进程连续调用独立保存退出码和输出，参数错误与真实命令行一致',()=>{
  for(const args of [['other'],['--bad'],['gate'],[],['init','--bad']]){
    const fresh=subprocess(...args),local=runCli(args);
    assert.notEqual(local.code,0);assert.equal(local.code,fresh.code);assert.equal(local.out,fresh.out);
    assert.deepEqual(runCli(['--help']).out,pass(subprocess('--help')));
  }
  fail(subprocess('confirm','--run',TMP,'--quote','同意'),/没有 params|不是本轮/);
  for(const args of [['--stage','1'],['--accept','接受D1']])fail(subprocess('confirm','--run',TMP,...args),/只在入库前确认一次/);
});
