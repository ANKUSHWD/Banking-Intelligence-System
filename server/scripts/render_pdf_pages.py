#!/usr/bin/env python3
"""
Renders PDF pages to base64 PNG images for OCR processing.
Uses PyMuPDF (fitz) for fast, zero-dependency rasterization.
"""

import sys
import os
import json
import base64

try:
    import pymupdf as fitz
except ImportError:
    print(json.dumps({"error": "PyMuPDF is not installed"}), file=sys.stderr)
    sys.exit(1)

def render_pdf(pdf_path: str, dpi: int = 150):
    if not os.path.exists(pdf_path):
        print(json.dumps({"error": f"File not found: {pdf_path}"}), file=sys.stderr)
        sys.exit(1)

    doc = fitz.open(pdf_path)
    pages = []

    for i, page in enumerate(doc):
        # Render page to pixmap image at 150 DPI for optimal OCR balance of speed & quality
        pix = page.get_pixmap(dpi=dpi)
        img_bytes = pix.tobytes("png")
        b64_str = base64.b64encode(img_bytes).decode("ascii")
        pages.append({
            "page_number": i + 1,
            "image_base64": b64_str,
            "width": pix.width,
            "height": pix.height
        })

    doc.close()
    return pages

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python render_pdf_pages.py <pdf_path>", file=sys.stderr)
        sys.exit(1)

    pdf_file = sys.argv[1]
    pages_data = render_pdf(pdf_file)
    print(json.dumps(pages_data))
