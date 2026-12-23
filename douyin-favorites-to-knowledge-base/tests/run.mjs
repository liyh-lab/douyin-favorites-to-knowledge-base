// 从项目根目录执行 node tests/run.mjs core|articles|filing|all
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const suites={
  "core": [
    "core",
    "v2",
    "revision",
    "patch",
    "add-only",
    "guardrails",
    "content",
    "cli",
    "observations",
    "privacy",
    "single-ask"
  ],
  "articles": [
    "articles"
  ],
  "filing": [
    "filing",
    "recovery"
  ]
};
const group=process.argv[2]??'all';
if(process.argv.length>3||!(group==='all'||Object.hasOwn(suites,group))){
  console.error('请选择 core、articles、filing 或 all');process.exitCode=2;
}else{
  const files=(group==='all'?Object.values(suites).flat():suites[group]).map(name=>'tests/'+name+'.mjs');
  const p=spawnSync(process.execPath,['--test','--test-reporter=tap','--test-concurrency=4',...files],
    {cwd:fileURLToPath(new URL('..',import.meta.url)),stdio:'inherit'});
  if(p.error)throw p.error;
  process.exitCode=p.status??1;
}
