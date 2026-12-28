'use strict';

const osPath = require('node:path');
const {AsyncLocalStorage} = require('node:async_hooks');
// Simultaneous papers can have different preview languages.
const language = new AsyncLocalStorage();
const tr = (zh, en) => language.getStore() === 'en' ? en : zh;
const fs = require('node:fs/promises');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const chatTargets = {
    codex: {
        name: 'Codex',
        extensions: ['openai.chatgpt'],
        commands: ['chatgpt.addToThread'],
        byLine: true,
    },
    antigravity: {
        name: 'Antigravity',
        extensions: ['google.google-antigravity'],
        commands: ['antigravity.insertSnippet'],
        directCommands: ['antigravity.addContext', 'antigravity.triggerSend'],
    },
    claude: {
        name: 'Claude',
        extensions: ['anthropic.claude-code'],
        commands: ['claude-vscode.insertAtMention', 'claude-code.insertAtMentioned', 'claude-code.insertAtMention'],
        byLine: true,
    },
    copilot: {
        name: 'Copilot',
        extensions: ['github.copilot-chat', 'github.copilot'],
        commands: ['workbench.action.chat.attachSelection', 'github.copilot.chat.attachSelection', 'workbench.action.chat.addSelectionToChat'],
        builtInOk: true,
        byLine: true,
    },
};

function installedClients(vscode) {
    return Object.entries(chatTargets)
        .filter(([, provider]) => provider.extensions.some(id => vscode.extensions.getExtension(id)))
        .map(([id]) => id);
}

function normalizeShortcut(value) {
    if (typeof value !== 'string') return '';
    const parts = value.trim().toLowerCase().split('+').map(s => s.trim()).filter(Boolean);
    if (!parts.length) return '';
    const mods = new Set();
    let key = '';
    for (const part of parts) {
        if (part === 'ctrl' || part === 'control') mods.add('ctrl');
        else if (part === 'shift') mods.add('shift');
        else if (part === 'alt' || part === 'option') mods.add('alt');
        else if (part === 'win' || part === 'meta' || part === 'cmd' || part === 'command') mods.add('meta');
        else key = part;
    }
    if (!key) return '';
    return ['ctrl', 'shift', 'alt', 'meta'].filter(m => mods.has(m)).concat(key).join('+');
}

function parseJsonc(raw) {
    // Strip // and /* */ comments outside string literals, plus trailing commas
    let out = '', inStr = false, esc = false;
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i], next = raw[i + 1];
        if (inStr) {
            out += ch;
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') { inStr = true; out += ch; continue; }
        if (ch === '/' && next === '/') { while (i < raw.length && raw[i] !== '\n') i++; out += '\n'; continue; }
        if (ch === '/' && next === '*') { i += 2; while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++; i++; continue; }
        out += ch;
    }
    return JSON.parse(out.replace(/,\s*([}\]])/g, '$1'));
}

function isEditorEligibleWhen(when) {
    if (!when || typeof when !== 'string') return true;
    // Skip bindings strictly scoped to terminal or !editorTextFocus
    if (/\bterminalFocus\b/.test(when) && !/!\s*terminalFocus\b/.test(when)) return false;
    if (/!\s*editorTextFocus\b/.test(when) || /!\s*editorHasSelection\b/.test(when)) return false;
    return true;
}

function normal(p) {
    const value = osPath.resolve(p);
    return process.platform === 'win32' ? value.toLowerCase() : value;
}
function contains(root, p) {
    const rel = osPath.relative(normal(root), normal(p));
    return !rel || (!rel.startsWith('..'+osPath.sep) && rel !== '..' && !osPath.isAbsolute(rel));
}
function lastIncludedLine(range) {
    if (range.end.character === 0 && range.end.line > range.start.line) return range.end.line;
    return range.end.line + 1;
}
function exactOffset(text, quote, hint, end, context) {
    if(context && typeof context==='object'){
        const before=String(context.before||'').slice(-96),after=String(context.after||'').slice(0,96),hits=[];
        if(!quote.trim())return null;
        for(let at=text.indexOf(quote);at>=0;at=text.indexOf(quote,at+1)){
            let left=0,right=0;
            while(left<before.length&&at>left&&text[at-left-1]===before[before.length-left-1])left++;
            while(right<after.length&&text[at+quote.length+right]===after[right])right++;
            hits.push({at,score:left+right,side:Math.max(left,right)});
            if(hits.length>5000)return null;
        }
        hits.sort((a,b)=>b.score-a.score);
        if(!hits.length||hits.length>1&&(hits[0].side<8||hits[0].score-hits[1].score<4))return null;
        return hits[0].at;
    }
    if (Number.isInteger(hint) && Number.isInteger(end) && hint >= 0 && end >= hint && text.slice(hint,end) === quote) {
        return hint;
    }
    const found = text.indexOf(quote);
    if (found < 0 || text.indexOf(quote, found + 1) >= 0) return null;
    return found;
}
function describeSelection(value) {
    const text=String(value??'').replace(/\s+/g,' ').trim();
    const letters=Array.from(text);
    if(letters.length<=32)return '“'+text+'”';
    const first=letters.slice(0,12).join('').trimEnd();
    const last=letters.slice(-12).join('').trimStart();
    return tr('从“'+first+'”到“'+last+'”', 'from “'+first+'” to “'+last+'”');
}
function selectionNote({selection,note,draftSelection}) {
    return tr('选中的文字为', 'Selected text: ')+describeSelection(selection)+(draftSelection?tr('（含未推送修订；行号对应当前已保存源码）', ' (includes pending edits, line numbers refer to the saved source)'):'')+'\n'+note;
}
function annotationText(anchors) {
    return anchors.map((target, i) => {
        const {name,from,to,approximate}=target;
        const location = name+' (line '+from+(to===from?'':'–'+to)+')'+(approximate?tr('（近似定位）', ' (approximate location)'):'');
        return '#'+(i+1)+' '+location+tr('：', ': ')+selectionNote(target);
    }).join('\n\n');
}

function makeIdeBridge(vscode, api, output, openCompiledPdf, keybindingsPath = '') {
    const watches = new Map();
    const host = require('node:crypto').randomUUID();
    let disposed = false;
    const route = (session, name, body={})=>api(session,name,{token:session.token,host,...body});

    async function nativeDocument(root,p) {
        if (!vscode.workspace.isTrusted) throw new Error(tr('请在受信任的 VS Code 工作区使用源码定位。', 'Open a trusted VS Code workspace to navigate to source.'));
        const actual = await fs.realpath(p);
        const actualRoot = await fs.realpath(root);
        if (!contains(actualRoot,actual) || !/\.(tex|md|markdown)$/i.test(actual)) {
            throw new Error(tr('该源码不属于当前 PDF 工程。', 'This source file is outside the current PDF project.'));
        }
        return vscode.workspace.openTextDocument(vscode.Uri.file(actual));
    }

    async function showRange(document, range, rememberedColumn) {
        const match = vscode.window.visibleTextEditors.find(e=>normal(e.document.uri.fsPath)===normal(document.uri.fsPath));
        const group = vscode.window.tabGroups.all.find(g=>g.tabs.some(t=>t.input instanceof vscode.TabInputText
            && t.input.uri.scheme==='file' && normal(t.input.uri.fsPath)===normal(document.uri.fsPath)));
        const opened = await vscode.window.showTextDocument(document, {
            selection:range, viewColumn:match?.viewColumn || group?.viewColumn || rememberedColumn || vscode.ViewColumn.One,
            preserveFocus:false, preview:false,
        });
        opened.selection = new vscode.Selection(range.start, range.end);
        opened.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        return opened;
    }

    async function reveal(root, where, stored) {
        const doc = await nativeDocument(root,where.path);
        let line = where.line - 1;
        if (doc.isDirty) {
            const saved = (await fs.readFile(doc.uri.fsPath,'utf8')).replace(/^\uFEFF/,'').split(/\r?\n/);
            const wanted = saved[line];
            if (wanted === undefined || line>=doc.lineCount || doc.lineAt(line).text!==wanted) {
                const matches = [];
                if (wanted?.trim()) for(let i=0;i<doc.lineCount;i++) if(doc.lineAt(i).text===wanted)matches.push(i);
                if(matches.length!==1)throw new Error(tr('VS Code 有未保存的更改，旧 PDF 的行号无法可靠对应。请先保存，然后刷新 PDF。', 'Unsaved changes in VS Code prevent reliable navigation. Save the source and refresh the PDF.'));
                line=matches[0];
            }
        }
        line = Math.min(Math.max(0,line),doc.lineCount-1);
        const ch = Math.min(Math.max(0,where.column-1),doc.lineAt(line).text.length);
        const pos = new vscode.Position(line,ch);
        await showRange(doc,new vscode.Range(pos,pos),stored);
        return {ok:true,message:tr('已在 VS Code 定位到 '+osPath.basename(doc.uri.fsPath)+' 第 '+(line+1)+' 行。',
            `Opened ${osPath.basename(doc.uri.fsPath)} at line ${line+1} in VS Code.`)};
    }

    async function commandFromUserKeybindings(shortcut, availableSet) {
        const wanted = normalizeShortcut(shortcut);
        if (!wanted || !keybindingsPath) return null;
        try {
            const raw = await fs.readFile(keybindingsPath, 'utf8');
            const list = parseJsonc(raw);
            if (!Array.isArray(list)) return null;
            const removed = new Set();
            let matched = null;
            for (const entry of list) {
                if (!entry || typeof entry.command !== 'string') continue;
                if (normalizeShortcut(entry.key) !== wanted) continue;
                if (entry.command.startsWith('-')) {
                    removed.add(entry.command.slice(1));
                    continue;
                }
                if (!isEditorEligibleWhen(entry.when)) continue;
                if (availableSet.has(entry.command)) matched = entry.command;
            }
            if (matched && !removed.has(matched)) return matched;
        } catch {}
        return null;
    }

    function commandFromExtensionKeybindings(extensions, shortcut, availableSet) {
        const wanted = normalizeShortcut(shortcut);
        if (!wanted) return null;
        for (const ext of extensions) {
            const bindings = ext?.packageJSON?.contributes?.keybindings;
            if (!Array.isArray(bindings)) continue;
            for (const entry of bindings) {
                const key = entry.win || entry.key;
                if (normalizeShortcut(key) !== wanted) continue;
                if (!isEditorEligibleWhen(entry.when)) continue;
                if (typeof entry.command === 'string' && availableSet.has(entry.command)) return entry.command;
            }
        }
        return null;
    }

    async function targetProvider(destination, direct = false, shortcut = '') {
        const provider = Object.hasOwn(chatTargets, destination) ? chatTargets[destination] : null;
        if (!provider) throw new Error(tr('无效的对话框。', 'Invalid chat target.'));
        const installed = (provider.extensions || [])
            .map(id => vscode.extensions.getExtension(id))
            .filter(Boolean);
        for (const ext of installed) {
            if (!ext.isActive) await ext.activate().catch(() => {});
        }
        const commands = await vscode.commands.getCommands();
        const availableSet = new Set(commands);

        // Antigravity native instant-send fast path
        if (direct && provider.directCommands?.every(cmd => availableSet.has(cmd))) {
            return {...provider, command: provider.commands[0], useNativeDirect: true};
        }

        // A shortcut can invoke entirely different commands in two profiles.
        // Only use it as a preference among this client's selection commands.
        const candidates = new Set(provider.commands.filter(cmd => availableSet.has(cmd)));
        const preferred = shortcut && shortcut !== '自动'
            ? await commandFromUserKeybindings(shortcut, candidates)
                || commandFromExtensionKeybindings(installed, shortcut, candidates)
            : null;
        const command = preferred || candidates.values().next().value;
        if (command) return {...provider, command, useNativeDirect: false};

        if (!installed.length && !provider.builtInOk) {
            throw new Error(tr('当前 VS Code 没有启用 ' + provider.name + ' 扩展。', provider.name + ' is not enabled in this VS Code window.'));
        }
        const key = shortcut && shortcut !== '自动' ? shortcut : '';
        throw new Error(tr('未找到 ' + provider.name + (key ? '（快捷键 ' + key + '）' : '') + ' 对应的添加选区命令，请在 VS Code 中确认扩展与快捷键设置。',
            'Could not find a command to attach a selection in ' + provider.name + (key ? ' (' + key + ')' : '') + '. Check your VS Code extensions and keyboard shortcuts.'));
    }

    async function resolveRecords(root, records) {
        const resolved=[];
        for (const row of records) {
            const doc=await nativeDocument(root,row.path);
            const text=doc.getText().replace(/\r\n/g,'\n');
            const at=doc.isDirty&&!row.quote.trim()?null:exactOffset(text,row.quote,row.start,row.end,row.sourceContext);
            if (at===null) {
                throw new Error(osPath.basename(doc.uri.fsPath)+tr(' 的选区已经变化或不唯一，请在 PDF 中重新定位。', ' has changed or contains multiple matches. Select the passage in the PDF again.'));
            }
            // Calculate offsets on the canonical newline form. Position itself belongs to the native editor.
            const position=offset=>{
                const parts=text.slice(0,offset).split('\n');
                return new vscode.Position(parts.length-1,parts.at(-1).length);
            };
            const range=new vscode.Range(position(at),position(at+row.quote.length));
            resolved.push({doc,range,name:osPath.relative(root,doc.uri.fsPath).split(osPath.sep).join('/'),
                from:range.start.line+1,to:lastIncludedLine(range),selection:row.selection||row.quote,
                note:row.note,approximate:row.approximate,draftSelection:row.draftSelection});
        }
        return resolved;
    }

    async function attachSelection(target, column, provider) {
        await showRange(target.doc,target.range,column);
        await vscode.commands.executeCommand(provider.command);
    }

    async function attach(root, records, column, destination, shortcut='') {
        const provider=await targetProvider(destination,false,shortcut);
        const resolved=await resolveRecords(root,records);
        const text=annotationText(resolved);
        const attached=new Set();
        try {
            for (const target of resolved) {
                const {start,end}=target.range;
                const key=target.name+'\0'+(provider.byLine ? target.from+':'+target.to
                    : start.line+':'+start.character+'-'+end.line+':'+end.character);
                if(attached.has(key))continue;
                await attachSelection(target,column,provider);
                attached.add(key);
            }
        } catch (error) {
            // Retain all notes and their line numbers even if a native integration call fails.
            await vscode.env.clipboard.writeText(text);
            throw new Error(provider.name+tr(' 未能附上全部源码选区。完整批注已复制。', ' could not attach every source selection. All notes have been copied. ')+error.message);
        }
        await vscode.env.clipboard.writeText(text);
        const message=tr('源码选区已交给 '+provider.name+'。批注已复制，在该对话框按 Ctrl+V 粘贴。',
            'Source selections attached in '+provider.name+'. Press Ctrl+V in the chat to paste your notes.');
        void vscode.window.showInformationMessage(message);
        return {ok:true,message};
    }

    async function direct(root, records, column, destination, shortcut='') {
        if (records.length!==1) throw new Error(tr('请选择一处 PDF 文字。', 'Select one passage in the PDF.'));
        const [target]=await resolveRecords(root,records);
        const provider=await targetProvider(destination,true,shortcut);
        if (provider.useNativeDirect && provider.directCommands) {
            const [addContext,send]=provider.directCommands;
            try {
                await vscode.commands.executeCommand(addContext,{
                    type:'file',uri:target.doc.uri.toString(),
                    range:{startLineNumber:target.from,endLineNumber:target.to},
                },selectionNote(target));
                await vscode.commands.executeCommand(send);
            } catch (error) {
                throw new Error(provider.name+tr(' 未确认发送。请先检查当前对话和输入框，避免重复提交。', ' did not confirm delivery. Check the chat and input box before sending again.')+(error?.message ? ' '+error.message : ''));
            }
            return {ok:true,message:tr('已提交到当前 '+provider.name+' 对话。','Sent to the current '+provider.name+' chat.')};
        }
        await attachSelection(target,column,provider);
        await vscode.env.clipboard.writeText(selectionNote(target));
        const message=tr('已附上 TeX 源码选区，并复制选中文字和输入原文。在当前 '+provider.name+' 对话框按 Ctrl+V 粘贴。',
            'TeX source attached. Press Ctrl+V in the current '+provider.name+' chat to paste the selection and your note.');
        void vscode.window.showInformationMessage(message);
        return {ok:true,message};
    }

    async function pushSource(root, {path, before, after}) {
        const doc=await nativeDocument(root,path);
        if(!/\.tex$/i.test(doc.uri.fsPath))throw new Error(tr('只能推送 .tex 文件。', 'Edits can only be applied to .tex files.'));
        const name=osPath.basename(doc.uri.fsPath);
        const normalize=text=>text.replace(/\r\n?/g,'\n');
        const disk=async()=>normalize(new TextDecoder('utf-8',{fatal:true}).decode(await fs.readFile(doc.uri.fsPath)));
        const dirtyError = () => new Error(name+tr(' 在 VS Code 有未保存的更改。富文本草稿已保留，可继续编辑，保存源码后再推送即可。', ' has unsaved changes in VS Code. You can keep editing your draft. Save the source, then apply your edits.'));
        const changed = () => Object.assign(new Error(name+tr(' 已更新，草稿已保留。', ' has changed. Your draft is safe.')), {code:'SOURCE_CHANGED'});
        const {textEdits} = await import('../webview/editor/diff.mjs');
        if (doc.isDirty) throw dirtyError();
        const version = doc.version, current = await disk();
        if (doc.isDirty) throw dirtyError();
        const text = normalize(doc.getText());
        if (text === after && current === after) return {ok:true,message:tr('已保存到 '+name+'。', 'Saved to '+name+'.')};
        if (doc.version !== version || text !== before || current !== before) throw changed();

        // Send only the changed ranges as one VS Code undo step. Positions in
        // the browser use LF and UTF-16; VS Code may store the file with CRLF.
        const crlf = doc.eol === vscode.EndOfLine.CRLF;
        let cursor = 0, extra = 0;
        const at = offset => {
            if (crlf) while (cursor < offset) if (text[cursor++] === '\n') extra++;
            return doc.positionAt(offset + extra);
        };
        const patches = textEdits(before, after).map(patch => ({
            range: new vscode.Range(at(patch.start), at(patch.end)),
            text: crlf ? patch.text.replace(/\n/g, '\r\n') : patch.text,
        }));
        if (await disk() !== before || doc.version !== version || doc.isDirty) throw changed();
        // VS Code minimizes WorkspaceEdit again for visible editors. This can
        // strip a shared high surrogate (e.g. 𝑥 → 𝑦). TextEditor.edit keeps
        // our grapheme boundaries without changing focus or opening a tab.
        const visible = vscode.window.visibleTextEditors.find(editor => editor.document === doc);
        let applied;
        if (visible) {
            applied = await visible.edit(builder => {
                for (const patch of patches) builder.replace(patch.range, patch.text);
            });
        } else {
            const edit = new vscode.WorkspaceEdit();
            for (const patch of patches) edit.replace(doc.uri, patch.range, patch.text);
            applied = await vscode.workspace.applyEdit(edit);
        }
        if (!applied) {
            if (!doc.isDirty && doc.version !== version) throw changed();
            throw new Error(tr('VS Code 未能应用编辑，富文本草稿已保留。', 'VS Code could not apply your edits. Your draft is safe.'));
        }
        const saved = await disk();
        if (normalize(doc.getText()) !== after || (saved !== before && saved !== after)) {
            throw new Error(tr('写入期间源码再次变化，未继续保存。请核对 VS Code 中的更改，富文本草稿已保留。', 'Saving stopped because the source changed again. Check your changes in VS Code. Your draft is safe.'));
        }
        if ((doc.isDirty && !await doc.save()) || await disk() !== after) {
            throw new Error(tr('未能确认保存到 '+name+'。请核对 VS Code 中的更改，富文本草稿已保留。',
                'Could not confirm that '+name+' was saved. Check the changes in VS Code. Your draft is safe.'));
        }
        return {ok:true,message:tr('已保存到 '+name+'。', 'Saved to '+name+'.')};
    }

    function processEvent(job, column) {
        return language.run(job.language, () => handleEvent(job, column));
    }
    async function handleEvent(job, column) {
        if(job.action==='choose-project'){
            await nativeDocument(job.root,job.where.path);
            const picked=await vscode.window.showOpenDialog({title:tr('选择论文主文件', 'Choose the main file'),defaultUri:vscode.Uri.file(job.root),
                filters:{[tr('LaTeX 或 Markdown', 'LaTeX or Markdown')]:['tex','md','markdown']},canSelectFiles:true,canSelectMany:false});
            if(!picked?.[0])return {ok:true,message:''};
            if(picked[0].scheme!=='file'||!/\.(tex|md|markdown)$/i.test(picked[0].fsPath))
                throw new Error(tr('请选择本机的 .tex 或 Markdown 文件。', 'Choose a local .tex or Markdown file.'));
            return {ok:true,message:await fs.realpath(picked[0].fsPath)};
        }
        if(job.action==='editor-cursor'){
            const doc=await nativeDocument(job.root,job.where.path);
            const editors=vscode.window.visibleTextEditors.filter(e=>e.document.uri.scheme==='file');
            const editor=[vscode.window.activeTextEditor,...editors].find(e=>e?.document.uri.scheme==='file'
                && /\.(tex|md|markdown)$/i.test(e.document.uri.fsPath)&&contains(job.root,e.document.uri.fsPath));
            const selected=editor?.selection.active;
            const file=editor?.document??doc;
            return {ok:true,message:JSON.stringify({path:file.uri.fsPath,line:(selected?.line??0)+1,column:(selected?.character??0)+1,dirty:Boolean(file.isDirty)})};
        }
        if(job.action==='open-pdf'){
            const doc=await nativeDocument(job.root,job.where.path);
            await openCompiledPdf(doc.uri.fsPath);
            return {ok:true,message:tr('已在 SumatraPDF 打开工程编译的 PDF。', 'Opened the compiled PDF in SumatraPDF.')};
        }
        if(job.action==='reveal')return reveal(job.root,job.where,column);
        if(job.action==='attach')return attach(job.root,job.records,column,job.target,job.shortcut||'');
        if(job.action==='direct')return direct(job.root,job.records,column,job.target,job.shortcut||'');
        if(job.action==='push-source')return pushSource(job.root,job.where);
        if(job.action==='refresh'){
            const doc = await nativeDocument(job.root, job.where.path);
            const files=vscode.workspace.textDocuments.filter(d=>d.uri.scheme==='file'&&d.isDirty
                && (normal(d.uri.fsPath)===normal(doc.uri.fsPath) || (/\.(tex|bib|cls|sty|bst)$/i.test(d.uri.fsPath)&&contains(job.root,d.uri.fsPath))));
            if(files.length)throw new Error(tr('请先在 VS Code 保存 '+osPath.basename(files[0].uri.fsPath)+'，再刷新 PDF。',
                'Save '+osPath.basename(files[0].uri.fsPath)+' in VS Code before refreshing the PDF.'));
            return {ok:true,message:tr('正在读取 VS Code 已保存的源码。', 'Reading the source saved in VS Code.')};
        }
        throw new Error(tr('不支持的工作台动作。', 'Unsupported TeXPin action.'));
    }

    function watch(session,column,force=false) {
        const current=watches.get(session.key);
        if (current?.session.url===session.url) {
            if(column) current.column=column;
            if(force)current.force=true;
            return;
        }
        const connection={session,column,force,alive:true};
        if(current)current.alive=false;
        watches.set(session.key,connection);
        void (async()=>{
            let faults=0, activeWatch=false;
            while (!disposed&&connection.alive&&faults<3) {
                try {
                    const claim = !activeWatch || connection.force;
                    const clients = claim && vscode.extensions ? installedClients(vscode) : undefined;
                    const data=await route(session,'ide-next',{claim,force:connection.force,clients});
                    connection.force=false;
                    activeWatch=Boolean(data.bound);
                    if(data.job) {
                        const job=data.job;
                        let result;
                        try {result=await processEvent(job,connection.column);}
                        catch(error){result={ok:false,code:error?.code,message:String(error?.message||error)}; output.appendLine('PDF → VS Code: '+result.message);}
                        await route(session,'ide-finish',{id:job.id,...result});
                    }
                    faults=0;
                } catch (error) { faults++; }
                await pause(activeWatch?800:2500);
            }
            if(watches.get(session.key)===connection)watches.delete(session.key);
        })();
    }

    return {watch, processEvent, dispose(){disposed=true;for(const active of watches.values())active.alive=false;watches.clear();}};
}

module.exports={makeIdeBridge,exactOffset,annotationText,installedClients};
