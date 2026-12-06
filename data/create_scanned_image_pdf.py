#!/usr/bin/env python3
"""
Creates a purely image-based scanned PDF with NO selectable text layer.
Used to verify the Tesseract OCR pipeline.
"""

import pymupdf as fitz

# Step 1: Create an image with banking text
temp_doc = fitz.open()
temp_page = temp_doc.new_page(width=595, height=842) # A4
text = """SCANNED OFFICIAL BANKING CIRCULAR - IMAGE ONLY
STATE BANK OF INDIA - PERSONAL LOAN SCHEDULE 2024

1. INTEREST RATE AND PROCESSING FEES
- Minimum Personal Loan Interest Rate: 11.15% per annum.
- Maximum Personal Loan Interest Rate: 14.50% per annum.
- Processing Fee: 1.50% of the sanctioned loan amount + GST (Min Rs. 1,000, Max Rs. 15,000).

2. ELIGIBILITY AND SALARY REQUIREMENTS
- Minimum Net Monthly Income: Rs. 25,000 for government and defense employees.
- Minimum Net Monthly Income: Rs. 35,000 for private corporate employees.
- Maximum Repayment Tenure: 72 months (6 years).
"""
temp_page.insert_text((50, 80), text, fontsize=12, fontname="helv")
pix = temp_page.get_pixmap(dpi=150)
img_bytes = pix.tobytes("png")
temp_doc.close()

# Step 2: Insert the raster image into a brand new PDF with NO text
scanned_doc = fitz.open()
scanned_page = scanned_doc.new_page(width=595, height=842)
rect = fitz.Rect(0, 0, 595, 842)
scanned_page.insert_image(rect, stream=img_bytes)

output_path = "data/sample_documents/sbi_scanned_image_only_circular.pdf"
scanned_doc.save(output_path)
scanned_doc.close()

print(f"Created purely raster image-based PDF: {output_path}")
