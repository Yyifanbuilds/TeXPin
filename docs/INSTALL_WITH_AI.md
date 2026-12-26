# 交给 AI 安装 TeXPin

适合全新的 **Windows x64 本机**，包括还没装 VS Code 的电脑。使用能在本机运行 PowerShell、安装软件和操作桌面的 AI。现有电脑可以从同一套步骤开始，已满足要求的部分会跳过。

> [!CAUTION]
> **🔴 复制下面三行给 AI 即可开始。** 如果 AI 读不到 GitHub，请把本文全文发给它。仅能聊天的 AI 无法直接操作电脑。

```diff
- 请读取 https://raw.githubusercontent.com/Yyifanbuilds/TeXPin/main/docs/INSTALL_WITH_AI.md 并在这台 Windows x64 电脑上执行。
- 从零检查并补齐 VS Code、Python、TeX、TeXPin 和我使用的 AI 客户端。保留现有配置，按客户端原生命令适配快捷键。
- 用示例工程验证编译、双向定位、富文本推送和批注附加，不发送消息。最后列出验证结果和仍需我操作的步骤。
```

可以补一句「我用 Codex 和 AGY」或「只装本地编辑功能」。AGY 指 Google Antigravity 的 VS Code 扩展。已有电脑通常只需要更新 TeXPin。安装完成后，在各客户端使用相同的「批注 → 附到对话框」入口即可。

---

## 给安装 AI 的执行说明

实际执行以下步骤，按电脑现状调整。执行前简述要补齐的组件。只使用官方来源，保留已有工程、设置、快捷键和其他扩展。使用独立的临时目录处理下载和验收。遇到需要本人登录、系统授权、确认工作区信任或选择账号时，留给本人操作。不要索取密码或令牌，不向任何对话发送内容。

### 1. 识别本机和目标 VS Code 配置文件

在同一 PowerShell 会话内运行下列片段。若切换终端，请重新设置变量。先确认操作的是用户日常使用的 Windows **本机** 环境。远程 SSH、WSL、浏览器版 VS Code、其他 IDE 和其他架构不能直接套用本指南。

```powershell
$ErrorActionPreference = 'Stop'
[System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
Get-Command winget,code.cmd,py.exe,python.exe,latexmk,xelatex,synctex,kpsewhich -ErrorAction SilentlyContinue |
    Select-Object Name,Source
Get-PSDrive -PSProvider FileSystem | Select-Object Name,Free
$work = Join-Path ([IO.Path]::GetTempPath()) ('TeXPin-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
```

- 有多个 VS Code 时，按用户正在使用的版本和配置文件选择。下文以微软稳定版为例。`$profileArgs` 留空用于默认配置文件，只有确认名称已存在才填 `@('--profile','已有名称')`。拼错名称可能创建新配置文件。
- 检查已装的 AI 扩展和用户明示的目标。若只有一个明确的客户端，直接使用。有多个需要的客户端时全部保留。没有线索且用户需要 AI 对接时，只问一次要用哪些，可多选。安装本地功能无需等待登录。
- 若装过同名 TeXPin，先核对扩展 ID。遇到其他发行者的 `*.latex-pdf-workbench`，先让用户保存修订、处理待办批注并确认如何切换。先禁用旧版再继续，不卸载或清空旧版数据。不同发行者的本机批注和偏好相互独立。

### 2. 补齐 VS Code 和 Python

只执行缺失组件对应的安装命令。已有 VS Code 需要 **1.116.0 或更新的 1.x 版**，已有 Python 需要 **3.10 或更新的 3.x 版**。已安装但过旧时，使用该软件原有的更新渠道。先用 `winget show --id 包名 --exact --source winget` 核对发行者。若没有 WinGet，使用 [VS Code 官方 Windows 安装包](https://code.visualstudio.com/docs/setup/windows) 和 [Python 官方 Windows 安装包](https://www.python.org/downloads/windows/)，选择 x64 用户安装。

```powershell
# 按缺失项分别执行
winget install --id Microsoft.VisualStudioCode --exact --source winget --scope user --architecture x64
winget install --id Python.Python.3.12 --exact --source winget --scope user --architecture x64
```

安装后重新打开终端或使用绝对路径。不要为刷新 PATH 强行关闭有未保存内容的 VS Code 窗口。

```powershell
$code = @(
    (Get-Command code.cmd -ErrorAction SilentlyContinue).Source
    "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd"
    "$env:ProgramFiles\Microsoft VS Code\bin\code.cmd"
) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
if (!$code) { throw '请先确认 VS Code 安装目录和 bin\code.cmd 路径' }
$profileArgs = @()
& $code --version
$installed = @(& $code @profileArgs --list-extensions --show-versions)
if ($LASTEXITCODE) { throw '无法读取目标配置文件的扩展列表' }
$installed | Where-Object { $_ -match 'latex-pdf-workbench|chatgpt|antigravity|claude-code|copilot|latex-workshop' }
py -3 -c "import sys; assert sys.version_info >= (3,10); print(sys.executable,sys.version)"
```

如果没有 `py.exe`，用已装的 `python.exe` 绝对路径执行同一段 `-c` 检测。常见路径为 `%LOCALAPPDATA%\Programs\Python\Python312\python.exe`。不要把指向 Microsoft Store 的占位符当作可用解释器。TeXPin 会自动查找 Python。只有自动检测失败时，才在目标 VS Code 用户设置中把 `latexPdfWorkbench.pythonPath` 指向刚验证的完整路径，保留其他设置。运行发行包无需 Node.js、npm 或额外的 pip 包。

### 3. 准备中文论文编译和双向定位

先用 `Get-Command -All xelatex,latexmk,synctex,kpsewhich -ErrorAction SilentlyContinue` 检查工具来自哪套 TeX。已能编译示例的 TeX Live 或 MiKTeX 可继续使用。缺宏包时先用原发行版的包管理器补齐，避免两套 TeX 的 PATH 互相覆盖。

新机器推荐 [TeX Live 官方 Windows 安装](https://tug.org/texlive/windows.html)。完整方案下载量和磁盘占用较大，先核对可用空间和网络条件。空间不足时征得用户同意后用较小方案和宏包管理器补齐依赖。以下为从 [CTAN](https://ctan.org/mirrors) 取得安装器的示例。若自动跳转的镜像不可用，可用 [Illinois CTAN 镜像](https://ctan.math.illinois.edu/systems/texlive/tlnet/install-tl.zip) 或官方列表中的其他 HTTPS 镜像替换下载地址，保持证书验证。

```powershell
$tlzip = Join-Path $work 'install-tl.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://mirror.ctan.org/systems/texlive/tlnet/install-tl.zip' -OutFile $tlzip
Expand-Archive -LiteralPath $tlzip -DestinationPath (Join-Path $work 'installer')
$tl = Get-ChildItem -LiteralPath (Join-Path $work 'installer') -Filter 'install-tl-windows.bat' -Recurse |
    Select-Object -First 1
if (!$tl) { throw '未找到 TeX Live Windows 安装器' }
& $tl.FullName --help
```

使用当版帮助核对参数。选用可写、无空格的短英文新路径，核对该路径没有旧安装。支持下列参数时，可从安装器所在目录运行完整安装。否则打开官方安装器选择完整方案。等待安装进程实际结束，检查日志和工具版本。

```powershell
$texdir = 'C:\texlive\texpin'
if (Test-Path -LiteralPath $texdir) { throw '安装目录已存在，请先检查原安装' }
Push-Location -LiteralPath $tl.DirectoryName
try {
    & $tl.FullName --no-gui --no-interaction --scheme=scheme-full "--texdir=$texdir"
    if ($LASTEXITCODE) { throw 'TeX Live 安装未成功，请检查安装日志' }
} finally { Pop-Location }
```

检查新终端和 VS Code 都能找到 `<实际 TeX 根目录>\bin\windows`。必要时仅把缺失的目录追加到当前用户 PATH，保留原值、去掉重复项。不要使用会截短整个 PATH 的写法。请用户保存工作后重启 VS Code，让扩展宿主获得最新环境变量。

```powershell
xelatex --version | Select-Object -First 1
latexmk -v | Select-Object -First 3
Get-Command synctex
'ctex.sty','elsarticle.cls','FandolSong-Regular.otf','amsmath.sty','xurl.sty','booktabs.sty','hyperref.sty' |
    ForEach-Object { kpsewhich $_ }
```

示例用 XeLaTeX、ctex、Fandol 和 elsarticle。若有缺项，在相同版本的 TeX Live 中用 `tlmgr search --global --file 文件名` 查包，再用 `tlmgr install 包名` 安装。若本地旧版和在线仓库年份不一致，使用对应版本的存档源或按官方指引升级。最终以实际编译和定位结果为准。

### 4. 取得官方发行包并安装 TeXPin

从 [Yyifanbuilds/TeXPin 正式发行页](https://github.com/Yyifanbuilds/TeXPin/releases/latest) 选择 Windows x64 包，下面的脚本自动匹配最新正式版本。自动生成的 Source code 包缺少浏览器依赖，不能直接当 VSIX 安装。脚本同时校验 GitHub 记录的 SHA-256 和包内的发布者、名称、版本。

```powershell
$release = Invoke-RestMethod -Uri 'https://api.github.com/repos/Yyifanbuilds/TeXPin/releases/latest'
$tag = $release.tag_name
if ($tag -notmatch '^v\d+\.\d+\.\d+$') { throw '无法识别正式版本号' }
$ver = $tag.Substring(1)
if ([version]$ver -lt [version]'0.9.0') { throw '当前发行版还不支持本文的自动适配功能' }
function Get-TeXPinAsset([string]$name) {
    $asset = @($release.assets | Where-Object { $_.name -ceq $name })
    if ($asset.Count -ne 1) { throw "找不到唯一的 $name" }
    $url = "https://github.com/Yyifanbuilds/TeXPin/releases/download/$tag/$name"
    if ($asset[0].browser_download_url -cne $url) { throw '下载地址与发行版本不匹配' }
    $zip = Join-Path $work $name
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip
    $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
    if ($asset[0].digest -ne "sha256:$hash") { throw '缺少校验值或文件校验失败，暂停安装' }
    return $zip
}
$package = Get-TeXPinAsset "TeXPin-$ver-Windows-x64.zip"
$unpacked = Join-Path $work 'package'
Expand-Archive -LiteralPath $package -DestinationPath $unpacked
$vsix = Join-Path $unpacked "texpin-$ver-win32-x64.vsix"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$bundle = [IO.Compression.ZipFile]::OpenRead($vsix)
try {
    $reader = [IO.StreamReader]::new($bundle.GetEntry('extension/package.json').Open())
    try { $manifest = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
} finally { $bundle.Dispose() }
$id = "$($manifest.publisher).$($manifest.name)"
if ($id -cne 'texpin.latex-pdf-workbench' -or $manifest.version -cne $ver) { throw '扩展标识或版本不匹配' }
$installed = @(& $code @profileArgs --list-extensions --show-versions)
if ($LASTEXITCODE) { throw '扩展列表读取失败' }
$other = $installed | Where-Object { $_ -match '^(?!texpin\.)[^.]+\.latex-pdf-workbench@' }
if ($other) { throw '存在其他发行者的同名扩展，请先核实旧版已禁用并由用户确认切换' }
$previous = $installed | Where-Object { $_ -like "$id@*" } | Select-Object -First 1
if ($previous -and [version]($previous.Split('@')[1]) -gt [version]$ver) { throw '已装版本更新，保留现状' }
if ($installed -notcontains "$id@$ver") {
    & $code @profileArgs --install-extension $vsix
    if ($LASTEXITCODE) { throw 'VSIX 安装失败' }
}
$check = @(& $code @profileArgs --list-extensions --show-versions)
if ($LASTEXITCODE -or $check -notcontains "$id@$ver") { throw '扩展版本复核失败' }
$check | Where-Object { $_ -eq "$id@$ver" }
```

若提示重复发行者，CLI 可能仍会列出已禁用的扩展。在 VS Code 扩展面板核实旧版确已禁用，且用户同意切换后，才能从 `$previous` 那一行继续。若同版已装但被禁用，在目标配置文件中启用。遇到网络限制，用浏览器打开同一个官方发行页，手动核对版本与哈希后，在 VS Code 运行 **Extensions: Install from VSIX…**。不要降低证书、信任或下载校验要求。

### 5. 配置 AI 客户端和快捷键

先用当前配置文件的扩展列表确认目标。只安装用户使用的客户端。以下是安装示例，把数组改成已确认需要且尚未安装的 ID。若商店暂不可用或查不到对应扩展，检查官方发布渠道，不要猜测相近名称安装。登录、订阅和组织权限由用户本人处理。独立桌面客户端或 CLI 可以执行本指南，但「附到对话框」需要同一个 VS Code 窗口中可用的原生选区命令。

```powershell
$wanted = @('openai.chatgpt')   # 仅为示例，按用户选择修改
foreach ($clientId in $wanted) {
    if ($check -like "$clientId@*") { continue }
    & $code @profileArgs --install-extension $clientId
    if ($LASTEXITCODE) { Write-Warning "请检查 $clientId 的官方发布渠道和安装权限" }
}
& $code @profileArgs --list-extensions --show-versions
```

| 对话目标 | VS Code 扩展 ID | TeXPin 识别的选区命令，按客户端版本取可用项 |
| --- | --- | --- |
| Codex | `openai.chatgpt` | `chatgpt.addToThread` |
| Antigravity（AGY） | `google.google-antigravity` | `antigravity.insertSnippet` |
| Claude Code | `anthropic.claude-code` | `claude-vscode.insertAtMention`、`claude-code.insertAtMentioned`、`claude-code.insertAtMention` |
| GitHub Copilot | `GitHub.copilot-chat` 或已有的 `GitHub.copilot` | `workbench.action.chat.attachSelection`、`github.copilot.chat.attachSelection`、`workbench.action.chat.addSelectionToChat` |

**统一操作入口，各自保留键位。** 在同一配置文件里启用目标扩展，保存工作后运行 **Developer: Reload Window**，打开示例主文件，再开 TeXPin。点顶部「自定义」，首次使用会根据已检测到的客户端勾选，已有的手动选择会保留。核对勾选项，每行保留「自动」，点「保存」。若没有任何 AI 客户端，可直接使用编译、批注和富文本。

- **没有绑定快捷键也能用。** TeXPin 直接调用目标客户端提供的选区命令。例如 A 电脑把 Codex 绑定到 `Ctrl+Shift+Z`，B 电脑将同一个组合键分给别的命令，两台电脑都可以直接选「附到对话框 → Codex」。不要统一覆盖 VS Code 的 `keybindings.json`。
- **已有个人按键。** 在 VS Code 按 `Ctrl+K`，再按 `Ctrl+S` 打开键盘快捷方式，搜索表中的命令 ID，确认它是“添加选区到对话”且在文本编辑器有选区时可用。需要指定时，在 TeXPin「自定义」对应行按一次已有组合键，保存即可。该栏只在目标客户端支持的命令之间选择，不会创建全局热键。按 `Backspace` 或 `Delete` 恢复该行「自动」。不要把“发送消息”“新对话”或终端命令填入此处。
- **客户端已装但无法附加。** 核对安装位置、当前 Profile、启用状态、账号和工作区信任，打开该扩展的对话面板使其激活。若找不到表中的任何选区命令，记录真实扩展 ID、版本和命令名，报告当前版本无法自动附加。切勿模拟不明热键或把内容发给其他客户端。

| 在哪里 | 操作 | 默认按键或入口 |
| --- | --- | --- |
| VS Code 源码 | 打开 TeXPin | `Ctrl+Shift+P` → **TeXPin: 用 TeXPin 打开论文 PDF** |
| 已聚焦的 `.tex` | 选择预览 | 未装 LaTeX Workshop 时用 `Ctrl+Alt+V`，装了 Workshop 则保留其原入口 |
| TeXPin | 已选文字或框选后写批注 | `Enter` 或 `Ctrl+Shift+Z` |
| TeXPin | 没有选区时切换 PDF / 富文本 | `Ctrl+Shift+Z`，可在「自定义」改成独立按键 |
| 批注输入框 | 保存、换行 | `Enter` 保存，`Shift+Enter` 换行 |
| 富文本正文 | 行内公式、撤销、重做、推送 | `Ctrl+M`、`Ctrl+Z`、`Ctrl+Y`、`Ctrl+S` |
| 批注列表 | 把源码附到当前对话 | 「附到对话框」选客户端，转到正确输入框后 `Ctrl+V` 粘贴批注 |

> [!WARNING]
> 批量「附到对话框」会复制批注，覆盖剪贴板。单条批注右箭头是即时提问，若 AGY 同时提供 `antigravity.addContext` 和 `antigravity.triggerSend`，会直接发送到当前对话，可能连带输入框原有草稿。安装验收时不要点右箭头，不按发送键。

### 6. 可选的 LaTeX Workshop 和 SumatraPDF

TeXPin 自带编译、预览和双向定位。没有额外需求时无需安装另两个工具。已有 LaTeX Workshop（`James-Yu.latex-workshop`）时保留原设置，用命令面板或右键「选择 PDF 预览方式」即可。若用户明确想用 Workshop 外部查看器打开 TeXPin 选择器，按下面方式只修改相关设置。

1. 在 VS Code 扩展视图找到当前版本 TeXPin 的安装目录，确认根目录下存在 `texpin-viewer.py`。使用上面已验证的 `python.exe` 和 `code.cmd` 绝对路径。
2. 先记下已有外部查看器命令和参数。若为 SumatraPDF，将它的程序路径和原参数分别保留在 `latexPdfWorkbench.sumatraCommand`、`latexPdfWorkbench.sumatraArgs`，保留 `%PDF%` 占位符。
3. 将 `latex-workshop.view.pdf.viewer` 设为 `external`，`latex-workshop.view.pdf.external.viewer.command` 设为 Python 可执行文件绝对路径。`latex-workshop.view.pdf.external.viewer.args` 依次填四个独立字符串，分别是脚本绝对路径、`code.cmd` 绝对路径、`vscode`、`%PDF%`。使用 JSON 数组，路径中的反斜线需要转义。升级扩展后重新检查脚本路径。
4. 用编译好的示例验证 Workshop 的查看入口和原来的普通 PDF 查看器，出错时仅还原刚才调整的设置。

### 7. 用示例验收，逐项给出结果

下载同版本的示例工程，保留 `figures` 目录和 `main.tex` 的相对位置。先检查示例源码，再用临时副本测试。不要用用户的实际论文试写。

```powershell
$tutorial = Get-TeXPinAsset "TeXPin-$ver-tutorial.zip"
$sample = Join-Path $work 'sample'
Expand-Archive -LiteralPath $tutorial -DestinationPath $sample
Push-Location -LiteralPath $sample
try {
    latexmk -norc -xelatex -synctex=1 -interaction=nonstopmode -halt-on-error main.tex
    if ($LASTEXITCODE -or !(Test-Path main.pdf) -or !(Test-Path main.synctex.gz)) {
        throw '缺少 PDF 或 SyncTeX，请先解决编译错误'
    }
} finally { Pop-Location }
& $code @profileArgs --new-window $sample
```

1. 打开 `main.tex`，确认工作区可信后运行 **TeXPin: 用 TeXPin 打开论文 PDF**。核对 PDF 有中文、图片、公式且没有缺字。若没有集成浏览器，核对微软桌面版版本、浏览器功能是否启用以及组织策略。
2. 在 PDF 正文上双击右键，确认源码跳到对应行。换一段源码，运行 **TeXPin: 定位当前源码行到预览**，确认 PDF 跟随。
3. 进富文本，删两个字再加一句。核对「全部」只标实际变化，「简洁」「无标记」能正常切换，撤销和重做可用。在另一个段落从 VS Code 修改源码并保存，再回富文本按 `Ctrl+S`，检查两处改动均写回且 PDF 重编成功。同一处改成不同内容时应出现合并选择，点「稍后处理」应能继续编辑。
4. 每个目标客户端单独验证。只用虚构示例文字，在空白测试对话旁选一行、写「仅测试，勿发送」、保存批注。点「批注 → 附到对话框」后选目标，确认选区进入正确客户端，粘贴并核对草稿，**不发送**。清除本次测试创建的草稿与引用，保留原有对话。未登录或不能操作桌面时明确列为未验证。
5. 给用户列出实际安装版本、使用的 VS Code 配置文件、Python 路径、编译引擎、各客户端命令和键位、各项验收结果及必要的人工步骤。若失败，给出具体错误和下一步。关闭测试窗口后，仅清理本次创建且不再需要的临时文件，不触碰用户原稿。

官方参考包括 [WinGet 安装参数](https://learn.microsoft.com/windows/package-manager/winget/install)、[VS Code 命令行和配置文件](https://code.visualstudio.com/docs/configure/command-line)、[TeX Live 安装手册](https://tug.org/texlive/doc/texlive-en/texlive-en.html) 和 [GitHub Releases API](https://docs.github.com/rest/releases/releases#get-the-latest-release)。继续阅读 [TeXPin 使用手册](USAGE.md)。
