#!/usr/bin/env python3
"""Revalidate curated assignment videos with yt-dlp.

Usage: python scripts/validate-assignment-videos.py
Install yt-dlp first if it is not already on PATH.
"""

from __future__ import annotations

import concurrent.futures
import json
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "content" / "assignment-videos.json"
MIGRATION = ROOT / "migrations" / "0020_assignment_video_resources.sql"


def verify_catalog(assignments: list[dict[str, Any]], reviewed_at: str) -> list[str]:
    failures: list[str] = []
    manifest_rows: dict[str, tuple[Any, ...]] = {}
    for item in assignments:
        template_id = item["templateId"]
        if template_id in manifest_rows:
            failures.append(f"{template_id}: duplicate manifest entry")
            continue
        manifest_rows[template_id] = (
            item["youtubeVideoId"],
            item["videoTitle"],
            item["channelTitle"],
            item["canonicalUrl"],
            item["durationSeconds"],
            720,
            item["verifiedMaxHeight"],
            reviewed_at,
        )
        if item.get("availability") not in {"public", "unlisted"}:
            failures.append(f"{template_id}: stored availability is not explicitly public or unlisted")
        if item.get("liveStatus") not in {"not_live", "was_live", "post_live"}:
            failures.append(f"{template_id}: stored live status is missing, live, or upcoming")
        if item.get("playableInEmbed") is not True:
            failures.append(f"{template_id}: stored embed permission is not true")
        if item.get("ageLimit") != 0:
            failures.append(f"{template_id}: stored age limit is missing or non-zero")
        if not isinstance(item.get("verifiedMaxHeight"), int) or item["verifiedMaxHeight"] < 720:
            failures.append(f"{template_id}: stored source height is below 720p")

    database = sqlite3.connect(":memory:")
    try:
        database.executescript(MIGRATION.read_text())
        migration_rows = {
            row[0]: tuple(row[1:])
            for row in database.execute(
                """SELECT template_id, youtube_video_id, video_title, channel_title,
                          canonical_url, duration_seconds, minimum_height,
                          verified_max_height, reviewed_at
                   FROM assignment_video_resources
                   WHERE active = 1"""
            )
        }
    finally:
        database.close()

    if manifest_rows != migration_rows:
        missing = sorted(manifest_rows.keys() - migration_rows.keys())
        extra = sorted(migration_rows.keys() - manifest_rows.keys())
        changed = sorted(
            template_id
            for template_id in manifest_rows.keys() & migration_rows.keys()
            if manifest_rows[template_id] != migration_rows[template_id]
        )
        failures.append(f"manifest/migration mismatch: missing={missing}, extra={extra}, changed={changed}")
    return failures


def inspect(ytdlp: str, video_id: str) -> dict[str, Any]:
    command = [
        ytdlp,
        "--no-playlist",
        "--skip-download",
        "--dump-single-json",
        f"https://www.youtube.com/watch?v={video_id}",
    ]
    process = subprocess.run(command, capture_output=True, text=True, timeout=120, check=False)
    if process.returncode != 0:
        return {"id": video_id, "error": process.stderr.strip().splitlines()[-1]}
    metadata = json.loads(process.stdout)
    heights = [
        item["height"]
        for item in metadata.get("formats", [])
        if isinstance(item.get("height"), int)
    ]
    return {
        "id": video_id,
        "title": metadata.get("title"),
        "channel": metadata.get("channel") or metadata.get("uploader"),
        "availability": metadata.get("availability"),
        "liveStatus": metadata.get("live_status"),
        "playableInEmbed": metadata.get("playable_in_embed"),
        "ageLimit": metadata.get("age_limit"),
        "maxHeight": max(heights, default=0),
    }


def main() -> int:
    ytdlp = shutil.which("yt-dlp")
    if not ytdlp:
        print("yt-dlp is required: python -m pip install yt-dlp", file=sys.stderr)
        return 2

    manifest = json.loads(MANIFEST.read_text())
    assignments = manifest["assignments"]
    failures = verify_catalog(assignments, manifest["reviewedAt"])
    video_ids = sorted({item["youtubeVideoId"] for item in assignments})
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(lambda video_id: inspect(ytdlp, video_id), video_ids))

    for result in results:
        video_id = result["id"]
        if result.get("error"):
            failures.append(f"{video_id}: {result['error']}")
            continue
        if result.get("playableInEmbed") is not True:
            failures.append(f"{video_id}: embedding is not permitted")
        if result.get("availability") not in {"public", "unlisted"}:
            failures.append(f"{video_id}: availability is missing or unavailable")
        if result.get("liveStatus") not in {"not_live", "was_live", "post_live"}:
            failures.append(f"{video_id}: live status is missing, live, or upcoming")
        if result.get("ageLimit") != 0:
            failures.append(f"{video_id}: age limit is missing or non-zero")
        if int(result.get("maxHeight") or 0) < 720:
            failures.append(f"{video_id}: maximum source height is below 720p")

    print(f"Checked {len(assignments)} assignments across {len(video_ids)} unique videos.")
    if failures:
        print("Validation failed:", file=sys.stderr)
        for failure in failures:
            print(f"- {failure}", file=sys.stderr)
        return 1
    print("All videos are available, embeddable, unrestricted, non-live, and at least 720p.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
