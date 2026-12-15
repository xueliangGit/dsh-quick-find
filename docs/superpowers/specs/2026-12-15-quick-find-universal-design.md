# dsh-quick-find 全能搜索 · 设计

日期：2026-12-15
状态：待用户复核
目标版本：0.2.0

## 1. 背景

当前 DSH（0.3.0-rc.1）已有的搜索能力互不重叠：

| 能力 | 范围 | 结果粒度 | 到"那一条" | 代价 |
| --- | --- | --- | --- | --- |
| ⌘K / 侧栏搜索 | 全部会话正文 | 会话 + 片段 | 否 | 无 |
| `session_search`（agent 工具） | 全部会话正文 | 结构化结果 | 否 | **消耗模型 token** |
| `dsh-quick-find` 0.1.x | 当前会话已渲染 | 逐字命中 | 是 | 无 |
| `iamwaller/dsh-find` | 当前会话完整历史 | 逐字命中 | 是 | `engines` 不兼容 0.3；改会话加载窗口 |

缺的是：**零 token、能到"第几条消息"、又不改会话状态**的搜索。0.2.0 补这一格。

## 2. 目标与非目标

**目标**

1. 一次按键，已渲染内容毫秒级出结果；停顿后台补全全局命中。
2. 当前会话命中到**事件级**（带 seq、可定位）；其他会话命中到**会话级**（带片段，点进去再看）。
3. 全程不产生模型请求、不消耗 token。
4. 默认不修改会话状态；加载历史必须由用户显式确认。

**非目标**

- 不做本地全文索引（Roadmap）。
- 不做替换/编辑。
- 不做跨工作区聚合统计。
- 不改宿主既有 ⌘K 行为。

## 3. 需求与验收标准

| 编号 | 需求 | 验收标准 |
| --- | --- | --- |
| R1 | ⌘F 打开查找条，Esc 关闭并清高亮 | 打开/关闭各 20 次后，DOM 中 `dsh-quick-find` 高亮注册表为空，无残留监听 |
| R2 | 已渲染层即时匹配 | 1000 个文本节点的会话，输入到高亮完成 ≤16ms（Performance 面板实测中位数） |
| R3 | 高亮不超过 2000 处 | 超限时列表标注"仅显示前 2000 处"，仍可上下跳转 |
| R4 | 匹配模式：字面量（默认）、整词开关、正则开关（默认关） | 三种模式对同一 fixture 的命中数快照一致；非法正则退回字面量并在工具条提示 |
| R5 | 正则超时保护 | 单次扫描 >50ms 中止，提示改用字面量；不阻塞输入 |
| R6 | 全局层自动触发 | 输入停顿 180ms 后发起；下一次输入立即 `abort` 上一次；单次 >3s 判超时并显示可重试 |
| R7 | 当前会话事件级命中 | 列表项显示 `第 N 条 · 角色 · 片段`；点击先显示预览，**不改变**会话加载状态 |
| R8 | 显式加载 | 预览区"加载到这里"点击后才加载到该 seq；加载后该命中高亮并滚到中间 |
| R9 | 其他会话命中 | 显示 `会话标题 · 片段`；点击进入该会话，并自动把查询词带过去触发一次快搜 |
| R10 | 内容口径 | 默认只搜 user/assistant 文本；"包含工具输出"为工具条 checkbox，勾选后全局层用 `eventFilters` 纳入工具结果与命令回显 |
| R11 | 零 token | 全程无 `tools.execute` 调用、无模型请求；只有 client↔host RPC |
| R12 | 降级 | host 半缺失/版本不符 → 单速模式 + 工具条"全局搜索不可用"（可展开原因）；RPC 报错只影响全局区 |
| R13 | 手动全量 | `⌘Enter` 立即发起全局搜索（不等 180ms 停顿）；工具条"自动补全历史"开关可关掉后台自动触发，关掉后只有 `⌘Enter` 才走全局 |

## 4. 架构

双半插件。宿主已有 `sessionQuery` 服务（`searchEvents` 事件级、`searchSessions` 会话级），host 半只做适配与限流，不再造检索。

```
                        ┌─────────────── client 半（浏览器） ───────────────┐
   ⌘F ──▶ FindBar ──┬──▶ 已渲染层：TreeWalker → Range[] → CSS Highlight
                    │                                    └─▶ 命中列表（即时区）
                    └──▶ 全局层：debounce 180ms ──▶ ctx.remote.quickFind.*
                                                        │
                        └─────────────── host 半（Node） ─┴──────────────┐
                              QuickFindSearch（@Remote 命名空间）
                                 ├─ searchEvents  → sessionQuery.searchEvents
                                 └─ searchSessions→ sessionQuery.searchSessions
                                                                          │
                                                   session log（live-preferred）
```

**RPC 契约**（host 半 `@Remote`，client 半 `ctx.remote.quickFind`）：

```ts
searchEvents(req: {
  sessionId: SessionId
  query: string
  mode: 'literal' | 'regex'
  wholeWord: boolean
  includeTools: boolean
  limit: number            // 1..200
  cursor?: string
}, signal: AbortSignal): Promise<{
  hits: { seq: number; role: 'user' | 'assistant' | 'tool' | 'command'; excerpt: string }[]
  nextCursor?: string
  truncated: boolean
  elapsedMs: number
}>

searchSessions(req: {
  query: string
  mode: 'literal' | 'regex'
  wholeWord: boolean
  limit: number            // 1..50
  excludeSessionId?: SessionId
}, signal: AbortSignal): Promise<{
  items: { sessionId: SessionId; title: string; snippet: string; updatedAt: number }[]
  hasMore: boolean
  elapsedMs: number
}>
```

**文件结构**（保持单文件可审计，超过 600 行再拆）

```
client.js       查找条 UI、DOM 快搜、快捷键盘、结果合并
index.js        host 半：QuickFindSearch 服务 + @Remote
lib/match.js    纯函数：编译匹配器、整词边界、片段裁剪      ← 单测目标
lib/merge.js    纯函数：去重（seq）、排序、分页合并         ← 单测目标
```

## 5. 搜索语义

- **去重**：同一 seq 的 DOM 命中与事件命中只保留一条，事件命中优先（带 seq 可定位）。
- **排序**：当前会话按 seq 升序；其他会话按 `updatedAt` 降序；两区之间不混排。
- **计数**：工具条显示 `已渲染 N · 历史 M · 其他会话 K`，三个数字分开，不合并成一个"共 X 条"。
- **匹配**：空白折叠（`"a  b"` 与 `"a b"` 等价）；全小写输入时忽略大小写，含大写时区分。
- **正则**：`mode: 'regex'` 时 `wholeWord` 失效（显式提示）。

## 6. 交互

```
┌──────────────────────────────────────────────────────────────┐
│ ⌕ 输入…        [Aa] [ab|] [.*]  ☐工具输出     3/18 ↓ ↑  ✕   │
├──────────────────────────────────────────────────────────────┤
│ 已渲染 · 3 处                                                 │
│   • 你说 · 12:04  …命中片段…                                  │
│ 历史命中 · 15 条（后台已补全）                                 │
│   • 第 412 条 · 助手  …命中片段…            [预览]            │
│ 其他会话 · 2 个                                                │
│   • deepseek-harness 排查  …片段…                             │
└──────────────────────────────────────────────────────────────┘
```

- `Enter` / `Shift+Enter`：在已渲染命中间前后跳。
- `⌘Enter`：立即全量搜索（跳过 180ms 停顿，手动触发全局层）。
- 方向键：在命中列表里移动焦点；`Enter` 打开预览。
- 预览区浮在查找条下方，显示前后各一行；底部按钮「加载到这里」。
- 关闭（Esc）后清高亮、保留查询词，下次打开可继续。
- 工具条齿轮里两项偏好：`自动补全历史`（默认开）、`包含工具输出`（默认关），持久化到 `localStorage` 的 `dsh-quick-find.prefs`。
- 跨会话跳转沿用查询词：点击其他会话命中时写入 `sessionStorage` 的 `dsh-quick-find.pending`，目标会话的 client 半挂载时读取该键，填入查找条并自动打开。

## 7. 性能预算

| 项 | 预算 | 手段 |
| --- | --- | --- |
| 已渲染层单次扫描 | ≤16ms @1000 文本节点 | 单次 TreeWalker 收集文本节点，必要时缓存节点列表并靠 MutationObserver 失效 |
| 高亮更新 | ≤8ms | 一次 `CSS.highlights.set` 替换全部 Range，不逐条 add |
| 全局层触发 | 停顿 180ms | `ctx.timer.debounce`，输入即 abort |
| 全局层单次 | 目标 ≤300ms，硬超时 3s | `limit` + `cursor` 分页；host 侧包 `AbortSignal` |
| 跨会话查询 | 只取一页（≤50） | `searchSessions` 无 cursor，`hasMore` 为真时列表底部显示"仅显示前 50 个会话" |
| 结果列表 | 首屏 50 条 | 滚动到末尾再取下一页 |
| 常驻内存 | 不缓存文本 | 只存 Range 与片段字符串（每条 ≤200 字符） |

## 8. 失败与降级矩阵

| 情况 | 行为 |
| --- | --- |
| host 半未装载 | 单速模式；工具条显示「全局搜索不可用」 |
| `engines.dsh` 不匹配 | 插件不装载（DSH 自身拦截），README 写明支持矩阵 |
| RPC 超时/报错 | 全局区显示错误行 + 重试按钮；快搜不受影响 |
| 正则编译失败 | 退回字面量并提示 |
| 正则扫描超 50ms | 中止本次，提示改用字面量 |
| 命中 >2000 | 截断并标注 |
| seq 无法定位（见 V1） | 降级为「加载该消息所在窗口 + 文本高亮」，按钮文案改为「加载附近历史」 |

## 9. 待验证项

**V1 · seq → 定位**：`searchEvents` 返回的 seq 能否驱动会话视图加载并定位到该事件。`sessions.retain(target, options)` 与 `fork({atSeq})` 都接受 seq，但"滚动定位"是否有公开入口未确认。验证方式：在 0.3.0-rc.1 上写一次最小 client 脚本，对一个已知 seq 调用候选 API，观察是否渲染该消息。**结论在实现计划的第一阶段给出；不支持则走矩阵最后一行降级。**

**V2 · `sessionQuery` 的包归属**：host 半 peerDeps 需要精确包名（`@deepseek-ai/dsh-api-session-query` 之类）。用 `cordis_inspect` 的 host Service 目录或 `node_modules` 里实际包名确认后再写 package.json。

## 10. 测试

- `lib/match.js`、`lib/merge.js`：`node --test` 纯函数单测，覆盖空白折叠、大小写、整词边界（中英文）、正则非法、去重、排序、分页合并。
- host 半：注入假 `sessionQuery`，断言 filters 构造（`includeTools` 关闭时不含工具类型）、`limit` 上限、abort 透传。
- 客户端 DOM 层：不做 jsdom 全量测试（CSS Highlight 不可用），用固定 fixture 的 Node 端逻辑测试 + 一份手工验收清单（R1/R2/R3/R7/R8/R9）。
- 性能：手工测 1000 节点与 10k 事件两个场景，记录中位数写进 CHANGELOG。

## 11. 兼容与发布

- `engines.dsh`：`">=0.3.0-rc.1 <0.4.0-0"`（实测版本，V2 确认后补 peerDeps）。
- 版本：0.2.0（破坏性：包从单半变双半，但仍可单半运行）。
- CHANGELOG 记录：新增两层搜索、事件级定位、降级行为、性能数字。
- 发布仍由用户执行 `npm publish`。

## 12. 明确不做（Roadmap）

1. 本地全文索引（C 方案）：先有真实痛点再做。
2. 替换 / 批量编辑。
3. 跨工作区搜索面板。
4. 搜索结果导出为 markdown。
