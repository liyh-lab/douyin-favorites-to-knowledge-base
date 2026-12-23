// node tests/mutations.mjs。每次只替换新建临时副本中的一个片段，原始源码不改。
// 先跑未改动的全套测试，再跑本脚本。针对性测试未能发现的变体再跑全套。
// 标记“检出”须有 TAP 中的断言失败，启动失败、语法错误和没选中测试均不算。
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const src=fileURLToPath(new URL('..',import.meta.url));
const changes=[
  ["禁用制卡打开地址检查","checks","if (who.id) { const e = openedProblem","if (false) { const e = openedProblem","01 制卡拦截"],
  ["禁用回看落点检查","checks","else if (openedProblem(q.id,got.opened_url,parseLink(q.url,true)?.type))","else if (false)","01 回看时"],
  ["忽略伪站域名","lib","if (!ALLOWED.has(u.hostname))","if (false)","01 不能用伪站"],
  ["日期线索永不触发","lib","if (diff < -1 || diff > 3)","if (false)","02 两个交接"],
  ["允许缺年份的日期","checks","if (!calendar(c.published))","if (false)","02 年份"],
  ["将日期疑点直接判错","checks","if (date.problem) asks.push","if (date.problem) errors.push","02 时间窗口"],
  ["漏掉同题异 ID","lib","return !!(a.id && b.id","return !!(false && a.id && b.id","03 对账保留"],
  ["丢掉作者比较","lib","|| titleKey(a.author) === titleKey(b.author)","|| true","03 短标题"],
  ["写前漏查同题异 ID","checks","if (sameWork(x, y) && !pairs.includes","if (false && !pairs.includes","03 对账后才"],
  ["四轮降成三轮","checks","STABLE_ROUNDS = 4","STABLE_ROUNDS = 3","04 触底只稳"],
  ["触底不足允许接受","checks","if (short) issues.push(issue(true","if (short) issues.push(issue(false","04 触底只稳"],
  ["稳定轮数忽略加载中","checks","r.loading === false && r.new_ids","true && r.new_ids","04 加载"],
  ["稳定轮数忽略新增","checks","r.new_ids === 0","true","04 加载"],
  ["重复报预期差额","checks","expected !== counted && !told","expected !== counted","05 同一口径"],
  ["把格式错误当内容错误","checks","的记录格式不对：保留题干","与原片不符：保留题干","06 空白"],
  ["放过真实不符","checks","else if (got.matches !== true)","else if (false)","06 空白"],
  ["预填已回看","kb","matches: null","matches: true","07 自动生成"],
  ["预填已翻完所有分页","kb","total_source: '', all_pages_read: false, ids: [] }))","total_source: '', all_pages_read: true, ids: [] }))","07 自动生成"],
  ["将 Muse 内部编号用作作品 ID","lib","muse ? '' : column","column","08 Muse 数字"],
  ["忽略风险标签","lib","risk: isRisk(value) || fromTag","risk: isRisk(value)","08 Muse 数字"],
  ["忽略平台总卡数","kb","if (rb.total !== +number)","if (false)","08 listcards"],
  ["漏掉转换后的总数复核","lib","count !== rows.length","false","08 listcards"],
  ["无链接名单下轮丢失","kb","cards_without_link: known","cards_without_link: []","09 十二张"],
  ["漏查无链接卡被同名替换","checks","const oldComparison=compareOld(before,after,planned,issues);","const oldComparison=compareOld({...before,items:before.items.filter(it=>it.id),noId:[]},{...after,noId:[]},planned,issues);","09 十二张"],
  ["错用全库搜索数","checks","if (got.reported_total !== null)","if (false)","10 逐页计数"],
  ["未读完分页也算通过","checks","if (got.all_pages_read !== true)","if (false)","10 逐页计数"],
  ["不查重复分页","checks","if (ids.length !== got.ids.length)","if (false)","10 多命中"],
  ["没有入库确认即可渲染","checks","if (!c) return ['入库前的确认还没有得到用户回复'];","if (!c) return [];","11 render 未确认"],
  ["渲染缺少发布日期","checks","- 发布日期：","- 缺项：","11 render 未确认"],
  ["体检漏掉日期异常","checks","if (r.problem) dates.push","if (false) dates.push","11 audit 发现"],
  ["忽略未看完说明丢失","checks","if (c.watch.level !== 'full' && (!details.watch.length || !details.watch.every(lines=>lines.join('').includes(note))))","if (false)","12 缺失未完整"],
  ["不比对正文小节","checks","if (absent.length) errors.push","if (false) errors.push","12 删除发布日期"],
  ["听到声音却不要求依据","checks","&& !str(w.audio_evidence)","&& false","12 音频"],
  ["重做终验后仍沿用旧报告","kb","hash([runId(run),privacyProof(run,'final'),","hash([runId(run),","V09"],
  ["忽略确认后权限变化","checks","params_hash: hash([t, p.authorizations, p.cards_without_link, p.depth, p.materials])","params_hash: 0","红线 变更可见性"],
  ["遗漏旧卡意外变化","checks","const oldComparison=compareOld(before,after,planned,issues);","const oldComparison=compareOld({...before,items:before.noId},after,planned,issues);","红线 写入后"],
  ["跳过缺失对账项","checks","if (remaining.length) issues.push","if (false) issues.push","红线 未列入"],
  ["移除抽题版本绑定","checks","if (s.input_stamp !== sampleStamp(run))","if (false)","红线 计划变更"],
  ["漏掉证据时间越界","checks","if (d && p.end > d)","if (false)","证据位置超出"],
  ["扩卡错写成新增","checks","action: updates.has(r.id) ? 'update' : 'new'","action: 'new'","扩卡：更新原卡"],
  ["同 ID 错误作品类型也放行","checks","if (got === id && kind && kind !== 'unknown'","if (false && kind && kind !== 'unknown'","补测 同 ID"],
  ["任意文字可绕开事实核查","checks","!points(c.claims).length && !absence(c.claims)","!points(c.claims).length && !c.claims","补测 步骤"],
  ["只看区间两端即可声称连续覆盖","checks","if (edge < p.end)","if (false)","补测 时间段"],
  ["把位置遗漏当作排版差异","muse","const record=lines.map(compact).filter(Boolean);","const record=lines.map(compact).filter(Boolean).map(s=>s.replace(/（[0-9:]*）/g,''));","R01 逐项拒绝"],
  ["允许备份掩盖专用字段冲突","muse","actualGroups.every(part=>equals(part,need))","actualGroups.some(part=>equals(part,need))","R01 多字段重叠"],
  ["拒绝无 Markdown 标记的等价字段","muse","const s=plainLine(line);","const s=String(line).trim();","R01 分字段"],
  ["提示词写成空字符串","checks","prompt:c.promptText ?? ''","prompt:''","R01 render"],
  ["体检遗漏旧卡标签缺失","checks","if (!it.riskKnown) missing.push('tags');","if (false) missing.push('tags');","R02 audit"],
  ["体检遗漏旧卡正文缺失","checks","if (!hasBody(bodyOf(it))) missing.push('body');","if (false) missing.push('body');","R02 audit"],
  ["旧卡未逐张核实即允许接受","checks","if (found.length!==1) {","if (found.length!==1) { grants.push({...gap,evidence:'强行通过'});continue;","R02 旧卡逐张核实"],
  ["忽略旧卡版本及编号","checks","x.version===y.version && x.title===y.title && x.internal_id===y.internal_id","true","R02 旧卡核实记录"],
  ["从提交底账漏存旧卡登记","kb","ledger.legacy_exceptions=plan.legacy_exceptions.filter","ledger.legacy_exceptions=[].filter","R02 旧卡逐张核实"],
  ["忽略未识别字段继续转换","muse","if (!rule) { errors.push('未识别字段 '+name+'，请核实后配置映射'); continue; }","if (!rule) { continue; }","R03 空正文"],
  ["转换前放过空正文","kb","if (!hasBody(bodyOf(it))) problems.push","if (false) problems.push","R03 空正文"],
  ["丢失 corePoints","muse","if (parts.has(role)) block.push","if (role!=='core' && parts.has(role)) block.push","R03 兼容"],
  ["不记录已知忽略字段","muse","else ignored.push({name,reason});","else void 0;","R03 兼容"],
  ["把空标签数组当成缺失","lib","const riskKnown = knownTags ||","const riskKnown = (knownTags && !!labels.length) ||","R02 audit"],
  ["无链接不可访问项无需明确接受","checks","for (const x of unavailableRows) issues.push","for (const x of []) issues.push","R04 失效无链接"],
  ["把普通缺链接也当成不可访问","checks","const unlinked=unavailable && noUrl","const unlinked=noUrl","R04 正常缺链接"],
  ["提交时丢掉无链接失效项","kb","if (plan.unavailable_rows.length) {","if (false) {","R04 失效无链接"],
  ["外链只匹配内部编号","lib","entry===hitId(it)+'\\t'+it.url","entry===hitId(it)","R05 外部资料不能"],
  ["允许外链登记抖音错链","lib","if (/douyin|iesdouyin","if (false && /douyin|iesdouyin","R05 外部资料不能"],
  ["拒绝所有外链资料","lib","if (externalSource(it)) return allow.some","if (false) return allow.some","R05 外部资料以"],
  ["将待核当成真实编号","checks","return s && s!=='待核'?s:null;","return s?s:null;","R06 多个待核"],
  ["放过真实编号重复","checks","if (new Set(folderIds).size !== folderIds.length)","if (false)","R06 多个待核"],
  ["忽略明确拒绝","decisions","  if(!parts.length)return clean(v)?","  if(parts.includes('不行'))return null;\n  if(!parts.length)return clean(v)?","R07 多种拒绝"],
  ["错误拒绝收藏夹只读限制","decisions","if(restricted.test(part))continue;","if(restricted.test(part))return why('限制');","R07 多种拒绝"],
  ["把确认分类当作同意写入","decisions","    if(directed&&body==='清单'){needsAction=true;continue;}","    if(directed&&body==='清单'){needsAction=true;continue;}\n    if(body==='分类'){action=true;continue;}","R07 仅确认"],
  ["允许多命中没有核实依据","checks","!credible(matches[0].evidence,'search')","false","R08 缺一份证据"],
  ["多命中核实后仍判不通过","checks","if (reviewed.length) warns.push('额外命中 '","if (reviewed.length) issues.push(issue(true,'额外命中需用户接受')),warns.push('额外命中 '","R08 搜索多命中"],
  ["报告漏掉额外命中的核实依据","checks","x.id+'《'+x.title+'》 '+x.evidence).join","x.id+'《'+x.title+'》').join","R08 搜索多命中"],
  ["放过风险标签冲突","checks","else if (riskFilter && it.riskKnown)","else if (false)","R08 缺一份证据"],
  ["接受不在回读全库的额外结果","checks","const it=library.get(id), line=","const it=library.get(id)??{title:'库外卡'}, line=","R08 缺一份证据"],
  ["额外命中不写进结果","checks","if (reviewed.length) warns.push(","if (false) warns.push(","B11"],
  ["换过核实依据后旧报告仍有效","kb","'readback-after','sample','sample-review','search-results','legacy-review'","'readback-after','sample','sample-review','legacy-review'","R08 搜索多命中"],
  ["忽略分字段回读中的检索词","checks","if (str(c.keywords) && flat(got.keywords)","if (false && flat(got.keywords)","R01 render"],
  ["把归档时间补作发布日期","lib","return clean(pick(it.raw, 'published')) || baseValues(bodyOf(it),'发布日期')[0] || '';","return clean(pick(it.raw, 'published')) || baseValues(bodyOf(it),'发布日期')[0] || '2026-12-22';","R03 兼容"],
  ["丢失简短肯定答复中的继续指令","decisions","if(next.test(part)){","if(false){","P01 短答结合"],
  ["把我确认一下误判为同意","decisions","if(/[?？]|吗|","if(part==='我确认一下')return null;\n    if(/[?？]|吗|","P01 短答结合"],
  ["把写入先放放当作允许写入","decisions","  if(!parts.length)return clean(v)?","  if(parts.includes('写入先放放'))return null;\n  if(!parts.length)return clean(v)?","P01 短答结合"],
  ["擅自修剪用户原话","kb","quote = must('quote'), asked=o.asked;","quote = must('quote').trim(), asked=o.asked;","P01 短答结合"],
  ["擅自改写原始提问","kb","quote = must('quote'), asked=o.asked;","quote = must('quote'), asked=o.asked?.trim();","P01 短答结合"],
  ["允许短答脱离问题","decisions","if(strict&&!str(asked)&&!full)return","if(false)return","G24"],
  ["接受与本轮无关的提问","kb","      if (questionError) throw new UserError(questionError);","      if (false) throw new UserError(questionError);","P01 简短回答"],
  ["只答差异没答写入也放行","decisions","  if(!parts.length)return clean(v)?'只答了差异，没有明确同意写入':'未收到答复';","  if(!parts.length)return clean(v)?null:'未收到答复';","G01"],
  ["不再检查问题或回复的记录变动","checks","if (reason || c.seal!==confirmationSeal(c))","if (false)","P01 标 20 条"],
  ["允许省略提问","checks","  if (!str(asked)) return '--asked 须原样提供当时展示的问题';","  if (!str(asked)) return null;","P01 问题须"],
  ["忽略实际空间错写","checks","last!==writingQuestion(plan)","last.replace('其他空间',plan.target.space_name)!==writingQuestion(plan)","P01 问题须"],
  ["仅凭同总数放行错误的分项","checks","last!==writingQuestion(plan)","last.replace(/新增 \\d+ 张、扩写 \\d+ 张/,'')!==writingQuestion(plan).replace(/新增 \\d+ 张、扩写 \\d+ 张/,'')","P01 问题须"],
  ["省略合计张数也可通过","checks","last!==writingQuestion(plan)","last!==writingQuestion(plan) && last!==writingQuestion(plan).replace(/，合计写入 \\d+ 张/,'')","P01 问题须"],
  ["把扩写错误计入新增","checks","const add=plan.new.length, update=plan.update.length;","const add=plan.new.length+plan.update.length, update=plan.update.length;","P01 既有新增"],
  ["转换时不保存原始各列边界","kb","source_fields:it.sourceFields,","","P02 转换文件"],
  ["转换后允许原列和合并行矛盾","lib","if (inner.ignored.length || hash(readbackIdentity(inner))!==hash(readbackIdentity(outer)))","if (inner.ignored.length)","P02 转换文件"],
  ["用全文抵消 corePoints 漏写","muse","if (emptyText(want)) {","if (role==='core') continue; if (emptyText(want)) {","P02 逐个去掉"],
  ["用全文抵消 steps 漏写","muse","if (emptyText(want)) {","if (role==='steps') continue; if (emptyText(want)) {","P02 逐个去掉"],
  ["用全文抵消 useCase 漏写","muse","if (emptyText(want)) {","if (role==='scenes') continue; if (emptyText(want)) {","P02 逐个去掉"],
  ["用全文抵消 promptText 漏写","muse","if (emptyText(want)) {","if (role==='prompt') continue; if (emptyText(want)) {","P02 逐个去掉"],
  ["忽略非空专栏内容不一致","muse","if (!same) errors.push(keyName","if (!same && role==='markdown') errors.push(keyName","P02 专用字段"],
  ["不允许同名首行标题","muse","return first===title.trim() || heading===title.trim() ?","return false ?","P03 全文只允许"],
  ["允许近似首行冒充同名标题","muse","heading===title.trim()","heading.startsWith(title.trim())","P03 全文只允许"],
  ["核对时跳过渲染清单内容","checks","if (hash(manifest)!==hash(expected.manifest))","if (false)","P04 清单或渲染"],
  ["跳过逐张渲染字段文件与计划比对","checks","if (hash(stored)!==item.fields_digest)","if (false)","P04 清单或渲染"],
  ["跳过 Markdown 文件与清单比对","checks","if (hash(readText(f(dir,file)))!==item.digest)","if (false)","P04 清单或渲染"],
  ["发生渲染错误时用计划代填文件","checks","throw new UserError('渲染校验失败 rendered/'+file+","return expected.fields; throw new UserError('渲染校验失败 rendered/'+file+","P04 缺少渲染"],
  ["扩写时擅自将未填提示词重置为空","updates","if (placeholder(c.promptText)) c.promptText=prior.prompt??'';","if (!input.promptText) c.promptText='';","P05 未填提示"],
  ["未将保留的提示词同步到整卡原文","checks","c.promptText?`\\n\\n### 可复用提示词","c.promptText && !c._previous?`\\n\\n### 可复用提示词","P05 未填提示"],
  ["放任未提及占位词覆盖有效字段","updates","const s=plainLine(value).trim()","if(value==='未提及') return false; const s=plainLine(value).trim()","P05 空字符串"],
  ["待核开头当成真实内容","updates","|| /^(?:待核|待确认|待查|待补|未核实|暂未核实)/.test(s)","|| /^(?:待确认|待查|待补|未核实|暂未核实)/.test(s)","P05 空字符串"],
  ["忽略旧标签，空数组直接覆盖","updates","c.tags=placeholder(c.tags)?prior.tags:c.tags;","c.tags=c.tags??prior.tags;","P05 空字符串"],
  ["不再拦截清空旧字段","updates","if ((nonempty(from) && !nonempty(to)) || (!placeholder(from) && placeholder(to)))","if (false)","P05 空字符串"],
  ["替换清单不再记录旧值","updates","else replace.push({field,old:from??null,new:to??null});","else replace.push({field,new:to??null});","P05 实际替换"],
  ["写前隐藏逐项旧值和新值","kb","for (const x of change.replace) out(","for (const x of []) out(","P05 实际替换"],
  ["缺少位置也可直接复用旧知识点","updates","c.key_points=restorePoints(core) ?? [];","c.key_points=restorePoints(core) ?? [{text:core,at:'0:01'}];","P05 转换前后"],
  ["扩写错用第一张旧卡的取值","checks","updates.has(input.id)?previous.get(input.id):null","updates.has(input.id)?previous.values().next().value:null","P05 两张扩写"],
  ["本轮标否即覆盖原卡风险","updates","if (original.risk) {","if (false) {","P06 原有风险"],
  ["不再列出原卡风险待决定项","updates","risk_review:card._previous?.riskReview?card.risk.reason:null","risk_review:null","P06 原有风险"],
  ["把找不到的风险原因编成可用依据","updates","const reason=oldReason({...prior,markdown:main});","const reason=oldReason({...prior,markdown:main})||'自行猜测';","P06 标签存在"],
  ["丢掉原风险说明的续行","updates","const reason=oldReason({...prior,markdown:main});","const reason=oldReason({...prior,markdown:main}).split('\\n')[0];","P06 原有风险"],
  ["让新占位原因覆盖原风险","updates","if (c.risk?.avoid!==true || placeholder(c.risk?.reason))","if (c.risk?.avoid!==true)","P06 风险原因"],
  ["写前隐藏保留段落列表","updates","retained_paragraphs:card._previous?.paragraphs??[]","retained_paragraphs:[]","P07 旧备份"],
  ["生成正文时丢掉整个保留区","checks","if (!saved?.length) return current;","if (true) return current;","P07 旧备份"],
  ["放过备份保留段的变动和丢失","muse","if (left.tail!==right.tail)","if (false)","P07 旧备份"],
  ["只比较保留区去标记后的文字","muse","if (left.tail!==right.tail)","if (JSON.stringify(textBlocks(left.tail))!==JSON.stringify(textBlocks(right.tail)))","P07 旧备份"],
  ["相同段落有多份却只比一份","updates","available.splice(i,1);","/* 不抵消重复段落 */","P07 再次扩写"],
  ["重复扩写时漏掉上轮保留段","updates","...splitParagraphs(tail.slice(RETAINED.length)","...splitParagraphs(''","P07 再次扩写"],
  ["允许自行插入保留标题隐藏内容","checks","if (splitBackup(main).tail) {","if (false) {","P07 历史日期"],
  ["首张漏存全文时恢复仍判已写入","checks","if (!problems.length && !got.fieldErrors.length)","if (got && !got.fieldErrors.length)","P08 只写第一张"],
  ["日期覆盖为零时误报无问题","kb","r.dated ? `日期核对覆盖","true ? `日期核对覆盖","R09 408 张"],
  ["空间名只比较前缀","checks","last!==writingQuestion(plan)","last.replace(/「我的库[^」]*」/,'「我的库」')!==writingQuestion(plan)","P01 目标空间"],
  ["把继续观看当成写入许可","decisions","    if(/对账|盘点|写入|入库|制卡|观看|提取|并入|入夹/.test(part))return why(","    if(/观看/.test(part)){action=true;continue;}\n    if(/对账|盘点|写入|入库|制卡|观看|提取|并入|入夹/.test(part))return why(","P01 整理阶段的话"],
  ["不再检查已展示的实际计划文件","checks","    inspectPlanFile(run,manifest);","    /* 只查清单 */","P04 已展示的计划"],
  ["用核实前的旧计划接受确认","kb","      C.inspectPlanFile(run,{plan:hash(r.plan)});\n      privacyProof(run,'before'","      privacyProof(run,'before'","R02 旧卡逐张核实"],
  ["恢复只比合并正文，漏掉旧卡列丢失","checks","got?changedColumns(old.sourceFields,got.sourceFields)","got?(fingerprint(old)===fingerprint(got)?[]:['合并正文'])","A02"],
  ["漏比旧卡步骤列","muse","return [...names].filter(name=>","return [...names].filter(name=>name!==\"steps\" && ","A03"],
  ["逐列核对跳过全部资料卡","checks","!it.id || !planned.has(it.id)","it.id && !planned.has(it.id)","A04"],
  ["仅验收检查旧卡，续跑不检查","checks","const oldComparison=compareOld(before,rb,planned,issues);","const oldComparison={checked:0,changes:[]};","A02"],
  ["仅续跑检查旧卡，验收不检查","checks","const oldComparison=compareOld(before,after,planned,issues);","const oldComparison={checked:0,changes:[]};","A02"],
  ["空文本与未导出的文字列误判不同","muse","if (textColumn && value==null) return '';","if (false) return '';","A05"],
  ["旧卡拒绝标签排序变动","muse","value.map(x=>JSON.stringify(x)).sort()","value.map(x=>JSON.stringify(x))","A05"],
  ["旧卡将空标签数组当作缺失","muse","const role=rules.get(key(name))?.role;","const role=rules.get(key(name))?.role;if(role==='tags' && !value)return [];","A05"],
  ["旧卡把纯空格列清空视为相同","muse","return typeof value==='string' ? lf(value) : value;","return typeof value==='string' ? lf(value).trim() : value;","A03"],
  ["旧卡拒绝 CRLF 变化","muse","return typeof value==='string' ? lf(value) : value;","return value;","A05"],
  ["新卡期望为空时恢复跳过","muse","if (emptyText(want)) {","if (emptyText(want)) {continue;","A07"],
  ["新卡仅核对关键词，漏查空标签串入","muse","if (role==='tags') {","if (role==='tags') {if(!want.length)continue;","A07"],
  ["误拒风险变体选择符差异","muse","t==='⚠不要碰'?'⚠️不要碰':t","t","A08"],
  ["任意标签都忽略变体选择符","muse","t==='⚠不要碰'?'⚠️不要碰':t","t.replaceAll('️','')","A08"],
  ["代码块丢失缩进未拦截","muse","lines.slice(from,i+1).join('\\n')","lines.slice(from,i+1).map(s=>s.trim()).join('\\n')","A09"],
  ["不保护波浪线围栏","muse","|~{3,}","","A09"],
  ["代码块丢失空行未拦截","muse","lines.slice(from,i+1).join('\\n')","lines.slice(from,i+1).filter(Boolean).join('\\n')","A09"],
  ["恢复删除勾选状态","muse","s=s.replace(/^\\*\\s+/,''","s=s.replace(/^\\[[ xX]\\]\\s*/,'').replace(/^\\*\\s+/,''","A10"],
  ["提示词恢复宽松空白比较","muse","lf(want)===lf(got)","compact(want)===compact(got)","A11"],
  ["全文中的裸提示词缩进丢失被忽略","muse","if (promptLength && plain===","if (false && plain===","A11"],
  ["无计划文件也通过","checks","if (!fs.existsSync(local) || hash(readJSON(local))!==manifest.plan)","if (fs.existsSync(local) && hash(readJSON(local))!==manifest.plan)","B01"],
  ["第三问仅检查是否包含空间名","checks","last!==writingQuestion(plan)","!last.includes(plan.target.space_name)","B03"],
  ["第三问忽略清单编号","checks","last!==writingQuestion(plan)","last.replace(/^清单 [a-f0-9]+：/,'')!==writingQuestion(plan).replace(/^清单 [a-f0-9]+：/,'')","B03"],
  ["问题末行不必精确，允许多行冲突","checks","last!==writingQuestion(plan)","!asked.includes(writingQuestion(plan))","B03"],
  ["答复中的数量一律忽略","decisions","    if([...part.matchAll(number)].some(m=>cardCount(m[1])!==count))return why('数量与本阶段名单不符');","    void 0;","B06"],
  ["先写第一张误作整批授权","decisions","if(count!==1)return why('仅同意首张","if(false)return why('仅同意首张","B06"],
  ["正常的收藏夹只读限制被误拒","decisions","if(restricted.test(part))continue;","if(restricted.test(part))return why('误拒收藏夹限制');","B05"],
  ["差异恢复搜关键词","decisions","  if(mode==='exception'||mode==='difference'){","  if(mode==='exception'||mode==='difference'){\n    if(mode==='difference')return /接受|同意/.test(v);","B07"],
  ["例外恢复搜关键词","decisions","  if(mode==='exception'||mode==='difference'){","  if(mode==='exception'||mode==='difference'){\n    if(mode==='exception')return /接受|同意/.test(v);","B07"],
  ["空间授权恢复搜关键词","decisions","  if(mode==='existing_space'||mode==='new_space')return spaceReply(v,mode,count);","  if(mode==='existing_space'||mode==='new_space')return /并进|新建/.test(v);","B07"],
  ["忽略无法识别的授权片段","decisions","    if (!match || (mode==='new_space')!==/^(?:新建|创建|建一个|开一个)$/.test(match[1])) return false;","    if (!match || (mode==='new_space')!==/^(?:新建|创建|建一个|开一个)$/.test(match[1])) continue;","B07"],
  ["清单里仍写可见范围未证实","kb","'已核实仅本人可见'","'可见范围未证实'","W01"],
  ["同意写进任意空间即可放行","decisions","    const named=typeof target==='string' && [target,'「'+target+'」','“'+target+'”','《'+target+'》'].includes(where);","    const named=true;","B09"],
  ["继承旧卡登记时不再检查拒绝原话","decisions","if(!x.decision)return exceptionFor(x.quote,'legacy',1);","if(!x.decision)return true;","B10"],
  ["没有首张也通过","checks","if (!state.done.length && ok(state))","if (false)","D10"],
  ["一次回读多张也通过","checks","  if (!cards.length) return null;","  if (true) return null;","D03"],
  ["不检查首张记录的计划摘要","checks","if (r.plan_hash!==hash(plan))","if (false)","D11"],
  ["忽略首张的授权批次","checks","if (r.approval_hash!==hash(loadConfirmation(run)))","if (false)","D11"],
  ["不重查首张原始导出摘要","checks","r.export_sha256!==sha256(fs.readFileSync(snap))","false","D11"],
  ["不重查首张快照是否确实只写一张","checks","!firstOnly(prior) || prior.done[0].id","prior.done[0].id","D11"],
  ["放过首张内部编号被替换","checks","if (rb.byId.get(r.work_id)?.internalId!==r.internal_id)","if (false)","D06"],
  ["首张不再要求内部编号","checks","if (!first?.internalId)","if (false)","D01"],
  ["提交时不再核验首张记录","kb","['写后比对', C.verify], ['搜索', C.checkSearch]","['搜索', C.checkSearch]","D12"],
  ["关闭正式包扩写锁","checks","const lockedAction=action=>action==='update';","const lockedAction=action=>false;","D08"],
  ["扩写仅在后续渲染阶段阻止","checks","if (lockedAction(raw.action))","if (false)","D08"],
  ["批次夹带扩写不拦截","checks"," || cards.some(x=>lockedAction(x.action))","","D09"],
  ["列表中的围栏去掉缩进也通过","muse","(?:(?:[-+*•]|\\d+[.)])[ \\t]+)?","","A14"],
  ["接受对象只检查含有同意词","decisions","if(!allOf(kind))return false;","if(false)return false;","B12"],
  ["沿用上次结果的说法也算当次观察","observations","(?:沿用|照搬|照抄|套用|复用|复制)(?:了|的是)?","(?:照搬|照抄|套用|复用|复制)(?:了|的是)?","W09"],
  ["搜索结果追加要求用户接受","checks","如实写进报告，不再追加询问。\n","如实写进报告，不再追加询问。\n  if (reviewed.length>1) issues.push(issue(true,'额外命中较多，请用户接受'));\n","B11"],
  ["旧卡缺项接受时不检查实际张数","decisions","if(num && (!unit||cardCount(num)!==n))","if(num&&!allOf('legacy')&&(!unit||cardCount(num)!==n))","B12"],
  ["原定空列实际串入内容时只报列名不报值","muse","keyName+' 应为空，实际为 '+JSON.stringify(got)","keyName+' 应为空'","A13"],
  ["缺少首张凭据仍允许直接生成通过的报告","checks","const first=checkFirst(run,{prepared,before,fields},after,issues);","const first=null;","D03"],
  ["跳过文章完整性校验","checks","errors.push(...articleErrors(c));","void articleErrors(c);","E02"],
  ["文章缺段仍算完整","articles","valid && read.length===c.paragraphs && w.end_reached===true","valid && w.end_reached===true","E02"],
  ["允许重复或逆序段号","articles","(i===0 || read[i-1]<n)","true","E02"],
  ["文章无需文末观察","articles","if (w.end_reached===true && (!specific","if (false && (!specific","E02"],
  ["文章允许伪造图文页数","articles","c.duration!=null || c.pages!=null","c.duration!=null","E02"],
  ["文章允许视频时间轴","articles","'frames','text_ranges','pages_read','chapters'","'frames','pages_read','chapters'","E02"],
  ["跳过文章事实位置","checks","if (x.at || c.kind==='article')","if (x.at)","E03"],
  ["段落范围只看端点","articles","positions.size===p.last-p.paragraph+1","positions.has(p.paragraph) && positions.has(p.last)","E03"],
  ["视频可以用第几段代替时间","checks","if (p.paragraph) return '段落位置只适用于文章'","if (p.paragraph) return null","E03"],
  ["删掉未读范围","articles","missing.length?'未读段落 '","false?'未读段落 '","E04"],
  ["把未读完报成完整","articles","valid.filter(c=>c.watch.level==='full').length","valid.length","E04"],
  ["同号文章视频混进盘点","checks","if (origin!==it.type && (origin==='article'","if (false && origin!==it.type && (origin==='article'","E05"],
  ["文章对账忽略类型","checks","if (w && origin!==it.type","if (false && w && origin!==it.type","E05"],
  ["文章允许未知落地地址","checks","if (got===id && kind==='article' && type!=='article')","if (false)","E05"],
  ["批次可以把文章改成同号视频","checks","if (target && origin!==c.kind","if (false && target && origin!==c.kind","E05"],
  ["文章抽查省略段落","checks","parseLink(q.url,true)?.type==='article' && got.at!==q.at","false","E01"],
  ["近期增量漏数上次暂跳过的文章","checks","!ledger.items[id] || ledger.items[id].status==='skipped'","!ledger.items[id]","E07"],
  ["允许完读和只看前半的说明共存","articles","if (w.level==='full' && (/(?:只|仅)","if (false && (/(?:只|仅)","E08"],
  ["忽略文章已读位置","checks","if (c.kind==='article') return paragraphProblem(c,at);","if (c.kind==='article') return null;","E03"],
  ["无需入库确认即可申请入夹","kb","folderCommands.includes(cmd)?!['folder-decline','folder-reconcile'].includes(cmd):","folderCommands.includes(cmd)?false:","F03"],
  ["新轮默认越权启用两端归类","kb","materials: [], filing:{mode:'muse_only'}","materials: [], filing:{mode:'both'}","F09"],
  ["把未完整作品列为可添加","filing","c.watch?.level==='full'&&","true&&","F04"],
  ["把实际未通过覆盖核对的卡也列入夹","filing","!batch.invalid.has(c.id)&&","true&&","F16"],
  ["允许清单把添加改为移动","filing","raw.operation!=='add_only'||","false||","F04"],
  ["清单不再复核多选能力","filing","||unsafe(raw.evidence)","||false","F04"],
  ["漏报多余的作品或未完读条目","filing","    if(!eligible.has(x.id))error('未完整观看或范围外的作品禁止入夹 '+x.id);","    void 0;","F04"],
  ["同一作品可以添加两次","filing","    if(jobs.has(x.id))error('作品重复 '+x.id);","    void 0;","F04"],
  ["允许未核实的新增目标夹","filing","    if(inventory.inv.scope==='all'&&!seen.has(d.folder_id))error('全量盘点里没有此已有夹 '+d.folder_id);","    void 0;","F04"],
  ["忽略同编号夹改名","filing","    if(seen.has(d.folder_id)&&seen.get(d.folder_id)!==d.name)error('夹名与盘点不符 '+d.folder_id);","    void 0;","F04"],
  ["不再检查制卡时偷添的来源夹","checks","x.folders.length!==original?.folders?.length","false","F13"],
  ["允许夹名与主分类不同却没说明","filing","    if((to!==c.category&&!observed(x.mapping_reason))||(x.mapping_reason!=null&&!text(x.mapping_reason)))","    if(false)","F04"],
  ["不核对作品原链接落地类型","filing","    if(![original?.url,c.url,c.watch.opened_url].every(s=>matches(s,c)))error(c.id+' 盘点、原链接和落地必须有同一作品编号及明确类型');","    void 0;","F04"],
  ["误收另填的完整观看证据","filing","'before_ids','mapping_reason','panel'","'before_ids','mapping_reason','panel','completion_evidence'","F04"],
  ["已入目标夹仍发送添加动作","filing","prior.includes(x.target_id)?'already':'add'","'add'","F02"],
  ["忽略不动收藏夹的明确限制","filing","if(prior&&cmd!=='folder-check')","if(false)","F09"],
  ["只核对选项不核对展示过的清单","filing","||digest(shown)!==digest(wanted))fail('当时","||false)fail('当时","F14"],
  ["允许其他问题代替入夹原问","filing","||options.asked!==wanted.question||","||false||","F03"],
  ["抖音复用任意知识库同意","filing","if(!agree(options.quote,wanted.items.length))","if(false)","F03"],
  ["入夹同意错数量也放行","filing","(!m[1]||Number(m[1])===count)","true","F03"],
  ["跳过同账号复核","filing","const danger=accountIncident(o);","const danger=accountIncident({...o,same_account:true});","F05"],
  ["出现验证码仍发出操作指引","filing","const danger=accountIncident(o);","const danger=accountIncident({...o,captcha:false});","F05"],
  ["操作前不核实现场地址","filing","  if(typeof o?.opened_url==='string'&&o.opened_url.trim()&&!matches(o.opened_url,r))halt('落地链接或类型不一致');","  void 0;","F05"],
  ["忽略同名夹不同编号","filing","o?.target_id&&o.target_id!==r.target_id||","false||","F05"],
  ["夹名变了也操作","filing","||o?.target_name&&o.target_name!==r.target_name","||false","F05"],
  ["未保留原勾选也放行","filing","o?.retains_originals===false||","false||","F05"],
  ["允许只能移动的面板","filing","if(unsafe(seen)||uncertain(seen)","if(uncertain(seen)","F14"],
  ["不核实原归属已改变","filing","prior=same(checked,r.before_ids);","prior=true;","F05"],
  ["添加后只需目标存在，丢原夹也放行","filing","added=same(checked,[...r.before_ids,r.target_id])","added=checked.includes(r.target_id)","F07"],
  ["中断后不拦截待回读","filing","if(pending&&cmd!=='folder-record')","if(false)","F06"],
  ["允许越序多余的入夹证据","filing","if(names.size)fail","if(false)fail","F06"],
  ["回读异常不保存停机点","filing","const halt=message=>incident(run,message,{work_id:r.id,operation:action});","const halt=message=>fail(message);","F07"],
  ["不要求写库验收和提交就申请抖音入夹","kb","    checkedCommit(run);","    void 0;","K06"],
  ["独立入夹验收不核对授权回执","filing","if(!prior&&(current||left.length))validateGrant(run,ctx);","void 0;","F08"],
  ["允许同意时展示的清单被修改","filing","||digest(shown)!==digest(wanted)||","||false||","F08"],
  ["主分类互换仍显示一致","checks","actual===c.category && !after.dup.includes(c.id)","true","F12"],
  ["跳过仅部分观看时的进度标注","filing","if (r.status==='incomplete') return title+' 未完整或未通过，不操作抖音，'+muse;","if (r.status==='incomplete') return title+' '+muse;","F11"],
  ["仅整理知识库时忽略遗留入夹授权","filing","if(shown||previous||ctx.grants.length)","if(false)","F15"],
  ["允许含糊的文末证据","articles"," || unclear.test(w.end_evidence.trim())"," || false","E08"],
  ["只看编号个数，允许重复或不存在的差异编号","decisions","ids.length===n && kinds.every((_,i)=>ids.includes('D'+(i+1)))","ids.length===n","W13"],
  ["差异总数答错仍记为全部接受","decisions","if(sum)return cardCount(sum[1])===n;","if(sum)return true;","W13"],
  ["单项日期疑点不再识别用户明确接受日期差异的原话","decisions","['date',/^(?:日期差异|日期疑点|发布日期差异)$/]","['date',/^(?:日期疑点|发布日期差异)$/]","W03"],
  ["两种差异可以只确认一种","decisions","if(!num && (n!==1 || (unit && prefix!=='这')))","if(false)","W13"],
  ["接受这九项可用在单项差异上","decisions","if(num && (!unit||cardCount(num)!==n))","if(false)","B12"],
  ["附加按页面日期为准的新要求被吞掉","decisions","return more.every(p=>{","return true; return more.every(p=>{","B07"],
  ["差异不保存清单摘要","decisions","entries,digest:hash(entries)","entries,digest:undefined","G01"],
  ["重算本地封印即可调换已接受差异顺序","decisions","return !!required&&!!a&&hash(required)===hash(a);","return !!required&&!!a;","G17"],
  ["继承旧卡豁免时不再核对原始差异清单","decisions","&& matchesAcceptance({issues:a.entries.map(d=>({...d,hard:false}))},a);","&& true;","G17"],
  ["误把标为模拟的回复记作真实同意","decisions","const clean=v=>str(v)?v.normalize('NFKC')","const clean=v=>str(v)?v.replace(/^【模拟】/,'').normalize('NFKC')","G19"],
  ["只答清单没问题也视为写入许可","decisions","if(/^(?:清单|名单)没问题$/.test(part)){needsAction=true;continue;}","if(/^(?:清单|名单)没问题$/.test(part)){action=true;continue;}","G04"],
  ["旧卡数与写前总数不符也通过","decisions","cardCount(m[1])!==before","false","G04"],
  ["写入张数不符也放行","decisions","cardCount(m[1])!==count","false","B06"],
  ["拒绝时不再提示具体分句","decisions","const why=reason=>'“'+part+'”'+reason;","const why=reason=>reason;","G04"],
  ["不认自然答复按这个来","decisions","if(next.test(part)){action=true;continue;}","if(next.test(part)&&!/按这个/.test(part)){action=true;continue;}","G04"],
  ["不识别明确的整批写入答复","decisions","|入库|都写)","|入库)","G04"],
  ["写库与入夹合并句连知识库同意也丢失","decisions","    if(/^(?:同意|确认)写入(?:知识库)?并添加到","    if(false&&/^(?:同意|确认)写入(?:知识库)?并添加到","K01"],
  ["允许手填程序核查时间","privacy","if(!exactKeys(e,keys))","if(false)","G07"],
  ["允许拿相同名称的不同空间代替","privacy","e.space_id!==t.space_id","false","G13"],
  ["忽略目标空间名称不一致","privacy","e.space_name!==t.space_name","false","V02"],
  ["缺少可见性设置页位置仍通过","privacy","if(uncertain(e.page_location)||","if(","G07"],
  ["忽略备注中尚待核实的说明","privacy","e.note!==undefined&&e.note!==''&&uncertain(e.note)","false","G13"],
  ["页面文字没直接写明也视为私有","privacy","if(typeof e.page_text!=='string'||!onlyMe.test(plain(e.page_text)))","if(typeof e.page_text!=='string')","V02"],
  ["私有核实时换号不登记停机","privacy","if(e?.same_account===false)","if(false)","G20"],
  ["填写内容写明对外可见却不停机","privacy","if(typeof v==='string'&&exposed(v))incident","if(false)incident","G20"],
  ["核实失败后仍可沿用旧许可","privacy","  return last&&last.type!=='privacy'?","  return false?","G13"],
  ["私有证据不再核对当次导出的原始字节","privacy","if(e[k]!==v)","if(false)","G08"],
  ["续写可以重复使用已经消费的私有证明","privacy","if(s.events.some(x=>x.type==='privacy-used'&&x.proof===event.id))","if(false)","G08"],
  ["停机恢复后允许沿用过期的写前私有记录","privacy","if(current&&e.epoch!==s.epoch)","if(false)","V11"],
  ["工作目录已停止仍可开始确认","state","if(s.stopped)bad('工作目录已停止","if(false)bad('工作目录已停止","G11"],
  ["停止只作用于当前轮次","state","if(e.type==='stop')stopped=e;","if(e.type==='stop'&&e.run_id===info.run_id)stopped=e;","G11"],
  ["用上一次恢复问题代替当前问题","state","if(e.run_id!==s.run_id||asked!==e.question)","if(e.run_id!==s.run_id)","G11"],
  ["推迟的原话也能恢复","state","  if(!/^(?:我)?(?:确认|同意|可以|允许)恢复(?:只读核对)?[。!！]?$/.test(quote.trim()))bad('没有明确同意恢复的原话，保持停止。');","  if(false&&!/^(?:我)?(?:确认|同意|可以|允许)恢复(?:只读核对)?[。!！]?$/.test(quote.trim()))bad('没有明确同意恢复的原话，保持停止。');","G11"],
  ["解除依据中仍在的异常也能通过","state","/未解除|仍在|没有解除|还在|没解决|未解决|没恢复|未恢复|仍异常/.test(evidence.evidence)","false","G12"],
  ["事件内容被改写时忽略封印","state","value!==digest(e)","false","G14"],
  ["沿用旧版轮次编号和工作目录登记","state","if(!r||r.version!==VERSION&&!(older&&","if(!r||r.version!==VERSION&&!(true&&","G17"],
  ["验证码标志被忽略","state","if(a?.captcha===true||","if(false||","G12"],
  ["登录过期只在当次报错","state","if(a?.logged_in===false||","if(false||","G12"],
  ["不同账号仅当次拒绝","state","if(a?.same_account===false||","if(false||","G12"],
  ["账号证据中不再要求三个布尔状态","state","a.same_account===true&&a.logged_in===true&&a.captcha===false","true","G06"],
  ["忽略批次顶层未知字段","evidence","keys(b,'batch cards skipped',file);","keys(b,'batch cards skipped extra',file);","G09"],
  ["允许原始批次注入 _previous","evidence","tags promptText action","tags promptText action _previous","G09"],
  ["把拼错的 prompt 当已识别字段","evidence","risk keywords tags promptText","risk keywords tags prompt promptText","G09"],
  ["忽略风险字段拼写错误","evidence","'avoid reason',tag+' risk'","'avoid reason reson',tag+' risk'","G09"],
  ["步骤嵌套输入允许未识别键","evidence","'text at',tag+' '+k","'text at typo',tag+' '+k","G09"],
  ["末尾证据拼错不报错","evidence","end_seen gaps note","end_seen end_sen gaps note","G09"],
  ["未闭合围栏也可制卡","evidence","return !close;","return true;","J02"],
  ["用短围栏关闭长围栏","evidence","'+match[1].length+'","'+3+'","J02"],
  ["在多行正文结束围栏后拼接位置","evidence","(title?'- '+title+'\\n\\n':'')+x.text","x.text+'（'+x.at+'）'","J01"],
  ["多行已核实说法漏写独立来源和范围","evidence","...detail].filter(Boolean).join('，')","].filter(Boolean).join('，')","J07"],
  ["存在缺口仍可标完整","evidence","if(w.gaps?.length)errors.push","if(false)errors.push","G18"],
  ["没有 gaps 也可标完整","evidence","if(!Array.isArray(w.gaps)||w.gaps.some","if(Array.isArray(w.gaps)&&w.gaps.some","G18"],
  ["观看说明中的矛盾不再影响完整性","evidence","if([w.note,w.end_evidence,w.text_source,w.audio_evidence].some","if([w.end_evidence,w.text_source,w.audio_evidence].some","G18"],
  ["未看完不列缺口仍可制卡","evidence","else if(!w.gaps?.length)","else if(false)","G18"],
  ["部分阅读已到文末却没有末段观察","evidence","if(w.end_reached===true)errors","if(false)errors","G18"],
  ["空白或看不清也可当作末尾所见","evidence","doubt(e.seen)||","false||","G18"],
  ["片尾位置不符仍通过","evidence","toSeconds(e?.at)!==toSeconds(c.duration)","false","G18"],
  ["末页编号不符仍通过","evidence","e?.at!=='第'+c.pages+'页'","false","G18"],
  ["文末段号不符仍通过","evidence","e?.at!=='第'+c.paragraphs+'段'","false","G18"],
  ["抽查照抄题目也算回看","checks","else if(copied(got.seen,q))","else if(false)","G10"],
  ["入库确认不再核对当前轮次","checks","if (c.run_id!==runId(run)) return","if (false) return","G05"],
  ["取消首张本地凭据与工作目录登记的交叉核对","checks","if(!saved||saved.record_hash!==digest(r))","if(false)","G15"],
  ["删除首张凭据可返回未留证状态","checks","if(saved)return stop('工作目录中已有首张","if(false)return stop('工作目录中已有首张","G15"],
  ["写前允许串用别的空间分页","checks","if(before.pageReceipt&&before.pageReceipt.space_id!==t.space_id)","if(false)","J06"],
  ["续写允许串用别的空间分页","checks","if(rb.pageReceipt&&rb.pageReceipt.space_id!==plan.target.space_id)","if(false)","J06"],
  ["验收允许串用别的空间分页","checks","if(after.pageReceipt&&after.pageReceipt.space_id!==plan.target.space_id)","if(false)","J06"],
  ["首张冲突不再标出首处差异","muse","return '，首处差异在第 '","return '，位置 '","J07"],
  ["将渲染原文与回读单侧去尾换行后的差异误算为代码变化","muse","same=isDeepStrictEqual(a,b);","same=isDeepStrictEqual(a,b)&&(!a.some(Array.isArray)||lf(left.main).endsWith('\\n')===lf(incoming).endsWith('\\n'));","J01"],
  ["漏掉页码连续性核对","pages","p.page!==i+1","false","J03"],
  ["忽略提前终止的页面","pages","p.last!==last","false","J03"],
  ["不核对翻页前总数","pages","m.total_before!==total","false","J03"],
  ["不核对翻页后总数","pages","m.total_after!==total","false","J03"],
  ["原始页被改写仍放行","pages","if(expected&&digest(data)!==expected)","if(false)","J03"],
  ["每页实际行数不符仍合并","pages","if(rows.length!==p.rows)","if(false)","J03"],
  ["拿转换后字段伪装原始页","pages","if(rows.some(x=>x&&Object.hasOwn(x,'source_fields')))","if(false)","J05"],
  ["漏报原始页合计数与全库数不符","pages","if(pageRows.length!==total)","if(false)","J08"],
  ["放过不同名称的重复页内容","pages","hashes.has(sum)","false","J05"],
  ["目录里有未登记的 JSON 页仍合并","pages","if(extras.length)","if(false)","J05"],
  ["未核对工具自身的分页标记","lib","obj[key]!==!page.last","false","J05"],
  ["忽略中途无下一页游标","lib","!!obj[key]===page.last","false","J05"],
  ["忽略页内总数和外部二次计数矛盾","lib","if(obj?.total!=null&&obj.total!==page.total)","if(false)","J05"],
  ["分页和全量单文件同时提供也继续","kb","if(!!o.pages===!!o.kb)","if(false)","J08"],
  ["跨页记录缺内部编号仍转换","kb","if(o.pages&&rb.items.some(x=>!x.internalId))","if(false)","J05"],
  ["单文件转换放过重复内部编号","kb","if(rb.duplicateInternal.length)throw","if(false)throw","J04"],
  ["制卡错链只在当次报错，不登记停机","kb","const mismatch=(cardStep&&C.wrongLanding(runDir()))","const mismatch=false","G16"],
  ["回看错链只报错，不登记停机","kb","||(reviewStep&&C.wrongLanding(runDir(),true))","||false","G21"],
  ["报告复核覆盖已提交原件","kb","if(hasCommit(run))out('本轮已提交","if(false)out('本轮已提交","K07"],
  ["提交后不再阻止替换私有记录","kb","      if(hasCommit(run)){","      if(false){","V10"],
  ["只看轮次编号，允许改动底账后继续执行","kb","||digest(ledger)!==event.ledger_hash","||false","K09"],
  ["入夹前忽略验收正文被替换","kb","||receipt.report_hash!==hash(readText(path.join(run,'acceptance.md')))","||false","K06"],
  ["合并答复未提示另行申请授权","kb","if(/添加到.*收藏夹/.test(quote))","if(false)","K01"],
  ["未答复时当作已拒绝并通过入夹验收","filing","if(raw===null&&declined)","if(raw===null)","K08"],
  ["只认写库回复，忽略另行持久登记的拒绝入夹决定","filing","s.events.findLast(e=>e.run_id===s.run_id&&e.type==='decline')??(forbidsFiling","null??(forbidsFiling","K01"],
  ["把同意误作拒绝记录","filing","if(!declines(options.quote))","if(false)","K01"],
  ["跨轮次未决点击放行","filing","if(s.pending.size>0)","if(false)","K04"],
  ["别轮核实现状后沿用过期授权","filing","other?.seq??0","0","K04"],
  ["核实未加上仍复用原授权","filing","const revoked=results.findLast(e=>!e.added)?.seq??0;","const revoked=0;","K02"],
  ["恢复后未重新授权就允许下一条","filing","const epoch=Math.max(s.epoch,revoked","const epoch=Math.max(0,revoked","K03"],
  ["重新授权名单出现已添加作品","filing","const items=current?candidates:left;","const items=current?candidates:actions;","K02"],
  ["重新提问把已回读的作品也标为拟添加","filing","const lines=displayFiling(filing,ctx.resolved)","const lines=displayFiling(filing)","K02"],
  ["完成回执仍把已完成作品列成拟添加","filing","...displayFiling(filing,ctx.resolved,declined)","...displayFiling(filing)","K02"],
  ["断线后未核实勾选即默认为已添加","filing","const added=observation(run,data,r,pending.folders,reconcile?'inspect':'added');","const added=reconcile?true:observation(run,data,r,pending.folders,'added');","K02"],
  ["核实没加上后错误提示已经补记","filing","if(!added)return","if(false)return","K02"],
  ["仅核对已选夹，未选夹被改名仍通过","filing","if(!multi(o.panel)||!samePanel(o.panel,folders))","if(!multi(o.panel))","K05"],
  ["非全量盘点不要求逐项面板证据","filing","if(extraPanel||x.panel!==undefined)","if(false)","F10"],
  ["不显示真实目标夹依据","filing","target_source:seen.has(x.target_id)?'盘点':'逐项面板'","target_source:'逐项面板'","K05"],
  ["允许面板行无布尔勾选状态","filing","||typeof row.checked!=='boolean'","||false","K05"],
  ["回读只有原勾选却当作成功","filing","if(!reconcile&&(after?!added:!prior))","if(false)","F07"],
  ["断线只读核实被错误地当作点击后的常规回读","filing","const reconcile=cmd==='folder-reconcile';","const reconcile=false;","K03"],
  ["漏引号截断原话时忽略后半句","kb","if(cmd!=='ledger'&&rest.length)","if(false)","G22"],
  ["后一个同名参数覆盖前一条用户回复","kb","if(seenOptions.has(token.name))","if(false)","G22"],
  ["只核对落地地址而不登记原链接串号的停止事件","checks","if(!review&&source?.id&&source.id!==row.id)","if(false)","G23"],
  ["末行之后追加的问题也放行","checks","  const last=asked.replace(/\\r?\\n$/,'').split(/\\r?\\n/).at(-1);","  const last=asked.split(/\\r?\\n/).find(s=>s===writingQuestion(plan))??asked;","G24"],
  ["写入之前就允许做写入核对","kb","if(phase!=='before')approved(run,false);","","红线 没有入库确认"],
  ["将 JSON 对象键的顺序变化误判为夹名或编号变化","filing","digest(directory({folders}))","digest([...folders].sort(byId))","K10"],
  ["回看只认是否勾选，取消具体观察核实","checks","!credible(got.seen,'review')","false","Q01"],
  ["所有回看题复用同一句话仍然通过","checks","if(new Set(shapes).size!==shapes.length)","if(false)","Q02"],
  ["只换时间和序号的回看观察也放行","observations","observationKey(v).replace(/第?[\\d零一二两三四五六七八九十百]+(?:分|秒|页|段|张|条|处|个|题)?/g,'')","observationKey(v)","Q02"],
  ["只查逐字相同的题干，放行带前缀复述","observations","if(!claim||!rest.includes(claim))return false;","return !!claim&&rest===claim;","Q03"],
  ["未去掉成对引号内的字幕原话","observations","clean(v).replace(quoted,'')","clean(v)","Q04"],
  ["取消末尾观察的通用核实","evidence","const doubt=s=>!credible(s,'watch');","const doubt=s=>false;","Q04"],
  ["只按字数接收文章有疑问的文末依据","articles","!credible(w.end_evidence,'watch')","false","Q04"],
  ["取消账号本人依据的通用核实","state","credible(settledText(a.evidence),'account')","true","Q05"],
  ["删除账号推测用语看起来","observations","|看起来|看上去|","|看上去|","Q05"],
  ["昵称与头像相互矛盾时仍不停机","state","(?:头像|昵称|用户名).{0,4}","(?:头像|用户名).{0,4}","Q05"],
  ["取消恢复时复核与解除依据判断","state","!credible(evidence.evidence,'recovery')","false","Q06"],
  ["账号判断不再辨别推测解除","observations","|应该|似乎|好像|","|似乎|好像|","Q06"],
  ["旧卡缺项忽略逐张核实依据","checks","credible(y.evidence,'legacy')","true","Q07"],
  ["只检查多命中依据是否非空","checks","!credible(matches[0].evidence,'search')","!str(matches[0].evidence)","Q08"],
  ["来不及核实仍算实际所见","observations","|来得及|能|","|能|","Q01"],
  ["忽略异常文字滑块","state","const signs=['滑块',","const signs=[","Q09"],
  ["忽略异常文字安全验证","state","'安全验证',","","Q09"],
  ["忽略异常文字身份验证","state","'身份验证',","","Q09"],
  ["忽略异常文字操作频繁","state","'操作(?:过于|太|过)?频繁',","","Q09"],
  ["忽略异常文字风控","state","'风控',","","Q09"],
  ["忽略异常文字人机校验","state","'人机(?:校验|验证|检测)',","","Q09"],
  ["忽略异常文字限流","state","'限流',","","Q09"],
  ["忽略异常文字请稍后再试","state","'请稍后再试',","","Q09"],
  ["删除登录过期文字检查，盲信布尔值","state","|登录.{0,2}过期|登录失效","|登录失效","Q09"],
  ["不看现场位置所示的验证弹窗","state","const raw=[a?.page_location,a?.evidence]","const raw=[a?.evidence]","Q10"],
  ["私有设置页出现异常仍继续登记","privacy","if(verificationWarning({page_location:","if(false&&verificationWarning({page_location:","Q10"],
  ["入夹现场跳过文字型风控提示","filing","const danger=accountIncident(o);","const danger=null;","K11"],
  ["示例和虚构资料也算有效","privacy","if([e.space_id,e.space_name,e.page_text,source.raw].some(v=>/虚构|fixture|space-example|示例私有库/i.test(v??'')))","if(false)","Q11"],
  ["示例空间编号也算有效","privacy","/虚构|fixture|space-example|示例私有库/i","/虚构|示例私有库/i","Q11"],
  ["配置里登记文案名单不再报错","muse","if(['private_texts','fixture_p","if(false&&['private_texts','fixture_p","Q12"],
  ["只看填写内容，不看原件里的虚构字样","privacy","[e.space_id,e.space_name,e.page_text,source.raw].some","[e.space_id,e.space_name,e.page_text].some","Q11"],
  ["跨轮拦截退回只检查同一作品","filing","if(s.pending.size>0)","if(s.pending.has(r.id))","T01"],
  ["底账写完事件未写便误报已提交","kb","if(prior){","if(intent)return out('本轮已提交');\n      if(prior){","T03"],
  ["中断后跳过补记提交事件","kb","append(active,'commit',{...summary,intent_id:prepared.id});","if(!intent)append(active,'commit',{...summary,intent_id:prepared.id});","T03"],
  ["重试时重复写入已落盘的底账","kb","if(actual===original)writeJSON(file,ledger);","writeJSON(file,ledger);","T03"],
  ["已登记但尚未提交时不冻结本轮","kb","if(unfinished?.run_id===runId(run)&&","if(false&&","T03"],
  ["中断后允许使用 ledger 覆盖底账","state","if(s.unfinished)bad('有未完成的底账提交","if(false)bad('有未完成的底账提交","T04"],
  ["恢复只补事件，不补中断前未写的底账","kb","if(actual===original)writeJSON(file,ledger);","if(!intent&&actual===original)writeJSON(file,ledger);","T04"],
  ["中断后不比较当前底账与前后快照","kb","(actual!==original && actual!==expected)","false","T05"],
  ["恢复仅核对报告和输入，忽略验收记录本身","kb","||intent.acceptance_hash!==accepted","","T06"],
  ["底账已被改动仍提交本轮","kb","if(!intent && actual!==original)","if(false)","T07"],
  ["提交后只凭轮次号重放成功结果","kb","prior.ledger_hash!==actual||current.run_id!==s.run_id","current.run_id!==s.run_id","T07"],
  ["跳过写入前最后一次底账比对","kb","||digest(readJSON(file))!==actual","","T08"],
  ["写后底账未核对即登记提交","kb","if(digest(readJSON(file))!==expected)","if(false)","T08"],
  ["原轮次提交中断后放行其他轮次提交","kb","if(intent && intent.run_id!==s.run_id)","if(false)","T09"],
  ["事件索引落后时擅自截去末次事件并放行","state","if(!head||head.seq!==files.length)damaged();","if(head&&head.seq<files.length)files.length=head.seq;","T10"],
  ["盘点对账的硬错误不再拦下一步","kb","if(p.length)throw new UserError('前一步还有必须解决的问题","if(false)throw new UserError('前一步还有必须解决的问题","例1"],
  ["差异不写进唯一的问题","checks","同意${bundle(plan.differences?.count)}向","同意向","W02"],
  ["盘点差异不汇总到入库前","checks","const issues = [...inventory.issues,...targets.issues,...c.issues];","const issues = [...targets.issues,...c.issues];","W02"],
  ["对账差异不汇总到入库前","checks","const issues = [...inventory.issues,...targets.issues,...c.issues];","const issues = [...inventory.issues,...c.issues];","W02"],
  ["只点名一部分差异也放行","decisions","  if(missing.length)return {problem:'差异 '+missing.join('、')+' 没有答复'};","","G01"],
  ["按种类接受时忽略其他差异","decisions","      if(!kinds.every(k=>k===kind))return why('只覆盖一部分差异，其余没有答复');\n","","W03"],
  ["旧的分阶段参数静默忽略","kb","if(o.stage!==undefined||o.accept!==undefined){","if(false){","W04"],
  ["停机后整理命令仍提示继续","kb","    const s=state(runDir()).stopped;\n    if(s){error(","    const s=state(runDir()).stopped;\n    if(false){error(","W10"],
  ["确认之后停过机也能首次写入","kb","if(C.loadConfirmation(run).epoch!==s.epoch&&","if(false&&","V11"],
  ["空间编号不写进问题","checks","（空间编号 ${plan.target.space_id}）","","B02"],
  ["字段配置变化不再使确认失效","checks","mapping_hash:configHash,","","W11"],
  ["手填可见范围不再拒绝","checks","if('visibility' in t||'final_privacy_check' in p)","if(false)","G07"],
  ["核对码可以重复使用","privacy","  if(trail(s).some(x=>x.type==='privacy'&&x.code===e.code))fail(","  if(false)fail(","V06"],
  ["核对码不限时","privacy","  if(Date.now()-at>WINDOW)fail(","  if(false)fail(","V06"],
  ["旧资料可以重复登记","privacy","  if(from.some(x=>fs.statSync(x).mtimeMs+2000<at))fail(","  if(false)fail(","V06"],
  ["不核对领取的核对码","privacy","||e.code!==issued.code)fail(",")fail(","V06"],
  ["不核对平台原件中的空间编号","privacy","  if(!numbered(source,e.space_id)||!source.texts","  if(!source.texts","V02"],
  ["补写的页面文字也能通过","privacy","    if(e.page_text)fail(","    if(false)fail(","V02"],
  ["原件里没有所填文字也通过","privacy","    if(!source.texts.some(s=>plain(s).includes(plain(e.page_text))))fail(","    if(false)fail(","V02"],
  ["页面原件的反证被忽略","privacy","    if(mixed.length)fail(","    if(false)fail(","V02"],
  ["只有分享名单也算私有","privacy","(!found.audience.length||!found.open.length)","(!found.audience.length&&!found.open.length)","V02"],
  ["看不懂的分享状态当作私有","privacy","  if(found.unknown.length)fail(","  if(false)fail(","V02"],
  ["平台原件显示公开却不停机","privacy","  if(found.length)incident(","  if(false)incident(","V03"],
  ["分享名单有人却不算公开","privacy","if(list)note(list.length?'exposed':'audience');","if(list)note('audience');","V03"],
  ["忽略成员人数","privacy","else if(n>1)seen.exposed.push(","else if(false)seen.exposed.push(","V03"],
  ["把没有分享给任何人误报为公开","privacy","(?:(?:给|向|到)(?:任何人|别人|他人|其他人))?","","V04"],
  ["多个空间时不区分是哪一个","privacy","  return own??(others?[]:root);","  return others?[]:root;","V05"],
  ["依据类型可以中途更换","privacy","  if(before&&before.basis!==e.basis)fail(","  if(false)fail(","V08"],
  ["展示清单时不限核对时间","privacy","  if(recent&&(age>","  if(false&&(age>","V07"],
  ["首次写入不要求刚刚核对","kb","privacyProof(run,'write',{current:true,recent:true,consume:true});","","G08"],
  ["终验之后再核对过仍用旧终验","privacy","  if(phase==='final'&&latest.id!==event.id)fail(","  if(false)fail(","V09"],
  ["提交后不再查看新的外露迹象","kb","        if(o.evidence!==undefined)screenPrivacy(run,o.evidence);\n","","V10"],
  ["保存的平台原件被改也不察觉","privacy","digest(fs.readFileSync(x))!==e.source_sha256?.[i]","false","G07"],
  ["导出复算也算搜索通过","checks","/复算|推算|导出|脚本|本地计算/.test(r.entry)","false","W08"],
  ["门面搜索也算搜索通过","checks","  else if (/门面|3D/i.test(r.entry)) bad(","  else if (false) bad(","W08"],
  ["没有重新打开也算回看","checks","    else if (got.reopened !== true) bad(","    else if (false) bad(","W09"],
  ["按之前记录填写也算观察","observations","uncertainWords.test(signal)||assumed.test(signal)||","uncertainWords.test(signal)||","W09"],
  ["无链接旧卡同题不提醒","checks","    for (const y of before.noId) if (titleKey(y.title)","    for (const y of []) if (titleKey(y.title)","W05"],
  ["标题截断当作不同标题","checks","  if (clipped(it.title,w.title)) warns.push","  if (false) warns.push","W06"],
  ["忽略拖动拼图","state","'拼图',","","Q09"],
  ["忽略安全检测","state","'安全检测',","","Q09"],
  ["忽略短信校验","state","'短信(?:校验|验证)',","","Q09"],
  ["已解除的提示仍误停","state",".replace(absent,'').replace(cleared,'')",".replace(absent,'')","Q10"],
  ["已写入但验收未完成说成没写","kb","const partial=compared&&wrote?","const partial=false?","W09"],
  ["不认 share 里的 people 名单","privacy","people.test(name)&&(inside||audience.test(outer))","false","V13"],
  ["单独出现的 people 也当作分享名单","privacy","people.test(name)&&(inside||audience.test(outer))","people.test(name)","V13"],
  ["公开链接对象里有网址却不停机","privacy","url&&/public|公开/.test(name)||","","V13"],
  ["公开链接对象已开启却不停机","privacy","||flat.some(([,x])=>x===true))?'exposed'",")?'exposed'","V13"],
  ["公开链接对象里看不懂的值也放行","privacy","if(flat.every(([,x])=>shut(x)))note('open');","if(!url)note('open');","V13"],
  ["公开链接为空时不算依据","privacy","if(flat.every(([,x])=>shut(x)))note('open');","if(false)note('open');","V13"],
  ["不认 nobody","privacy","typeof v==='string'&&nobody.test(plain(v))||","","V13"],
  ["分享对象写成任何人时不停机","privacy","(exposed(v)||reach.test(plain(v)))","reach.test(plain(v))","V13"],
  ["分享对象写成邮箱时不停机","privacy","(exposed(v)||reach.test(plain(v)))","exposed(v)","V13"],
  ["分享数组不当作名单","privacy","||sharing.test(name)&&Array.isArray(v)","","V13"],
  ["按名称生成的标识也算编号","privacy","String(v)===id&&!derived.test(k)","String(v)===id","V14"],
  ["编号只写开头几位也通过","privacy","String(v)===id&&!derived.test(k)","String(v).includes(id)&&!derived.test(k)","V14"],
  ["页面文字里的标识也算编号","privacy","whole(s,id)&&!derived.test(","whole(s,id)||!derived.test(","V14"],
  ["页面文字里截短的编号也通过","privacy","whole(s,id)&&!derived.test(","s.includes(id)&&!derived.test(","V14"],
  ["两份原件不核对是否同一空间","privacy","  if(source.linked===false)fail(","  if(false)fail(","V14"],
  ["第二份缺失时不看第一份里的外露","privacy","  halt(run,e,from);\n","  halt(run,e,complete?from:[]);\n","V14"],
  ["第二份里的外露不看","privacy","  halt(run,e,from);\n","  halt(run,e,from.slice(0,1));\n","V14"],
  ["列表里别的空间公开也误停","privacy","  return own??(others?[]:root);","  return own??root;","V14"],
  ["第二份原件缺失也照常登记","privacy","complete:files.length===names.length","complete:files.length>0","V14"]
];

// 仅缓存同一源码树、同一 Node 运行时、实际全套成功的记录。失败、中断和缺日志都不复用。
const args=process.argv.slice(2),named=arg=>{
  const i=args.indexOf(arg);
  if(i===-1)return null;
  if(!args[i+1]||args[i+1].startsWith('--'))throw new Error(arg+' 缺少参数');
  return args.splice(i,2)[1];
};
const flag=key=>{const i=args.indexOf(key);if(i===-1)return false;args.splice(i,1);return true;};
const shard=named('--shard'),cache=named('--cache'),baseOnly=flag('--baseline-only'),preflight=flag('--check');
const spec=shard?.match(/^([1-9]\d*)\/([1-9]\d*)$/);
const [part=1,parts=1]=spec?spec.slice(1).map(Number):[];
if((shard&&!spec)||part>parts||parts>changes.length||args.some(id=>!/^M\d{2,}$/.test(id)))throw new Error('用法 node tests/mutations.mjs [--shard 1/4] [--cache 目录] [--baseline-only|--check] [M01 M02 …]');
const pack=['scripts','tests','references','config','SKILL.md'];
const sha=data=>createHash('sha256').update(data).digest('hex');
function tree(root) {
  const walk=n=>fs.statSync(path.join(root,n)).isFile()?[[n,sha(fs.readFileSync(path.join(root,n)))]]:
    fs.readdirSync(path.join(root,n)).sort().flatMap(k=>walk(n+'/'+k));
  return sha(JSON.stringify(pack.flatMap(walk)));
}
const source=tree(src),node=[process.version,process.platform,process.arch,process.env.DYKB_TEST_PROCESS??''].join('/'),key=sha(JSON.stringify([source,node]));
const idFor=i=>'M'+String(i+1).padStart(2,'0');
const selected=changes.map(([desc,script,from,to,pattern],i)=>({id:idFor(i),desc,script,from,to,pattern,i})).filter(x=>
  x.i%parts===part-1&&(!args.length||args.includes(x.id)));
if(!selected.length||args.some(id=>!selected.some(x=>x.id===id)))throw new Error('没有对应的变体，或不属于所选分片');
const changedFiles=new Map();
for(const {id,script,from,to,pattern} of changes.map(([desc,script,from,to,pattern],i)=>({id:idFor(i),script,from,to,pattern}))){
  const text=fs.readFileSync(path.join(src,'scripts',script+'.mjs'),'utf8');
  if(!from||from===to||text.split(from).length!==2)throw new Error(id+' 变体替换位置不唯一，未执行');
  const key=script+':'+sha(text.replace(from,()=>to));
  if(changedFiles.has(key))throw new Error(id+' 与 '+changedFiles.get(key)+' 生成完全相同的变体，不得重复计数');
  changedFiles.set(key,id);
  new RegExp(pattern);
}
console.log('源码 SHA-256 '+source+'，Node '+node+'，分片 '+part+'/'+parts+'，选中 '+selected.length);
if(preflight){console.log('替换位置唯一，改后文件不重复，共 '+changedFiles.size+' 个变体，尚未执行');process.exit(0);}
const output=process.env.DYKB_TEST_LOGS?path.resolve(process.env.DYKB_TEST_LOGS):null;
if(output)fs.mkdirSync(output,{recursive:true});
const run=(dir,pattern)=>{
  const result=spawnSync(process.execPath,pattern?['--test','--test-reporter=tap','--test-name-pattern='+pattern,'tests/selftest.mjs']:['tests/run.mjs','all'],
    {cwd:dir,encoding:'utf8',timeout:600000,maxBuffer:16*1024*1024});
  if(result.error)throw result.error;
  const tap=result.stdout+'\n'+result.stderr;
  const fails=[...tap.matchAll(/^not ok \d+ - (.+)$/gm)].map(m=>m[1].trim());
  const count=Number(tap.match(/^# tests (\d+)$/m)?.[1]??0);
  const crash=/\b(?:SyntaxError|TypeError|ReferenceError|RangeError|ERR_TEST_FAILURE|ENOENT|MODULE_NOT_FOUND)\b/.test(tap);
  const assertions=(tap.match(/code: 'ERR_ASSERTION'/g)??[]).length;
  if(!count||result.signal||crash||!/^# skipped 0\r?$/m.test(tap)||!/^# cancelled 0\r?$/m.test(tap)||
      result.status!==0&&(!fails.length||assertions!==fails.length)||result.status===0&&fails.length)
    throw new Error('未获得可归因的测试结果，不能记为检出\n'+tap.slice(-2400));
  return {count,fails,code:result.status,tap};
};
function baseline(){
  const p=cache?path.resolve(cache,key+'.json'):null,t=cache?path.resolve(cache,key+'.tap'):null;
  if(p&&fs.existsSync(p)&&fs.existsSync(t)){
    const record=JSON.parse(fs.readFileSync(p,'utf8')),tap=fs.readFileSync(t,'utf8');
    if(record.source===source&&record.node===node&&record.hash===sha(tap)&&record.count>0&&record.code===0&&
      Number(tap.match(/^# tests (\d+)$/m)?.[1])===record.count&&Number(tap.match(/^# pass (\d+)$/m)?.[1])===record.count&&
      ['fail','skipped','cancelled'].every(x=>new RegExp('^# '+x+' 0\\r?$','m').test(tap))){
      console.log('复用同一源码与运行时的成功基线 '+record.count+' 项，日志 SHA-256 '+record.hash);
      return record;
    }
    throw new Error('基线缓存损坏，不复用。请使用新的缓存目录。');
  }
  const result=run(src);
  if(result.code!==0&&output)fs.writeFileSync(path.join(output,'failed-baseline.tap'),result.tap,{flag:'wx'});
  if(result.code!==0||tree(src)!==source)throw new Error('基线测试失败或源码变化，停止变体试验 '+result.fails.join('、'));
  const record={source,node,count:result.count,code:0,hash:sha(result.tap)};
  if(cache){
    fs.mkdirSync(cache,{recursive:true});
    fs.writeFileSync(t,result.tap,{flag:'wx'});fs.writeFileSync(p,JSON.stringify(record,null,2)+'\n',{flag:'wx'});
  }
  console.log('完整基线通过 '+record.count+' 项，日志 SHA-256 '+record.hash);
  return record;
}
const base=baseline();
if(baseOnly)process.exit(0);
const parent=fs.mkdtempSync(path.join(os.tmpdir(),'dykb-mut-'));
let caught=0,missed=0,invalid=0;
const list=[];
const save=(name,data)=>{if(output)fs.writeFileSync(path.join(output,name),data,{flag:'wx'});};
try{
  for(const {id,desc,script,from,to,pattern} of selected){
    const dir=path.join(parent,id);
    try{
      fs.mkdirSync(dir);
      for(const name of pack)fs.cpSync(path.join(src,name),path.join(dir,name),{recursive:true});
      if(tree(dir)!==source)throw new Error('副本与基线源码不同');
      const file=path.join(dir,'scripts',script+'.mjs'),orig=fs.readFileSync(file,'utf8');
      fs.writeFileSync(file,orig.replace(from,()=>to));
      if(spawnSync(process.execPath,['--check',file]).status!==0)throw new Error('语法无效，未计为检出');
      let r=run(dir,pattern),full=false;
      if(r.code===0){save(id+'.target.tap',r.tap);full=true;r=run(dir);}
      save(id+'.tap',r.tap);
      if(r.code!==0&&!r.fails.some(name=>new RegExp(pattern).test(name)))
        throw new Error('失败的用例与目标不符，本项不计为检出 '+r.fails.join('、'));
      const status=r.code===0?'未检出':'检出';
      if(r.code===0)missed++;else caught++;
      list.push({id,desc,key:script,from,to,pattern,status,full,count:r.count,failed:r.fails,log_sha256:sha(r.tap)});
      console.log([id,status,desc,full?'全套':'定向',r.count,r.fails.join(' / ')].join(' | '));
    }catch(e){
      invalid++;list.push({id,desc,status:'无效',reason:e.message});console.error(id+' 无效 '+desc+' '+e.message);
    }
  }
}finally{
  fs.rmSync(parent,{recursive:true,force:true});
}
save(shard?'index-'+part+'-of-'+parts+'.json':'index.json',JSON.stringify({source,node,part,parts,base,results:list},null,2)+'\n');
console.log('变体 '+(caught+missed+invalid)+'，检出 '+caught+'，未检出 '+missed+'，无效 '+invalid);
if(missed||invalid||!list.length||tree(src)!==source)process.exitCode=1;
