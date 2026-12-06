#!/usr/bin/env python3
"""
BankIQ PyMuPDF Document Ingestion & Table Extractor
Extracts text, preserves banking fee tables, and outputs chunk-ready JSON.
"""

import sys
import os
import json
import hashlib
import argparse

try:
    import pymupdf as fitz  # PyMuPDF
except ImportError:
    print(json.dumps({
        "error": "PyMuPDF (fitz) is not installed. Please run: pip install pymupdf"
    }))
    sys.exit(1)


def compute_file_hash(file_path: str) -> str:
    hasher = hashlib.sha256()
    with open(file_path, "rb") as f:
        while chunk := f.read(8192):
            hasher.update(chunk)
    return hasher.hexdigest()


def extract_pdf_with_pymupdf(file_path: str, bank_name: str, product_name: str, doc_type: str):
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"File not found: {file_path}")

    file_hash = compute_file_hash(file_path)
    file_name = os.path.basename(file_path)
    file_size = os.path.getsize(file_path)

    doc = fitz.open(file_path)
    total_pages = len(doc)
    pages_data = []

    for page_idx in range(total_pages):
        page = doc[page_idx]
        page_num = page_idx + 1

        # Extract regular text
        raw_text = page.get_text("text")

        # Extract tables if PyMuPDF table finder is available
        table_markdowns = []
        try:
            tabs = page.find_tables()
            for tab in tabs:
                df = tab.extract()
                if df and len(df) > 1:
                    # Convert to simple markdown table
                    header = " | ".join([str(c or "").strip() for c in df[0]])
                    divider = " | ".join(["---"] * len(df[0]))
                    rows = [" | ".join([str(c or "").strip() for c in r]) for r in df[1:]]
                    md_table = f"\n| {header} |\n| {divider} |\n" + "\n".join([f"| {r} |" for r in rows]) + "\n"
                    table_markdowns.append(md_table)
        except Exception:
            pass  # Fall back to text if tables fail

        combined_text = raw_text
        if table_markdowns:
            combined_text += "\n\n--- EXTRACTED BANKING TABLES ---\n" + "\n".join(table_markdowns)

        cleaned_text = "\n".join([line.strip() for line in combined_text.splitlines() if line.strip()])

        if cleaned_text:
            pages_data.append({
                "page_number": page_num,
                "text": cleaned_text
            })

    doc.close()

    return {
        "bank_name": bank_name,
        "product_name": product_name,
        "doc_type": doc_type,
        "file_name": file_name,
        "file_hash": file_hash,
        "file_size_bytes": file_size,
        "total_pages": total_pages,
        "pages": pages_data
    }


def main():
    parser = argparse.ArgumentParser(description="BankIQ PyMuPDF Document Extractor")
    parser.add_argument("--file", required=True, help="Path to banking PDF")
    parser.add_argument("--bank", required=True, help="Bank name (e.g. 'HDFC Bank')")
    parser.add_argument("--product", required=True, help="Product name (e.g. 'Regalia Gold')")
    parser.add_argument("--doc-type", default="mitc", help="Document type (mitc, fee_schedule, policy)")
    parser.add_argument("--output", help="Optional output JSON path")

    args = parser.parse_args()

    try:
        data = extract_pdf_with_pymupdf(args.file, args.bank, args.product, args.doc_type)
        if args.output:
            with open(args.output, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=2, ensure_ascii=False)
            print(f"Extraction saved to {args.output}")
        else:
            print(json.dumps(data, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"error": str(e)}), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
