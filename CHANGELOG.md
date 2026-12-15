# Changelog

## 0.2.1

- 新增 `Aa`「区分大小写」开关（默认关 = 不区分，行为与 0.2.0 一致）；按 VS Code 查找条顺序排在第一位。
- 区分大小写同时作用于已渲染层（字面量与正则）与历史层：请求体新增 `caseSensitive`，`index.js` 的字面匹配与整词校验按同一 flag 决定是否忽略大小写；字段缺省即 `false`，老宿主/老客户端互不影响。
- 正则开着时整词开关置灰不可点（正则态忽略整词），存储值保留，关正则即恢复。
- 测试 53 个（新增大小写语义 5 例 + host 下推 1 例）。

## 0.2.0

- 双速搜索：已渲染命中 + 全历史事件级命中（host 半转调 `sessionQuery.filterEvents`）。
- `⌘Enter` 手动全量；「自动搜历史」可关。
- 整词、正则开关；正则错误就地提示。
- 窗口外命中显示"加载到 N 附近"；其他会话命中可跳转并带词。
- 新增 `engines.dsh` 与 `node --test` 测试（42 个纯函数/接口用例）。

## 0.1.0 — 2026-12-15

首个可用版本。

- ⌘F / Ctrl+F 在会话内查找，`Esc` 关闭
- 实时匹配（90ms 防抖），全量高亮 + 当前命中强调（CSS Custom Highlight API）
- `Enter` / `Shift+Enter` / `↑` / `↓` 在命中间循环跳转，命中处滚到视野中间
- 会话头部工具栏的放大镜入口
- 快捷键注册进 DSH 快捷键系统（`session.find`），可在「设置 → 快捷键」里改键；快捷键服务不可用时退回自带的 keydown 捕获
- 中英文案跟随 locale；颜色全部走 `--dsw-*` 主题变量
- 跳过脚本/样式/输入框/隐藏与零尺寸节点；命中上限 2000 处并给出提示
- 通过 `plugin_manager install_bundle` 可直接安装为 DSH bundle

### 命名

发布名为 **`dsh-quick-find`**（npm 上 `dsh-session-find` 已被 fomalhaut1998/dsh-session-find 占用，功能定位也不同：它偏正则/整词的重型搜索，本包只做最轻的定位）。`publishConfig.registry` 固定指向 npmjs，避免本机默认镜像源导致发错。
