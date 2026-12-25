# 拾光的文件工具定义（API 1）

用户在工具箱选择「新建工具 → 单步文件工具」。[组合工具](workflows.md)与 AI 创建的步骤也可以复用下列文件参数。编辑卡片时可以点「复制定义」，保存为 UTF-8 JSON 文件，在另一台电脑上通过「工具箱 → 导入 JSON → 导入工具」复用。

## 一张卡片的三类数据

- 工具定义包含名称、对象、操作和参数默认值。下面的 JSON 只含这些内容。创建和导入都不会执行文件操作。
- 本机设置保留工具编号、启停和可选的默认位置。浏览按钮打开 Windows 的文件或目录窗口，也可粘贴绝对路径。位置不随定义导出，AI 生成的定义也不能指定本机路径。
- 运行参数只对本次有效。点击卡片后确认位置，可临时改筛选、分组或输出格式。要永久更换操作、对象或其他默认值，点卡片上的铅笔。

## 示例

按修改月份复制照片，保留子目录，跳过文件名含「缩略」的文件。

```json
{
  "api": 1, "kind": "tool", "adapter": "files",
  "name": "每月照片备份", "source": "folder", "operation": "copy",
  "extensions": ["jpg", "png", "heic"], "exclude": "缩略",
  "recursive": true, "groupBy": "month"
}
```

只移动顶层的 PDF。目录内其他文件保留原位。

```json
{
  "api": 1, "kind": "tool", "adapter": "files",
  "name": "整理 PDF", "source": "folder", "operation": "move",
  "scope": "matched", "recursive": false, "extensions": ["pdf"]
}
```

列出大于等于 10 MB 的文件，按大小降序显示完整路径。

```json
{
  "api": 1, "kind": "tool", "adapter": "files",
  "name": "大文件清单", "source": "folder", "operation": "list",
  "minKB": 10240, "format": "absolute", "order": "size"
}
```

## 参数表

`source` 取 `file` 或 `folder`。每个操作都需要源位置 `from`。仅复制、移动需要目标父目录 `parent`。这两个路径在本机填写。

| operation | 额外参数 | 行为 |
| --- | --- | --- |
| copy | prefix、suffix、文件夹的 groupBy | 前后缀作用于扩展名前的文件名。保留原件。分组可选 none、extension、month |
| move | 文件夹的 scope | whole 移动整个文件夹。matched 只移动匹配文件，保留相对目录结构 |
| delete | 文件夹的 scope | whole 将整个文件夹交给 Windows 回收站。matched 逐个回收匹配文件，保留目录 |
| rename | newName | 在原位置重命名，请包含要保留的扩展名 |
| list | format、order | relative、absolute、name 或 detail。排序可选 name、recent 或 size |
| stats | breakdown | 按 extension、month 或 directory 汇总数量和大小 |

复制、清单、统计选择文件夹时可筛选。移动或回收文件夹时须显式选择 `scope: "matched"` 才能筛选，且必须提供至少一项实际条件。默认 `whole` 处理整个目录，包括子目录。可用筛选条件如下。

| 参数 | 含义 |
| --- | --- |
| recursive | 默认包含子目录，false 只看顶层 |
| extensions | 不区分大小写的扩展名数组，最多 48 项，任一匹配即可 |
| contains、exclude | 文件名必须包含或排除的字串 |
| minKB、maxKB | 大小上下限，含边界，单位 1024 字节，0 表示不限 |

不同条件同时生效。写入前会展示路径、数量、字节数和部分文件名，默认选中取消。确认后会重新核对范围，遇到重名、目录链接、受保护位置或源文件变化时停止。批量操作和跨盘移动中途失败时可能已有部分项目完成，请检查两处目录。回收调用系统接口，不提供永久删除或失败时直接删除的选项。

## 实现入口

[参数定义](../ui/file-schema.js) 指定每种操作的字段、类型、选项、默认值和适用范围，供 AI 提示、表单和校验共用。[定义校验](../lib/recipes.cjs) 保留旧版工具的标准化顺序。[文件执行器](../lib/file-recipe.cjs) 只处理已实现的操作。扩展操作时需要同步增加执行逻辑和测试，JSON 不支持脚本。
