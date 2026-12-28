**English**  ·  [简体中文](USAGE.zh-CN.md)

# Using TeXPin

[Install with AI](INSTALL_WITH_AI.md) · [Quick start](../README.md#get-started) · [Illustrated tutorial](main.en.pdf) · [Practice project](https://github.com/Yyifanbuilds/TeXPin/releases/download/v0.9.3/TeXPin-0.9.3-tutorial.zip)

TeXPin lets you read, edit and annotate a LaTeX project in VS Code on Windows. It includes a local build service, a PDF viewer, a rich text editor and SyncTeX support. It runs independently of LaTeX in AI Sidebar (`latex-codex`).

## Choose a language

Click **中 / EN** next to the gear to switch between English and Simplified Chinese. Your choice is saved automatically. Switching keeps the current manuscript, notes and pending edits in place. Choose **Settings → Language → System** to follow the system again. The Command Palette and Explorer context menus use the VS Code display language.

## Open a paper and navigate

Right-click the main `.tex` file and select **Choose PDF Viewer**. Choose **TeXPin**, **SumatraPDF** or **Open both**. If you use LaTeX Workshop, keep using its PDF viewer command or `Ctrl+Alt+V`. Without LaTeX Workshop, TeXPin provides the same shortcut. In TeXPin you can also open the project's compiled PDF in SumatraPDF without closing your preview.

| To do this | Use this gesture or command |
| --- | --- |
| Locate the underlying `.tex` line in VS Code | Double-click with the **right** mouse button in either PDF or in Rich Text. Hold `Shift` and right-click for the browser menu. |
| Go from source to preview | Run **TeXPin: Go to Current Source Line in Preview** with the cursor on the relevant line. |
| Align two panes | Double-click with the **left** mouse button. The other pane jumps to the same passage, whether it shows the PDF or Rich Text. |
| Find text in the PDF | Press `Ctrl+F` or click the search icon. `Enter` advances, `Shift+Enter` goes back and `Esc` closes search. |
| Change zoom | Click the percentage to switch between 100% and 120%. Hover over it and scroll or drag the dial for finer control. |
| Jump between pages or sections | Drag the page indicator, or hover over it to open the outline. Choose **Wheel** or **Timeline** and click a heading. The timeline scrolls independently. |

**Compare** opens a read-only PDF on the left. Scroll and zoom each pane independently, drag the divider to resize them, or link scrolling in Rich Text. Refreshing updates both panes and keeps their reading positions. You can select and annotate text in the reference PDF. Both panes share the same notes.

**Theme** offers ten light and ten dark interface palettes. **PDF background** controls the paper color in both panes independently of the interface. It includes six light and six dark choices plus **White (original)**. Return to white to check the colors of figures.

## Write and share notes

1. Select text or drag a box around it. In the PDF, press `Enter`, right-click or use **Ask / Note**. You can also set a keyboard shortcut under **Customize**.
2. Type the request. Use `Shift+Enter` to add a line. Click the up arrow or press `Enter` to save. The right arrow starts a question without saving a note.
3. Open **Notes** to edit the list. Click a numbered marker in the PDF to focus its note. The pane scrolls independently and you can drag its divider. **Settings → Note text size** scales only the note text. The default is 1.
4. To review a batch, open the intended chat, then choose **Attach to chat**. Select an assistant you enabled under **Customize**. After the editor attaches the source selections, press `Ctrl+V` to paste the notes. Review them before sending. This action uses the current chat and leaves sending to you.

**Asking about one passage.** The right arrow attaches the TeX selection as a native source reference. The message contains your wording and the selected text, using the beginning and end of long selections. It omits duplicate line numbers and batch instructions. With Codex, Claude or Copilot, paste the copied message into the current chat with `Ctrl+V`.

**Check the active chat before using Antigravity.** When its native instant-send commands are available, the right arrow sends the source reference and message immediately. Open the intended chat and clear any unrelated draft first, or that draft may be sent too. The selected AI extension handles the material you share and any changes it makes. Review or undo those changes in the source editor.

**Customize shortcuts.** Configure the shortcuts for asking, saving notes and switching views. Enable the AI assistants you use. **Auto** selects each extension's native source command. To use an existing keybinding, click its field and press the combination. Press `Backspace` in the field and click **Save** to return to Auto.

## Edit the manuscript

Use **Rich Text** to edit paragraphs, equations and citations. Check the tracked changes, then click **Apply edits** or press `Ctrl+S` to write them to the main file and rebuild the PDF. For custom macros and complex environments, double-right-click to work in the source editor.

**Equations and figures.** Inline math scales with the paragraph. Display equations and images keep their size. Use **Edit equation** and **Hide source** to switch between the typeset result and its TeX. Press `Ctrl+M` to insert inline math. Figure cards preview PDF figures as well as images. Replacing a file under the same name refreshes the thumbnail. For a missing figure, check its path and the main file's `\graphicspath`.

**Review one change at a time.** Click the change count to open **Pending changes**. Click an entry to locate it or **Revert** to undo that change and keep all later edits. Page 5 of the tutorial provides a practice paragraph.

- **All** numbers edits within each paragraph, starting at 1. A replacement has one number. For example, `② −4 +6` means the second change deletes four characters and adds six. Click a number in the text for the details or the number below to jump back. Each row has its own **Revert** button.
- Letters, punctuation and spaces count as visible characters. An inline equation or citation counts as one unit. `Aa` marks formatting changes and `¶` marks merged paragraphs. Where edits are dense, hover over the number to see the counts.
- **Simple** keeps the numbers and highlights additions. Click a number to expand the details. **Clean** hides markup. All three views let you keep editing. Revision marks stay out of the `.tex` file.

**Add or merge paragraphs.** Hover in the gap between headings, figures, tables, equations or lists and click **+**. The paragraph goes outside the surrounding environment and its labels. Empty new paragraphs are omitted when saving.

- Press `Enter` at the end of a heading or caption to insert below it, or at the start to insert above.
- Click **＋ Paragraph** or press `Ctrl+Enter` to insert below. Hold `Shift` while clicking, or press `Ctrl+Shift+Enter`, to insert above.
- In body text, `Enter` splits a paragraph. `Backspace` at the start or `Delete` at the end joins paragraphs. Either key removes a new empty paragraph. Use `Ctrl+Z` to undo and `Ctrl+Y` to redo.
- Select across adjacent paragraphs to replace, delete or paste text. Split the edit if it crosses a heading, figure, table or equation.

**Format TeX** puts each sentence of body text on its own line and leaves a blank line between paragraphs. It preserves the preamble, equation environments, figures, tables and comments, writes the result through VS Code and refreshes the PDF. Short lines help SyncTeX locate individual sentences.

## Working on the same file

Suppose you update a value in the abstract while an assistant revises the conclusion. After the assistant saves, press `Ctrl+S` in Rich Text. TeXPin compares your draft and the latest file against the source you started with. If the file changes again before the write, TeXPin checks it again. You can type while the file is saved and compiled. New input stays in the next draft.

1. Independent edits merge automatically. Identical edits appear once.
2. For a conflict, check the original line and surrounding text. Choose **Use my edits**, **Use latest source** or **Use manual merge** for each conflict. Click **Merge and apply** to finish. **Decide later** preserves the entire draft and leaves the file untouched.
3. If the VS Code source editor has unsaved changes, save them first. If another process is still writing the file, wait for it to finish. You can keep working on your draft in either case. Apply your changes before closing or reloading the window.
4. A file can save successfully even if compilation fails. Check the build log and fix the LaTeX before attempting another build. Avoid applying changes that have already been written.

After editing in VS Code, save the source and click **Refresh PDF**. TeXPin builds in a separate directory and leaves the project's existing PDF intact. If the log points to a truncated temporary `.aux` record, TeXPin rebuilds the affected auxiliary file, retries once and records the result in the log.

## Review history and switching windows

- On the first batch handoff, TeXPin creates a `TeXPin/` folder beside the main file. **Attach to chat** registers a batch ID and appends archive instructions to the notes. If the handoff fails, the registration is canceled.
- After saving the changes, the assistant should append the actual unified diff and an acknowledgment such as `<!-- texpin-done:<ticket>:1-30 -->` to `history-001.md` or the next volume. The marker accepts lists, ranges and later acknowledgments. A volume holds about 500 lines. A single batch stays together.
- When the preview detects the acknowledgment, it refreshes the PDF and clears only the acknowledged notes you have not edited since. If you are typing a note, the refresh waits. New, edited or unresolved notes stay in the list. Without a marker, a source change alone clears nothing.
- On refresh, TeXPin matches outstanding notes to the current text and context, then uses SyncTeX to place them on the new PDF. Notes without a reliable match stay in the list for manual reanchoring. Old PDF rectangles are discarded.
- When another window takes over, it waits for the previous preview to save. If that preview has closed or stopped responding, the new one restores the saved notes and paper. Unsaved VS Code changes stay in the original editor.

## Requirements and upgrades

For local work, use Windows x64, desktop VS Code 1.116 or later in the 1.x series, Python 3.10+, a TeX distribution and SyncTeX. We recommend `latexmk`. SumatraPDF, LaTeX Workshop and AI extensions are optional. An existing LaTeX Workshop external viewer configuration can call `texpin-viewer.py` with the path to `code.cmd`, the URI scheme and `%PDF%`, keeping the existing SumatraPDF arguments.

VS Code treats an extension from a different publisher as a separate installation. Save your edits and finish outstanding notes before disabling the old extension. Its local notes and settings do not migrate automatically. The project history remains in `TeXPin/` beside the main file.

## Source and packaging

- [src/extension/](../src/extension/) connects VS Code and the AI assistants. [src/server/](../src/server/) handles local builds, SyncTeX, notes and handoff.
- [src/webview/](../src/webview/) contains the preview, navigation, comparison and annotation UI. [editor/](../src/webview/editor/) implements LaTeX parsing, selection, rich text, revision tracking and merges.
- The packaged `vendor/` directory includes PDF.js (Apache-2.0), KaTeX (MIT), Marked (MIT) and DOMPurify (Apache-2.0 or MPL-2.0), with their licenses. A small adaptation to the PDF.js API and worker exposes MediaBox coordinates for SyncTeX.
- Run `py -3 -B scripts/vendor-assets.py` to prepare pinned assets and verify their SHA-512 digests. Package with `npx @vscode/vsce@4.1.1 package --no-dependencies --target win32-x64 --skip-license`. The installed extension uses local browser assets at runtime.
