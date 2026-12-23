// 各类测试共用的虚构输入和手写回读，不在此注册测试。
import {ID,url,work} from './helpers.mjs';
export const proposed=(n,extra={})=>({
  id:ID(n),url:url(n),title:'作品'+n,author:'作者'+n,kind:'video',duration:'0:15',published:'2026-12-01',category:'工具',
  watch:{gaps:[],end_seen:{at:'0:15',seen:'画面显示编号后的样张'},level:'full',opened_url:url(n),text_source:'字幕',text_ranges:[['0:00','0:15']],frames:['0:00','0:08','0:14'],audio_heard:false},
  summary:'给照片编号', key_points:[{text:'按日期建目录',at:'0:04'}],steps:[{text:'先整理文件',at:'0:07'}],
  scenarios:'日常整理',limits:'只适用于新版',claims:[{text:'节约时间',status:'作者宣称',at:'0:10'}],risk:{avoid:false},...extra
});
export const read=n=>({
  id:2000+n,title:'作品'+n,author:'作者'+n,category:'工具',sourceUrl:url(n),keywords:'',tags:[],
  corePoints:'- 按日期建目录（0:04）',steps:'- 先整理文件（0:07）',useCase:'日常整理',promptText:'',
  archivedDate:'2026-12-05',createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z',
  rawMarkdown:`一句话摘要：给照片编号

## 基础信息
- 标题：作品${n}
- 作者：作者${n}
- 发布日期：2026-12-01
- 时长：0:15
- 原链接：${url(n)}
- 作品 ID：${ID(n)}
- 来源收藏夹：未入夹
- 主分类：工具
- 观看情况：完整看完
- 所据材料：字幕

## 核心知识点
- 按日期建目录（0:04）

## 关键步骤或模板
- 先整理文件（0:07）

## 适用场景
日常整理

## 局限与时效
只适用于新版

## 事实核查
**作者宣称**
- 节约时间（0:10）

**已核实事实**
无

## 风险标注
无
`
});

export const link=url(8,'article'),id=ID(8),item={...work(8),url:link};
export const input=()=>({...item,kind:'article',published:'2026-12-01',paragraphs:3,category:'工具',
  summary:'为样张建立索引',watch:{gaps:[],end_seen:{at:'第3段',seen:'末句是另存索引表，接评论入口'},opened_url:link,level:'full',text_source:'文章正文',paragraphs_read:[1,2,3],
    end_reached:true,end_evidence:'末段以“另存索引表”结束，下面是评论区'},
  key_points:[{text:'选择样张',at:'第1段'}],steps:[{text:'另存索引表',at:'第2至3段'}],
  scenarios:'整理样张',limits:'仅适用于小批量',claims:[{text:'便于查找',at:'第2段',status:'作者宣称'}],risk:{avoid:false}});
export const incoming=()=>({id:308,sourceUrl:link,title:'作品8',author:'作者8',category:'工具',tags:[],keywords:'',promptText:'',
  corePoints:'- 选择样张（第1段）',steps:'- 另存索引表（第2至3段）',useCase:'整理样张',
  rawMarkdown:`一句话摘要：为样张建立索引

## 基础信息
- 标题：作品8
- 作者：作者8
- 发布日期：2026-12-01
- 篇幅：文章 3 段
- 原链接：${link}
- 作品 ID：${id}
- 来源收藏夹：未入夹
- 主分类：工具
- 阅读情况：完整读完
- 所据材料：文章正文，已读段落 1、2、3，文末依据 末段以“另存索引表”结束，下面是评论区

## 核心知识点
- 选择样张（第1段）

## 关键步骤或模板
- 另存索引表（第2至3段）

## 适用场景
整理样张

## 局限与时效
仅适用于小批量

## 事实核查
**作者宣称**
- 便于查找（第2段）

**已核实事实**
无

## 风险标注
无
`});
