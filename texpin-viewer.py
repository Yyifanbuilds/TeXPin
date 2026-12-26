"""Forward LaTeX Workshop's resolved PDF to the local TeXPin picker."""
import base64
import os
from pathlib import Path
import re
import subprocess
import sys


def preview_uri(scheme, pdf):
    if not re.fullmatch(r'vscode(?:-insiders)?', scheme):
        raise ValueError("Unsupported VS Code URI scheme.")
    target = Path(pdf)
    if not target.is_absolute() or target.suffix.lower() != ".pdf":
        raise ValueError("Expected an absolute PDF path from LaTeX Workshop.")
    payload = base64.urlsafe_b64encode(str(target).encode("utf-8")).decode("ascii").rstrip("=")
    return f"{scheme}://texpin.latex-pdf-workbench/preview?pdf={payload}"


def bundled_cli(scheme):
    # Standard installations. A custom installation can pass its CLI explicitly.
    edition = 'Microsoft VS Code' + (' Insiders' if scheme == 'vscode-insiders' else '')
    name = 'code-insiders.cmd' if scheme == 'vscode-insiders' else 'code.cmd'
    roots = [os.environ.get('ProgramFiles'), str(Path(os.environ['LOCALAPPDATA']) / 'Programs')]
    for root in filter(None, roots):
        cli = Path(root) / edition / 'bin' / name
        if cli.is_file():
            return cli
    raise FileNotFoundError('Set the absolute path to the VS Code command-line launcher.')


def open_preview(cli, scheme, pdf):
    formatted = preview_uri(scheme, pdf)
    cli = Path(cli)
    if not cli.is_absolute() or cli.suffix.lower() != '.cmd' or not cli.is_file():
        raise ValueError('Expected the installed VS Code code.cmd path.')
    if any(c in str(cli) for c in '"%!&|^<>\r\n'):
        raise ValueError('Unsupported character in the VS Code launcher path.')
    cmd = Path(os.environ['SystemRoot']) / 'System32' / 'cmd.exe'
    # Use the supported VS Code CLI rather than Windows' URL association.
    # The only argument derived from the PDF is the shell-safe, base64url URI above.
    command = f'"{cmd}" /d /v:off /s /c ""{cli}" --open-url -- "{formatted}""'
    subprocess.run(command, executable=str(cmd), creationflags=subprocess.CREATE_NO_WINDOW, check=True)


if __name__ == "__main__":
    if len(sys.argv) == 3:
        scheme, pdf = sys.argv[1:]
        open_preview(bundled_cli(scheme), scheme, pdf)
    elif len(sys.argv) == 4:
        open_preview(*sys.argv[1:])
