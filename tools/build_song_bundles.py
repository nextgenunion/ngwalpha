#!/usr/bin/env python3
"""Generate data/<database>/database.json from each manifest's per-song files.

The app loads these bundles directly. Regenerate them after any source song
edit. Use --check before publishing to catch stale bundles.
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


def build_database(folder: Path, check: bool) -> tuple[str, int, int]:
    manifest_path = folder / "manifest.json"
    files = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(files, list):
        raise ValueError(f"{manifest_path} must contain a JSON array")

    songs = []
    for name in files:
        song_path = folder / name
        songs.append(json.loads(song_path.read_text(encoding="utf-8")))

    payload = {"format": 1, "count": len(songs), "songs": songs}
    out = folder / "database.json"
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    if check:
        if not out.exists() or json.loads(out.read_text(encoding="utf-8")) != payload:
            raise ValueError(f"{out} is stale. Run the generator before publishing.")
    else:
        out.write_text(text, encoding="utf-8")
    return folder.name, len(songs), out.stat().st_size


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    total = 0
    for manifest in sorted(DATA.glob("*/manifest.json")):
        name, count, size = build_database(manifest.parent, args.check)
        total += count
        print(f"{name}: {count} songs -> database.json ({size:,} bytes)")
    print(f"Total: {total} songs")


if __name__ == "__main__":
    main()
