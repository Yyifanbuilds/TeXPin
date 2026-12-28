[English](README.md)  ·  **简体中文**

[![TeXPin 双 PDF 独立翻页与双击联动、展开公式源码、框选批注并附到 Codex。点击下载 15 秒高清演示。](docs/figures/texpin-workflow.webp)](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-demo.mp4)

<p align="center">
  <strong><a href="https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-0.9.3-Windows-x64.zip">下载 Windows x64 安装包</a></strong> &nbsp;·
  <a href="https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-demo.mp4">高清演示（15 秒 · 1080p）</a> &nbsp;·
  <a href="docs/INSTALL_WITH_AI.zh-CN.md">🔴 AI 安装</a> &nbsp;·
  <a href="docs/main.pdf">图文教程</a> &nbsp;·
  <a href="docs/">示例工程</a> &nbsp;·
  <a href="docs/USAGE.zh-CN.md">使用手册</a> &nbsp;·
  <a href="https://github.com/Yyifanbuilds/TeXPin/releases">所有版本</a>
</p>

**TeXPin** 让你在 VS Code 里对照阅读和修改 LaTeX 论文。左栏停在公式定义处，右栏翻到引用它的段落。双击任一栏的公式，另一栏就会跳到同一位置。你可以在富文本里展开公式源码直接修改，也可以在 PDF 上框选公式、写下批注，最后把多页批注和对应源码一起交给 AI。

**🔴 复制下面的指令发给 AI 即可安装**

```diff
- 请在 Windows x64 上安装并配置 TeXPin，沿用符合要求的已有组件，保留现有工程和个人设置。
- 准备 VS Code 桌面版 1.116+、Python 3.10+ 和 TeX Live（含 ctex、elsarticle 宏包）。
- 配置环境变量，使 VS Code 能调用 Python、XeLaTeX、latexmk 和 SyncTeX。
- 从 https://github.com/Yyifanbuilds/TeXPin/releases/latest 下载最新版 Windows x64 安装包。
- 解压后将 .vsix 安装到我常用的 VS Code 配置文件。若已有其他发行者的同名扩展，先询问我再切换。
- 按需安装我使用的 AI 扩展，如 Codex、Antigravity（AGY）、Claude Code 或 Copilot。登录由我完成。
- 在 TeXPin「自定义」中勾选对应客户端，将选区快捷键设为「自动」，保留 VS Code 原有快捷键。
```

## 第一次使用

**切换语言**　点击预览顶部齿轮旁的 **中 / EN**，即可在简体中文和英文间切换。偏好会自动保存。选择「设置 → 语言 → 跟随系统」可恢复自动选择。VS Code 的命令面板和右键菜单跟随 VS Code 的显示语言。

**准备环境**　使用 Windows x64 本机的 VS Code 桌面版（1.116 或更新的 1.x 版本）、Python 3.10+ 和带有 SyncTeX 的 TeX 发行版，例如 TeX Live。预览、编辑和批注都可以在本机完成，无需安装 AI 扩展、LaTeX Workshop 或 SumatraPDF。

如果已安装其他发行者提供的同名扩展，请先保存修改、处理待办批注并禁用旧扩展，避免两套命令同时运行。

1. 下载上方安装包并解压。在 VS Code 按 `Ctrl+Shift+P`，运行 **Extensions: Install from VSIX…**（从 VSIX 安装），选择 `texpin-0.9.3-win32-x64.vsix`。
2. 运行 **Developer: Reload Window**。打开可信的本地 LaTeX 工程文件夹，选中主 `.tex` 文件，运行 **TeXPin: 用 TeXPin 打开论文 PDF**。也可右键主文件，选择 **选择 PDF 预览方式 → TeXPin**。
3. 在 PDF 正文上**双击鼠标右键**，检查 VS Code 是否跳回对应源码。要反向定位，在编辑器里运行 **TeXPin: 定位当前源码行到预览**。

还没有合适的文稿？[下载示例工程](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-0.9.3-tutorial.zip)，解压后打开 `main.tex`，保持 `figures/` 和它同级。教程本身就是练习稿，使用 XeLaTeX 编译，需要 `ctex` 和 `elsarticle` 等宏包。

## 用一条公式试试

翻到教程第 6 页，在式（2）旁的空白处按住鼠标左键，拖出矩形框住样本方差公式。点 **提问 / 批注**，写下这条意见，按 `Enter` 保存。

> 请核对样本方差的分母。若定义无误，保留公式和编号，只在首次出现处解释 n 的含义。

![选中样本方差公式并写下修改范围](docs/figures/comment.png)

- **自己改**　切换到富文本，直接修改正文或展开公式卡片。核对增删标记后，点 **推送编辑** 或按 `Ctrl+S`，将修订写回源文件并重新编译。
- **集中交给 AI**　在 **自定义** 中核对已识别的客户端，快捷键保留 **自动**。打开要继续的对话，回到 TeXPin 点 **批注 → 附到对话框**，选择 Codex、Antigravity、Claude 或 Copilot。源码选区附上后，按 `Ctrl+V` 粘贴批注，检查内容再发送。
- **对照复核**　打开 **左侧对照**，左栏停在公式定义处，右栏查看引用它的段落或继续编辑。双击鼠标左键可让另一栏跳到对应位置。双 PDF 显示的是同一稿件的不同位置，检查前后版本请看源码差异。

![左栏查看公式定义，右栏对照正文中的核查要求](docs/figures/compare.png)

**发送前请留意**　单条批注框的向上箭头用于保存，向右箭头用于立即提问。调用 Antigravity 的原生即时提问时，会直接发送到当前对话。请先检查目标对话及草稿内容。交给外部 AI 的原文和批注由对应客户端处理。

## 富文本修订

![段内编号与修订明细对应，红色减号和绿色加号分别标明删除与新增数量](docs/figures/revision.png)

**全部** 给每个自然段的修订从 1 开始编号。比如「② −4 +6」表示本段第 2 处删去 4 个字、新增 6 个字。点击编号可对照改前和改后，点「还原」只撤回这一处。**简洁** 收起明细，**无标记** 隐藏修订痕迹，三种视图都能继续编辑。

**逐处还原**　点富文本工具栏里的修订计数，打开「未推送的修订」。点一条记录可回到原位，点「还原」可单独撤回这一处，保留其他修改。

**公式与插图**　阅读时直接看排版后的公式和图片缩略图。点「编辑公式」再修改源码。缩放富文本时，行内公式跟随文字，独立公式和图片保持原大小。同名替换图片后，富文本会重新加载最新缩略图。

**插入自然段**　把鼠标移到标题、插图、表格、公式或列表之间，点击出现的「＋」。也可以在标题末尾按 `Enter`，或点击工具栏「＋ 段落」。

AI 在后台保存 `.tex` 时可以继续输入。按 `Ctrl+S` 时，TeXPin 会把互不重叠的改动合并到最新源码。双方改到同一处时，可以逐处选用任一版或手工合并。推送期间新输入的内容留在下一批草稿中。[了解并行修改和冲突处理](docs/USAGE.zh-CN.md#富文本修订与并行修改)

## 常见问题

| 遇到的情况 | 可以先检查 |
| --- | --- |
| 只看到普通 PDF 阅读器 | 从主 `.tex` 选择 TeXPin 预览。当前版本面向本机工程，请使用本地窗口。 |
| 找不到 Python | 在 VS Code 设置中将 `latexPdfWorkbench.pythonPath` 指向本机 Python 3.10+ 的 `python.exe`。 |
| 可以打开扩展，但编译或定位失败 | 检查编译日志，确认 VS Code 能找到工程使用的 TeX 引擎和 `synctex`。安装工具后重新启动 VS Code。 |
| 改完文字，PDF 还没变化 | 在富文本中先推送编辑。在源码编辑器中先保存，再点 **刷新 PDF**。 |
| 想复查 AI 做过的修改 | 查看主文件旁的 `TeXPin/history-*.md`。只有按要求写入归档回执且此后未被修改的批注才会自动清理。 |

## 从源码打包

| 目录 | 内容 |
| --- | --- |
| [src/extension/](src/extension/) | VS Code 入口、源码写回和 AI 客户端对接 |
| [src/server/](src/server/) | Python 本机服务、编译、SyncTeX 与批注存储 |
| [src/webview/](src/webview/) | 预览、导航、批注与对照视图 |
| [src/webview/editor/](src/webview/editor/) | LaTeX 解析、富文本、修订显示和三方合并 |
| [scripts/](scripts/) · [docs/](docs/) | 构建资源、安装指南、使用手册和示例工程 |

根目录保留扩展清单和外部查看器入口 `texpin-viewer.py`，便于沿用已有 LaTeX Workshop 配置。

从 GitHub 克隆后，在安装了 Python、Node.js 和 npm 的环境中执行以下命令。第一步从 npm 获取固定版本的浏览器资源，校验 SHA-512 并应用 PDF.js 的 MediaBox 适配。使用[包含依赖的源码包](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-0.9.3-source.zip)时可跳过第一步。

```powershell
py -3 -B scripts/vendor-assets.py
npx @vscode/vsce@4.1.1 package --no-dependencies --target win32-x64 --skip-license --out texpin-0.9.3-win32-x64.vsix
```

项目在 `package.json` 中标为 `UNLICENSED`。随包的 PDF.js、KaTeX、Marked 和 DOMPurify 保留各自的许可证，详见 `vendor/` 下各库的许可文件。

[反馈问题](https://github.com/Yyifanbuilds/TeXPin/issues)时，请附上版本号、编译引擎和最小复现步骤。请移除未发表论文、个人路径和私人对话等信息。
