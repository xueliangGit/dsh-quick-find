# dsh-session-find

**给 DeepSeek Harness（DSH）的「会话内查找」：在对话里按 ⌘F，直接定位到某句话。**

纯前端匹配，不调模型、不发请求、不花 token —— 你要的是"快速定位"，它只做这一件事。

```
┌─────────────────────────────────────────────┐
│  ⌕  在会话中查找…            3/17  ↑  ↓  ✕  │
└─────────────────────────────────────────────┘
```

- 输入即匹配，所有命中同时高亮，当前命中单独强调
- `Enter` 下一个，`Shift+Enter` / `↑` 上一个，`↓` 下一个，命中处自动滚到视野中间
- 走 DSH 原生快捷键系统：可在 **设置 → 快捷键** 里看到并改键
- 跟随明暗主题与界面语言（中文 / English）

---

## 为什么需要它

长会话里想回到"之前你说过的那个结论"，让模型去找是最贵的方式：每问一次都要把上下文重读一遍，慢，而且按 token 计费。

而这个需求本质上是**定位**，不是**理解**。已经渲染在屏幕上的文字，浏览器里做一次子串匹配就够了 —— 毫秒级，0 token。这就是本插件做的事。

它和 DSH 自带的**会话搜索**（跨会话、返回片段）是互补关系：

| | 会话搜索（内置） | dsh-session-find |
|---|---|---|
| 范围 | 所有会话 | 当前会话 |
| 结果 | 片段列表 | 逐处跳转，原地看上下文 |
| 代价 | 走 host 索引 | 纯 DOM，0 token、0 往返 |

## 安装

要求：DSH `0.3.x`（在 `0.3.0-rc.1` 上开发与验证）。仅桌面端 / Web 端（`platform: web`），不涉及 host 侧逻辑。

### 方式 A：让 agent 装（推荐）

把仓库放到本机任意目录，然后对 DSH 的 agent 说：

> 把 `/绝对路径/dsh-session-find` 这个 bundle 装进当前 profile

agent 会调用 `plugin_manager` 的 `install_bundle`，等价于：

```
plugin_manager(action="install_bundle", target="/绝对路径/dsh-session-find")
```

装完即生效（`application: "applied"`），页面已打开的话刷新一次窗口（⌘R）最稳。

### 方式 B：手写 profile 配置

profile 目录形如 `~/.dsh/profiles/<profile 名>/`，以 `desktop` 为例：

```bash
cd ~/.dsh/profiles/desktop
pnpm add /绝对路径/dsh-session-find        # 装进 profile 的 node_modules
```

在该 profile 的 `cordis.patch.yml` 里加一行，让 bundle 插入插件行：

```yaml
- insert:
    - id: session-find
      name: dsh-session-find
```

再把 bundle 名登记进 `package.json` 的 `dsh.profile.bundles`：

```json
{
  "dsh": {
    "profile": {
      "bundles": ["...", "dsh-session-find"]
    }
  }
}
```

重启 DSH。卸载就反过来：从 `bundles` 里删掉、删掉 `cordis.patch.yml` 里那两行、`pnpm remove dsh-session-find`。

## 使用

| 操作 | 按键 / 入口 |
|---|---|
| 打开查找条 | `⌘F`（macOS）/ `Ctrl+F`（Windows、Linux） |
| 关闭 | `Esc`，或点 `✕` |
| 下一个命中 | `Enter` / `↓` / `↓` 按钮 |
| 上一个命中 | `Shift+Enter` / `↑` / `↑` 按钮 |
| 改键 | 设置 → 快捷键 → 搜「查找会话内容」 |

- 也可以点**会话头部工具栏**里的放大镜按钮打开（不记得快捷键时用）。
- 匹配**不区分大小写**（按当前 locale 做小写折叠）。
- 计数显示 `当前/总数`，到末尾自动回到开头。
- 状态提示：`先打开一个会话` / `当前会话还没有可查找的内容` / `没有匹配 · 只搜索界面里已加载的内容`。

## 它怎么工作

```
client.js  ──  window.__ModuleLoader__.load({ id, factory })
   │
   ├─ locale.register('session-find', DICTS)        中/英文案
   ├─ shortcuts.register({ id: 'session.find' })    ⌘F，交给 DSH 快捷键系统
   ├─ slots.register('shell.overlay',  order 200)   查找条（portal 到 body）
   └─ slots.register('conversation.session.header.utilities', order 90)  工具栏按钮
```

匹配流程（全在页面里完成）：

1. 找当前会话的滚动容器：`[data-conversation-scroll]`（取可见的那个）
2. `TreeWalker` 遍历其中文本节点，跳过 `SCRIPT / STYLE / NOSCRIPT / TEXTAREA / INPUT`、空白节点
3. 每个节点内 `indexOf` 找全部命中，`document.createRange()` 标记位置
4. 过滤不可达节点（`[hidden]` 内、`getClientRects()` 为空的）
5. 用 **CSS Custom Highlight API** 上色：`::highlight(dsh-session-find)` 与 `::highlight(dsh-session-find-active)`
6. 跳转时用 `range.getBoundingClientRect()` 相对滚动容器算 `scrollTop`，把命中放到视野中间

不依赖 `scrollIntoView`，所以不会把整页跟着抖；不修改对话 DOM，所以不会干扰 React 的渲染。

## 限制（已知，且是设计取舍）

1. **只搜已加载的内容。** 会话是虚拟列表，未滚动到的老轮次不在 DOM 里。想在很早的地方找，先往上滚一段让它加载出来再搜。
2. **是文本匹配，不是序号跳转。** 对话 DOM 上没有 `data-seq` 这类钩子，插件无法"跳到第 N 轮"，只能"跳到第 N 个匹配"。工具栏按钮注册进了 `conversation.session.header.utilities`，但定位靠文本。
3. **不支持正则 / 整词 / 区分大小写。** 需要的话在 `collectMatches()` 里换匹配器即可。
4. **跨节点的短语搜不到。** 匹配按单个文本节点做，被标签拆开的连续文字（例如一段话里夹了行内代码）匹配不到整句。
5. **命中上限 2000 处**，超出时提示"只搜索界面里已加载的内容"；防止超大会话卡顿。
6. **需要 Chromium 105+**（CSS Custom Highlight API）。Electron 桌面端满足。
7. 点击查找条外部不会关闭，只能 `Esc` / `✕`（避免误触后高亮突然消失）。
8. 内容异步加载（如滚动后插入新消息）不会自动重跑搜索，改一下查询词即可。

## 开发

```
dsh-session-find/
├── package.json        # name / exports / dsh.client 声明
├── cordis.patch.yml    # bundle 插入的插件行
├── index.js            # host half：空 apply（bundle 需要一个 host 行）
├── client.js           # client half：全部实现（约 630 行，无构建步骤）
├── README.md
├── CHANGELOG.md
└── LICENSE
```

约定（DSH 客户端插件的硬要求）：

- `client.js` 必须是 ModuleLoader 形态，**不能**用 `import` / `export`：
  ```js
  window.__ModuleLoader__.load({
    id: 'dsh-session-find',
    factory(require) {
      const React = require('react');
      return { inject: ['slots'], apply(ctx) { /* ... */ } };
    },
  });
  ```
- 所有副作用（样式、快捷键、槽位）都包在 `ctx.effect(...)` 里，返回值即清理函数。
- 主题色只用 `--dsw-*` 变量，别写死颜色，否则暗色模式会崩。

调试技巧：

- 确认客户端注册成功：检查 `shell.overlay` 与 `conversation.session.header.utilities` 的 occupant 里是否出现 `session-find`（DSH 内置的槽位检查器可查）。
- 改完 `client.js` 后依赖 HMR 或刷新窗口（⌘R）生效；改 `package.json` 的 `dsh.client.inject` 需要重装 bundle。
- 语法自检：`node --check client.js`（它不校验 ModuleLoader 的运行时契约，但能挡住大部分低级错误）。

## Roadmap

- [ ] 正则 / 整词 / 区分大小写开关
- [ ] 跨节点短语匹配
- [ ] 命中列表侧栏（像编辑器的搜索结果面板）
- [ ] 搜索未加载内容：按需逐段加载（需要 host 索引配合，会有延迟代价）

欢迎 issue / PR。

## License

[MIT](./LICENSE) © xueliangGit

---

## English TL;DR

An in-session find bar for DeepSeek Harness. Press `⌘F` (or `Ctrl+F`) inside a session, type, and jump between matches. Matching runs entirely in the page — no model call, no round trip, no token cost. Highlights use the CSS Custom Highlight API; navigation scrolls the conversation container directly without touching React's DOM.

Install as a DSH bundle (`plugin_manager install_bundle <path>`, or add the row to your profile's `cordis.patch.yml`). Requires DSH `0.3.x`. Known limit: it only sees content the chat already rendered — scroll up to load older turns before searching them. MIT licensed.