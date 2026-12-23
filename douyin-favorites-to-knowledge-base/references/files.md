# 本地文件与字段

工作目录放在用户允许、能长期保留的私有位置。每个知识库使用独立目录。不要把数据放进将来要分享的 Skill 包。全部样例都是虚构数据。每个空间固定使用同一个根目录。不要复制、迁移或删除轮次来重置状态。2.2.0 及更早的轮次不能续写，先用全量导出更新底账，再用 `init` 新开一轮。

```text
<工作目录>/
  ledger.json                  已核对作品、无链接名单和最近提交记录
  control/workspace.json       工作目录标识和真实路径
  control/registry/            由 init 独占登记的各轮次
  control/events/              仅追加的停机、恢复、证据、首张、提交前登记、提交、授权和未决点击记录
  control/head.json            与最后事件对应的序号和摘要
  runs/<本轮>/
    run.json                   本轮随机编号、版本、路径和工作目录标识
    stop-question.json         触发停机的问题。先查 status，旧问题不能用于下一次恢复
    privacy/before.json        展示清单前的核实结果，24 小时内有效
    privacy/write.json         首次写入前的核实结果，10 分钟内有效，只能使用一次
    privacy/resume.json        本次回读的核实结果，绑定本次导出，只能使用一次
    privacy/final.json         交付前的核实结果，绑定 readback-after.json 与当前确认
    privacy/sources/           登记时由脚本留存的平台原件，禁止修改
    params.json                init 生成，按实际填写
    inventory.json             盘点输入
    targets.json               只读对账输入
    batches/001.json           卡片与跳过项，逐批保存
    filing.json                仅在有两端请求且提交底账后，准备已有夹与逐条目标
    folder-request.json        folder-plan 生成的待添加清单与单独原问题
    folder-approval.json       单独授权、问题、原话、版本和时间
    filing-evidence/           现场和回读，后续尝试按作品编号、次数和 before 或 after 区分
    folder-decline.json        用户明确拒绝时才生成，保留拒绝原话
    folder-receipt.json        独立入夹核查结果，含已核对、未完成和拒绝记录
    readback-before.json       写前全量导出
    readback-after.json        写后全量导出
    ledger-snapshot.json       当前轮次的底账副本
    confirmation.json          入库前唯一一次确认，含问题、原话、所接受的差异、时间和清单版本
    legacy-pending.json        plan 生成的写前旧卡缺项表，不改原表
    legacy-review.json         把待核表复制到此，只填逐卡核实依据
    write-plan.json            必备，含目标、数量、分类、差异、私有依据、内容摘要和唯一的问题
    first-write.json           每轮新增即使仅 1 张也需由 resume 留证
    first-readback.json        首张后全库原始快照，扩展名沿用导出格式
    rendered/manifest.json     本次可用的本地正文目录
    rendered/<作品ID>.json     本次逐字段写入值，和 manifest 中的摘要对应
    rendered/<作品ID>.md       render 生成的完整正文
    sample.json                抽题与版本记录
    sample-review.json         自动生成的空白回看表，实际回看后填写
    search-results.json        自动生成的空白搜索表，实际搜索后填写
    acceptance.md              供人核对的验收清单
    acceptance.json            完整检查明细和验收记录版本
```

方案和输入文件用 UTF-8。作品和收藏夹 ID 始终用字符串，Muse 原始导出中的内部编号保留平台原类型，登记或引用时按字符串。原始分页逐字节保存，`convert --pages` 的清单见 `references/kb-platform.md`。手工只填真实输入、现场观察、用户答复对应的命令参数和空白答题表。不要编辑程序记录或用示例冒充。发现只追加记录缺失、损坏或并发冲突，停止并人工核对，不能删除文件重试。

## 确认、新增和实际回读

- `confirmation.json` 保存 `run_id`、`approval_id`、`asked`、`quote`、`at`、`epoch` 和 `seal`，另按 D1、D2 保存所接受差异的种类、对象、数量和说明。提问与原话不做清洗或改写。问题末行必须逐字等于当前 `plan` 输出的 `question`，其中有清单编号、差异项数和编号、空间全名、空间编号以及新增、扩写、合计三项张数。用户答“同意”即同时接受问题里写明的差异，只答应一部分就不成立。`gate` 会从原始输入重新核对，任一项漏记、调序或内容变化都需重新展示并询问。不手改记录。
- `write-plan.json` 的 `new` 列新增作品 ID。`update`、`changes` 在可执行计划中均为空。扩写已锁定，不提供解锁选项。`question` 的编号取不含本字段的计划内容摘要。计划有变，重新生成、展示并等待对应的真实回复。 `run_id`、`before_privacy`、`before_pages`、`mapping_hash` 和 `filing.mode` 分别约束轮次、写前私有核实、分页来源、字段配置和本轮请求范围。
- `manifest.json` 的 `plan` 对应本轮计划。从入库确认起 `write-plan.json` 必须存在并与当前计划一致。补核旧卡或改动写入内容后先重跑 `plan`，再展示给用户。原计划文件被修改或渲染后丢失时不得继续。每卡 `fields_digest` 和 `digest` 分别校验分字段 JSON 和完整正文。`verify`、`resume` 只读这些文件，发现缺失、内容变动或清单不符时，先停下查明原因，再显式运行 `render`。计划变化时须先取得新的确认。
- 先正式写 1 张，用写后**全量**实际导出先完成 `privacy --phase resume` 的领码和登记，再用同一份文件运行 `resume`。该 ID 必须显示为已核对，检查其余项目是否符合写前状态。不得用待写文件代替导出或把“仍待写”解释成已核对。
- 任意新增计划中恰好 1 张正确、其余未写且旧卡零变化时，`resume` 创建 `first-write.json` 和一份独立的 `first-readback.json` 全库快照。记录含 `run_id`、`resume_proof`、`plan_hash`、`approval_hash`、`work_id`、`internal_id`、`export_sha256`、`ext`、`at` 和 `seal`。工作目录另存独立摘要。后续回读可另用文件或重用导出路径，不得改写快照。每次重新核对全部证据，不允许补造、替换或跨轮沿用。快照包含全部私有资料，仅保存在该轮私有目录，禁止发给别人。缺证据、仅剩其中一个文件或计划改变都先停下核实。

## 参数
以下是用户本轮已要求两端归类的示例。实际 `init` 默认只整理 Muse。示例未填空间授权和证据，不能直接放行。

```json
{
  "scope":"指定收藏夹“运营”",
  "expected_count":1,
  "depth":"标准卡",
  "materials":[],
  "filing":{"mode":"both"},
  "target":{
    "platform":"Muse",
    "space_id":"space-example","space_name":"示例私有库",
    "mode":"existing_space",
    "existing_categories":["内容运营"]
  },
  "authorizations":{"new_space":"","existing_space":"","organize_folders":"","delete_space":""},
  "cards_without_link":[]
}
```

预期数不明填 null。`target.mode` 为 `existing_space` 或 `new_space`，对应授权栏原样记录明确同意并入或新建的回复。须写真实空间编号和完整名称。本轮没有明确提出抖音入夹时保持 `filing.mode=muse_only`。仅在本轮请求两端归类时用 `both`。旧 `organize_folders` 无效。`cards_without_link` 由底账带入，空链接资料用 `muse:内部编号`，也兼容唯一标题。其他网站资料须在编号后另加真实制表符和完整原链接。

## 私有和停止证据

每次核对先运行 `privacy --phase <阶段>` 领取一次性核对码，再打开平台核实，把平台原件另存为文件，然后在 10 分钟内用 `--evidence` 登记。核对记录有两种写法，按平台实际情况选一种，全程保持同一种。

页面直接写明仅本人可见时：

```json
{"code":"领取的核对码","basis":"page_text","space_id":"space-example","space_name":"示例私有库","same_account":true,"page_location":"空间设置的可见范围","page_text":"","source_file":"visibility.txt","note":""}
```

页面没有这句话，但能看到分享设置时：

```json
{"code":"领取的核对码","basis":"share_state","space_id":"space-example","space_name":"示例私有库","same_account":true,"page_location":"空间分享设置","source_file":"sharing.json","note":""}
```

- `source_file` 相对核对记录所在的目录，可为平台原样返回的 JSON，或另存的页面文字（txt、md、html）。截图无法由脚本核对。
- 编号、名称和分享状态不在同一次返回时，`source_file` 放带分享状态的那份，另加 `"id_file":"list.json"` 放带编号和名称的那份。两份都须是 JSON，且 `source_file` 里要有 `id_file` 中本空间的编号或 slug，用来证明说的是同一个空间。
- 原件保存时间必须晚于领码，里面必须能在编号字段找到本空间的完整编号，并找到完整名称。slug、网址和名称里的字样不算编号。
- `page_text` 只填原件里有的当前设置值，并且本身就写明仅本人可见。页面上没有的文字不能补写，改用 `share_state`。原件同时列出“所有人可见”等其他选项时，脚本分不清选中的是哪一项，须只保存当前设置值。
- `share_state` 不填 `page_text`。原件须同时有分享名单为空和没有公开链接两项，或有取值为私有的可见范围字段。只有一项、字段看不懂、取值未知都不通过。
- `note` 可省略。时间、轮次、阶段、判断依据和摘要由脚本生成。示例编号和名称不能用于真实核对。

| 阶段 | 何时做 | 有效期 |
|---|---|---|
| `before` | `plan` 展示清单前 | 24 小时，过期须重新核实并重新展示 |
| `write` | 用户确认后、`render` 前 | 10 分钟，用一次 |
| `resume` | 首张和每批写后，另传 `--readback` | 10 分钟，用一次 |
| `final` | 全部验收后、`report` 前 | 10 分钟内完成 `commit`，且必须是最近一次核对 |

领了码没有登记，或登记失败，此前所有写入、验收和提交许可都暂停，直到重新核实通过。账号不符、出现验证提示或原件显示对外可见时直接停机，格式写错也不影响停机。提交后再核对只用于发现外露，不替换原记录，此时不用领码，直接用 `--evidence` 传入新资料。`params.json` 里不再填写 `target.visibility` 和 `final_privacy_check`，出现时须删除。

停机立即停止所有轮次，用 `status` 查询未决作品及原轮次。恢复问题与答复必须来自本次停机之后。下面的解除证据须按实际新观察填入，说明核对的是本人、异常原因和已解除的事实，不含账号名或凭据。依据必须是本人重新核实所见。仍有异常、待确认、猜测或仅转述“已解除”都要保持停止。

```json
{"same_account":true,"logged_in":true,"captcha":false,"evidence":""}
```

在触发轮次用 `unstop`，先恢复只读核对。已经提交的验收文件不能改写。未决动作只能在原轮次核实，剩余入夹重新展示清单并等独立授权。

## 盘点与对账

```json
{
  "taken_at":"2026-12-22 10:00",
  "account_confirmed":{"same_account":true,"logged_in":true,"captcha":false,"page_location":"本人主页的收藏页签","evidence":"已与本人核对头像一致，当前位于收藏页签"},
  "scope":"folders",
  "folders":[{
    "folder_id":"a1","name":"运营","labeled_total":1,
    "items":[{"id":"7714180452425089603","url":"https://www.douyin.com/video/7714180452425089603","title":"三步搭好选题库","author":"示例讲师","unavailable":false}],
    "scan":{"stopped_by":"bottom","rounds":[
      {"at_bottom":true,"loading":false,"new_ids":1,"height":900},
      {"at_bottom":true,"loading":false,"new_ids":0,"height":900},
      {"at_bottom":true,"loading":false,"new_ids":0,"height":900},
      {"at_bottom":true,"loading":false,"new_ids":0,"height":900},
      {"at_bottom":true,"loading":false,"new_ids":0,"height":900}
    ]}
  }]
}
```

- `account_confirmed` 如示例使用对象，逐项记录是否同一账号、已登录、无验证码、观察位置及与本人核对一致的依据。不得留账号名、验证码或敏感标识。
- `folders` 只列指定夹。`all` 另有 `all_list`，结构与夹内的 `labeled_total/items/scan` 相同。不得把两处条数相加。`recent` 只放新增段 `all_list`。本版不使用旧扩卡范围 `cards`。
- `labeled_total` 是页面标示数。看不到填 null。`stopped_by` 可为 `bottom`、`boundary`、`limit` 或 `abnormal`。后两种必须继续核查。没有高度时另填 `tail_ids`、`bottom_evidence`，规则见 `references/douyin-web.md`。
- 各夹 `folder_id` 不可见可写 `"待核"`，不与另一占位值冲突。同名夹仍需真实编号。失效且无链接的原始行例如 `{"title":"原记录已不可访问","unavailable":true,"reason":"页面显示作品已下架"}`。它会作为差异列进入库前的问题，由用户一并决定，脚本自动传递来源和位置，无需造 ID 或在对账表再次抄一条。
- `targets.json` 各栏互斥，排除和无法访问的项目要写 `id`、`title`、`reason`。范围内每条都要有去向。已入库项原样列入，程序判为跳过，出现 `update` 时停止，不得换成 `new` 重复写入。

```json
{
  "expected_count":1,
  "items":[{"id":"7714180452425089603","url":"https://www.douyin.com/video/7714180452425089603","title":"三步搭好选题库","author":"示例讲师","action":"new"}],
  "excluded":[],
  "inaccessible":[]
}
```

写库计划只保留 `filing.mode`，不会用抖音夹清单解锁写库。知识库提交后，`folder-request.json` 的 `rows` 列出作品、原归属、状态及主分类。`items` 只纳入尚未完成且需要添加的项目。`add` 另等明确同意，`already` 保持原状，`incomplete` 禁止添加，`muse_only` 不操作抖音。现场、回读、拒绝与恢复见 `references/folder-organizing.md`。

## 批次、导出和无链接卡

`batches/*.json` 看 `references/card-format.md`。每张卡须有来自实际页面的 `watch.opened_url`、完整发布日期、观看证据和七组字段。`audio_heard` 表示实际听到声音，听到时在 `audio_evidence` 写明依据。三类均必填 `watch.gaps` 数组与 `watch.end_seen`。完整时无缺口，末尾观察含 `at` 与 `seen`。未完整须填 `watch.note` 和具体缺口，未见末尾时 `end_seen` 填 null。未知或内部字段（如 `_previous`）一律拒绝。文章使用 `kind: "article"`、自然段总数 `paragraphs` 和 `watch.paragraphs_read`、`end_reached`、`end_evidence`。全文必须逐段覆盖并有具体文末证据。

`readback-before.json`、`readback-after.json` 和续跑导出都要覆盖整个空间。优先使用 `kb convert`，注意平台的 `id` 和作品 ID 是两个字段。`convert` 同时保留合并的 `text` 和实际原列 `source_fields`。后者按平台实际出现的列记录缺失、空值和非空值，剔除配置明确忽略的元数据。两份记录应一致。只有合并文本的旧版转换文件不能证明专用列写入成功，须从原始全量导出重新转换。下例仅演示结构，省略非必要字段，不能拿来验收。

```json
{
  "source_total":2,
  "converted_total":2,
  "cards":[
    {"internal_id":"m1","id":"7714180452425089603","url":"https://www.douyin.com/video/7714180452425089603","title":"三步搭好选题库","author":"示例讲师","published":"2026-12-01","category":["内容运营"],"risk":false,"tags":[],"text":"实际应为完整正文","source_fields":{"id":"m1","sourceUrl":"https://www.douyin.com/video/7714180452425089603","title":"三步搭好选题库","author":"示例讲师","published":"2026-12-01","category":"内容运营","tags":[],"rawMarkdown":"实际应为完整正文"}},
    {"internal_id":"m2","id":null,"url":"","title":"补充资料首页","category":["课程"],"risk":false,"tags":[],"text":"实际应为完整正文","source_fields":{"id":"m2","title":"补充资料首页","sourceUrl":"","category":"课程","tags":[],"rawMarkdown":"实际应为完整正文"}}
  ]
}
```

普通数组也可作为核对输入，无法单靠数组证明已翻完所有页面。`ledger --import` 可读 JSON、JSONL、CSV、TSV 和 GBK 中文表格。Markdown、TXT 只能抽取链接。短链需另给已人工核实的 `short,url` 两列映射。平台全量导出必须保留可回看的完整原链接及每一行，禁止用只含链接的文件冒充。

### 原生分字段导出与旧卡缺项

`config/muse-fields.json` 记录可读字段、可写字段和已核实可忽略的元数据。以下是 15 字段结构示例，所有值均为虚构，不能据此确认真实数量或授权。

```json
{
  "cards":[{
    "id":501,"title":"示例资料","author":"示例作者","category":"练习","sourceUrl":"",
    "archivedDate":"2026-12-22","createdAt":"2026-12-22T03:00:00Z","updatedAt":"2026-12-22T04:00:00Z",
    "keywords":"复核 清单","corePoints":"核对页数和条数。","steps":"先检查完整性。",
    "useCase":"批量导出\n## 局限与时效\n本例没有时间范围。","promptText":"","rawMarkdown":"","tags":[]
  }],
  "categories":[{"name":"练习","count":1}],"tags":[],"total":1
}
```

`tags: []` 是有效的无标签信息。没有 `tags` 时需要核实旧卡的标签缺项。五个正文字段均无内容时，`convert` 停止，禁止填造。按 `references/kb-platform.md` 使用保留全部原始行的导出。每张有缺项的旧卡按 `legacy-pending.json` 确认身份、缺项、版本和依据。新写卡没有这些例外。示例如下，字段版本必须来自实际输出。

```json
{"items":[{"id":"muse:501","title":"示例资料","internal_id":"501","missing":["tags"],"version":"示例不可复用","evidence":""}]}
```

`missing` 仅包括 `tags` 和 `body`。仅在 `evidence` 填重开对应卡片后看到的字段和缺项，不接受“没有打开核对”等说明，不要在文件里代填用户原话。登记后，`ledger.json` 的 `legacy_exceptions` 保留尚未修复的同一项。已确认无链接失效项保存在 `unavailable_history`，与有作品 ID 的 `items` 分开。

## 回看与搜索

`sample` 生成原题和两份空白答题表。保留顺序、ID、提问内容，在原表中填写真实观察。`matches` 用布尔值 true 或 false，null 表示未回答。`seen` 说明看到了什么，须独立于题干。只写“一致”、给题干加“看到”前缀、没看清仍填 true、所有题使用相同答案都不能通过。`opened_url` 取本次回看的最终落点。`reopened` 填 true 表示当次确实重新打开了原链接，沿用提取时的记录不算。打不开时保持 null，等能打开再核对。文章还要原样保留 `at` 段落题干，回到该段核实，并填写具体观察。格式有误先修记录，内容不符要追查同批卡。

```json
[{"id":"7714180452425089603","title":"三步搭好选题库","at":"0:40","claim":"选题先打分再排期，低于 6 分暂不制作","reopened":null,"opened_url":"","seen":"","matches":null}]
```

搜索表顶部另有 `tested_on` 和 `entry`。`tested_on` 只能填 `page`，表示在平台页面实测。`entry` 写明实际使用的搜索入口和所见，须为空间列表页搜索，不能用门面搜索。在导出数据上复算不算实测。

下例只演示单个搜索项在翻完后怎样填写。实际文件保留三项 `keywords`、一项 `risk_filter`、一项 `no_result`，使用各自的原题及真实结果。不能照抄 `sample.json` 里的预期名单当作搜索记录。

```json
{"field":"标题","keyword":"选题","reported_total":null,"total_source":"counted","all_pages_read":true,"ids":["7714180452425089603"]}
```

有额外命中时，保留全部真实 `ids`，在相应题目的 `extra_reviews` 中按 ID 写证据，每张只写一次。示例中假设第二张为额外命中，证据栏留空以防误用。

```json
{"field":"标题","keyword":"选题","reported_total":2,"total_source":"page","all_pages_read":true,"ids":["7714180452425089603","muse:501"],"extra_reviews":[{"id":"muse:501","evidence":""}]}
```

逐张打开，写清命中位置、卡号核对结果和实际命中原因，猜测或未打开不通过。核实后的额外命中由脚本写进验收报告，不再询问用户。

`page` 只适用于实际命中总数可见的界面。Muse 搜索返回的全库 `total` 不能写入。无结果测试按原题搜索且确认空状态后才把 `empty_state_shown` 设为 true。若纠错改变了已确认内容或导出，旧题失效。按原先问题追查错误，并用 `sample --reroll "<真实原因>"` 重新抽检，旧题和旧答题文件会保留。

## 提交中断与底账核对

`commit` 先复查写后、搜索、回看、私有和本轮验收。提交前的 `commit-intent` 事件记录轮次、写前和预计写后的底账摘要、固定写入时间、验收输入与验收文件摘要。再写底账并独立回读，核对一致后追加关联的 `commit`。只看到底账里有本轮作品，不足以宣布成功。

1. 先执行 `kb status --run <本轮>`。有未完成的提交时，不得用 `ledger` 重建或导入，不得从别轮提交或申请入夹。该轮不可改写确认、计划、抽样和验收，`report` 仅作只读预览。
2. 核实原件后在原轮次重试 `kb commit --run <原轮次>`。底账仍是写前快照时，按原计划和时间续写。底账已经是完整写后内容时，只补提交事件。提交已完成再查不会重复写入。上述动作都不会写平台或授予入夹权限。
3. 底账缺失或与两份摘要都不符、验收或输入已变、事件或索引损坏时停止，保留原件供人工核对。不要删除控制文件、手填记录、猜测写入结果或在新轮次绕开。脚本不提供文件系统断电耐久性保证。
