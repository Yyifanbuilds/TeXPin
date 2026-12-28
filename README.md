**English**  ·  [简体中文](README.zh-CN.md)

[![TeXPin in action. Compare two parts of a paper, edit an equation and attach a note to Codex.](docs/figures/texpin-workflow.webp)](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-demo.mp4)

<p align="center">
  <strong><a href="https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-0.9.3-Windows-x64.zip">Download for Windows x64</a></strong> &nbsp;·
  <a href="https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-demo.mp4">Watch the demo (15 s, 1080p, Chinese UI)</a> &nbsp;·
  <a href="docs/INSTALL_WITH_AI.md">Install with AI</a> &nbsp;·
  <a href="docs/main.en.pdf">Illustrated tutorial</a> &nbsp;·
  <a href="https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-0.9.3-tutorial.zip">Sample project</a> &nbsp;·
  <a href="docs/USAGE.md">User guide</a> &nbsp;·
  <a href="https://github.com/Yyifanbuilds/TeXPin/releases">Releases</a>
</p>

**TeXPin** lets you read and revise LaTeX papers in VS Code. Keep an equation in view on the left while you check the argument that uses it on the right. Double-click in either pane to bring the other to the same passage. Edit the equation in place, or mark up the PDF and send your notes to an AI assistant along with the relevant lines of TeX.

**Install with an AI assistant** · Copy these instructions into a chat with an assistant that can install software on your PC.

```diff
- Install TeXPin on Windows x64. Reuse compatible tools and keep my current projects and personal settings intact.
- Check for desktop VS Code 1.116 or later in the 1.x series, Python 3.10+ and TeX Live with ctex and elsarticle. Install missing components.
- Make sure VS Code can run Python, XeLaTeX, latexmk and SyncTeX from PATH.
- Download the latest Windows x64 package from https://github.com/Yyifanbuilds/TeXPin/releases/latest.
- Extract it and install the .vsix in my usual VS Code profile. Ask before switching from a TeXPin extension by another publisher.
- Install only the AI extensions I use, such as Codex, Antigravity (AGY), Claude Code or Copilot. I will sign in myself.
- Under Customize in TeXPin, enable those assistants and leave the source shortcut on Auto. Keep my VS Code keybindings.
```

## Get started

You need **Windows x64**, **VS Code desktop** (1.116 or a later 1.x release), **Python 3.10+** and a local **TeX distribution with SyncTeX**, such as TeX Live. You can preview, edit and annotate locally. AI extensions, LaTeX Workshop and SumatraPDF are optional.

If you already use a TeXPin extension from a different publisher, save your edits and finish any outstanding notes before disabling it. Running both extensions can cause command conflicts.

1. Download and unzip the Windows package. In VS Code, press `Ctrl+Shift+P`, run **Extensions: Install from VSIX…** and select `texpin-0.9.3-win32-x64.vsix`.
2. Run **Developer: Reload Window**. Open a trusted local LaTeX project, select its main `.tex` file and run **TeXPin: Open Paper in TeXPin**. You can also right-click the file and choose **Choose PDF Viewer → TeXPin**.
3. Double-click the **right** mouse button on a passage in the PDF to jump to the source. To go the other way, place the cursor in the editor and run **TeXPin: Go to Current Source Line in Preview**.

Use **中 / EN** next to the gear to switch between Simplified Chinese and English. TeXPin remembers your choice. Select **Settings → Language → System** to follow the system again. VS Code menus and commands follow the VS Code display language.

Need a paper to try it on? [Download the sample project](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-0.9.3-tutorial.zip), extract it and open `main.en.tex`. Keep the `figures/` folder beside it. The tutorial doubles as a practice manuscript. Compile with XeLaTeX and `elsarticle`. The Chinese edition (`main.tex`) also uses `ctex`.

## Try reviewing an equation

Go to page 6 of the tutorial. Start in the margin beside equation (2), hold the left mouse button and drag a box around the sample variance formula. Click **Ask / Note**, enter the request below and press `Enter` to save it.

> Check the denominator in the sample variance formula. If it is correct, keep the equation and its number as they are and define n when it first appears.

![A note attached to the sample variance equation](docs/figures/en/comment.png)

- **Make the change yourself.** Switch to **Rich Text** to edit the paragraph or click **Edit equation** to work on the TeX. Check the changes, then click **Apply edits** or press `Ctrl+S` to update the source and rebuild the PDF.
- **Review several notes together.** Under **Customize**, enable the assistants you use and leave the source shortcut on **Auto**. Open the chat you want to continue. In TeXPin, choose **Notes → Attach to chat** and select Codex, Antigravity, Claude or Copilot. Once the source selections appear in the chat, press `Ctrl+V` to paste your notes. Review the message before sending.
- **Check the result.** Click **Compare** to keep the definition on the left while reading or editing the discussion on the right. Double-click with the left mouse button to align the other pane. Both panes show the same manuscript. Use a source diff to compare versions.

![The equation on the left and its interpretation on the right](docs/figures/en/compare.png)

**Before sending a note** · In the note editor, the up arrow saves the note and the right arrow starts a question. If Antigravity's native send command is available, the right arrow sends directly to the current chat. Check the conversation and clear any unrelated draft first. The selected AI client processes the text and notes you share.

## Review edits in Rich Text

![Numbered edits with the original and revised text shown below the paragraph](docs/figures/en/revision.png)

**All** numbers the changes in each paragraph from 1. For example, `② −4 +6` marks the second change, with four characters deleted and six added. Click a number to compare the original and revised text. **Simple** collapses the details. **Clean** hides markup. You can edit in all three views.

**Revert one change.** Click the change count in the Rich Text toolbar to open **Pending changes**. Select an entry to jump to it, or click **Revert** to undo just that edit, even if you made other changes later.

**Read equations and figures.** Equations appear typeset, and figures appear as thumbnails. Choose **Edit equation** to see the source. Inline math scales with the paragraph. Display equations and images keep their size. Replacing a figure under the same filename refreshes its thumbnail.

**Insert a paragraph.** Hover between a heading, figure, table, equation or list and click the **+** in the gap. You can also press `Enter` at the end of a heading or click **＋ Paragraph**.

You can keep typing while an assistant saves changes to the same `.tex` file. When you press `Ctrl+S`, TeXPin merges independent edits and asks you to review conflicts one at a time. Anything you type while it saves stays in the next draft. [Read about concurrent edits and conflicts](docs/USAGE.md#working-on-the-same-file)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The PDF opens in a regular viewer | In a local VS Code window, select TeXPin from the main `.tex` file. |
| TeXPin cannot find Python | Set `latexPdfWorkbench.pythonPath` to the full path of a local Python 3.10+ executable. |
| Compilation or navigation fails | Check the build log. Make sure VS Code can run the project's TeX engine and `synctex`. Restart VS Code after installing tools. |
| The PDF still shows the old text | In Rich Text, use **Apply edits**. In the source editor, save the file and click **Refresh PDF**. |
| You want to check an assistant's edits | Look in `TeXPin/history-*.md` beside the main file. TeXPin clears only notes acknowledged in the archive that you have not edited since. |

## Build from source

| Directory | Contents |
| --- | --- |
| [src/extension/](src/extension/) | VS Code commands, source updates and integrations with AI assistants |
| [src/server/](src/server/) | Local Python server, compilation, SyncTeX and note storage |
| [src/webview/](src/webview/) | Preview, navigation, notes and side-by-side reading |
| [src/webview/editor/](src/webview/editor/) | LaTeX parsing, rich text editing, change tracking and three-way merges |
| [scripts/](scripts/) · [docs/](docs/) | Asset preparation, installation instructions, user guides and sample projects |

The extension manifest and `texpin-viewer.py` are in the repository root so existing LaTeX Workshop configurations can keep using the external viewer.

After cloning, run the commands below with Python, Node.js and npm installed. The first command retrieves pinned browser assets from npm, checks their SHA-512 digests and adapts PDF.js to expose MediaBox coordinates for SyncTeX. Skip that step if you downloaded the [source package with dependencies](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-0.9.3-source.zip).

```powershell
py -3 -B scripts/vendor-assets.py
npx @vscode/vsce@4.1.1 package --no-dependencies --target win32-x64 --skip-license --out texpin-0.9.3-win32-x64.vsix
```

The project is marked `UNLICENSED` in `package.json`. PDF.js, KaTeX, Marked and DOMPurify retain their respective licenses under `vendor/`.

When [reporting an issue](https://github.com/Yyifanbuilds/TeXPin/issues), include the TeXPin version, TeX engine and a minimal example. Remove unpublished research, personal paths and private conversations before posting.
