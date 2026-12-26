[![TeXPin 双 PDF 独立翻页与双击联动、展开公式源码、框选批注并附到 Codex。点击下载 15 秒高清演示。](docs/figures/texpin-workflow.webp)](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.8.12/TeXPin-demo.mp4)

<p align="center">
  <strong><a href="https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.8.12/TeXPin-0.8.12-Windows-x64.zip">下载 Windows x64 安装包</a></strong> &nbsp;·
  <a href="https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.8.12/TeXPin-demo.mp4">高清演示（15 秒 · 1080p）</a> &nbsp;·
  <a href="docs/main.pdf">图文教程</a> &nbsp;·
  <a href="docs/">示例工程</a> &nbsp;·
  <a href="docs/USAGE.md">使用手册</a> &nbsp;·
  <a href="https://github.com/Yyifanbuilds/TeXPin/releases">所有版本</a>
</p>

**TeXPin** 让你在 VS Code 里对照阅读和修改 LaTeX 论文。左栏停在公式定义处，右栏翻到引用它的段落。双击任一栏的公式，另一栏就会跳到同一位置。你可以在富文本里展开公式源码直接修改，也可以在 PDF 上框选公式、写下批注，最后把多页批注和对应源码一起交给 AI。

## 第一次使用

**准备环境**　使用 Windows x64 本机的 VS Code 桌面版（1.116 或更新的 1.x 版本）、Python 3.10+ 和带有 SyncTeX 的 TeX 发行版，例如 TeX Live。预览、编辑和批注都可以在本机完成，无需安装 AI 扩展、LaTeX Workshop 或 SumatraPDF。

如果已安装其他发行者提供的同名扩展，请先保存修改、处理待办批注并禁用旧扩展，避免两套命令同时运行。

1. 下载上方安装包并解压。在 VS Code 按 `Ctrl+Shift+P`，运行 **Extensions: Install from VSIX…**（从 VSIX 安装），选择 `texpin-0.8.12-win32-x64.vsix`。
2. 运行 **Developer: Reload Window**。打开可信的本地 LaTeX 工程文件夹，选中主 `.tex` 文件，运行 **TeXPin: 用 TeXPin 打开论文 PDF**。也可右键主文件，选择 **选择 PDF 预览方式 → TeXPin**。
3. 在 PDF 正文上**双击鼠标右键**，检查 VS Code 是否跳回对应源码。要反向定位，在编辑器里运行 **TeXPin: 定位当前源码行到预览**。

还没有合适的文稿？[下载示例工程](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.8.12/TeXPin-0.8.12-tutorial.zip)，解压后打开 `main.tex`，保持 `figures/` 和它同级。教程本身就是练习稿，使用 XeLaTeX 编译，需要 `ctex` 和 `elsarticle` 等宏包。

## 用一条公式试试

翻到教程第 6 页，在式（2）旁的空白处按住鼠标左键，拖出矩形框住样本方差公式。点 **提问 / 批注**，写下这条意见，按 `Enter` 保存。

> 请核对样本方差的分母。若定义无误，保留公式和编号，只在首次出现处解释 n 的含义。

![选中样本方差公式并写下修改范围](docs/figures/comment.png)

- **自己改**　切换到富文本，直接修改正文或展开公式卡片。核对增删标记后，点 **推送编辑** 或按 `Ctrl+S`，将修订写回源文件并重新编译。
- **集中交给 AI**　在 **自定义** 中勾选已安装的客户端。打开要继续的对话，回到 TeXPin 点 **批注 → 附到对话框**，选择 Codex、Antigravity、Claude 或 Copilot。源码选区附上后，按 `Ctrl+V` 粘贴批注，检查内容再发送。
- **对照复核**　打开 **左侧对照**，左栏停在公式定义处，右栏查看引用它的段落或继续编辑。双击鼠标左键可让另一栏跳到对应位置。双 PDF 显示的是同一稿件的不同位置，检查前后版本请看源码差异。

![左栏查看公式定义，右栏对照正文中的核查要求](docs/figures/compare.png)

**发送前请留意**　单条批注框的向上箭头用于保存，向右箭头用于立即提问。调用 Antigravity 的原生即时提问时，会直接发送到当前对话。请先检查目标对话及草稿内容。交给外部 AI 的原文和批注由对应客户端处理。

## 常见问题

| 遇到的情况 | 可以先检查 |
| --- | --- |
| 只看到普通 PDF 阅读器 | 从主 `.tex` 选择 TeXPin 预览。当前版本面向本机工程，请使用本地窗口。 |
| 找不到 Python | 在 VS Code 设置中将 `latexPdfWorkbench.pythonPath` 指向本机 Python 3.10+ 的 `python.exe`。 |
| 可以打开扩展，但编译或定位失败 | 检查编译日志，确认 VS Code 能找到工程使用的 TeX 引擎和 `synctex`。安装工具后重新启动 VS Code。 |
| 改完文字，PDF 还没变化 | 在富文本中先推送编辑。在源码编辑器中先保存，再点 **刷新 PDF**。 |
| 想复查 AI 做过的修改 | 查看主文件旁的 `TeXPin/history-*.md`。只有按要求写入归档回执且此后未被修改的批注才会自动清理。 |

## 从源码打包

仓库根目录是扩展工程。VS Code 入口为 `extension.js`，对话交接在 `ide-bridge.js`，本地预览和编译服务在 `bridge.py`、`texpin_project.py`。页面、批注和富文本编辑分别从 `shell.mjs`、`review-ui.mjs`、`rich-editor.mjs` 进入。

从 GitHub 克隆后，在安装了 Python、Node.js 和 npm 的环境中执行以下命令。第一步从 npm 获取固定版本的浏览器资源，校验 SHA-512 并应用 PDF.js 的 MediaBox 适配。使用[包含依赖的源码包](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.8.12/TeXPin-0.8.12-source.zip)时可跳过第一步。

```powershell
py -3 -B vendor-assets.py
npx @vscode/vsce@4.1.1 package --no-dependencies --target win32-x64 --skip-license --out texpin-0.8.12-win32-x64.vsix
```

项目在 `package.json` 中标为 `UNLICENSED`。随包的 PDF.js、KaTeX、Marked 和 DOMPurify 保留各自的许可证，详见 `vendor/` 下各库的许可文件。

[反馈问题](https://github.com/Yyifanbuilds/TeXPin/issues)时，请附上版本号、编译引擎和最小复现步骤。请移除未发表论文、个人路径和私人对话等信息。

