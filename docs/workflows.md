# 组合用户工具（API 2）

在「工具箱 → 新建工具」中选模板或自己编排。点「添加输入」声明每次运行要填写的值。点「添加步骤」选择操作，然后在每个输入下拉框中选择数据来源。可以引用任意前序步骤，多次使用同一份结果。底部选择最终输出，默认跟随最后新增的步骤。

也可以说「帮我做个工具，选一个 JSON 文件，提取 items 里第一条的 name，清理空白后同时给我原文和字数」。工具设计器会请求当前模型返回定义。保存后点卡片运行，文件由用户选择。

## 可导入示例

```json
{
  "api": 2,
  "kind": "tool",
  "name": "名称与字数",
  "inputs": [
    {"id": "src", "type": "file", "label": "JSON 文件"}
  ],
  "steps": [
    {"id": "body", "op": "readText", "in": ["src"]},
    {"id": "name", "op": "data.get", "in": ["body"], "params": {"path": "items.0.name"}},
    {"id": "clean", "op": "text.whitespace", "in": ["name"]},
    {"id": "count", "op": "text.count", "in": ["clean"]},
    {"id": "result", "op": "join", "in": ["clean", "count"], "params": {"separator": "\n\n"}}
  ],
  "output": "result"
}
```

`clean` 同时供统计和合并使用。运行时只读一次文件。可将上面的内容保存为 UTF-8 JSON，选择「导入 JSON → 导入工具」。复制定义不带本机路径默认值。名称、指令、公式、分隔符等静态参数会随定义复制，请在分享前检查。

## 约定

- `inputs` 有 0 至 16 项，包含唯一的 `id`、显示名称 `label` 和 `type`。可选 text、multiline、number、select、file、folder。select 另需 choices 数组，含 2 至 24 个选项。路径可浏览或粘贴，本机默认位置和工具定义分开保存。
- `steps` 有 1 至 32 项。每项声明唯一的 `id`、操作 `op`、按参数顺序排列的引用数组 `in` 和可选配置 `params`。输入与步骤共用标识空间。标识以英文字母开头，最长 32 位，可含数字、下划线和短横线。先校验全部引用和参数再运行，禁止前向引用和环。
- `output` 指定展示哪一步的值。始终按列表顺序运行所有步骤，包括不参与最终显示的操作。任一步出错或拒绝确认，剩余步骤停止。之前完成的移动、复制、回收或模型请求不会自动撤回。
- 运行时只接受引用的值。文本和数字可以流入普通值端口。路径只能来自文件选择输入或保留路径类型的文件步骤。禁止把普通文本、公式或模型回复转成文件路径。模型步骤只发送所连的输入与指令，发送前逐次确认。

| 操作 | 输入 | 输出和参数 |
| --- | --- | --- |
| file.copy、file.move | 源文件或文件夹、目标文件夹 | 新位置，类型与源相同 |
| file.rename | 源位置 | 新位置，params.newName 指定名称 |
| file.delete | 源位置 | 移入回收站的回执 |
| file.list、file.stats | 源位置 | 清单文本或统计。[文件操作参数](file-tools.md)放入 params，省略 operation、source 和路径 |
| readText | 文件 | 最多 100 KB 的 UTF-8 文本 |
| data.get | JSON 文本 | params.path 按点分隔，数组从 0 开始，复合结果序列化为 JSON |
| text.uuid | 无，in 为空数组 | 随机标识 |
| text.json、text.csv、text.dedupe、text.sort、text.count、text.whitespace、text.base64、text.unbase64、text.url、text.unurl、text.hash、text.time | 一个普通值 | 对应内置操作的文本结果 |
| lines | 一个普通值 | 逐行应用 trim、unique、sort、prefix、suffix |
| join | 2 至 10 个普通值 | 按顺序合并，separator 默认换行 |
| calc | 1 至 10 个普通值 | expression 通过 ["field",0] 取首个输入，如 ["mul",["field",0],2]。数字结果可继续参与计算 |
| model | 1 至 10 个普通值 | instruction 指定单行指令，返回模型文本 |

API 1 工具继续可用，运行时统一转换为步骤。点击旧卡片的「编排步骤」并保存即可转为 API 2，保留原来的工具 ID 和启停状态。单步文件工具仍提供快速编辑和运行时临时调整。

## 开发扩展

在 `lib/workflow.cjs` 注册操作名、显示名、输入端口、输出类型和最大参数个数。编辑器和 AI 提示均读取操作目录。在 compile 中限制静态参数，在 execute 中实现处理。需系统权限的操作由主进程提供受控接口。新参数控件在 `ui/workflow.js` 的 settings 中定义。导入清单不能引入可执行脚本。
