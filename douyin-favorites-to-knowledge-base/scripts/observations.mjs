// 只在判断时处理引文，保存的观察、账号依据和原话始终保留原文。
// 空白、成对引号、题干或自评不能充当独立观察。脚本无法证明是否真的打开过页面。
const quoted=/“[^“”\n]+”|‘[^‘’\n]+’|「[^「」\n]+」|『[^『』\n]+』|"[^"\n]+"|'[^'\n]+'/gu;
const clean=v=>typeof v==='string'?v.normalize('NFKC').replace(/[\p{Cf}\s]/gu,''):'';
export const outside=v=>clean(v).replace(quoted,'');
export const observationKey=v=>clean(v).replace(/[\p{P}\p{S}]/gu,'').toLowerCase();
// 只换时间、页码或序号的句子仍是同一句观察。
export const observationShape=v=>observationKey(v).replace(/第?[\d零一二两三四五六七八九十百]+(?:分|秒|页|段|张|条|处|个|题)?/g,'');
const uncertainWords=/待核|未核|待定|未确认|不确定|不清|不明|未知|看不见|看不到|不一致|不符|没核|没确认|尚未|待查|暂未|不能确认|无法|未能|有待|待确认|尚需|尚不|还要(?:再)?(?:核实|确认|核对)|还需(?:要)?(?:本人)?(?:确认|核实|核对)|待本人|没法|未查|未验证|猜(?:测|想|的)?|推测|推断|大概|可能|疑似|应该|似乎|好像|好似|也许|估计|看起来|看上去|感觉是|貌似|仿佛|差不多|不太确定|不敢确定|说不准|模糊|不清楚|没有依据|缺少依据|凭印象|不记得|不敢肯定|不太像|恐怕|看着像|[?？]/;
// 照抄旧记录、默认成立或请别人来确认，都不是本次所见。
const assumed=/(?:沿用|照搬|照抄|套用|复用|复制)(?:了|的是)?(?:以往|之前|此前|上次|以前|先前|提取时|制卡时|旧卡|卡片|原记录)|八成|多半|想必|按理|(?:按照?|依照?|依据|根据|沿用|参照|照着)(?:以往|之前|此前|上次|以前|历史|先前|已有|旧|提取时|制卡时|卡片)(?:的)?(?:提取|制卡)?(?:(?:记录|经验|内容|结果|印象|信息|资料|卡片)(?:里|中)?(?:的)?){0,3}(?:直接)?(?:填|写|判断|推|确认|登记|核对|回看)|默认(?:为|是|当作|按)?(?:本人|一致|相符|已|没问题)|是否(?:一致|相符|相同|为?本人)|请(?:用户|本人)/;
const denied=/(?:没(?:有)?|未|不)(?:实际|直接|认真|详细|亲自|逐张|逐一|逐条|仔细|来得及|能|去|曾|重新|真正|回去|点开)*(?:看|读|听|见|打开|点开|查验|复查|复核|对照|核对|确认|检查|验证|核实|比对|匹配|相同)|(?:看|读|听|分辨|辨认)不(?:清|到|出|见)|还没|未经(?:核实|确认|核对)|并未(?:解除|解决|恢复)|(?:昵称|头像|账号|用户名|身份).{0,5}(?:不同|不一样|不对|不匹配)/;
const weak=/^(?:是|否|有|无|通过|正确|属实|可以|完成|符合|相符|相同|一致|全部一致|都一样|完全一致|没问题|同上|略|ok|true|false|无误|未提及|确认过|已?确认|已?检查|已?核实|已?核对|已?回看|已?看过|已?读完|已?看完|实际所见|观察结果|原文如此|照旧|结果相同|与(?:原文|原片|卡片|题目|画面)(?:一致|相符))$/i;
export function credible(value,kind='evidence') {
  if(typeof value!=='string')return false;
  // 账号、恢复所见的异常不因被引述而消失，作品原话与观看者判断分开检查。
  const words=outside(value), signal=kind==='account'||kind==='recovery'?clean(value):words;
  const key=observationKey(words);
  if(uncertainWords.test(signal)||assumed.test(signal)||denied.test(signal)||weak.test(key)||(kind!=='detail'&&key.length<4)||!/\p{L}/u.test(key))return false;
  if(kind==='account')return /本人|一致|相符|相同|吻合/.test(words)&&/核实|复核|核对|对照|验证|相符|一致|吻合|相同/.test(words);
  if(kind==='recovery')return /核实|复核|核对/.test(words)&&/已(?:经)?(?:解除|消失|恢复|解决|排除|纠正)|已无异常/.test(words);
  if(kind==='watch'||kind==='review'||kind==='detail'){
    if(/未加载|没加载|加载(?:失败|太慢|过慢|很慢|不出)|打不开|没打开|(?:没(?:有)?|看不|无法|未|不)(?:看|读|显示|到|见|能确认|确定)|页面空白|空白页|黑屏|仅(?:看|听|读)|只(?:看|听|读)|跳过|漏读|漏看|遮挡|缺失|未完整/.test(words))return false;
  }
  if(kind!=='detail'&&!key.replace(/已经|已核实|已核对|复核|核实|核查|检查|接受|重新|确认|打开|实际|亲眼|回看|观察|原片|画面|题目|所示|看到|看见|显示|读到|看了|看过|视频|原文|原作|内容|卡片|相同|完全|确实|一致|符合|正确|相符|同上|无误|核对|结果|本人已确认|信息|请继续|已|我|又|再|与|和|后|了|的|是/g,''))return false;
  return true;
}

// 先去除题干，再检查回答本身。带位置、标题、链接或“看到”等提示语的复述仍是复述。
export function copied(answer,question) {
  const claim=observationKey(question.claim);
  let rest=observationKey(answer);
  if(!claim||!rest.includes(claim))return false;
  rest=rest.replaceAll(claim,'');
  for(const part of [question.id,question.url,question.at,question.title]){
    const k=observationKey(part);
    if(k)rest=rest.replaceAll(k,'');
  }
  rest=rest.replace(/(?:我|重新打开|点开|原片|原作|视频|图文|文章|实际|亲眼|看到的?|看见的?|发现|回看|确实|核对|核实|题目|题干|原文|内容|画面中?|显示|所见|字幕|所示|写着|写的|读到|说的|就是|这里|一致|没错|相同|确认|正确|无误|相符|是|与|了|已)+/g,'');
  return rest.length<3 || !/\p{L}/u.test(rest);
}
