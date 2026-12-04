#!/usr/bin/env python3
"""Package the files the static host needs without the editable song sources."""
import argparse
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    subprocess.run(["python3", str(ROOT / "tools/build_song_bundles.py"), "--check"], check=True)
    generator = "tools/build_offline_assets.cjs"
    subprocess.run(["node", str(ROOT / generator), "--check"], check=True)
    manifest = (ROOT / "offline-assets.js").read_text(encoding="utf-8")
    revisions = json.loads(manifest.split(" = ", 1)[1].removesuffix(";\n"))
    files = {name[2:] for name in revisions if name != "./"}
    files.update(["service-worker.js", "offline-assets.js", "announcements.json", "LICENSE"])
    files.update(path.relative_to(ROOT).as_posix() for path in ROOT.rglob("*.txt")
                 if path.parent.name != "tools")
    with tempfile.TemporaryDirectory() as temporary:
        staged = Path(temporary)
        for name in files | {generator}:
            target = staged / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, target)
            if target.suffix == ".css":
                text = target.read_text(encoding="utf-8")
                # Skip quoted strings so that content values and URLs survive.
                compact = re.sub(r'''("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|/\*[\s\S]*?\*/''',
                                 lambda match: match[1] or " ", text)
                target.write_text(compact, encoding="utf-8")
        subprocess.run(["node", str(staged / generator)], check=True)
        with ZipFile(args.output, "w", ZIP_DEFLATED) as archive:
            for name in sorted(files):
                archive.write(staged / name, name)


if __name__ == "__main__":
    main()
