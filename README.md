# dsh-quick-find

[![npm version](https://img.shields.io/npm/v/dsh-quick-find.svg)](https://www.npmjs.com/package/dsh-quick-find)
[![license](https://img.shields.io/npm/l/dsh-quick-find.svg)](./LICENSE)
[![npm downloads](https://img.shields.io/npm/dm/dsh-quick-find.svg)](https://www.npmjs.com/package/dsh-quick-find)

**DeepSeek Harness（DSH）的会话内查找：在对话里按 ⌘F，直接定位到某句话。**

本地匹配，不调模型、不花 token —— 你要的是"快速定位"，它只做这一件事，做到够快、够轻。默认不发任何网络请求；开启历史检索后，仅向本机 `/api/dsh-quick-find/events` 发一次请求，不经模型。

```
┌─────────────────────────────────────────────┐
│  ⌕  在会话中查找…            3/17  ↑  ↓  ✕  │
└─────────────────────────────────────────────┘
```

- 输入即匹配，所有命中同时高亮，当前命中单独强调
- `Enter` 下一个，`Shift+Enter` / `↑` 上一个，`↓` 下一个，命中处自动滚到视野中间
- `⌘F` 始终可用；同时在 DSH 原生快捷键系统里注册了一条可改键的绑定（默认 `⌘⌥F`），能在**设置 → 快捷键**里看到并改键
- 跟随明暗主题与界面语言（中文 / English）
- 零配置、零构建：`client.js` 是全部界面逻辑，`index.js` 只加一条本地 HTTP 路由

### 0.2.1：区分大小写

- `Aa` 开关（默认关 = 不区分），已渲染层与历史层同一套语义；正则开着时整词置灰。

### 0.2.0：全能搜索（零 token）

- **双速**：先毫秒级搜界面上已渲染的内容；停 180ms 后自动补齐本会话全历史（事件级，带 `#seq`）。
- **可关**：齿轮里关掉"自动搜历史"后，只有 `⌘Enter` 才发请求。
- **其他会话**：同一列表里给出会话级命中，点击切过去并带上查询词。
- **匹配**：字面量 / 整词 / 正则三档，0.2.1 起带 `Aa` 区分大小写；正则语法错误就地提示，不退化成崩溃。
- **不变**：全程不调模型、不走 agent 工具，只有一次本地 HTTP 请求。

> 历史检索走宿主的会话事件检索，只覆盖用户/助手消息与工具输出的文本；思考过程（reasoning）、图片与附件搜不到。开启正则时全局层暂停，只搜已渲染内容。

---

## 为什么需要它

长会话里想回到"之前你说过的那个结论"，让模型去找是最贵的方式：每问一次都要重读上下文，慢，而且按 token 计费。

而这个需求本质上是**定位**，不是**理解**。已经渲染在屏幕上的文字，浏览器里做一次子串匹配就够了 —— 毫秒级，0 token。

## 和同类插件的关系

DSH 生态里已经有不少查找类插件，按各自的 README / npm 描述，大致是这样分工的（截至 2026-12）：

| 包 | 搜索范围 | 形态 | 特点 |
|---|---|---|---|
| **dsh-quick-find**（本包） | 当前会话**已渲染 + 全历史**（0.2.0 起），并给其他会话的会话级命中 | ⌘F 找条 | 已渲染层纯 DOM，历史层一条本地路由；正则 / 大小写 / 整词；零配置、零 token |
| `dsh-session-find`（fomalhaut1998） | 当前会话，已加载的部分 | ⌘F 找条 | 正则 / 大小写 / 整词、来源标签、按轮分组 |
| `dsh-find`（iamwaller） | 当前会话，**完整历史**（含未加载） | 找条 + host 搜索路由 | 走 `sessionQuery.filterEvents`，未加载轮次按需 `loadThrough`；按块拼接文本，被标签拆开的短语也能命中 |
| `dsh-find-bar`（secyborg）、`dsh-chat-find`（yangdw2024） | 当前对话 | 浏览器式找条 | — |
| `dsh-session-search`（drscrewdriver） | **跨会话**：dsh + Codex / Claude Code / pi / OpenCode | agent 工具 | 只读扫描原始会话文件，不建索引库；`engines.dsh` 只声明到 `0.2.1-rc.1` |
| DSH 内置会话搜索（`@deepseek-ai/dsh-experimental-session-search`） | **跨会话** | agent 工具 + 会话面板 | host 侧索引，按需检索 |

一句话读表：**跨会话**目前只有内置会话搜索和 `dsh-session-search`，两者都是 agent 工具式（要模型参与、按次耗时代价）；**会话内⌘F**这一类插件主打的仍是在当前会话里定位，差别在于"看得多宽"（已渲染 / 已加载 / 完整历史）和"能不能用正则"；0.2.0 的"其他会话"只是顺带给出会话级入口，不是完整的跨会话检索。

0.2.0 把"看得多宽"这格往前挪了一步：已渲染层仍是纯 DOM 的子串匹配（按键即出结果、不等网络），全历史与其他会话的会话级命中交给 host 的一次检索。仍然不重写对话 DOM、不建索引、不落盘、不调模型。

**如果你需要跨节点短语、命中列表侧栏、或按块拼接的完整语义**，`dsh-find` 或 `dsh-session-find` 更合适，直接装它们。

## 安装

要求 DSH `0.3.x`（在 `0.3.0-rc.1` 上开发与验证；`engines.dsh` 声明为 `>=0.3.0-rc.1 <0.4.0-0`），桌面端或 Web 端（`platform: web`）。

### 方式 A：从 npm 装（推荐）

对 DSH 的 agent 说一句即可：

> 把 `dsh-quick-find` 这个 bundle 装进当前 profile

等价的工具调用：

```
plugin_manager(action="install_bundle", target="dsh-quick-find")
```

想锁定版本就写 `dsh-quick-find@0.2.0`。装完 `application: "applied"` 即生效；页面已打开的话刷新一次窗口（⌘R）最稳。

### 方式 B：手写 profile 配置

profile 目录形如 `~/.dsh/profiles/<profile 名>/`，以 `desktop` 为例：

```bash
cd ~/.dsh/profiles/desktop
pnpm add dsh-quick-find
```

在 `cordis.patch.yml` 里插入插件行：

```yaml
- insert:
    - id: session-find
      name: dsh-quick-find
```

再把包名登记进 `package.json` 的 `dsh.profile.bundles`：

```json
{
  "dsh": {
    "profile": {
      "bundles": ["...", "dsh-quick-find"]
    }
  }
}
```

重启 DSH。卸载：从 `bundles` 删掉、删掉 `cordis.patch.yml` 里那两行、`pnpm remove dsh-quick-find`。

### 方式 C：从源码（开发用）

```bash
git clone https://github.com/xueliangGit/dsh-quick-find.git
# 然后把该目录交给 plugin_manager 的 install_bundle（支持本地绝对路径）
```

## 使用

| 操作 | 按键 / 入口 |
|---|---|
| 打开查找条 | `⌘F`（macOS）/ `Ctrl+F`（Windows、Linux）——始终可用，不受改键影响 |
| 可改键的绑定 | 默认 `⌘⌥F`；在设置 → 快捷键里改 |
| 关闭 | `Esc`，或点 `✕` |
| 下一个命中 | `Enter` / `↓` |
| 上一个命中 | `Shift+Enter` / `↑` |
| 改键 | 设置 → 快捷键 → 搜「查找会话内容」（改的是那条 `⌘⌥F` 绑定） |
| 开关 `Aa` | 区分大小写（默认**关** = 不区分） |

- 也可以点**会话头部工具栏**里的放大镜按钮打开（不记得快捷键时用）。
- **开关**按 VS Code 查找条的顺序排在输入框右侧：`Aa`（区分大小写）→ 整词 → 正则 → 含工具输出 → 自动搜历史。`Aa` 默认关，即匹配**不区分大小写**（按当前 locale 做小写折叠），与 0.2.0 行为一致；正则开着时整词开关置灰不可点（正则态下整词被忽略），但它的存储值不变，关掉正则立刻恢复。
- 计数显示 `当前/总数`，到末尾自动回到开头。
- 状态提示：`先打开一个会话` / `当前会话还没有可查找的内容` / `没有匹配 · 只搜索界面里已加载的内容`。
- 点击查找条外部不会关闭（避免误触后高亮突然消失），要关闭请用 `Esc` 或 `✕`。

## 工作原理

```
client.js  ──  window.__ModuleLoader__.load({ id, factory })
   │
   ├─ locale.register('session-find', DICTS)        中/英文案
   ├─ shortcuts.register({ id: 'session.find' })    ⌘⌥F（可改键），交给 DSH 快捷键系统；⌘F 由 keydown 兜底
   ├─ slots.register('shell.overlay',  order 200)   查找条（portal 到 body）
   └─ slots.register('conversation.session.header.utilities', order 90)  工具栏按钮
```

匹配流程（全部在页面里完成）：

1. 取当前会话的滚动容器：`[data-conversation-scroll]`（选可见的那个）
2. `TreeWalker` 遍历其中文本节点，跳过 `SCRIPT / STYLE / NOSCRIPT / TEXTAREA / INPUT` 与空白节点
3. 每个节点内 `indexOf` 找全部命中，用 `document.createRange()` 标记位置
4. 过滤不可达节点（`[hidden]` 内、`getClientRects()` 为空的）
5. 用 **CSS Custom Highlight API** 上色：`::highlight(dsh-quick-find)`、`::highlight(dsh-quick-find-active)`
6. 跳转时用 `range.getBoundingClientRect()` 相对滚动容器算 `scrollTop`，把命中放到视野中间

不依赖 `scrollIntoView`（不会牵动整页），不修改对话 DOM（不干扰 React 渲染）。

历史层只多一条本地 HTTP 路由：`client.js` POST `/api/dsh-quick-find/events`，`index.js` 把它转调宿主的 `sessionQuery.filterEvents`，拿回带 `seq` 的事件文本与片段。没有索引、没有存储、不调模型，也就不产生 token。

## 限制（已知，且是设计取舍）

1. **已渲染层只搜已加载的内容。** 会话是虚拟列表，未滚动到的老轮次不在 DOM 里。历史层能补上本会话全历史的文本命中，但高亮仍要等那个轮次被加载进 DOM —— 窗口外的命中先给"加载到 N 附近"的入口。
2. **已渲染层是文本匹配，不是序号跳转。** 对话 DOM 上没有 `data-seq` 之类钩子，这一层只能"跳到第 N 个匹配"；历史层给出的 `#seq` 用于提示位置，不保证能滚过去。
3. **正则只在已渲染层生效。** 历史层借宿主过滤器，只支持字面量与整词；开正则时全局层暂停（不报错、不崩）。整词在历史层由 `index.js` 自己补词边界校验，`Aa` 通过请求体的 `caseSensitive` 一起下推到历史层。
4. **跨节点的短语搜不到（已渲染层）。** 按单个文本节点匹配，被标签拆开的连续文字（例如句中夹了行内代码）匹配不到整句。
5. **命中上限 2000 处**，超出时提示"只搜索界面里已加载的内容"，防止超大会话卡顿。
6. **需要 Chromium 105+**（CSS Custom Highlight API）。Electron 桌面端满足。
7. 内容异步加载（滚动插入新消息）不会自动重跑搜索，改一下查询词即可。

## 开发

```
dsh-quick-find/
├── package.json        # name / exports / dsh.client / publishConfig
├── cordis.patch.yml    # bundle 插入的插件行
├── index.js            # host half：一条本地路由，转调 sessionQuery.filterEvents
├── client.js           # client half：全部界面逻辑（约 1690 行，无构建步骤）
├── README.md
├── CHANGELOG.md
└── LICENSE
```

DSH 客户端插件的硬约束：

- `client.js` 必须是 ModuleLoader 形态，**不能**用 `import` / `export`：
  ```js
  window.__ModuleLoader__.load({
    id: 'dsh-quick-find',
    factory(require) {
      const React = require('react');
      return { inject: ['slots'], apply(ctx) { /* ... */ } };
    },
  });
  ```
- 所有副作用（样式、快捷键、槽位）都包在 `ctx.effect(...)` 里，返回清理函数。
- 主题色只用 `--dsw-*` 变量，别写死颜色，否则暗色模式会崩。

自检与调试：

```bash
node --check client.js        # 或 npm run check
```

- 确认客户端注册成功：查 `shell.overlay` 与 `conversation.session.header.utilities` 的 occupant 里是否出现 `session-find`（DSH 内置槽位检查器可查）。
- 改 `client.js` 后靠 HMR 或刷新窗口（⌘R）生效；改 `package.json` 的 `dsh.client.inject` 需要重装 bundle。

### 发布到 npm

`publishConfig.registry` 已固定指向 `registry.npmjs.org`，所以即使本机默认 registry 是镜像源也不会发错地方：

```bash
npm login --registry=https://registry.npmjs.org/
npm publish          # prepublishOnly 会先跑 node --check
```

## Roadmap

- [x] 正则 / 整词开关（0.2.0，默认关闭，保持轻量）
- [x] 区分大小写开关 `Aa`（0.2.1，默认关闭 = 不区分，含历史层下推）
- [ ] 跨节点短语匹配
- [ ] 命中列表侧栏
- [ ] 未加载内容按需搜索（需 host 索引配合，会引入延迟，可能保持不做）

欢迎 issue / PR。

## License

[MIT](./LICENSE) © xueliangGit

---

## English TL;DR

An in-session find bar for DeepSeek Harness. Press `⌘F` (or `Ctrl+F`) inside a session, type, and jump between matches. 0.2.0 adds a second, slower layer: after 180 ms it also queries the session's full event history through one local HTTP route, so hits that were never rendered show up with their `#seq`, plus session-level hits from other sessions. Matching never calls a model and never touches an agent tool. Highlights use the CSS Custom Highlight API; navigation scrolls the conversation container directly without touching React's DOM.

Install as a DSH bundle: `plugin_manager install_bundle dsh-quick-find`, or add the row to your profile's `cordis.patch.yml`. Requires DSH `0.3.x`. Known limits: history search covers user/assistant message text and tool output only — reasoning, images and attachments are not searchable, and regex applies to the rendered layer only (the history layer pauses while regex is on). MIT licensed.
