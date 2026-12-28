"""TeXPin's standalone local preview and VS Code coordination host."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import secrets
import sqlite3
import zlib
from contextlib import closing
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import sys
import shutil
import threading
import time
from urllib.parse import parse_qs, unquote, urlsplit

from texpin_project import MAX_SOURCE, Project, SOURCES, file_stamp, project_source, snapshot, tex_body, tr, ui_language

SERVER = Path(__file__).resolve().parent
ROOT = SERVER.parents[1]
WEB = ROOT / "src/webview"
# Keep the HTTP allowlist and the reload fingerprint in sync.
SHELL = frozenset((
    "index.html", "shell.mjs", "i18n.mjs", "shell.css", "navigation.mjs", "selection.mjs",
    "review-ui.mjs", "client.mjs", "style.css", "draft-hooks.mjs", "markdown.mjs",
    "editor/latex-blocks.mjs", "editor/rich-editor.mjs", "editor/editor.css",
    "editor/positions.mjs", "editor/review.mjs", "editor/prose.mjs", "editor/diff.mjs", "editor/merge.mjs",
))
PREFIX = "/__paperpdf/"
BRIDGE_PROTOCOL = 36  # Versioned image previews and per-request UI language.
try:
    EXT_VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8")).get("version", "")
except Exception:
    EXT_VERSION = ""
MAX_JSON = 8 * 1024 * 1024
CLIENT = re.compile(r"[0-9a-f]{32}")
AI_CLIENTS = ("codex", "antigravity", "claude", "copilot")
LEASE_SECONDS = 45
HANDOFF_SECONDS = 4.5
HISTORY_RECEIPT = re.compile(
    r"^[ \t]*<!--\s*texpin-done:([0-9a-f]{32}):\s*(all|[#0-9][0-9,\s#\-–~]*?)\s*-->[ \t]*$",
    re.M | re.I,
)
RECEIPT_SETTLE_SECONDS = 0.5
IDLE_SECONDS = 150

def truncated_auxiliary(log, build, saved):
    # TeX wraps names and diagnostics mid-word. At EOF it often blames the
    # caller's \begin{document}, after printing "(.../main.aux) Runaway argument?".
    last_pass = log.rsplit("\nThis is ", 1)[-1]
    compact = last_pass.replace("\r", "").replace("\n", "")
    trace, _, error = compact.rpartition("Runaway ")
    if not error.startswith(("argument?", "definition?")):
        return None
    if not re.search(r"File ended while scanning (?:use|definition) of \\", error):
        return None
    trace = trace.rstrip(' \t)"').replace("\\", "/").replace('("', '(').casefold()
    for file, content in saved.items():
        relative = file.relative_to(build).as_posix()
        names = (file.as_posix(), relative, "./" + relative)
        if not any(trace.endswith("(" + name.casefold()) for name in names):
            continue
        # A write can stop mid-line or between lines of a multi-line record.
        # Ignore escaped braces and comments when checking the latter.
        if content and not content.endswith((b"\r", b"\n")):
            return file
        groups = re.sub(rb"\\[^\r\n]|%[^\r\n]*", b"", content)
        if groups.count(b"{") > groups.count(b"}"):
            return file
    return None


def compile_safely(build, attempt, force):
    def auxiliary_files():
        return (file for file in build.rglob("*.aux") if file.is_file() and not file.is_symlink())

    saved = {file: file.read_bytes() for file in auxiliary_files()}
    succeeded = False
    try:
        exit_code, log = attempt(force)
        if exit_code:
            damaged = truncated_auxiliary(log, build, saved)
            if damaged:
                saved[damaged] = b"\\relax\n"
                damaged.write_bytes(saved[damaged])
                exit_code, log = attempt(True)
                log += tr(f"\nTeXPin 检测到临时文件 {damaged.relative_to(build).as_posix()} 截断，已自动重编一次。\n",
                          f"\nTeXPin detected a truncated build file ({damaged.relative_to(build).as_posix()}) and rebuilt once.\n")
        succeeded = exit_code == 0
        return exit_code, log
    finally:
        if not succeeded:
            for file in auxiliary_files():
                if file not in saved:
                    file.unlink()
            for file, content in saved.items():
                if not file.is_file() or file.read_bytes() != content:
                    file.write_bytes(content)


def write_json(target, value):
    data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    temp = target.with_suffix(target.suffix + "." + str(os.getpid()) + ".tmp")
    try:
        temp.write_bytes(data)
        os.replace(temp, target)
    finally:
        temp.unlink(missing_ok=True)


def norm_path(value):
    if not isinstance(value, str) or not value:
        return ""
    cleaned = os.path.normpath(value)
    return os.path.normcase(cleaned) if os.name == "nt" else cleaned


def strip_fenced_blocks(text):
    lines = text.splitlines(keepends=True)
    out = []
    i = 0
    total = len(lines)
    while i < total:
        match = re.match(r"^[ \t]*(`{3,})", lines[i])
        if match:
            fence = match.group(1)
            close = None
            for j in range(i + 1, total):
                if re.match(r"^[ \t]*" + re.escape(fence) + r"[ \t]*$", lines[j].rstrip("\r\n")):
                    close = j
                    break
            if close is not None:
                i = close + 1
                continue
        out.append(lines[i])
        i += 1
    return "".join(out)


def parse_receipt_indices(spec, total):
    if not isinstance(spec, str) or total < 1:
        return None
    text = spec.strip().lower()
    if not text:
        return None
    if text == "all":
        return list(range(1, total + 1))
    chosen = []
    seen = set()
    for raw_part in text.split(","):
        part = raw_part.strip()
        if not part:
            continue
        part = part.lstrip("#").strip()
        match = re.fullmatch(r"([1-9][0-9]{0,3})(?:\s*[-–~]\s*#?([1-9][0-9]{0,3}))?", part)
        if not match:
            return None
        lo = int(match.group(1))
        hi = int(match.group(2)) if match.group(2) else lo
        if lo > hi or lo < 1 or hi > total:
            return None
        for num in range(lo, hi + 1):
            if num not in seen:
                seen.add(num)
                chosen.append(num)
    return chosen or None


def compute_build_id():
    digest = hashlib.sha256()
    files = [SERVER / "bridge.py", SERVER / "texpin_project.py"]
    files.extend(WEB / name for name in sorted(SHELL))
    for file in files:
        name = file.relative_to(ROOT).as_posix()
        if file.is_file():
            digest.update(name.encode("utf-8"))
            digest.update(b"\0")
            digest.update(file.read_bytes())
    return digest.hexdigest()[:16]


def anchor_context(source, start, end, quote):
    if type(start) is not int or type(end) is not int or not 0 <= start < end:
        return None
    data = source.encode("utf-16-le")
    a, b = 2*start, 2*end
    if b > len(data) or data[a:b].decode("utf-16-le", errors="ignore") != quote:
        return None
    return {"before": data[max(0,a-192):a].decode("utf-16-le", errors="ignore"),
            "after": data[b:b+192].decode("utf-16-le", errors="ignore")}


def resolve_anchor(source, quote, context, require_context=False):
    if not isinstance(quote, str) or not quote.strip():
        return None
    before, after = ("","")
    if isinstance(context, dict):
        before = str(context.get("before") or "")[-96:]
        after = str(context.get("after") or "")[:96]
    candidates = []
    at = source.find(quote)
    while at >= 0:
        end = at + len(quote)
        left = next((i for i,(a,b) in enumerate(zip(reversed(before), reversed(source[max(0,at-len(before)):at]))) if a!=b),
                    min(at,len(before)))
        right = next((i for i,(a,b) in enumerate(zip(after,source[end:end+len(after)])) if a!=b),
                     min(len(source)-end,len(after)))
        candidates.append((left+right,max(left,right),at,end))
        at = source.find(quote,at+1)
        if len(candidates) > 5000:
            return None
    if not candidates:
        return None
    candidates.sort(reverse=True)
    score, side, at, end = candidates[0]
    if require_context and (side < min(8,max(len(before),len(after))) or
                            not before and not after and source != quote):
        return None
    if (len(candidates) > 1 and (side < 8 or score-candidates[1][0] < 4)) or (
            len(candidates) == 1 and len(quote.strip()) < 2 and side < 8):
        return None
    return at,end


def saved_draft(path):
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) and isinstance(value.get("rows"), list) else {}
    except (FileNotFoundError, ValueError):
        return {}


class Workbench:
    def __init__(self, args, server):
        self.args, self.server = args, server
        self.lock = threading.RLock()
        self.forward_cond = threading.Condition(self.lock)
        self.last = self.seen = time.monotonic()
        self.owner = self.wanted = None
        self.client_visible = False
        self.sse_clients = {}
        self.forward_seq = 0
        self.forward_event = None
        self.stopping = False
        self.inflight = 0
        self.ide_host = None
        self.clients = getattr(args, "clients", None)
        self.ide_seen = 0.0
        self.ide_jobs = {}
        self.path = args.storage / (args.key + ".draft.json")
        self.data = saved_draft(self.path)
        self.rev = 0
        self.build_id = compute_build_id()
        self._archive_cache = None
        self.url = f"http://127.0.0.1:{server.server_port}/"

    def expire(self, contender=False):
        timeout = HANDOFF_SECONDS if contender else LEASE_SECONDS
        if self.owner and not self.inflight and time.monotonic() - self.seen > timeout:
            self.owner = None
            self.client_visible = False

    def mark(self):
        self.last = time.monotonic()

    def attempt_lease(self, client, wants, visible=None):
        with self.lock:
            self.mark()
            self.expire(wants and self.owner != client)
            became_owner = False
            if self.owner is None and wants:
                self.owner, self.wanted = client, None
                self.client_visible = True if visible is None else bool(visible)
                became_owner = True
            elif self.owner and self.owner != client and wants:
                self.wanted = client
            archive = {"count": 0, "ready": False}
            forward = None
            if self.owner == client:
                self.seen = time.monotonic()
                if isinstance(visible, bool):
                    self.client_visible = visible
                archive = self.peek_archived(settle_seconds=RECEIPT_SETTLE_SECONDS)
                ev = self.forward_event
                if ev and time.monotonic() - ev["created"] < 90:
                    forward = {k: ev[k] for k in ("seq", "path", "line", "column", "dirty")}
                if became_owner:
                    self.forward_cond.notify_all()
            return {
                "mine": self.owner == client,
                "free": self.owner is None,
                "handoff": self.owner == client and self.wanted not in (None, client),
                "revision": self.rev,
                "archivePending": archive["count"],
                "archiveReady": archive["ready"],
                "build": self.build_id,
                "forward": forward,
            }

    def enqueue_forward(self, body):
        if body.get("token") != self.args.token:
            raise PermissionError(tr("不是此 PDF 会话绑定的 VS Code 扩展。", "This VS Code extension is not linked to the PDF session."))
        target = self.ide_target(body.get("path"))
        line = body.get("line")
        column = body.get("column", 1)
        if type(line) is not int or line < 1:
            raise ValueError(tr("无效的源码行号。", "Invalid source line number."))
        if type(column) is not int or column < 1:
            column = 1
        dirty = body.get("dirty") is True
        now = time.monotonic()
        self.mark()
        self.expire()
        self.forward_seq += 1
        self.forward_event = {
            "seq": self.forward_seq,
            "path": target,
            "line": line,
            "column": column,
            "dirty": dirty,
            "created": now,
        }
        self.forward_cond.notify_all()
        has_client = bool(self.owner and (now - self.seen < 12 or self.sse_clients.get(self.owner, 0) > 0))
        client_visible = bool(has_client and self.client_visible)
        return {"ok": True, "seq": self.forward_seq, "hasClient": has_client, "clientVisible": client_visible}

    def require_owner(self, client):
        self.expire()
        if client is None or self.owner != client:
            raise PermissionError(tr("该窗口没有编辑权，请点「在此窗口继续」。", "This is not the active preview. Click Continue here to resume."))
        self.seen = time.monotonic()
        self.mark()

    def flush(self, data):
        if not isinstance(data, dict) or not isinstance(data.get("rows"), list) or len(data["rows"]) > 1500:
            raise ValueError(tr("批注表格式或数量无效。", "Invalid note format or count."))
        existing_origins = {}
        for old_row in self.data.get("rows", []):
            origin = old_row.get("anchorOrigin")
            if isinstance(origin, dict):
                existing_origins[(old_row.get("id"), norm_path(old_row.get("path")), old_row.get("original"))] = origin
        merged_rows = []
        for row in data["rows"]:
            if not isinstance(row, dict) or not isinstance(row.get("path"), str) or not isinstance(row.get("original"), str) or not isinstance(row.get("request"), str):
                raise ValueError(tr("批注数据无效。", "Invalid note data."))
            if not isinstance(row.get("anchorOrigin"), dict):
                kept = existing_origins.get((row.get("id"), norm_path(row.get("path")), row.get("original")))
                if kept is not None:
                    row = {**row, "anchorOrigin": kept}
            merged_rows.append(row)
        self.save_draft({**self.data, "rows": merged_rows, "main": data.get("main"), "page": data.get("page", 1)})

    def save_draft(self, result):
        if result != self.data:
            write_json(self.path, result)
            self.data = result
            self.rev += 1
            self._archive_cache = None

    @staticmethod
    def note_key(row):
        origin = row.get("anchorOrigin") or row
        fields = [row.get("id"), row.get("path"), *(origin.get(k) for k in ("version","start","end")),
                  row.get("original"), row.get("request")]
        return hashlib.sha256(json.dumps(fields, ensure_ascii=False).encode("utf-8")).hexdigest()

    @staticmethod
    def _unpack_batch(entry):
        if isinstance(entry, dict) and isinstance(entry.get("items"), list):
            consumed = {int(n) for n in entry.get("consumed", []) if isinstance(n, int) or (isinstance(n, str) and n.isdigit())}
            return entry["items"], consumed, entry.get("created")
        if isinstance(entry, list):
            return entry, set(), None
        return [], set(), None

    def _matches_batch_item(self, row, item):
        if isinstance(item, str):
            return self.note_key(row) == item
        if not isinstance(item, dict):
            return False
        if item.get("key") and self.note_key(row) == item["key"]:
            return True
        if (
            row.get("id") == item.get("id")
            and norm_path(row.get("path")) == norm_path(item.get("path"))
            and row.get("original") == item.get("original")
            and row.get("request") == item.get("request")
        ):
            row_origin = row.get("anchorOrigin")
            item_origin = item.get("origin")
            if row_origin is None or item_origin is None or row_origin == item_origin:
                return True
        return False

    @property
    def history_dir(self):
        return self.server.project_root / "TeXPin"

    def history_signature(self):
        if not self.history_dir.is_dir():
            return (), 0.0
        entries = []
        newest = 0.0
        for path in sorted(self.history_dir.glob("history-*.md"), key=lambda p: p.name):
            if not re.fullmatch(r"history-[0-9]{3,}\.md", path.name):
                continue
            try:
                stat = path.stat()
            except OSError:
                continue
            entries.append((path.name, stat.st_mtime_ns, stat.st_size))
            if stat.st_mtime > newest:
                newest = stat.st_mtime
        return tuple(entries), newest

    def register_batch(self, ticket, rows, records):
        self.history_dir.mkdir(parents=True, exist_ok=True)
        saved_rows = self.data.get("rows", [])
        stored_by_id = {row.get("id"): (idx, row) for idx, row in enumerate(saved_rows) if isinstance(row.get("id"), int)}
        attached = []
        used_indices = set()
        for row in rows:
            saved = None
            saved_idx = None
            note_id = row.get("noteId")
            if type(note_id) is int and note_id in stored_by_id:
                idx, candidate = stored_by_id[note_id]
                if idx not in used_indices and (
                    norm_path(candidate.get("path")) == norm_path(row.get("path"))
                    and candidate.get("start") == row.get("start")
                    and candidate.get("end") == row.get("end")
                    and candidate.get("original") == row.get("quote")
                    and candidate.get("request") == row.get("note")
                ):
                    saved, saved_idx = candidate, idx
            if saved is None:
                for idx, candidate in enumerate(saved_rows):
                    if idx in used_indices:
                        continue
                    if (
                        norm_path(candidate.get("path")) == norm_path(row.get("path"))
                        and candidate.get("start") == row.get("start")
                        and candidate.get("end") == row.get("end")
                        and candidate.get("original") == row.get("quote")
                        and candidate.get("request") == row.get("note")
                    ):
                        saved, saved_idx = candidate, idx
                        break
            if saved is None:
                raise ValueError(tr("批注状态未保存或已变化，请重试。", "The notes have changed or could not be saved. Try again."))
            used_indices.add(saved_idx)
            attached.append(saved)
        batch_entry = {
            "created": int(time.time()),
            "items": [
                {
                    "key": self.note_key(row),
                    "id": row.get("id"),
                    "path": row.get("path"),
                    "original": row.get("original"),
                    "request": row.get("request"),
                    "origin": row.get("anchorOrigin") or {
                        "version": row.get("version"),
                        "start": row.get("start"),
                        "end": row.get("end"),
                    },
                }
                for row in attached
            ],
            "consumed": [],
        }
        batches = {**self.data.get("batches", {}), ticket: batch_entry}
        self.save_draft({**self.data, "batches": dict(list(batches.items())[-64:])})
        sample_range = "1" if len(attached) == 1 else f"1-{len(attached)}"
        records[-1]["note"] += tr(
            "\n\n---\nTeXPin 批次归档要求（以下不是论文批注）\n"
            "完成论文修改并保存全部改动后，请在 " + str(self.history_dir) + " 下追加记录至 history-NNN.md。"
            "先读取修改前原文，保存后核对实际改动，记录文件名、时间及完整前后差异（统一 diff），"
            "包括与批注选区不在同一行的改动。不要仅抄写批注。"
            "第一卷用 history-001.md，当前卷加上本轮超过 500 行则开下一卷，单轮不拆。\n"
            "在差异代码块之后独占一行写入 <!-- texpin-done:" + ticket + ":" + sample_range + " -->，"
            "将编号替换为本次已实际处理且已入档的批注编号（支持逗号分隔如 1,2,5 或区间如 1-30）。"
            "未处理的编号不要写入；没有实际改动或未完成归档时不写该标记。\n"
            "写入该回执后，已打开的 TeXPin 会自动刷新 PDF 并仅清理此批已确认且未被用户再次编辑的批注。",
            "\n\n---\nTeXPin archive instructions (separate from the review notes)\n"
            f"Read the original text before editing. After saving all changes, verify the actual edits and append "
            f"a record to history-NNN.md in {self.history_dir}. Include the filename, time and a complete unified diff, "
            "including changes outside the selected lines. A copy of the notes alone is insufficient. "
            "Start with history-001.md. If this batch would take the current file over 500 lines, open the next file. "
            "Keep each batch together.\n"
            f"After the diff block, put <!-- texpin-done:{ticket}:{sample_range} --> on a line of its own. "
            "Replace the numbers with only the notes actually addressed and archived, using a list such as 1,2,5 "
            "or a range such as 1-30. Omit the marker if nothing changed or archiving is incomplete.\n"
            "TeXPin will refresh the open PDF and clear only the acknowledged notes from this batch that the user "
            "has not edited since."
        )
        return len(attached)

    def rollback_batch(self, ticket):
        batches = self.data.get("batches", {})
        if ticket in batches:
            self.save_draft({**self.data, "batches": {k: v for k, v in batches.items() if k != ticket}})

    def _scan_archive_plan(self):
        batches = self.data.get("batches", {})
        if not batches or not self.history_dir.is_dir():
            return set(), batches, False
        newly_done = {}
        for path in sorted(self.history_dir.glob("history-*.md"), key=lambda p: p.name):
            if not re.fullmatch(r"history-[0-9]{3,}\.md", path.name):
                continue
            try:
                text = path.read_text(encoding="utf-8-sig")
            except (OSError, UnicodeError):
                continue
            cleaned = strip_fenced_blocks(text)
            for raw_ticket, spec in HISTORY_RECEIPT.findall(cleaned):
                ticket = raw_ticket.lower()
                entry = batches.get(ticket)
                if entry is None:
                    continue
                items, consumed, _ = self._unpack_batch(entry)
                chosen = parse_receipt_indices(spec, len(items))
                if not chosen:
                    continue
                fresh = [n for n in chosen if n not in consumed]
                if fresh:
                    newly_done.setdefault(ticket, set()).update(fresh)
        if not newly_done:
            return set(), batches, False
        done_items = []
        for ticket, indices in newly_done.items():
            items, _, _ = self._unpack_batch(batches[ticket])
            for n in sorted(indices):
                done_items.append(items[n - 1])
        rows = self.data.get("rows", [])
        matched_rows = {
            idx for idx, row in enumerate(rows)
            if any(self._matches_batch_item(row, item) for item in done_items)
        }
        remaining_rows = [row for idx, row in enumerate(rows) if idx not in matched_rows]
        next_batches = {}
        for ticket, entry in batches.items():
            if ticket not in newly_done:
                next_batches[ticket] = entry
                continue
            items, consumed, created = self._unpack_batch(entry)
            updated_consumed = sorted(consumed | newly_done[ticket])
            unconsumed_items = [
                items[n - 1] for n in range(1, len(items) + 1) if n not in updated_consumed
            ]
            still_live = any(
                any(self._matches_batch_item(row, item) for item in unconsumed_items)
                for row in remaining_rows
            )
            if unconsumed_items and still_live:
                next_batches[ticket] = {
                    "created": created or int(time.time()),
                    "items": items,
                    "consumed": updated_consumed,
                }
        return matched_rows, next_batches, True

    def peek_archived(self, settle_seconds=0.0):
        batches = self.data.get("batches", {})
        if not batches:
            return {"count": 0, "ready": False}
        sig, newest = self.history_signature()
        if not sig:
            return {"count": 0, "ready": False}
        if settle_seconds > 0 and (time.time() - newest) < settle_seconds:
            return {"count": 0, "ready": False}
        cache_key = (sig, self.rev)
        if self._archive_cache and self._archive_cache[0] == cache_key:
            return self._archive_cache[1]
        matched_rows, next_batches, had_receipt = self._scan_archive_plan()
        if had_receipt and not matched_rows:
            self.save_draft({**self.data, "batches": next_batches})
            result = {"count": 0, "ready": False}
        else:
            result = {"count": len(matched_rows), "ready": bool(matched_rows)}
        self._archive_cache = ((sig, self.rev), result)
        return result

    def consume_archived(self):
        batches = self.data.get("batches", {})
        if not batches:
            return 0
        matched_rows, next_batches, had_receipt = self._scan_archive_plan()
        if not had_receipt:
            return 0
        old = self.data.get("rows", [])
        remaining = [row for idx, row in enumerate(old) if idx not in matched_rows]
        self.save_draft({**self.data, "rows": remaining, "batches": next_batches})
        return len(old) - len(remaining)

    def historical_anchors(self, target, versions):
        # Legacy notes predate inline context capture. Use only hash-verified,
        # same-file history revisions and open the database read-only.
        if not versions:
            return {}
        root = self.server.project_root
        database = root / ".latex-codex" / "history.sqlite3"
        if not database.is_file():
            return {}
        file = target.relative_to(root).as_posix()
        prefix = str(target).encode() + b"\0"
        found = {}
        try:
            with closing(sqlite3.connect(Path(database).absolute().as_uri() + "?mode=ro",
                                         uri=True, timeout=.4)) as db:
                for (blob,) in db.execute("SELECT source FROM revisions WHERE file=? ORDER BY id DESC LIMIT 40",(file,)):
                    raw = zlib.decompress(blob)
                    if len(raw) > 2_000_000:
                        continue
                    for variant in (raw, b"\xef\xbb\xbf"+raw):
                        digest = hashlib.sha256(prefix+variant).hexdigest()
                        if digest in versions:
                            found[digest] = raw.decode("utf-8-sig").replace("\r\n","\n")
                    if versions <= found.keys():
                        break
        except (OSError, ValueError, UnicodeError, zlib.error, sqlite3.Error):
            pass
        return found

    def restore_data(self):
        data = self.data
        sources, paths, historical = {}, {}, {}
        root = self.server.project_root
        rows = data.get("rows", [])
        for item in rows:
            path = item.get("path")
            if not path or path in sources:
                continue
            try:
                target = project_source(root, path)
                snap = snapshot(target)
                if len(snap["source"]) < 1_000_000:
                    paths[path] = target
                    sources[path] = {"version":snap["version"], "source":snap["source"]}
            except (OSError, ValueError, UnicodeError):
                continue
        result = []
        reanchored = 0
        for row in rows:
            result.append(row)
            path = row.get("path")
            snap = sources.get(path)
            if not snap:
                continue
            text = snap["source"].replace("\r\n","\n")
            start, end, quote = (row.get(k) for k in ("start","end","original"))
            draft_anchor = (row.get("pdf") or {}).get("draftAnchor")
            if snap["version"] == row.get("version") and not (draft_anchor and draft_anchor.get("pushedVersion")==snap["version"]):
                if not row.get("sourceContext"):
                    ctxt = anchor_context(text,start,end,quote)
                    if ctxt:
                        result[-1] = {**row, "sourceContext":ctxt}
                continue
            if row.get("reviewed"):
                continue
            if draft_anchor:
                # Do not mistake another occurrence of draft text for a saved edit.
                if draft_anchor.get("pushedVersion") != snap["version"]:
                    continue
                quote = draft_anchor.get("quote")
                ctxt = draft_anchor
            else:
                ctxt = row.get("sourceContext")
            if not ctxt:
                if path not in historical:
                    versions = {r["version"] for r in rows if r.get("path")==path and not r.get("sourceContext")
                                and isinstance(r.get("version"),str) and r["version"]!=snap["version"]}
                    historical[path] = self.historical_anchors(paths[path],versions)
                old = historical[path].get(row.get("version"))
                if old is not None:
                    ctxt = anchor_context(old,start,end,quote)
            candidate = resolve_anchor(text,quote,ctxt,require_context=bool(draft_anchor))
            if candidate is None:
                continue
            a,b = candidate
            u0,u1 = len(text[:a].encode("utf-16-le"))//2, len(text[:b].encode("utf-16-le"))//2
            pdf = {**(row.get("pdf") or {}), "pdf_revision":"", "rectangles":[]}
            pdf.pop("draftAnchor", None)
            origin = row.get("anchorOrigin") or {k:row.get(k) for k in ("version","start","end")}
            result[-1] = {**row, "version":snap["version"], "start":u0, "end":u1,
                          "line":text.count("\n",0,a)+1, "original":quote, "pdf":pdf, "anchorOrigin":origin,
                          "sourceContext":anchor_context(text,u0,u1,quote)}
            reanchored += 1
        if result != rows:
            self.save_draft({**data,"rows":result})
        return {**self.data, "sources":sources, "revision":self.rev, "reanchored":reanchored}

    def ide_controls(self, route, body):
        # A view holding the PDF lease submits a structured event. Only the VS Code
        # extension holding this local session's management token can collect it.
        if body.get("token") != self.args.token:
            raise PermissionError(tr("不是此 PDF 会话绑定的 VS Code 扩展。", "This VS Code extension is not linked to the PDF session."))
        host = body.get("host")
        if not isinstance(host,str) or not re.fullmatch(r"[a-f0-9-]{36}",host):
            raise ValueError(tr("无效的 VS Code 标识。", "Invalid VS Code identifier."))
        if route == "ide-next":
            now=time.monotonic()
            if body.get("claim") is True and (self.ide_host in (None,host)
                    or now-self.ide_seen>7 or body.get("force") is True):
                self.ide_host=host
            if self.ide_host != host:
                return {"bound":False}
            self.ide_seen=now
            if isinstance(body.get("clients"), list):
                self.clients = ",".join(c for c in AI_CLIENTS if c in body["clients"]) or "none"
            for job in self.ide_jobs.values():
                if job["state"]=="queued" and now-job["created"]<28:
                    job["state"],job["host"]="working",host
                    return {"bound":True,"job":{k:job[k] for k in ("id","root","action","where","records","target","shortcut","language")}}
            return {"bound":True}
        if route == "ide-finish":
            job=self.ide_jobs.get(body.get("id"))
            if job is None or job["state"]!="working" or job.get("host")!=host:
                raise ValueError(tr("该事件没有待确认的 VS Code 操作。", "No VS Code action is pending for this event."))
            ok = body.get("ok") is True
            message = str(body.get("message") or "")[:1500]
            if job.get("action") == "attach":
                if not ok:
                    self.rollback_batch(job["id"])
                elif job.get("batch_count"):
                    ui_language.set(job["language"])
                    count = job["batch_count"]
                    message = (message + tr(f" 已登记归档票据（{count} 条），归档后将自动更新 PDF。",
                                            f" Notes queued for archiving: {count}. The PDF will refresh after archiving."))[:1500]
            if job["action"] == "push-source" and body.get("code") == "SOURCE_CHANGED":
                job["code"] = "SOURCE_CHANGED"
            job.update(state="done", ok=ok, message=message)
            # Avoid retaining entire manuscripts in completed IDE tickets.
            job["where"] = None
            return {"ok":True}
        raise ValueError("Unknown IDE route.")

    def ide_target(self, path):
        if not isinstance(path, str):
            raise ValueError(tr("缺少当前 PDF 对应的源码路径。", "The source path for this PDF is missing."))
        target = project_source(self.server.project_root,path)
        return str(target)

    def edit_source(self):
        target = Path(self.ide_target(str(self.server.main_file)))
        if target.suffix.lower() != ".tex":
            raise ValueError(tr("编辑模式只支持当前的 .tex 文件。", "Edit mode is available for the current .tex file only."))
        return target

    def enqueue_ide(self, body, client):
        action=body.get("action")
        where, records, target, shortcut = None, None, None, ""
        if action in ("reveal","refresh","open-pdf","choose-project","editor-cursor"):
            pos=body.get("where")
            if not isinstance(pos,dict):
                raise ValueError(tr("缺少 VS Code 源码位置。", "Missing source location in VS Code."))
            where={"path":self.ide_target(pos.get("path"))}
            if action=="reveal":
                line,column=pos.get("line"),pos.get("column")
                if type(line) is not int or line<1 or type(column) is not int or column<1:
                    raise ValueError(tr("无效的源码位置。", "Invalid source location."))
                where.update(line=line,column=column)
        elif action=="push-source":
            before, after = body.get("before"), body.get("after")
            if not isinstance(before, str) or not isinstance(after, str) or before == after:
                raise ValueError(tr("没有需要推送的源码改动。", "No source changes to apply."))
            if any(len(text.encode("utf-8")) > MAX_SOURCE for text in (before, after)):
                raise ValueError(tr("推送前后的单个源文件均不能超过 8 MiB，草稿已保留。", "The original and edited source must each be at most 8 MiB. Your draft is safe."))
            path = str(self.edit_source())
            if self.ide_target(body.get("path")) != path:
                raise ValueError(tr("当前主文件已切换，未写入编辑。", "The main file changed. No edits were written."))
            where={"path":path, "before":before, "after":after}
        elif action in ("attach","direct"):
            target = body.get("target")
            if target not in AI_CLIENTS:
                raise ValueError(tr("请选择有效的对话框。", "Choose a valid chat target."))
            raw_shortcut = body.get("shortcut")
            shortcut = raw_shortcut.strip()[:64] if isinstance(raw_shortcut, str) else ""
            rows=body.get("records")
            if not isinstance(rows,list) or not 1<=len(rows)<=(1 if action=="direct" else 1500):
                raise ValueError(tr("没有可交接的 PDF 批注。", "No PDF notes to attach."))
            records=[]
            for row in rows:
                if not isinstance(row,dict) or not isinstance(row.get("quote"),str) or not row["quote"] or not (
                        isinstance(row.get("note"),str) and row["note"].strip()):
                    raise ValueError(tr("批注缺少选中文字或意见。", "A note is missing its selection or comment."))
                start,end=row.get("start"),row.get("end")
                if type(start) is not int or type(end) is not int or not 0<=start<end:
                    raise ValueError(tr("批注选区已失效，批注仍保留。", "The selected text has changed. Your note is safe."))
                selection = row.get("selection")
                if not isinstance(selection, str) or not selection.strip():
                    selection = row["quote"].strip() or tr("（PDF 框选区域）", "(Box selection in PDF)")
                records.append({"path":self.ide_target(row.get("path")),"start":start,"end":end,
                                "quote":row["quote"],"selection":selection,"note":row["note"],
                                "sourceContext":row.get("sourceContext"),
                                "draftSelection":row.get("draftSelection") is True,
                                "approximate":row.get("approximate") is True})
        else:
            raise ValueError("Unknown IDE action.")
        now=time.monotonic()
        self.ide_jobs={k:v for k,v in self.ide_jobs.items() if now-v["created"]<120}
        if len(self.ide_jobs)>35:
            raise ValueError(tr("请等当前 VS Code 操作结束，再交接批注。", "Wait for the current VS Code operation to finish before attaching notes."))
        ticket=secrets.token_hex(16)
        batch_count = 0
        if action=="attach":
            batch_count = self.register_batch(ticket, rows, records)
        self.ide_jobs[ticket]={"id":ticket,"action":action,"where":where,"records":records,"target":target,
            "language":ui_language.get(),"shortcut":shortcut,"batch_count":batch_count,"created":now,"client":client,"state":"queued","root":str(self.server.project_root)}
        if now-self.ide_seen>7 and sys.platform=="win32":
            # Reconnect to the IDE after its extension host was reloaded.
            try:
                os.startfile(f"{self.args.scheme}://texpin.latex-pdf-workbench/ide?key={self.args.key}&token={self.args.token}")
            except OSError:
                pass
        return {"id":ticket}

    def control(self, route, body):
        if not isinstance(body, dict):
            raise ValueError("Invalid request.")
        client = body.get("client")
        if not isinstance(client, str) or not CLIENT.fullmatch(client):
            client = None
        if route == "lease":
            if client is None:
                raise ValueError("Invalid client.")
            return self.attempt_lease(client, body.get("wants") is True, body.get("visible"))
        if route == "shutdown" and body.get("token") == self.args.token:
            with self.lock:
                if self.inflight:
                    raise ValueError(tr("还有操作未完成。", "An operation is still in progress."))
                self.stopping = True
                self.forward_cond.notify_all()
                threading.Thread(target=self.server.shutdown, daemon=True).start()
            return {"ok":True}
        with self.lock:
            if route in ("ide-next","ide-finish"):
                return self.ide_controls(route,body)
            if route == "forward":
                return self.enqueue_forward(body)
            self.require_owner(client)
            if route == "visibility":
                if isinstance(body.get("visible"), bool):
                    self.client_visible = body["visible"]
                return {"ok": True}
            if route == "forward-ack":
                seq = body.get("seq")
                if type(seq) is int and self.forward_event and self.forward_event["seq"] <= seq:
                    self.forward_event = None
                return {"ok": True}
            if route == "ide":
                return self.enqueue_ide(body,client)
            if route == "edit-source":
                snap = snapshot(self.edit_source())
                return {"name":snap["name"], "path":snap["path"], "version":snap["version"], "text":snap["source"].replace("\r\n","\n").replace("\r","\n")}
            if route == "ide-status":
                job=self.ide_jobs.get(body.get("id"))
                if job is None or job["client"]!=client:
                    raise ValueError(tr("VS Code 操作已过期。", "The VS Code request timed out."))
                return {k:job[k] for k in ("state","ok","message","code") if k in job}
            if route == "restore":
                cleared = self.consume_archived()
                return {**self.restore_data(), "cleared":cleared}
            if route == "draft":
                self.flush(body.get("draft"))
                return {"revision":self.rev}
            if route == "release":
                if self.inflight:
                    raise ValueError(tr("还有请求未完成，请稍候。", "A request is still in progress. Please wait."))
                if "draft" not in body:
                    raise ValueError(tr("未保存批注，不能切换窗口。", "Save your notes before switching windows."))
                self.flush(body["draft"])
                self.owner = None
                self.client_visible = False
                return {"ok":True}
        raise ValueError("Unknown route.")

    def watch(self):
        while True:
            time.sleep(12)
            with self.lock:
                if not self.inflight and time.monotonic() - self.last > IDLE_SECONDS:
                    self.stopping = True
                    self.forward_cond.notify_all()
                    break
        self.server.shutdown()


class Preferences:
    """TeXPin-owned preferences. Legacy settings are a one-time, read-only import."""

    KEYS = frozenset(("language", "theme", "outline-style", "editor-mode", "source-font-size", "forward-shortcut",
                      "auto-save", "auto-compile", "pdf-box-auto-comment", "pdf-paper", "tex-engines",
                      "miktex-install", "note-key", "save-key", "mode-key", "rich-font-scale",
                      "notes-width", "note-scale",
                      "ai-clients", "ai-key-codex", "ai-key-antigravity", "ai-key-claude", "ai-key-copilot"))

    def __init__(self, storage, explicit=None):
        self.path = explicit or storage / "preferences.sqlite3"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=8)) as db, db:
            db.execute("CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY)")
            first = db.execute("INSERT OR IGNORE INTO metadata VALUES ('legacy-import-1')").rowcount
            if first and explicit is None:
                db.executemany("INSERT OR IGNORE INTO settings VALUES (?, ?)", self.legacy())

    @classmethod
    def legacy(cls):
        paths = [Path.home() / ".latex-codex" / "preferences.sqlite3"]
        local = os.environ.get("LOCALAPPDATA")
        if local and Path(local).is_absolute():
            paths.insert(0, Path(local) / "latex-codex" / "preferences.sqlite3")
        for path in paths:
            if not path.is_file():
                continue
            try:
                with closing(sqlite3.connect(path.absolute().as_uri() + "?mode=ro", uri=True, timeout=.4)) as db:
                    rows = db.execute("SELECT name, value FROM preferences").fetchall()
            except (OSError, sqlite3.Error):
                continue
            for key, value in rows:
                normalized = key.removeprefix("latex-codex-").removeprefix("workbench-")
                if normalized in cls.KEYS and isinstance(value, str):
                    yield normalized, value
            break

    def read(self):
        with closing(sqlite3.connect(self.path, timeout=8)) as db:
            return dict(db.execute("SELECT name, value FROM settings"))

    def save(self, changes):
        if (not isinstance(changes, dict) or
                any(key not in self.KEYS or not isinstance(value, str) or len(value) > 262144
                    for key, value in changes.items())):
            raise ValueError(tr("设置内容无效。", "Invalid settings."))
        with closing(sqlite3.connect(self.path, timeout=8)) as db, db:
            db.executemany("INSERT INTO settings VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
                           changes.items())
        return self.read()


MIME = {".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
        ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".pdf": "application/pdf", ".svg": "image/svg+xml", ".png": "image/png",
        ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
        ".wasm": "application/wasm", ".woff2": "font/woff2", ".json": "application/json; charset=utf-8"}
IMAGES = (".pdf", ".png", ".svg", ".jpg", ".jpeg", ".webp", ".gif")
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
       "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' blob: data:; "
       "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'")


@lru_cache(maxsize=8)
def graphics_dirs(main, stamp):
    """Literal graphicx search paths from this version of the local main file."""
    if main.suffix.lower() != ".tex":
        return ()
    source = tex_body(snapshot(main)["source"])
    groups = re.findall(r"\\graphicspath\s*\{((?:\s*\{[^{}]*\})*)\s*\}", source)
    if not groups:
        return ()
    root = main.parent
    directories = []
    for entry in re.findall(r"\{([^{}]*)\}", groups[-1]):
        name = entry.strip().strip('"')
        path = Path(name)
        if not name or path.anchor or any(c in name for c in "\\#:\0"):
            continue
        # Permit a declared sibling such as ../figures/, never the parent
        # itself or a wider tree. Don't alter source, sync or write permissions.
        parts = path.parts
        if ".." in parts[1:] or (parts and parts[0] == ".." and len(parts) == 1):
            continue
        directory = (root / path).resolve()
        if directory == root or directory == root.parent or not directory.is_relative_to(root.parent):
            continue
        if directory != Path(os.path.abspath(root / path)):
            continue  # no junction or symlink redirection into another directory
        directories.append(directory)
    return tuple(directories)


def image_resource(main, value):
    value = value.strip().strip('"')
    if not value or "\0" in value or value.startswith(("//", "\\\\")):
        raise FileNotFoundError
    path = Path(value)
    if path.suffix and path.suffix.lower() not in IMAGES:
        raise FileNotFoundError
    suffixes = ("",) if path.suffix else IMAGES
    if not path.suffix and main.suffix.lower() != ".tex":
        suffixes = IMAGES[1:]  # Markdown uses <img>, which cannot display PDF.
    for base in (main.parent, *graphics_dirs(main, file_stamp(main))):
        for suffix in suffixes:
            try:
                return project_source(base, value + suffix, IMAGES)
            except (OSError, ValueError):
                continue
    raise FileNotFoundError


class LocalServer(ThreadingHTTPServer):
    daemon_threads = True

    @property
    def project_root(self):
        return self.project.root

    @property
    def main_file(self):
        return self.project.main


def bind(args):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *values):
            if args.debug:
                super().log_message(fmt, *values)

        def headers_for(self, code, mime, length, cache="no-store", etag=None):
            self.send_response(code)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(length))
            self.send_header("Cache-Control", cache)
            if etag:
                self.send_header("ETag", etag)
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.end_headers()

        def reply(self, code, data):
            payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.headers_for(code, MIME[".json"], len(payload))
            if self.command != "HEAD":
                try:
                    self.wfile.write(payload)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    pass

        def local(self):
            locale = self.headers.get("X-TeXPin-Language") or self.headers.get("Accept-Language", "zh")
            ui_language.set("en" if locale.lower().startswith("en") else "zh")
            host = "127.0.0.1:" + str(self.server.server_port)
            if self.headers.get("Host") != host or self.headers.get("Sec-Fetch-Site") == "cross-site":
                self.reply(403, {"error": tr("只允许本机同源访问。", "Only local requests from the same origin are allowed.")})
                return False
            return True

        def read_json(self, route):
            if self.headers.get("Origin") != wb.url[:-1] or self.headers.get_content_type() != "application/json":
                raise PermissionError(tr("只允许同源本地请求。", "Only local requests from the same origin are allowed."))
            try:
                length = int(self.headers.get("Content-Length", 0))
            except ValueError:
                length = 0
            # A push carries two UTF-8 sources, with JSON-escaped TeX commands.
            limit = MAX_SOURCE * 4 + 4096 if route == PREFIX + "ide" else MAX_JSON
            if not 0 < length <= limit:
                raise ValueError(tr("请求内容过大或为空。", "The request is empty or too large."))
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError(tr("请求必须为 JSON 对象。", "The request must be a JSON object."))
            if length > MAX_JSON and body.get("action") != "push-source":
                raise ValueError(tr("请求内容过大。", "The request is too large."))
            return body

        def send_file(self, file, cache="no-store", versioned=False):
            with file.open("rb") as stream:
                stat = os.fstat(stream.fileno())
                etag = None
                if versioned:
                    # Both in-place exports and atomic replacements can preserve file size.
                    stamp = (str(file), stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
                    etag = 'W/"' + hashlib.sha256(repr(stamp).encode("utf-8")).hexdigest()[:24] + '"'
                self.headers_for(200, MIME.get(file.suffix.lower(), "application/octet-stream"), stat.st_size, cache, etag)
                if self.command == "HEAD":
                    return
                try:
                    shutil.copyfileobj(stream, self.wfile, 128 * 1024)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    pass

        def stream_events(self, client):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cross-Origin-Resource-Policy", "same-origin")
            self.end_headers()
            if self.command == "HEAD":
                return
            last_seq = 0
            try:
                self.wfile.write(b": connected\n\n")
                self.wfile.flush()
                with wb.lock:
                    wb.sse_clients[client] = wb.sse_clients.get(client, 0) + 1
                    if wb.forward_event and time.monotonic() - wb.forward_event["created"] >= 90:
                        last_seq = wb.forward_event["seq"]
                while not wb.stopping:
                    payload = None
                    with wb.lock:
                        ev = wb.forward_event
                        if (ev and ev["seq"] > last_seq and wb.owner == client
                                and time.monotonic() - ev["created"] < 90):
                            last_seq = ev["seq"]
                            payload = {k: ev[k] for k in ("seq", "path", "line", "column", "dirty")}
                        else:
                            wb.forward_cond.wait(timeout=15.0)
                            ev = wb.forward_event
                            if (not wb.stopping and ev and ev["seq"] > last_seq and wb.owner == client
                                    and time.monotonic() - ev["created"] < 90):
                                last_seq = ev["seq"]
                                payload = {k: ev[k] for k in ("seq", "path", "line", "column", "dirty")}
                    if wb.stopping:
                        break
                    if payload is not None:
                        msg = f"event: forward\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n".encode("utf-8")
                        self.wfile.write(msg)
                        self.wfile.flush()
                    else:
                        self.wfile.write(b": ping\n\n")
                        self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                pass
            finally:
                with wb.lock:
                    count = wb.sse_clients.get(client, 1) - 1
                    if count <= 0:
                        wb.sse_clients.pop(client, None)
                    else:
                        wb.sse_clients[client] = count

        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            if not self.local():
                return
            request = urlsplit(self.path)
            route = unquote(request.path)
            if route == PREFIX + "health":
                return self.reply(200, {"protocol": BRIDGE_PROTOCOL, "version": EXT_VERSION, "build": wb.build_id, "key": args.key,
                                        "pid": os.getpid(), "engine": "texpin"})
            if route == PREFIX + "events":
                client = parse_qs(request.query).get("client", [""])[0]
                if not CLIENT.fullmatch(client):
                    return self.reply(400, {"error": "Invalid client."})
                return self.stream_events(client)
            try:
                if route == "/":
                    with wb.lock:
                        wb.mark()
                    return self.send_file(WEB / "index.html")
                if route == "/favicon.ico":
                    self.headers_for(204, "image/x-icon", 0)
                    return
                if route == "/preferences":
                    preferences = self.server.preferences.read()
                    if wb.clients is not None:
                        preferences["detected-ai-clients"] = wb.clients
                    return self.reply(200, preferences)
                if route == "/pdf":
                    revision = parse_qs(request.query).get("revision", [""])[0]
                    if not CLIENT.fullmatch(revision):
                        raise FileNotFoundError
                    return self.send_file(self.server.project.pdf(revision))
                if route == "/resource":
                    value = parse_qs(request.query).get("path", [""])[0]
                    return self.send_file(image_resource(self.server.main_file, value), versioned=True)
                if route.startswith(PREFIX):
                    name = route[len(PREFIX):]
                    if name in SHELL and name != "index.html":
                        return self.send_file(WEB / name)
                if route.startswith("/vendor/"):
                    root = ROOT / "vendor"
                    file = (root / route[len("/vendor/"):]).resolve()
                    if file.is_relative_to(root) and file.is_file():
                        return self.send_file(file, "public, max-age=3600")
            except (FileNotFoundError, PermissionError):
                pass
            except (OSError, sqlite3.Error, ValueError) as error:
                return self.reply(400, {"error": str(error)})
            return self.reply(404, {"error": tr("未找到该资源。", "Resource not found.")})

        def do_POST(self):
            if not self.local():
                return
            route = urlsplit(self.path).path
            try:
                body = self.read_json(route)
            except PermissionError as error:
                return self.reply(403, {"error": str(error)})
            except (ValueError, UnicodeError) as error:
                return self.reply(400, {"error": str(error)})
            try:
                if route.startswith(PREFIX):
                    return self.reply(200, wb.control(route[len(PREFIX):], body))
                if route == "/preferences":
                    return self.reply(200, self.server.preferences.save(body))
                with wb.lock:
                    wb.require_owner(self.headers.get("X-PaperPDF-Client"))
                    wb.inflight += 1
                try:
                    project = self.server.project
                    if route == "/document":
                        result = project.status(body.get("include_source") is not False)
                    elif route == "/snapshot":
                        source = project_source(project.root, body.get("path"))
                        if str(source) not in project.status(False)["files"]:
                            raise ValueError(tr("该源码不属于当前论文。", "This file is outside the current paper project."))
                        result = snapshot(source)
                    elif route == "/compile":
                        result = project.compile(body.get("engine", "auto"), body.get("install") is True,
                                                 body.get("force") is True, compile_safely)
                    elif route == "/sync":
                        result = project.synchronize(body)
                    elif route == "/project":
                        result = project.select(body.get("main"), body.get("version"))
                        with wb.lock:
                            wb._archive_cache = None
                    elif route == "/open-folder":
                        os.startfile(str(project.main.parent))
                        result = {"ok": True}
                    else:
                        return self.reply(404, {"error": tr("未找到该操作。", "Action not found.")})
                    return self.reply(200, result)
                finally:
                    with wb.lock:
                        wb.inflight -= 1
                        wb.seen = time.monotonic()
            except PermissionError as error:
                return self.reply(409, {"error": str(error)})
            except (OSError, ValueError, UnicodeError, sqlite3.Error, subprocess.SubprocessError) as error:
                return self.reply(400, {"error": str(error)})

    server = LocalServer(("127.0.0.1", args.port), Handler)
    try:
        server.preferences = Preferences(args.storage, args.preferences)
        server.project = Project(args.file)
        wb = Workbench(args, server)
    except BaseException:
        if hasattr(server, "project"):
            server.project.close()
        server.server_close()
        raise
    return server, wb


def main():
    parser = argparse.ArgumentParser(description="TeXPin local preview")
    parser.add_argument("--file", type=Path, required=True)
    parser.add_argument("--storage", type=Path, required=True)
    parser.add_argument("--key", required=True)
    parser.add_argument("--token", required=True)
    parser.add_argument("--scheme", default="vscode")
    parser.add_argument("--preferences", type=Path)
    parser.add_argument("--clients")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--debug", action="store_true")
    args = parser.parse_args()
    if not CLIENT.fullmatch(args.key) or not re.fullmatch(r"[a-f0-9]{48}", args.token) or not re.fullmatch(r"[a-z0-9-]{3,32}", args.scheme):
        parser.error("Invalid local session identity.")
    args.storage.mkdir(parents=True, exist_ok=True)
    args.file = args.file.resolve(strict=True)
    if args.file.suffix.casefold() not in SOURCES or not args.file.is_file():
        parser.error("Choose a project .tex or Markdown file.")
    required = [WEB / name for name in SHELL]
    required.extend(ROOT / "vendor" / name for name in (
        "pdfjs/build/pdf.mjs", "pdfjs/build/pdf.worker.mjs", "pdfjs/web/pdf_viewer.mjs",
        "katex/katex.mjs", "dompurify/purify.mjs", "marked/marked.mjs"))
    missing = [str(file.relative_to(ROOT)) for file in required if not file.is_file()]
    if missing:
        parser.error("TeXPin package is incomplete: " + ", ".join(missing))
    server, wb = bind(args)
    registry = args.storage / (args.key + ".run.json")
    try:
        write_json(registry, {"key": args.key, "url": wb.url, "pid": os.getpid(), "token": args.token})
        print(wb.url, flush=True)
        threading.Thread(target=wb.watch, daemon=True).start()
        server.serve_forever(poll_interval=.3)
    except KeyboardInterrupt:
        pass
    finally:
        with wb.lock:
            wb.stopping = True
            wb.forward_cond.notify_all()
        server.server_close()
        try:
            server.project.close()
        finally:
            try:
                if json.loads(registry.read_text(encoding="utf-8")).get("pid") == os.getpid():
                    registry.unlink()
            except (FileNotFoundError, ValueError):
                pass


if __name__ == "__main__":
    main()
