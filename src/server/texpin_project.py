
"""TeXPin's project, compilation, and source/PDF synchronization engine."""
from __future__ import annotations

from collections import deque
from contextvars import ContextVar
from hashlib import sha256
from pathlib import Path
from threading import RLock
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import uuid

SOURCES = {".tex", ".md", ".markdown"}
DEPENDENCIES = SOURCES | {".bib", ".bst", ".cls", ".sty", ".cfg", ".def", ".tikz", ".ltx", ".csv", ".dat"}
IGNORED = {".git", ".vscode", ".latex-codex", "node_modules", "__pycache__", "TeXPin"}
PROGRAMS = {"pdflatex": "-pdf", "xelatex": "-xelatex", "lualatex": "-lualatex"}
TEX_ENCODING = "utf-8"
MAX_SOURCE = 8 * 1024 * 1024


# Each HTTP worker translates its own request. Never share a global preference
# between preview tabs, even when they are backed by the same paper.
ui_language = ContextVar("ui_language", default="zh")


def tr(zh: str, en: str) -> str:
    return en if ui_language.get() == "en" else zh


def snapshot(path: Path):
    with path.open("rb") as stream:
        data = stream.read(MAX_SOURCE + 1)
    if len(data) > MAX_SOURCE:
        raise ValueError(tr("源码文件超过 8 MB。", "The source file exceeds 8 MB."))
    path_key = str(path).encode("utf-8")
    return {"path": str(path), "name": path.name, "source": data.decode("utf-8-sig"),
            "version": sha256(path_key + b"\0" + data).hexdigest()}


def project_source(root: Path, value, extensions=SOURCES):
    if not isinstance(value, str) or not value.strip() or "\0" in value:
        raise ValueError(tr("请选择项目中的 .tex、.md 或 .markdown 文件。", "Choose a .tex, .md or .markdown file in the project."))
    path = (root / value).resolve()
    if not path.is_relative_to(root) or path.suffix.casefold() not in extensions or not path.is_file():
        raise ValueError(tr("文件必须位于当前项目目录内。", "Choose a file inside the current project folder."))
    return path


def file_stamp(path: Path):
    try:
        st = path.stat()
        return (str(path), st.st_mtime_ns, st.st_size)
    except OSError:
        return (str(path), -1, -1)


def tex_body(source):
    return re.sub(r"(?<!\\)((?:\\\\)*)%[^\r\n]*", r"\1", source)


def project_inputs(root, main, text):
    """Read the local source graph before the compiler supplies its recorder data."""
    pending = deque([(main, text)])
    files = dict()
    refs = re.compile(
        r"\\(input|include|subfile|bibliography|addbibresource|includegraphics|documentclass|usepackage|bibliographystyle)"
        r"\s*\*?\s*(?:\[[^\]]*\]\s*)*\{([^{}]+)\}")
    while pending and len(files) < 2000:
        path, content = pending.popleft()
        if path in files:
            continue
        files[path] = True
        if path.suffix.casefold() != ".tex":
            continue
        body = tex_body(content)
        for tag, names in refs.findall(body):
            extensions = {
                "input": ("", ".tex"), "include": ("", ".tex"), "subfile": ("", ".tex"),
                "bibliography": ("", ".bib"), "addbibresource": ("", ".bib"),
                "includegraphics": ("", ".pdf", ".png", ".jpg", ".jpeg", ".eps"),
                "documentclass": (".cls",), "usepackage": (".sty",), "bibliographystyle": (".bst",),
            }[tag]
            for name in (item.strip() for item in names.split(",")):
                if not name or "\0" in name or "\\" in name or "#" in name:
                    continue
                for directory in dict.fromkeys((path.parent, main.parent)):
                    for extension in extensions:
                        target = (directory / (name + extension)).resolve()
                        if target.is_relative_to(root) and target.is_file() and target not in files:
                            if target.suffix.casefold() == ".tex":
                                try:
                                    pending.append((target, snapshot(target)["source"]))
                                except (OSError, UnicodeError, ValueError):
                                    files[target] = True
                            else:
                                files[target] = True
                            break
                    else:
                        continue
                    break
    return files


def recorded_inputs(recorder, cwd, project_root, private):
    if not recorder.is_file():
        return set()
    files = set()
    with recorder.open(encoding="utf-8", errors="replace") as stream:
        for entry in stream:
            if entry.startswith("INPUT "):
                value = entry[6:].strip().strip('"')
                p = (cwd / value).resolve()
                if p.is_relative_to(project_root) and not p.is_relative_to(private) and p.is_file():
                    files.add(p)
                    if len(files) >= 2500:
                        break
    return files


def engine_for(source, chosen="auto", markdown=False):
    if chosen not in (*PROGRAMS, "auto"):
        raise ValueError(tr("不支持的 TeX 编译引擎。", "Unsupported TeX engine."))
    directive = re.search(r"^[ \t]*%[ \t]*!\s*TeX\s+program\s*=\s*(\w+)", "\n".join(source.splitlines()[:20]), re.M | re.I)
    if chosen != "auto":
        return chosen
    if directive and directive[1].lower() in PROGRAMS:
        return directive[1].lower()
    body = tex_body(source)
    needs_unicode = re.search(r"[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]|\\(?:set(?:main|sans|mono|CJKmain)font|XeTeX|(?:usepackage|documentclass)(?:\[[^\]]*\])?\{[^}]*\b(?:fontspec|unicode-math|xeCJK|ctex\w*)\b)", body)
    if markdown or needs_unicode or not shutil.which("pdflatex"):
        return "xelatex"
    return "pdflatex"


def tool(args, cwd, timeout=90):
    env = os.environ.copy()
    env.pop("SYNCTEX_EDITOR", None)
    env.pop("SYNCTEX_VIEWER", None)
    result = subprocess.run(args, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=timeout)
    raw = result.stdout
    try:
        output = raw.decode(TEX_ENCODING)
    except UnicodeError:
        output = raw.decode("mbcs" if os.name == "nt" else TEX_ENCODING, errors="replace")
    return result.returncode, output


def installer_option(executable, allowed, cwd):
    _, version = tool([executable, "--version"], cwd, timeout=8)
    if "miktex" in version.casefold():
        return "--enable-installer" if allowed else "--disable-installer"
    return ""


def run_compile(entry, build, engine, installer, force=False):
    cwd = entry.parent
    exe = shutil.which(engine)
    if not exe:
        raise FileNotFoundError(tr(f"未找到本机 {engine}。请检查 TeX 安装及 PATH。", f"Could not find {engine}. Check your TeX installation and PATH."))
    flag = installer_option(exe, installer, cwd)
    common = ["-synctex=1", "-interaction=nonstopmode", "-file-line-error", "-halt-on-error", "-recorder"]
    latexmk = shutil.which("latexmk")
    if latexmk:
        args = [latexmk, "-norc", PROGRAMS[engine], *common, f"-outdir={build}"]
        if force:
            args.append("-g")
        if flag:
            # latexmk expands its own %O and %S placeholders. No shell is started by TeXPin.
            args.append(f'-{engine}="{exe}" {flag} %O %S')
        return tool([*args, entry.name], cwd, timeout=180)

    parts = []
    previous = None
    for turn in range(5):
        code, log = tool([exe, *([flag] if flag else []), *common, f"-output-directory={build}", entry.name], cwd)
        parts.append(log)
        aux = build / (entry.stem + ".aux")
        if code:
            return code, "\n".join(parts)
        if turn == 0:
            aux_text = aux.read_text(encoding="utf-8", errors="replace") if aux.is_file() else ""
            use_biber = (build / (entry.stem + ".bcf")).is_file()
            if use_biber or "\\bibdata{" in aux_text:
                processor = "biber" if use_biber else "bibtex"
                binary = shutil.which(processor)
                if not binary:
                    raise FileNotFoundError(tr(f"未找到本机 {processor}。", f"Could not find {processor} on this computer."))
                env_name = "BIBINPUTS"
                extra = os.environ.get(env_name, "")
                # BibTeX/Biber must find the original bibliography while writing into the private directory.
                if use_biber:
                    args = [binary, f"--input-directory={build}", f"--output-directory={build}", entry.stem]
                    code, result = tool(args, cwd)
                else:
                    code, result = run_bibtex(binary, entry, build, extra)
                parts.append(result)
                if code:
                    return code, "\n".join(parts)
                continue
        current = aux.read_bytes() if aux.is_file() else b""
        if previous == current:
            break
        previous = current
    return 0, "\n".join(parts)


def run_bibtex(binary, entry, build, previous):
    env = dict(os.environ, BIBINPUTS=str(entry.parent) + os.pathsep + previous,
               BSTINPUTS=str(entry.parent) + os.pathsep + os.environ.get("BSTINPUTS", ""))
    result = subprocess.run([binary, entry.stem], cwd=build, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=90,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return result.returncode, result.stdout.decode("utf-8", errors="replace")


def groups(text, begin):
    """Read adjacent braced arguments without treating nested braces as separators."""
    result = []
    while begin < len(text):
        while begin < len(text) and text[begin].isspace():
            begin += 1
        if begin == len(text) or text[begin] != "{":
            break
        i, depth = begin + 1, 1
        while i < len(text) and depth:
            if text[i] == "\\":
                i += 2
                continue
            depth += (text[i] == "{") - (text[i] == "}")
            i += 1
        if depth:
            break
        result.append(text[begin+1:i-1])
        begin = i
    return result


def numbers_from_aux(directory, stem):
    labels, citations = {}, {}
    for path in sorted(directory.rglob("*.aux")):
        if not path.is_file() or path.stat().st_size > MAX_SOURCE:
            continue
        for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
            match = re.match(r"\\(newlabel|bibcite)\b", line)
            if not match:
                continue
            args = groups(line, match.end())
            if len(args) < 2:
                continue
            key, value = args[:2]
            parts = groups(value, 0)
            if match[1] == "newlabel":
                if parts:
                    labels[key] = parts[0]
            else:
                citations[key] = parts[0] if parts else value
    # Numbered biblatex citations keep their printed order in refcontext and .bbl.
    bbl = directory / (stem + ".bbl")
    if bbl.is_file() and bbl.stat().st_size <= MAX_SOURCE:
        for i, key in enumerate(re.findall(r"(?m)^\s*\\entry\{([^{}]+)\}", bbl.read_text(encoding="utf-8", errors="replace")), 1):
            citations.setdefault(key, str(i))
    return labels, citations


def _match_balanced(text, start, open_ch, close_ch, limit):
    if start >= limit or text[start] != open_ch:
        return -1
    depth = 0
    i = start
    while i < limit:
        ch = text[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "%":
            nl = text.find("\n", i)
            if nl < 0 or nl >= limit:
                return -1
            i = nl + 1
            continue
        if ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def bibliography_from_bbl(directory, stem):
    bbl = directory / (stem + ".bbl")
    if not bbl.is_file() or bbl.stat().st_size > MAX_SOURCE:
        return []
    text = bbl.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n").replace("\r", "\n")
    begin_m = re.search(r"\\begin\s*\{thebibliography\}", text)
    if not begin_m:
        return []
    body_start = begin_m.end()
    while body_start < len(text) and text[body_start].isspace():
        body_start += 1
    if body_start < len(text) and text[body_start] == "{":
        end_w = _match_balanced(text, body_start, "{", "}", len(text))
        if end_w >= 0:
            body_start = end_w + 1
    end_m = None
    for m in re.finditer(r"\\end\s*\{thebibliography\}", text[body_start:]):
        end_m = m
    body_end = body_start + end_m.start() if end_m else len(text)
    entries = []
    hits = []
    for m in re.finditer(r"\\bibitem\b", text[body_start:body_end]):
        abs_idx = body_start + m.start()
        ls = text.rfind("\n", 0, abs_idx) + 1
        prefix = text[ls:abs_idx]
        if re.search(r"(?<!\\)(?:\\\\)*%", prefix):
            continue
        pos = body_start + m.end()
        while pos < body_end and text[pos].isspace():
            pos += 1
        opt_label = ""
        if pos < body_end and text[pos] == "[":
            bc = _match_balanced(text, pos, "[", "]", body_end)
            if bc < 0:
                continue
            opt_label = text[pos + 1:bc].strip()
            pos = bc + 1
            while pos < body_end and text[pos].isspace():
                pos += 1
        if pos >= body_end or text[pos] != "{":
            continue
        kc = _match_balanced(text, pos, "{", "}", body_end)
        if kc < 0:
            continue
        key = text[pos + 1:kc].strip()
        hits.append((abs_idx, key, opt_label, kc + 1))
    for idx, (_, key, opt_label, text_start) in enumerate(hits[:500]):
        next_start = hits[idx + 1][0] if idx + 1 < len(hits) else body_end
        raw = text[text_start:next_start].strip()
        if raw:
            entries.append({"key": key, "optLabel": opt_label, "raw": raw})
    return entries


def outline_from_aux(directory):
    outline = []
    levels = {"part": 0, "chapter": 0, "section": 0, "subsection": 1, "subsubsection": 2}
    for prefix in sorted(directory.rglob("*.aux")):
        if not prefix.is_file() or prefix.stat().st_size > MAX_SOURCE:
            continue
        for line in prefix.read_text(encoding="utf-8", errors="replace").splitlines():
            if not line.startswith(r"\@writefile"):
                continue
            entry = groups(line, len(r"\@writefile"))
            if len(entry) < 2 or entry[0] != "toc":
                continue
            command = re.match(r"\s*\\contentsline\s*", entry[1])
            row = groups(entry[1], command.end()) if command else []
            if len(row) < 3 or row[0] not in levels or not row[2].isdigit():
                continue
            title = row[1].strip()
            num = re.match(r"\\numberline\s*\{([^}]*)\}", title)
            if num:
                title = title[num.end():].strip()
            title = re.sub(r"\\(?:protect|ignorespaces|relax)\b\s*|[{}]", "", title).replace("~"," ").strip()
            if title:
                outline.append({"title": title, "number": num[1] if num else "", "depth": levels[row[0]], "page": int(row[2])})
    return outline


def markdown_to_tex(source, root):
    """A line-preserving local Markdown PDF with math, links, images and fenced blocks."""
    replacements = {"\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "&": r"\&",
                    "%": r"\%", "#": r"\#", "_": r"\_", "$": r"\$", "^": r"\^{}", "~": r"\~{}"}
    def esc(value):
        return "".join(replacements.get(char, char) for char in value)
    def inline(value):
        pattern = re.compile(r"\$\$[^$\n]+\$\$|\$(?:\\.|[^$\n])+\$|\x60[^\x60]+\x60|!?\[[^]]*\]\([^)]+\)|!?\[\[[^]]+\]\]|\*\*[^*]+\*\*|\*[^*]+\*")
        parts, cursor = [], 0
        for m in pattern.finditer(value):
            parts.append(esc(value[cursor:m.start()]))
            item = m[0]
            if item.startswith("$"):
                parts.append(item)
            elif item.startswith("\x60"):
                parts.append(r"\texttt{" + esc(item[1:-1]) + "}")
            elif item.startswith("*"):
                width = 2 if item.startswith("**") else 1
                parts.append((r"\textbf{" if width == 2 else r"\emph{") + inline(item[width:-width]) + "}")
            else:
                wiki = "[[" in item
                if wiki:
                    link, _, title = item[item.index("[[")+2:-2].partition("|")
                    title = title or link
                else:
                    title, _, link = item[item.index("[")+1:-1].partition("](")
                if item.startswith("!"):
                    candidate = (root / link).resolve()
                    if candidate.is_relative_to(root) and candidate.is_file() and not re.search(r'[{}%]', str(candidate)):
                        parts.append(r"\includegraphics[width=.8\linewidth]{" + candidate.as_posix() + "}")
                    else:
                        parts.append(esc(title))
                elif link.startswith(("https://", "http://", "mailto:")):
                    parts.append(r"\href{" + esc(link) + "}{" + esc(title) + "}")
                else:
                    parts.append(esc(title))
            cursor = m.end()
        return "".join(parts) + esc(value[cursor:])

    cjk = r"\usepackage[UTF8,scheme=plain,fontset=fandol]{ctex}" if re.search(r"[\u3400-\u9fff]", source) else ""
    preamble = (r"\documentclass[11pt]{article}\usepackage[a4paper,margin=24mm]{geometry}"
                + cjk + r"\usepackage{amsmath,amssymb,graphicx,xcolor,hyperref}\usepackage{fancyvrb}\begin{document}")
    output, fence, math_block, meta = [preamble], None, False, source.startswith("---\n")
    for index, line in enumerate(source.splitlines()):
        trim = line.strip()
        if meta:
            output.append("")
            if index and trim == "---":
                meta = False
            continue
        if trim.startswith(("\x60\x60\x60", "~~~")):
            marker = trim[:3]
            if fence == marker:
                output.append(r"\end{Verbatim}")
                fence = None
            elif fence:
                output.append(line)
            else:
                output.append(r"\begin{Verbatim}[fontsize=\small]")
                fence = marker
            continue
        if fence:
            output.append(line if trim != r"\end{Verbatim}" else "    " + line)
        elif trim == "$$":
            output.append(r"\]" if math_block else r"\[")
            math_block = not math_block
        elif math_block or trim.startswith(r"\begin{tikzpicture}") or trim.startswith(r"\end{tikzpicture}"):
            output.append(line)
        elif m := re.match(r"^(#{1,6})\s+(.*)$", trim):
            section = ["section", "subsection", "subsubsection", "paragraph"][min(3, len(m[1])-1)]
            output.append("\\" + section + "{" + inline(m[2]) + "}")
        elif m := re.match(r"^(?:>|[-+*]|\d+[.)])\s+(.*)$", trim):
            lead = r"\textbullet\ " if not trim.startswith(">") else ""
            output.append(r"\noindent " + lead + inline(m[1]) + r"\par")
        else:
            output.append(inline(line))
    if fence:
        output.append(r"\end{Verbatim}")
    if math_block:
        output.append(r"\]")
    return "\n".join([*output, r"\end{document}", ""])


def synctex_records(args, cwd):
    executable = shutil.which("synctex")
    if not executable:
        raise FileNotFoundError(tr("未找到本机 synctex 命令。", "Could not find the synctex command on this computer."))
    _, output = tool([executable, *args], cwd, timeout=8)
    matches = []
    data = {}
    for line in output.splitlines():
        key, sep, val = line.partition(":")
        if sep:
            if key == "Output" and data:
                matches.append(data)
                data = {}
            data[key] = val.strip()
    if data:
        matches.append(data)
    return matches


def valid_box(box):
    return (isinstance(box, list) and len(box) == 4 and
            all(type(coord) in (int, float) and math.isfinite(coord) and abs(coord) < 1e7 for coord in box)
            and box[0] < box[2] and box[1] < box[3])


def compile_error(log, root, entry):
    for match in re.finditer(r"(?m)^\s*(.+?\.tex):(\d+):[ \t]*(.+)$", log):
        try:
            path = project_source(root, str((entry.parent / match[1].strip()).resolve()))
            return {"path": str(path), "line": int(match[2]), "column": 1, "message": match[3]}
        except (ValueError, OSError):
            continue
    return None


class Project:
    def __init__(self, file):
        self.original = self.main = file
        self.root = file.parent
        self.lock = RLock()
        self.scratch = tempfile.TemporaryDirectory(prefix="texpin-build-")
        self.private = Path(self.scratch.name).resolve()
        self.previous = deque()
        self.active = None
        self.recorded = {}
        self.log = ""
        self.error = None
        self.last_options = None
        self.tree_cache = None
        self.sync_cache = {}

    def close(self):
        self.scratch.cleanup()

    def select(self, value, version):
        if not isinstance(value, str) or not value.strip() or "\0" in value:
            raise ValueError(tr("请输入论文主文件。", "Enter the path to the main file."))
        with self.lock:
            if snapshot(self.main)["version"] != version:
                raise ValueError(tr("源码已更新，请刷新 PDF 后再切换项目。", "The source has changed. Refresh the PDF before switching projects."))
            chosen = (self.root / Path(value).expanduser()).resolve(strict=True)
            target = project_source(chosen.parent, str(chosen))
            snap = snapshot(target)
            if target.suffix.casefold() == ".tex":
                directive = re.search(r"(?im)^\s*%\s*!TeX\s+root\s*=\s*(.+)$", snap["source"][:16000])
                if directive:
                    chosen = (target.parent / directive[1].strip()).resolve()
                    if chosen.is_file() and chosen.suffix.casefold() == ".tex":
                        target = chosen
            self.main = target
            self.root = target.parent
            self.log, self.error = "", None
            return {"main": str(target)}

    def tree(self, snap):
        cached = self.tree_cache
        if cached and cached[0] == self.main and cached[1] == snap["version"] and all(file_stamp(Path(row[0])) == row for row in cached[3]):
            return cached[2]
        files = set(project_inputs(self.root, self.main, snap["source"])) | self.recorded.get(self.main, set())
        files = {p for p in files if p.is_file()}
        stamps = tuple(file_stamp(p) for p in sorted(files))
        self.tree_cache = (self.main, snap["version"], files, stamps)
        return files

    def status(self, include_source=True, include_log=False):
        with self.lock:
            snap = snapshot(self.main)
            files = self.tree(snap)
            stamps = tuple(file_stamp(p) for p in sorted(files))
            revision = sha256(repr(stamps).encode("utf-8")).hexdigest()
            art = self.active
            valid = art is not None and art["main"] == self.main and art["version"] == snap["version"] and art["stamps"] == stamps
            result = {"path": snap["path"], "name": snap["name"], "version": snap["version"], "root": str(self.root),
                      "document_type": "markdown" if self.main.suffix.casefold() != ".tex" else "latex",
                      "files": [str(self.main), *[str(p) for p in sorted(files) if p != self.main and p.suffix.casefold() in SOURCES]],
                      "project_version": revision, "pdf_revision": (art["id"] if art and art["main"] == self.main else ""),
                      "sync": valid, "engine": art["engine"] if art and art["main"] == self.main else "",
                      "labels": art["labels"] if valid else {}, "citations": art["citations"] if valid else {},
                      "bibliography": art.get("bibliography", []) if valid else [],
                      "outline": art["outline"] if art and art["main"] == self.main else [],
                      "error": self.error}
            if include_source:
                result["source"] = snap["source"]
            if include_source or include_log:
                result["log"] = self.log
            return result

    def compile(self, selection, install, force=False, protect=None):
        with self.lock:
            main = self.main
            snap = snapshot(main)
            is_md = main.suffix.casefold() != ".tex"
            engine = engine_for(snap["source"], selection, is_md)
            before = {p: file_stamp(p) for p in self.tree(snap)}
            current = self.status(False, True)
            opts = (main, engine, bool(install))
            if current["sync"] and opts == self.last_options and not force and self.error is None:
                return {**current, "ok": True}

            key = sha256(str(main).encode("utf-8")).hexdigest()[:16]
            build = self.private / "compile" / key
            build.mkdir(parents=True, exist_ok=True)
            for filename in before:
                relative = filename.relative_to(main.parent) if filename.is_relative_to(main.parent) else None
                if relative and filename.suffix.casefold() == ".tex":
                    (build / relative.parent).mkdir(parents=True, exist_ok=True)
            if is_md:
                path = self.private / "markdown" / key / (main.stem + ".tex")
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(markdown_to_tex(snap["source"], main.parent), encoding="utf-8")
            else:
                path = main
            pdf = build / (path.stem + ".pdf")
            sync = build / (path.stem + ".synctex.gz")
            flat = sync.with_suffix("")
            if not sync.exists() and flat.exists():
                sync = flat
            force = force or self.last_options != opts

            def attempt(make_forced):
                return run_compile(path, build, engine, install, force=make_forced)
            try:
                code, log = protect(build, attempt, force) if protect else attempt(force)
            except (OSError, subprocess.SubprocessError) as failure:
                code, log = 1, str(failure)
            self.log = log[-180000:]
            self.error = compile_error(log, self.root, main)
            if not sync.exists() and flat.exists():
                sync = flat
            if code or not pdf.is_file() or not sync.is_file():
                if not self.error:
                    self.error = {"message": tr("编译失败，请查看日志。", "Compilation failed. Check the build log.")}
                return {**self.status(False, True), "ok": False}
            if snapshot(main)["version"] != snap["version"] or any(file_stamp(p) != stamp for p, stamp in before.items()):
                self.error = {"message": tr("源码在编译时发生变化，请刷新 PDF。", "The source changed during compilation. Refresh the PDF.")}
                return {**self.status(False, True), "ok": False}

            self.recorded[main] = recorded_inputs(build / (path.stem + ".fls"), path.parent, self.root, self.private)
            self.tree_cache = None
            stamps = tuple(file_stamp(p) for p in sorted(self.tree(snap)))
            revision = uuid.uuid4().hex
            folder = self.private / revision
            folder.mkdir()
            published = folder / pdf.name
            shutil.copyfile(pdf, published)
            shutil.copyfile(sync, folder / sync.name)
            if self.active:
                self.previous.append(self.active)
            while len(self.previous) > 2:
                prior = self.previous.popleft()["path"].parent
                shutil.rmtree(prior, ignore_errors=True)
            labels, citations = numbers_from_aux(build, path.stem)
            bibliography = bibliography_from_bbl(build, path.stem)
            self.active = {"main": main, "version": snap["version"], "stamps": stamps, "path": published, "id": revision,
                           "engine": engine, "entry": path, "labels": labels, "citations": citations,
                           "bibliography": bibliography, "outline": outline_from_aux(build)}
            self.last_options = opts
            self.error = None
            self.sync_cache.clear()
            return {**self.status(False, True), "ok": True}

    def pdf(self, revision):
        with self.lock:
            for art in (self.active, *self.previous):
                if art and art["id"] == revision:
                    return art["path"]
        raise FileNotFoundError(tr("PDF 已更新。", "The PDF has changed."))

    def _reverse(self, art, point):
        n, x, y, box = (point.get(k) for k in ("page", "x", "y", "box"))
        if (type(n) is not int or not 1 <= n <= 10000 or not valid_box(box)
                or type(x) not in (float, int) or type(y) not in (float, int)
                or not box[0] - 1 <= x <= box[2] + 1 or not box[1] - 1 <= y <= box[3] + 1):
            raise ValueError(tr("PDF 坐标无效。", "Invalid PDF coordinates."))
        left, _, _, top = box
        # Quantize the query for mouse drags while keeping full precision within one glyph.
        qx, qy = round(x-left, 1), round(top-y, 1)
        cache_key = (n, qx, qy)
        if cache_key in self.sync_cache:
            return self.sync_cache[cache_key]
        for row in synctex_records(["edit", "-o", f"{n}:{qx}:{qy}:{art['path']}"], art["entry"].parent):
            try:
                raw = (art["entry"].parent / row["Input"]).resolve()
                markdown = art["main"].suffix.casefold() != ".tex"
                if markdown and raw == art["entry"]:
                    target, delta = art["main"], 1
                else:
                    target, delta = project_source(self.root, str(raw)), 0
                snap = snapshot(target)
                line = min(max(1, int(row["Line"]) - delta), max(1, len(snap["source"].splitlines())))
                column = 1 if delta else max(1, int(row.get("Column", "1")))
                result = {"path": str(target), "line": line, "column": column, "version": snap["version"]}
                if len(self.sync_cache) > 2048:
                    self.sync_cache.clear()
                self.sync_cache[cache_key] = result
                return result
            except (KeyError, OSError, ValueError):
                continue
        raise ValueError(tr("该处没有对应源码，请右键双击 PDF 正文或公式。", "No matching source here. Double-right-click text or an equation in the PDF."))

    def _forward(self, art, data):
        path = project_source(self.root, data.get("path"))
        line, box, page = data.get("line"), data.get("box"), data.get("page")
        if (type(line) is not int or line < 1 or (box is not None and not valid_box(box))):
            raise ValueError(tr("源码行号或 PDF 页尺寸无效。", "Invalid source line number or PDF page size."))
        source = path
        if path == art["main"] and source != art["entry"]:
            source, line = art["entry"], line + 1
        cwd = art["entry"].parent
        relative = os.path.relpath(source, cwd)
        limit = min(200, max(1, int(data.get("limit", 1))))
        result = []
        for row in synctex_records(["view", "-i", f"{line}:1:{relative}", "-o", str(art["path"])], cwd):
            try:
                p = int(row["Page"])
                h, v, w, he = [float(row[k]) for k in ("h", "v", "W", "H")]
            except (KeyError, ValueError):
                continue
            if not 1 <= p <= 10000 or not all(math.isfinite(k) for k in (h,v,w,he)) or w <= 0:
                continue
            if box is not None and page == p:
                rect = [box[0] + h, box[3] - v, box[0] + h + w, box[3] - v + max(6, he)]
                result.append({"page": p, "rect": rect})
            else:
                result.append({"page": p, "offset": [h, v, w, max(6, he)]})
            if len(result) == limit:
                break
        if not result:
            raise ValueError(tr("这个位置没有对应的 PDF 内容。", "No PDF content matches this location."))
        return result

    def synchronize(self, data):
        with self.lock:
            art = self.active
            current = self.status(False)
            direction = data.get("direction")
            allow_stale = direction == "forward" and data.get("allow_stale") is True
            if not art or data.get("pdf_revision") != art["id"] or (
                not allow_stale and (not current["sync"] or data.get("version") != art["version"])
            ):
                raise ValueError(tr("PDF 或源码已变化，请刷新 PDF 后重新定位。", "The PDF or source has changed. Refresh the PDF and try again."))
            if direction == "forward":
                return {"results": self._forward(art, data), "stale": not current["sync"]}
            if direction == "backward":
                return self._reverse(art, data)
            if direction == "selection":
                points = data.get("points")
                if not isinstance(points, list) or not 1 <= len(points) <= 80:
                    raise ValueError(tr("PDF 选区位置无效。", "Invalid PDF selection."))
                results = []
                for point in points:
                    try:
                        result = self._reverse(art, point) if isinstance(point, dict) else None
                        results.append({"data": result})
                    except ValueError as error:
                        results.append({"error": str(error)})
                return {"results": results}
            raise ValueError(tr("未知的 PDF 定位方向。", "Unknown PDF navigation direction."))
