// 兼容原有全量入口。分组并行运行使用 node tests/run.mjs all。
import './core.mjs';
import './v2.mjs';
import './revision.mjs';
import './patch.mjs';
import './add-only.mjs';
import './guardrails.mjs';
import './content.mjs';
import './cli.mjs';
import './articles.mjs';
import './filing.mjs';
import './observations.mjs';
import './recovery.mjs';
import './privacy.mjs';
import './single-ask.mjs';
