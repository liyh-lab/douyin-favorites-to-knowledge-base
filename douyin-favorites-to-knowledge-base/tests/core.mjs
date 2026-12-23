import {account} from './helpers.mjs';
// 自检：node --test tests/selftest.mjs。全部用虚构数据，在系统临时目录里运行，结束后清理。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stableTail, checkCard } from '../scripts/checks.mjs';
import { identify, parseJSON, parseAt, parseLink, isRisk } from '../scripts/lib.mjs';
import { TMP,kb,pass,fail,ID,url,work,steady,list,put,get,card,row,setup,confirm,collect,approve,simulateProof } from './helpers.mjs';

test('例1 盘点和对账自动往下走，必须解决的问题会拦住后一步，写入前没有答复就不能渲染', () => {
  const { run } = setup();
  assert.match(pass(kb('inventory', '--run', run)), /直接继续只读对账，不用停下来问/);
  assert.match(pass(kb('targets', '--run', run)), /直接继续逐条观看和制卡，不用停下来问/);
  pass(kb('cards', '--run', run)); pass(kb('plan', '--run', run));
  fail(kb('gate', '--run', run), /还没有得到用户回复/);
  fail(kb('render', '--run', run), /还没有得到用户回复/);
  const inv = get(run, 'inventory.json'), good = structuredClone(inv);
  inv.all_list.scan.rounds = steady().slice(0, 2);
  put(run, 'inventory.json', inv);
  for (const step of ['targets', 'cards']) fail(kb(step, '--run', run), /前一步还有必须解决的问题[\s\S]*盘点：.*只连续稳定 2 轮/);
  put(run, 'inventory.json', good);
  const t = get(run, 'targets.json');
  put(run, 'targets.json', { items: t.items.slice(1) });
  fail(kb('cards', '--run', run), /对账名单：有 1 条盘点作品未对账/);
  put(run, 'targets.json', t);
  pass(confirm(run)); pass(kb('gate', '--run', run));
});

test('例2 没有授权或无法证明私有，就不能写入', () => {
  const { run } = setup({ ready: false });
  collect(run);
  const o = fail(confirm(run), /没有证据证明目标空间是私有的/);
  assert.match(o, /target\.mode/);
  fail(kb('gate', '--run', run), /还没有得到用户回复/);
});

test('空间可见范围写明是公开的，或授权换成另一件事，都不能写入', () => {
  const { run } = setup();
  collect(run);
  const p = get(run, 'params.json');
  p.target.mode = 'new_space';
  put(run, 'params.json', p);
  fail(confirm(run), /还没有明确同意“新建空间”/);
  p.target.mode = 'existing_space'; put(run, 'params.json', p);
  fail(simulateProof(run, 'before', undefined, { source: { is_public: true } }), /对外可见.*is_public=true.*已停止全部轮次/);
  fail(confirm(run), /工作目录已停止/);
});

test('例3 触底时又多出新作品，稳定轮数归零', () => {
  const r = steady().slice(0, 3);
  assert.equal(stableTail([...r, { at_bottom: true, loading: false, new_ids: 2, height: 900 }]), 0);
  assert.equal(stableTail(steady()), 5);
  assert.equal(stableTail([{ at_bottom: true, loading: false, new_ids: 0, height: 800 }, ...steady().slice(0, 3)]), 2);
});

test('例4 同名收藏夹分开核对，能发现第二个夹缺 1 条', () => {
  const { run } = setup();
  const inv = { taken_at: 'x', account_confirmed:account(), scope: 'all', all_list: list([1, 2, 3, 4]), folders: [
    { folder_id: 'a', name: '学习', ...list([1, 2, 3]) }, { folder_id: 'b', name: '学习', ...list([2], { labeled_total: 2 }) }] };
  put(run, 'inventory.json', inv);
  assert.match(pass(kb('inventory', '--run', run)), /ID b）：页面标示 2 条，实际读到 1 条，缺 1 条/);
  inv.folders[1] = { folder_id: 'b', name: '学习', ...list([2, 4]) };
  put(run, 'inventory.json', inv);
  const o = pass(kb('inventory', '--run', run));
  assert.match(o, /独立作品 4 条；收藏夹内共出现 5 次；跨夹重复 1 条/);
});

test('例5 总数相等但名单不同，判失败并指出缺谁多谁', () => {
  const { run } = setup();
  approve(run);
  put(run, 'readback-after.json', [1, 2, 3, 5].map((n) => row(card(n))));
  const o = fail(kb('verify', '--run', run), /缺失 1 条：.*作品4/);
  assert.match(o, /多出 1 条.*作品5/);
  assert.match(o, /写入后 4/);
});

test('例6 断线后续跑，100 张旧卡加 3 张新卡等于 103', () => {
  const old = Array.from({ length: 100 }, (_, i) => i + 1);
  const { run, oldRows } = setup({ old, targets: [1, 201, 202, 203], cards: [201, 202, 203].map((n) => card(n)) });
  approve(run);
  assert.match(pass(kb('targets', '--run', run)), /已入库，跳过 \| 1/);
  put(run,'first.json',[...oldRows,row(card(201))]);
  pass(kb('resume','--run',run,'--readback',path.join(run,'first.json')));
  const partial = [...oldRows, row(card(201)), row(card(202))];
  put(run, 'mid.json', partial);
  assert.match(pass(kb('resume', '--run', run, '--readback', path.join(run, 'mid.json'))), /已在库 2，未写入 1[\s\S]*作品203/);
  put(run, 'mid.json', [...partial, row(card(203))]);
  assert.match(pass(kb('resume', '--run', run, '--readback', path.join(run, 'mid.json'))), /已在库 3，未写入 0/);
  put(run, 'readback-after.json', [...partial, row(card(203))]);
  assert.match(pass(kb('verify', '--run', run)), /写入后 103/);
  put(run, 'readback-after.json', [...partial, row(card(203)), row(card(203))]);
  fail(kb('verify', '--run', run), /本轮产生重复卡 1 条/);
});

test('例7 应命中 37 张只读到 30 张，判总数待核', () => {
  const ns = Array.from({ length: 37 }, (_, i) => i + 1);
  const { run } = setup({ targets: ns });
  approve(run);
  put(run,'first.json',[row(card(1))]);pass(kb('resume','--run',run,'--readback',path.join(run,'first.json')));
  put(run, 'readback-after.json', ns.map((n) => row(card(n))));
  pass(kb('sample', '--run', run));
  const s = get(run, 'sample.json');
  assert.equal(s.review.length, 6);
  assert.equal(s.keywords[0].expected_ids.length,37);
  assert.ok(s.keywords[1].expected_ids.length<=20,'作者有更具体的词时不选命中太多的词');
  const good = (k) => ({ keyword: k.keyword, ids: k.expected_ids, reported_total: k.expected_ids.length, all_pages_read: true });
  const res = { tested_on: 'page', entry: '空间列表页搜索框逐个输入', keywords: s.keywords.map(good), risk_filter: { ids: [], reported_total: 0, all_pages_read: true }, no_result: { keyword: s.no_result_keyword, empty_state_shown: true } };
  put(run, 'search-results.json', res);
  pass(kb('search', '--run', run));
  Object.assign(res.keywords[0], { ids: ns.slice(0, 30).map(ID), all_pages_read: false });
  put(run, 'search-results.json', res);
  const o = fail(kb('search', '--run', run), /漏了 7 张/);
  assert.match(o, /还有 7 条待核/);
});

test('例8 只有字幕却标成看完会被拦下，风险字眼会提醒', () => {
  const c = card(1, { watch: { gaps:[],end_seen:{at:'2:00',seen:'字幕提示本节课结束'},opened_url:url(1), level: 'full', text_ranges: [['0:00', '2:00']], text_source: '字幕', frames: [] }, claims: [{ text: '保证收益', status: '作者宣称' }] });
  const r = checkCard(c);
  assert.match(r.errors.join(), /支撑不了这个说法/);
  assert.match(r.warns.join(), /保证收益/);
  c.watch = { ...c.watch, level: 'text_only', gaps:['画面没有核实'],end_seen:null,note: '画面没看，只读了字幕' };
  c.risk = { avoid: true, reason: '收益夸大，无独立证据' };
  assert.deepEqual(checkCard(c), { id: ID(1), title: '作品1', errors: [], warns: [], asks: [] });
});

test('证据位置超出时长、落在没看过的地方，都会被拦下', () => {
  const at = (v, watch) => checkCard(card(1, { key_points: [{ text: 'x', at: v }], ...(watch && { watch }) })).errors.join();
  assert.match(at('5:00'), /超出视频时长/);
  assert.match(at('1:50', { level: 'partial', note: '看到 1 分钟', text_ranges: [['0:00', '1:00']], text_source: '字幕', frames: ['0:30'] }), /不在实际看过的范围/);
  assert.match(at(''), /没有写原片位置/);
  assert.equal(at('0:40-1:00'), '');
  const note = card(1, { kind: 'note', pages: 3, url: url(1, 'note'), steps: '未提及', key_points: [{ text: 'x', at: 'p3' }], claims:'未提及', watch: { gaps:[],end_seen:{at:'第3页',seen:'末页展示一张清单'},opened_url:url(1,'note'), level: 'full', pages_read: [1, 2] } });
  assert.match(checkCard(note).errors.join(), /支撑不了.*p3 不在已读页里/);
  note.watch.pages_read = [1, 2, 3];
  assert.deepEqual(checkCard(note).errors, []);
});

test('标为已核实时，必须有独立来源', () => {
  const e = (x) => checkCard(card(1, { claims: [{ text: '价格 99', status: '已核实', ...x }] })).errors.join();
  assert.match(e({}), /需写独立来源/);
  assert.match(e({ source: url(1), checked_at: '2026-12-22', scope: '价格' }), /不能当作独立来源/);
  assert.equal(e({ source: '官网定价页', checked_at: '2026-12-22', scope: '价格' }), '');
});

test('作品 ID：长数字不丢精度，表格改坏的能救回，矛盾的不猜', () => {
  assert.equal(parseJSON('{"id":7400000000001000003}').id, '7400000000001000003');
  assert.equal(identify({ 作品ID: '7.4E+18', 原链接: url(5) }).id, ID(5));
  assert.equal(identify({ 作品ID: ID(6), 原链接: url(5) }).id, null);
  assert.match(identify({ 原链接: 'https://v.douyin.com/abC12/' }).problem, /短链接/);
  assert.equal(parseLink(`复制打开抖音 https://www.douyin.com/user/self?modal_id=${ID(7)}&x=1`).id, ID(7));
  assert.equal(parseLink('https://example.com/video/1'), null);
  assert.deepEqual(parseAt('第3页'), { page: 3 });
  assert.equal(isRisk('⚠️不要碰'), true);
  assert.equal(isRisk('无明显风险'), false);
});

test('底账：旧批次与知识库导出互相核对，短链接和 GBK 表格都能处理', () => {
  const root = path.join(TMP, 'ledger'); fs.mkdirSync(root);
  put(root, 'b1.csv', `标题,作者,原链接,分类\r\n"带,逗号",甲,${url(1)},工具\r\n作品2,乙,${url(2)},工具\r\n短链,丙,https://v.douyin.com/abC12/,工具\r\n`);
  put(root, 'b2.md', `- [作品3](${url(3)})\n- 重复 ${url(1)}\n`);
  const o = fail(kb('ledger', '--root', root, '--import', path.join(root, 'b1.csv'), '--import', path.join(root, 'b2.md')), /身份不明 1 条/);
  assert.match(o, /去重后 3 条/);
  assert.match(o, /未与知识库核对 3/);
  put(root, 'links.csv', `short,url\nhttps://v.douyin.com/abC12/,${url(4)}\n`);
  put(root, 'kb.json', [1, 2, 4, 9].map((n) => row(card(n))));
  const p = pass(kb('ledger', '--root', root, '--import', path.join(root, 'b1.csv'), '--import', path.join(root, 'b2.md'), '--links', path.join(root, 'links.csv'), '--kb', path.join(root, 'kb.json')));
  assert.match(p, /库里有、旧批次没有：1 条/);
  assert.match(p, /已确认入库 4，旧记录有但库里没有 1/);
  assert.equal(get(root, 'ledger.json').items[ID(1)].title, '作品1');
  const gbk = Buffer.concat([Buffer.from([0xb1, 0xea, 0xcc, 0xe2]), Buffer.from(`,url\n`), Buffer.from([0xb9, 0xa4, 0xbe, 0xdf]), Buffer.from(`,${url(8)}\n`)]);
  const g = path.join(TMP, 'gbk'); fs.mkdirSync(g); fs.writeFileSync(path.join(g, 'a.csv'), gbk);
  pass(kb('ledger', '--root', g, '--import', path.join(g, 'a.csv')));
  assert.equal(get(g, 'ledger.json').items[ID(8)].title, '工具');
});

test('整卡备份缺少作者不能借用作者列，知识点缺了也要报', () => {
  const { run } = setup({ targets: [1] });
  approve(run);
  const r = row(card(1)); r.rawMarkdown = r.rawMarkdown.replace('- 作者：作者1\n', '');
  put(run, 'readback-after.json', [r]);
  fail(kb('verify', '--run', run), /rawMarkdown/);
  r.rawMarkdown = row(card(1)).rawMarkdown.replace('要点甲1', '要点乙');
  put(run, 'readback-after.json', [r]);
  fail(kb('verify', '--run', run), /1 处内容没有写进库里/);
});

test('参考文件里的卡片示例能通过检查，SKILL.md 提到的命令和文件都存在', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  const sample = JSON.parse(read('references/card-format.md').match(/```json\n([\s\S]*?)\n```/)[1]);
  assert.deepEqual(checkCard(sample.cards[0]).errors, []);
  for (const m of read('references/files.md').matchAll(/```json\n([\s\S]*?)\n```/g)) JSON.parse(m[1]);
  const help = pass(kb('--help'));
  const docs = ['SKILL.md', ...fs.readdirSync(path.join(root, 'references')).map((f) => 'references/' + f)].map(read).join('\n');
  for (const [, c] of docs.matchAll(/(?<![\w-])kb ([a-z]+)\b/g)) assert.match(help, new RegExp('^  ' + c + '\\b', 'm'), c);
  for (const [, f] of docs.matchAll(/`(references\/[\w-]+\.md)`/g)) assert.ok(fs.existsSync(path.join(root, f)), f);
});

test('点名的作品不在范围内会报出来，不凑数', () => {
  const { run } = setup();
  put(run, 'targets.json', { expected_count: 5, items: [1, 2, 3, 4, 77].map(work) });
  pass(kb('inventory','--run',run));
  fail(kb('targets', '--run', run), /点名 5 条，其中 1 条不在盘点范围内/);
});

test('有差异时，用户没接受就不能确认；确认后清单变了要重新确认', () => {
  const { run } = setup();
  const inv = get(run, 'inventory.json');
  inv.all_list.labeled_total = 5;
  put(run, 'inventory.json', inv);
  assert.match(pass(kb('inventory','--run',run)), /缺 1 条[\s\S]*有差异，不影响继续整理，入库前一次说明/);
  collect(run);
  assert.match(pass(kb('plan', '--run', run)), /D1【数量差异，涉及 1】.*缺 1 条[\s\S]*答“同意”即可，同时接受上列差异/);
  fail(confirm(run, '确认写入，D1不接受'), /明确同意/);
  pass(kb('targets','--run',run)); pass(confirm(run));
  pass(kb('gate', '--run', run));
  const b = get(run, 'batches/001.json'); b.cards[0].category = '学习'; put(run, 'batches/001.json', b);
  fail(kb('gate', '--run', run), /清单又变了/);
});

test('增量：接上旧收藏才算到边界', () => {
  const { run } = setup({ old: [1, 2, 3], targets: [10, 11] });
  const inv = { taken_at: 'x', account_confirmed:account(), scope: 'recent', all_list: { items: [10, 11, 3, 2, 1].map(work), scan: { stopped_by: 'boundary', rounds: [] } } };
  put(run, 'inventory.json', inv);
  pass(kb('inventory', '--run', run));
  inv.all_list.items = [10, 11, 3].map(work);
  put(run, 'inventory.json', inv);
  fail(kb('inventory', '--run', run), /不能证明已接上旧收藏/);
});

test('完整走一遍：没做的写未执行，全部做完才算完成，底账随后更新', () => {
  const risky = card(4, { risk: { avoid: true, reason: '有封号风险' } });
  const cards = [card(1), card(2), card(3), risky];
  const { root, run } = setup({ old: [50], targets: [1, 2, 3, 4], cards });
  collect(run); pass(confirm(run));pass(kb('render','--run',run));
  fail(kb('report', '--run', run), /\[ \] 写后逐条比对：未执行/);
  fail(kb('commit', '--run', run), /未完成/);
  put(run,'first.json',[row(card(50)),row(cards[0])]);pass(kb('resume','--run',run,'--readback',path.join(run,'first.json')));
  put(run, 'readback-after.json', [row(card(50)), ...cards.map(row)]);
  pass(kb('verify', '--run', run)); pass(kb('sample', '--run', run));
  fail(kb('sample', '--run', run), /已经抽过题/);
  const s = get(run, 'sample.json');
  assert.ok(s.review.some((q) => q.id === ID(4)), '风险卡必须回看');
  put(run, 'sample-review.json', s.review.map((q,i) => ({ id: q.id, opened_url:q.url, reopened: true, matches: true, seen: q.at+' 画面中先列清单再动手，'+['屏幕左侧按顺序列了三项','界面顶端有编号后的清单','右侧可见打勾方框','表头显示当日日期'][i] })));
  put(run, 'search-results.json', {
    tested_on: 'page', entry: '空间列表页搜索框逐个输入',
    keywords: s.keywords.map((k) => ({ keyword: k.keyword, ids: k.expected_ids, reported_total: k.expected_ids.length, all_pages_read: true })),
    risk_filter: { ids: [ID(4)], reported_total: 1, all_pages_read: true }, no_result: { keyword: s.no_result_keyword, empty_state_shown: true } });
  assert.match(pass(kb('report', '--run', run)), /\*\*知识库验收全部通过/);
  pass(kb('commit', '--run', run));
  assert.equal(get(root, 'ledger.json').items[ID(4)].status, 'in_kb');
  assert.match(pass(kb('report', '--run', run)), /全部通过/, '更新底账后，验收结论不应改变');
});

// 正式包始终锁扩写。只在本次测试独占的临时目录改一份脚本，测试结束随 TMP 清理。
// 没有接收外部轮次目录的入口，也不向正式脚本传递开关。
const isolated=fs.mkdtempSync(path.join(TMP,'historical-'));
const sourceDir=fileURLToPath(new URL('..',import.meta.url));
for (const name of ['scripts','config'])
  fs.cpSync(path.join(sourceDir,name),path.join(isolated,name),{recursive:true});
fs.mkdirSync(path.join(isolated,'tests'));
for (const name of ['helpers.mjs','legacy-updates.mjs'])
  fs.copyFileSync(path.join(sourceDir,'tests',name),path.join(isolated,'tests',name));
const copy=path.join(isolated,'scripts','checks.mjs');
const body=fs.readFileSync(copy,'utf8');
fs.writeFileSync(copy,body.replace("const lockedAction=action=>action==='update';","const lockedAction=()=>false;"));
await import(pathToFileURL(path.join(isolated,'tests','legacy-updates.mjs')).href);
