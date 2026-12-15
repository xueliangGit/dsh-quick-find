# Changelog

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