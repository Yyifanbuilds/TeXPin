
"""Prepare TeXPin's offline browser libraries from the pinned, licensed npm releases."""
from __future__ import annotations

from base64 import b64encode
from hashlib import sha512
from io import BytesIO
from pathlib import Path, PurePosixPath
import tarfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1] / "vendor"
PACKAGES = (
    ("pdfjs-dist", "6.3.289", "ZHjSVpDa3D6izMq8/04lvkhkATUmL9px6ChPaXc1k6nU2Mrhlg1/7F0bdUqCwUjw3NsPTfPZsMDUU6ZIcRaeQw==", "pdfjs", {
        "build/pdf.mjs": "build/pdf.mjs", "build/pdf.worker.mjs": "build/pdf.worker.mjs",
        "web/pdf_viewer.mjs": "web/pdf_viewer.mjs", "web/pdf_viewer.css": "web/pdf_viewer.css",
        "LICENSE": "LICENSE", "package.json": "package.json",
    }, ("web/images/", "cmaps/", "standard_fonts/", "wasm/", "iccs/")),
    ("katex", "0.18.9", "8ad9RyoKsb/g8/yLFE+KAlP+DhbCTRUNi/V9XGsxn0R+trJJltNwzcDNo0q/DEkOy5fQUQTAQyCXCYSE+OakTQ==", "katex", {
        "dist/katex.mjs": "katex.mjs", "dist/katex.min.css": "katex.min.css",
        "LICENSE": "LICENSE", "package.json": "package.json",
    }, ("dist/fonts/",)),
    ("marked", "16.4.2", "TI3V8YYWvkVf3KJe1dRkpnjs68JUPyEa5vjKrp1XEEJUAOaQc+Qj+L1qWbPd0SJuAdQkFU0h73sXXqwDYxsiDA==", "marked", {
        "lib/marked.esm.js": "marked.mjs", "LICENSE.md": "LICENSE.md", "package.json": "package.json",
    }, ()),
    ("dompurify", "3.3.1", "qkdCKzLNtrgPFP1Vo+98FRzJnBRGe4ffyCea9IwHB1fyxPOeNTHpLKYGd4Uk9xvNoH0ZoOjwZxNptyMwqrId1Q==", "dompurify", {
        "dist/purify.es.mjs": "purify.mjs", "LICENSE": "LICENSE", "package.json": "package.json",
    }, ()),
)


def unpack(name, version, integrity, directory, files, prefixes):
    url = f"https://registry.npmjs.org/{name}/-/{name}-{version}.tgz"
    with urlopen(url, timeout=35) as response:
        data = response.read()
    if b64encode(sha512(data).digest()).decode("ascii") != integrity:
        raise ValueError(f"{name}@{version} did not match its pinned SHA-512.")
    with tarfile.open(fileobj=BytesIO(data), mode="r:gz") as archive:
        entries = {m.name.removeprefix("package/"): m for m in archive if m.isfile() and m.name.startswith("package/")}
        targets = dict(files)
        for relative in entries:
            if relative.startswith(prefixes) and (not relative.startswith("dist/fonts/") or relative.endswith(".woff2")):
                targets[relative] = relative.removeprefix("dist/")
        for relative, dest in targets.items():
            parts = PurePosixPath(dest).parts
            if not parts or ".." in parts or any("\\" in part or ":" in part or part == "/" for part in parts):
                raise ValueError(f"Invalid package member: {dest}")
            target = ROOT.joinpath(directory, *parts)
            with archive.extractfile(entries[relative]) as stream:
                payload = stream.read()
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(payload)
    print(f"{name}@{version}: {len(targets)} verified files")


def expose_media_box():
    """SyncTeX uses the media origin even when the PDF viewer clips to CropBox."""
    api = ROOT / "pdfjs/build/pdf.mjs"
    worker = ROOT / "pdfjs/build/pdf.worker.mjs"

    def change(path, rewrites):
        source = path.read_text(encoding="utf-8")
        if "// TeXPin MediaBox transport" in source:
            return
        for before, after in rewrites:
            if source.count(before) != 1:
                raise ValueError(f"{path.name} no longer matches the pinned MediaBox adapter")
            source = source.replace(before, after)
        path.write_text("// TeXPin MediaBox transport\n" + source, encoding="utf-8", newline="\n")

    change(api, [
        ("    return this._pageInfo.view;\n  }\n  getViewport(",
         "    return this._pageInfo.view;\n  }\n  get mediaBox() {\n    return this._pageInfo.mediaBox;\n  }\n  getViewport("),
    ])
    change(worker, [
        ('const [rotate, ref, userUnit, view] = await Promise.all([pdfManager.ensure(page, "rotate"), pdfManager.ensure(page, "ref"), pdfManager.ensure(page, "userUnit"), pdfManager.ensure(page, "view")]);',
         'const [rotate, ref, userUnit, view, mediaBox] = await Promise.all([pdfManager.ensure(page, "rotate"), pdfManager.ensure(page, "ref"), pdfManager.ensure(page, "userUnit"), pdfManager.ensure(page, "view"), pdfManager.ensure(page, "mediaBox")]);'),
        ("        refStr: ref?.toString() ?? null,\n        userUnit,\n        view\n",
         "        refStr: ref?.toString() ?? null,\n        userUnit,\n        view,\n        mediaBox\n"),
    ])


if __name__ == "__main__":
    for package in PACKAGES:
        unpack(*package)
    expose_media_box()
