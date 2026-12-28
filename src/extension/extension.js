'use strict';

const vscode = require('vscode');
const tr = (zh, en) => /^zh\b/i.test(vscode.env.language) ? zh : en;
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {spawn, execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {makeIdeBridge, installedClients} = require('./ide-bridge');

const id = 'texpin.latex-pdf-workbench';
const prefix = '/__paperpdf/';
const bridgeProtocol = 36;
const exec = promisify(execFile);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const exists = async p => fs.access(p).then(() => true, () => false);
const keyOf = file => crypto.createHash('sha256').update(process.platform === 'win32' ? file.toLowerCase() : file).digest('hex').slice(0, 32);
const loopback = value => /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/$/.test(value || '');

async function getJSON(file) {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
}

async function api(session, name, body, timeout = 3000) {
    if (!loopback(session.url)) throw new Error(tr('无效的本地预览地址。', 'Invalid local preview address.'));
    const origin = session.url.slice(0, -1);
    const response = await fetch(origin + prefix + name, {
        ...(body ? {method:'POST', headers:{'Content-Type':'application/json', Origin:origin}, body:JSON.stringify(body)} : {}),
        signal: AbortSignal.timeout(timeout),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || tr('本地预览请求失败。', 'The local preview request failed.'));
    return result;
}

async function candidates(dir, predicate) {
    try { return (await fs.readdir(dir)).filter(predicate).sort((a,b) => b.localeCompare(a, undefined, {numeric:true})); }
    catch { return []; }
}

async function resolvePython(config) {
    const local = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python');
    const installations = (await candidates(local, n => /^Python\d+$/.test(n))).map(n => [path.join(local,n,'python.exe'), []]);
    const choices = config.get('pythonPath') ? [[config.get('pythonPath'), []]] :
        [...installations, [path.join(local, 'Launcher', 'py.exe'), ['-3']], ['py.exe', ['-3']], ['python3.exe', []], ['python.exe', []]];
    for (const [bin, args] of choices) {
        try {
            const {stdout} = await exec(bin, [...args, '-c', 'import sys; print(sys.executable) if sys.version_info >= (3, 10) else sys.exit(1)'],
                {windowsHide:true, timeout:2500});
            const actual = stdout.trim();
            if (path.isAbsolute(actual) && await exists(actual)) return actual;
        } catch {}
    }
    throw new Error(tr('找不到 Python 3.10 或更新版本。请设置 latexPdfWorkbench.pythonPath。', 'Python 3.10 or later was not found. Set latexPdfWorkbench.pythonPath in Settings.'));
}

async function sourceFrom(uri) {
    if (uri && uri.scheme !== 'file') throw new Error(tr('目前支持本机 Windows 文件。', 'Open a local file on Windows.'));
    const current = uri || vscode.window.activeTextEditor?.document.uri;
    if (current?.scheme === 'file') {
        const file = current.fsPath;
        if (/\.(tex|md|markdown)$/i.test(file)) {
            if (/\.tex$/i.test(file)) {
                const handle = await fs.open(file, 'r');
                let head;
                try {
                    const buffer = Buffer.alloc(16384);
                    const {bytesRead} = await handle.read(buffer, 0, buffer.length, 0);
                    head = buffer.subarray(0, bytesRead).toString('utf8');
                } finally { await handle.close(); }
                const root = head.match(/^[ \t]*%[ \t]*!\s*TeX\s+root\s*=\s*(.+)$/im)?.[1]?.trim();
                if (root) {
                    const candidate = path.resolve(path.dirname(file), root);
                    if (/\.tex$/i.test(candidate) && await exists(candidate)) return fs.realpath(candidate);
                }
                if (!/\\documentclass\b/.test(head) && path.basename(file).toLowerCase() !== 'main.tex') {
                    const workspace = vscode.workspace.getWorkspaceFolder(current)?.uri.fsPath;
                    if (workspace) {
                        for (let dir = path.dirname(file), n = 0; n < 8; n++, dir = path.dirname(dir)) {
                            const entry = path.join(dir, 'main.tex');
                            if (await exists(entry)) return fs.realpath(entry);
                            if (dir.toLowerCase() === workspace.toLowerCase() || dir === path.dirname(dir)) break;
                        }
                    }
                }
            }
            return fs.realpath(file);
        }
        if (/\.pdf$/i.test(file)) {
            const companion = file.replace(/\.pdf$/i, '.tex');
            if (await exists(companion)) return fs.realpath(companion);
        }
    }
    const initial = current?.scheme === 'file' ? vscode.Uri.file(path.dirname(current.fsPath)) : vscode.workspace.workspaceFolders?.[0]?.uri;
    const picked = await vscode.window.showOpenDialog({
        title: current?.fsPath && /\.pdf$/i.test(current.fsPath) ? tr('为 PDF 选择对应的 LaTeX 主文件', 'Choose the main LaTeX file for this PDF') : tr('选择论文主文件', 'Choose the main file'),
        defaultUri: initial, filters:{[tr('LaTeX 或 Markdown', 'LaTeX or Markdown')]: ['tex', 'md', 'markdown']},
        canSelectFiles:true, canSelectFolders:false, canSelectMany:false,
    });
    return picked?.[0]?.scheme === 'file' ? fs.realpath(picked[0].fsPath) : null;
}

function decodePreviewPdf(query) {
    const value=new URLSearchParams(query).get('pdf');
    if(!value||!/^[A-Za-z0-9_-]{1,45000}$/.test(value))return null;
    const pdf=Buffer.from(value,'base64url').toString('utf8');
    return path.isAbsolute(pdf)&&!pdf.includes('\0')&&/\.pdf$/i.test(pdf)?path.normalize(pdf):null;
}

function compiledPdf(file) {
    const p=path.parse(file), workspace=vscode.workspace.getConfiguration('latex-workshop',vscode.Uri.file(file));
    const values={DIR:p.dir,DIR_W32:p.dir,DOC:path.join(p.dir,p.name),DOC_W32:path.join(p.dir,p.name),DOCFILE:p.name,TMPDIR:os.tmpdir()};
    const out=(workspace.get('latex.outDir')||'%DIR%').replace(/%([A-Z_0-9]+)%/g,(match,k)=>values[k]??match);
    const job=workspace.get('latex.jobname')||p.name;
    return path.resolve(p.dir,out,path.basename(job)+'.pdf');
}

async function sourceForPdf(pdf) {
    const folder=vscode.workspace.getWorkspaceFolder(vscode.Uri.file(pdf));
    const active=vscode.window.activeTextEditor?.document.uri;
    if(active?.scheme==='file'&&/\.tex$/i.test(active.fsPath)){
        const existing=await sourceFrom(active);
        if(existing&&compiledPdf(existing).toLowerCase()===pdf.toLowerCase())return vscode.Uri.file(existing);
    }
    if(!folder)return null;
    const base=path.parse(pdf).name+'.tex';
    const root=folder.uri.fsPath.toLowerCase();
    for(let dir=path.dirname(pdf);;) {
        const file=path.join(dir,base);
        if(await exists(file))return vscode.Uri.file(file);
        const parent=path.dirname(dir);
        if(dir.toLowerCase()===root||parent===dir)break;
        dir=parent;
    }
    return null;
}

async function openSumatra(pdf, uri) {
    if(!await exists(pdf))throw new Error(tr('找不到编译好的 PDF，请先生成工程的普通 PDF。', 'No compiled PDF found. Build the project PDF first.'));
    const cfg=vscode.workspace.getConfiguration('latexPdfWorkbench',uri);
    const latex=vscode.workspace.getConfiguration('latex-workshop',uri);
    const original=latex.get('view.pdf.external.viewer.command');
    const isSumatra=value=>typeof value==='string'&&/^sumatrapdf(?:\.exe)?$/i.test(path.basename(value));
    const fallback=path.join(process.env.LOCALAPPDATA||os.homedir(),'SumatraPDF','SumatraPDF.exe');
    const bin=cfg.get('sumatraCommand')||(isSumatra(original)?original:null)||fallback;
    const configured=cfg.get('sumatraArgs');
    const raw=configured?.length?configured:isSumatra(original)?latex.get('view.pdf.external.viewer.args'):null;
    const args=(raw?.length?raw:['-reuse-instance','%PDF%']).map(a=>a.replace('%PDF%',()=>pdf));
    await new Promise((resolve,reject)=>{
        const child=spawn(bin,args,{cwd:path.dirname(pdf),windowsHide:true,detached:true,shell:false,stdio:'ignore'});
        child.once('error',reject);
        child.once('spawn',()=>{child.unref();resolve();});
    });
}

async function openCompiledPdf(file) {
    if (!/\.tex$/i.test(file)) throw new Error(tr('只能打开 LaTeX 工程编译的 PDF。', 'Choose a PDF compiled from a LaTeX project.'));
    const configured=compiledPdf(file), src=path.parse(file);
    const fallback=path.join(src.dir,'build',src.name+'.pdf');
    await openSumatra(!await exists(configured)&&await exists(fallback)?fallback:configured,vscode.Uri.file(file));
}

async function useInternal(session) {
    const url = session.url;
    const commands = await vscode.commands.getCommands();
    if (commands.includes('workbench.action.browser.open')) {
        await vscode.commands.executeCommand('workbench.action.browser.open', url);
        return;
    }
    throw new Error(tr('这套 VS Code 没有提供集成浏览器，无法打开论文 PDF。', 'TeXPin needs the integrated browser, which is unavailable in this version of VS Code.'));
}

function activate(context) {
    const setKeyboardFallback=()=>vscode.commands.executeCommand('setContext','texpinWithoutWorkshop',
        !vscode.extensions.getExtension('james-yu.latex-workshop'));
    void setKeyboardFallback();
    context.subscriptions.push(vscode.extensions.onDidChange(setKeyboardFallback));
    const storage = context.globalStorageUri.fsPath;
    const running = new Map();
    const output = vscode.window.createOutputChannel('TeXPin');
    const keybindingsPath = path.resolve(storage, '..', '..', 'keybindings.json');
    const ide=makeIdeBridge(vscode,api,output,openCompiledPdf,keybindingsPath);
    context.subscriptions.push(output,ide);
    const extVersion = context.extension?.packageJSON?.version || '';
    const registry = key => path.join(storage, key + '.run.json');
    const active = async key => {
        const data = await getJSON(registry(key));
        if (data?.key !== key || !loopback(data.url) || !/^[a-f0-9]{48}$/.test(data.token)) return null;
        try {
            const info = await api(data, 'health', null, 1200);
            return info.key === key && info.pid === data.pid && info.protocol === bridgeProtocol
                && (!extVersion || info.version === extVersion) ? data : null;
        } catch { return null; }
    };

    async function start(file, key) {
        await fs.mkdir(storage, {recursive:true});
        const lock = path.join(storage, key + '.start');
        const deadline = Date.now() + 26000;
        for (;;) {
            const live = await active(key);
            if (live) return live;
            try { await fs.mkdir(lock); break; } catch (e) { if (e.code !== 'EEXIST') throw e; }
            const info = await fs.stat(lock).catch(() => null);
            if (info && Date.now() - info.mtimeMs > 45000) await fs.rmdir(lock).catch(() => {});
            if (Date.now() > deadline) throw new Error(tr('另一窗口正在启动同一篇论文，请稍后重试。', 'Another window is opening this paper. Try again shortly.'));
            await delay(225);
        }
        try {
            const live = await active(key);
            if (live) return live;
            const previous=await getJSON(registry(key));
            if(previous?.key===key&&loopback(previous.url)&&/^[a-f0-9]{48}$/.test(previous.token)){
                const older=await api(previous,'health',null,1200).catch(()=>null);
                if(older?.key===key&&older.pid===previous.pid&&Number.isInteger(older.protocol)&&older.protocol>=2&&
                    (older.protocol<bridgeProtocol||(extVersion&&older.version!==extVersion))){
                    await api(previous,'shutdown',{token:previous.token}).catch(()=>{});
                    await delay(250);
                }
            }
            const config = vscode.workspace.getConfiguration('latexPdfWorkbench');
            const python = await resolvePython(config);
            const entry = context.asAbsolutePath('src/server/bridge.py');
            const token = crypto.randomBytes(24).toString('hex');
            const env = {...process.env, PYTHONDONTWRITEBYTECODE:'1', PYTHONIOENCODING:'utf-8'};
            // The preview does not launch other AI clients or bind to a desktop conversation.
            delete env.CODEX_THREAD_ID;
            delete env.CODEX_CLI_PATH;
            const logPath = path.join(storage, key + '.launch.log');
            const log = await fs.open(logPath, 'w');
            let child;
            try {
                child = spawn(python, ['-u', entry, '--file', file, '--storage', storage,
                    '--key', key, '--token', token, '--scheme', vscode.env.uriScheme,
                    '--clients', installedClients(vscode).join(',') || 'none'],
                {cwd:path.dirname(file), env, detached:true, stdio:['ignore', log.fd, log.fd], windowsHide:true, shell:false});
            } finally { await log.close(); }
            let broken = null;
            child.once('error', error => { broken = error; });
            child.unref();
            for (let n = 0; n < 95; n++) {
                const created = await active(key);
                if (created?.token === token) {
                    output.appendLine('TeXPin: ' + path.basename(file) + ' → ' + created.url);
                    await fs.unlink(logPath).catch(() => {});
                    return created;
                }
                if (broken || child.exitCode !== null) break;
                await delay(210);
            }
            if (child.exitCode === null) child.kill();
            const detail = (await fs.readFile(logPath, 'utf8').catch(() => '')).trim().split(/\r?\n/).slice(-4).join('\n');
            if (detail) output.appendLine(detail);
            throw new Error(tr('启动本地 LaTeX 工作台失败。', 'Could not start the local TeXPin server.') + (detail ? ' ' + detail.split('\n').at(-1) : broken ? ' ' + broken.message : ''));
        } finally { await fs.rmdir(lock).catch(() => {}); }
    }

    async function session(file) {
        const key = keyOf(file);
        if (!running.has(key)) {
            running.set(key, start(file, key).finally(() => running.delete(key)));
        }
        return running.get(key);
    }

    async function command(uri) {
        try {
            if (process.platform !== 'win32' || process.arch !== 'x64' || vscode.env.remoteName) throw new Error(tr('这一版只支持本机 Windows x64 VS Code。', 'This version requires VS Code running locally on Windows x64.'));
            if (!vscode.workspace.isTrusted) throw new Error(tr('请在受信任的本机工作区打开论文。', 'Open the paper in a trusted local workspace.'));
            const file = await sourceFrom(uri);
            if (!file) return;
            const column=vscode.window.activeTextEditor?.viewColumn;
            const unsaved=vscode.workspace.textDocuments.find(d=>d.uri.scheme==='file'&&d.isDirty
                && (path.normalize(d.uri.fsPath).toLowerCase()===file.toLowerCase()
                    || d===vscode.window.activeTextEditor?.document&&/\.(tex|md|markdown)$/i.test(d.uri.fsPath)));
            if(unsaved)void vscode.window.showWarningMessage(tr('PDF 使用已保存的源码。需要预览当前更改时，请先在 VS Code 保存。', 'The PDF uses the saved source. Save your changes in VS Code to preview them.'));
            const started = await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,
                title:tr('正在打开 TeXPin', 'Opening TeXPin')}, () => session(file));
            if(!started)return;
            ide.watch(started,column,true);
            await useInternal(started);
            return started.url;
        } catch (error) {
            output.appendLine(String(error.stack || error));
            await vscode.window.showErrorMessage('TeXPin：' + error.message);
        }
    }

    async function pickPreview(uri, pdf=null) {
        if(!vscode.workspace.isTrusted)return;
        const chosen=uri||vscode.window.activeTextEditor?.document.uri||(pdf?vscode.Uri.file(pdf):undefined);
        const exactPdf=pdf||(chosen?.scheme==='file'&&/\.pdf$/i.test(chosen.fsPath)?chosen.fsPath:null);
        const source=exactPdf?await sourceForPdf(exactPdf):null;
        if(pdf&&!source&&!vscode.workspace.getWorkspaceFolder(vscode.Uri.file(pdf)))return;
        const mode=await vscode.window.showQuickPick([
            {label:'SumatraPDF',description:tr('独立阅读器，保留原有反向搜索', 'Use the standalone viewer with your current inverse search settings'),kindValue:'sumatra'},
            {label:'TeXPin',description:tr('在 VS Code 中预览、编辑和批注', 'Preview, edit and annotate in VS Code'),kindValue:'texpin'},
            {label:tr('同时打开', 'Open both'),description:tr('在 VS Code 中打开 TeXPin，同时用 SumatraPDF 查看普通 PDF', 'Open TeXPin in VS Code and the compiled PDF in SumatraPDF'),kindValue:'both'},
        ],{placeHolder:tr('选择打开论文 PDF 的方式', 'Choose how to view your paper')});
        if(!mode)return;
        if(mode.kindValue==='sumatra'&&exactPdf)return openSumatra(exactPdf,source||vscode.Uri.file(exactPdf));
        const file=source?.fsPath||await sourceFrom(exactPdf?vscode.Uri.file(exactPdf):chosen);
        if(!file)return;
        if(mode.kindValue==='texpin')return command(vscode.Uri.file(file));
        if(mode.kindValue==='both'){
            await command(vscode.Uri.file(file));
            if(exactPdf)return openSumatra(exactPdf,vscode.Uri.file(file));
        }
        return openCompiledPdf(file);
    }

    async function syncFromEditor() {
        try {
            if (process.platform !== 'win32' || process.arch !== 'x64' || vscode.env.remoteName) {
                throw new Error(tr('这一版只支持本机 Windows x64 VS Code。', 'This version requires VS Code running locally on Windows x64.'));
            }
            if (!vscode.workspace.isTrusted) {
                throw new Error(tr('请在受信任的本机工作区打开论文。', 'Open the paper in a trusted local workspace.'));
            }
            const isSourceDoc = doc => doc?.uri?.scheme === 'file' && /\.(tex|md|markdown)$/i.test(doc.uri.fsPath);
            const editor = isSourceDoc(vscode.window.activeTextEditor?.document)
                ? vscode.window.activeTextEditor
                : vscode.window.visibleTextEditors.find(e => isSourceDoc(e.document));
            if (!editor) {
                throw new Error(tr('请先将光标放在 .tex 或 Markdown 源码编辑器中。', 'Place the cursor in a .tex or Markdown editor first.'));
            }
            const targetFile = await fs.realpath(editor.document.uri.fsPath).catch(() => editor.document.uri.fsPath);
            const line = editor.selection.active.line + 1;
            const column = editor.selection.active.character + 1;
            const dirty = Boolean(editor.document.isDirty);
            const mainFile = await sourceFrom(editor.document.uri);
            if (!mainFile) return;
            const key = keyOf(mainFile);
            let started = await active(key);
            const alreadyRunning = Boolean(started);
            if (!started) {
                started = await vscode.window.withProgress(
                    {location: vscode.ProgressLocation.Notification, title: tr('正在打开 TeXPin 并定位源码行', 'Opening TeXPin at the current source line')},
                    () => session(mainFile),
                );
                if (!started) return;
            }
            ide.watch(started, editor.viewColumn, !alreadyRunning);
            const res = await api(started, 'forward', {
                token: started.token,
                path: targetFile,
                line,
                column,
                dirty,
            });
            if (!alreadyRunning || !res?.hasClient || res?.clientVisible === false) {
                await useInternal(started);
            }
        } catch (error) {
            output.appendLine(String(error.stack || error));
            await vscode.window.showErrorMessage('TeXPin：' + error.message);
        }
    }

    context.subscriptions.push(
        vscode.commands.registerCommand('latexPdfWorkbench.openInEditor', command),
        vscode.commands.registerCommand('latexPdfWorkbench.syncFromEditor', syncFromEditor),
        vscode.commands.registerCommand('latexPdfWorkbench.chooseViewer', async uri=>{
            try{await pickPreview(uri);}
            catch(error){await vscode.window.showErrorMessage('TeXPin：'+error.message);}
        }),
        vscode.window.registerUriHandler({async handleUri(uri) {
            try {
                if(uri.authority!==id||!vscode.workspace.isTrusted)return;
                if(uri.path==='/preview'){
                    const pdf=decodePreviewPdf(uri.query);
                    if(pdf)await pickPreview(null,pdf);
                    return;
                }
                if(uri.path!=='/ide')return;
                const params = new URLSearchParams(uri.query);
                const key = params.get('key'), token = params.get('token');
                if (!/^[a-f0-9]{32}$/.test(key || '') || !/^[a-f0-9]{48}$/.test(token || '')) return;
                const target = await active(key);
                if (target?.token === token) {
                    ide.watch(target,vscode.window.activeTextEditor?.viewColumn,true);
                }
            } catch (error) {
                await vscode.window.showErrorMessage('TeXPin：' + error.message);
            }
        }}),
    );
}

module.exports = {activate,decodePreviewPdf};
