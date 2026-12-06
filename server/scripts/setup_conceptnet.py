"""Build a fast local SQLite graph index from ConceptNet 5.7 assertions (.csv.gz)."""

import argparse
import gzip
import json
import os
import sqlite3
import sys
import time
import urllib.request

DEFAULT_URL = "https://s3.amazonaws.com/conceptnet/downloads/2019/edges/conceptnet-assertions-5.7.0.csv.gz"

ALLOWED_RELATIONS = {
    "IsA",
    "UsedFor",
    "CapableOf",
    "HasProperty",
    "PartOf",
    "HasA",
    "Causes",
    "HasPrerequisite",
    "MotivatedByGoal",
    "RelatedTo",
    "Synonym",
    "Antonym",
    "DefinedAs",
    "SimilarTo",
    "FormOf",
    "DerivedFrom",
    "MannerOf",
    "AtLocation",
    "Entails",
    "DistinctFrom",
    "ReceivesAction",
    "CreatedBy",
    "Desires",
    "CausesDesire",
    "NotCapableOf",
    "NotHasProperty",
    "NotUsedFor",
}

ALLOWED_LANGS = {"en", "hi"}


def parse_node(uri: str):
    """Extract (lang, term_with_spaces) from a ConceptNet node URI like /c/en/credit_card/n."""
    parts = uri.split("/")
    if len(parts) < 4 or parts[1] != "c":
        return None
    lang = parts[2]
    if lang not in ALLOWED_LANGS:
        return None
    term = parts[3].replace("_", " ").strip().lower()
    if not term or len(term) > 80:
        return None
    return lang, term


def build_db(gz_path: str, db_path: str, min_weight: float = 1.0) -> None:
    if not os.path.exists(gz_path):
        raise FileNotFoundError(f"Assertions archive not found: {gz_path}")

    tmp_db = db_path + ".tmp"
    if os.path.exists(tmp_db):
        os.remove(tmp_db)

    conn = sqlite3.connect(tmp_db)
    cur = conn.cursor()
    cur.execute("PRAGMA journal_mode = OFF;")
    cur.execute("PRAGMA synchronous = OFF;")
    cur.execute("PRAGMA temp_store = MEMORY;")
    cur.execute("PRAGMA cache_size = -65536;")

    cur.execute(
        """
        CREATE TABLE edges (
            start_lang TEXT NOT NULL,
            start_term TEXT NOT NULL,
            rel TEXT NOT NULL,
            end_lang TEXT NOT NULL,
            end_term TEXT NOT NULL,
            weight REAL NOT NULL,
            surface_text TEXT
        );
        """
    )

    batch = []
    batch_size = 20000
    scanned = 0
    inserted = 0
    started = time.time()

    with gzip.open(gz_path, "rt", encoding="utf-8", errors="replace") as f:
        for line in f:
            scanned += 1
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 5:
                continue

            rel_raw = parts[1]
            if not rel_raw.startswith("/r/"):
                continue
            rel = rel_raw[3:]
            if rel not in ALLOWED_RELATIONS:
                continue

            start = parse_node(parts[2])
            if not start:
                continue
            end = parse_node(parts[3])
            if not end:
                continue

            if start == end:
                continue

            try:
                meta = json.loads(parts[4])
                weight = float(meta.get("weight", 1.0))
                surface = meta.get("surfaceText")
            except Exception:
                weight = 1.0
                surface = None

            if weight < min_weight:
                continue

            batch.append((start[0], start[1], rel, end[0], end[1], weight, surface))
            if len(batch) >= batch_size:
                cur.executemany(
                    "INSERT INTO edges (start_lang, start_term, rel, end_lang, end_term, weight, surface_text) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    batch,
                )
                inserted += len(batch)
                batch.clear()
                if scanned % 2000000 == 0:
                    print(f"Scanned {scanned:,} rows -> kept {inserted:,} edges ({time.time() - started:.1f}s)...", flush=True)

    if batch:
        cur.executemany(
            "INSERT INTO edges (start_lang, start_term, rel, end_lang, end_term, weight, surface_text) VALUES (?, ?, ?, ?, ?, ?, ?)",
            batch,
        )
        inserted += len(batch)
        batch.clear()

    print(f"Indexing {inserted:,} edges...", flush=True)
    cur.execute("CREATE INDEX idx_edges_start ON edges (start_term, weight DESC);")
    cur.execute("CREATE INDEX idx_edges_end ON edges (end_term, weight DESC);")
    cur.execute(
        """
        CREATE TABLE meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        """
    )
    cur.execute("INSERT INTO meta (key, value) VALUES ('version', 'conceptnet-5.7.0');")
    cur.execute("INSERT INTO meta (key, value) VALUES ('edges_count', ?);", (str(inserted),))
    conn.commit()
    conn.close()

    if os.path.exists(db_path):
        os.remove(db_path)
    os.replace(tmp_db, db_path)
    print(f"Done! Built {db_path} with {inserted:,} ConceptNet edges in {time.time() - started:.1f}s.")


def main() -> None:
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data", "conceptnet"))
    default_gz = os.path.join(base_dir, "conceptnet-assertions-5.7.0.csv.gz")
    default_db = os.path.join(base_dir, "conceptnet.db")

    parser = argparse.ArgumentParser(description="Build local ConceptNet 5.7 SQLite index for BankIQ")
    parser.add_argument("--gz", default=default_gz, help="Path to conceptnet-assertions-5.7.0.csv.gz")
    parser.add_argument("--db", default=default_db, help="Output SQLite database path")
    parser.add_argument("--min-weight", type=float, default=1.0, help="Minimum assertion weight")
    parser.add_argument("--download", action="store_true", help="Download assertions gz if missing")
    args = parser.parse_args()

    os.makedirs(os.path.dirname(args.db), exist_ok=True)
    if args.download and not os.path.exists(args.gz):
        print(f"Downloading ConceptNet 5.7 assertions from {DEFAULT_URL}...", flush=True)
        urllib.request.urlretrieve(DEFAULT_URL, args.gz)

    build_db(args.gz, args.db, min_weight=args.min_weight)


if __name__ == "__main__":
    main()
