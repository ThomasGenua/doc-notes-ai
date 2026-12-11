"""Rebuild the Ontario physician lookup from the three pinned Ministry downloads.

Usage: python scripts/import-ohip.py diagnostic.pdf physician-schedule.pdf fee-master.txt
Dependency: PyMuPDF. All inputs are local; source editions and hashes travel with the data.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parents[1]
MASTER_DATE = "20261101"
SOURCES = {
    "diagnostic": {
        "title": "Diagnostic Codes - Ontario Health Insurance Plan",
        "url": "https://www.ontario.ca/files/2026-03/moh-diagnostic-codes-en-2026-03-13.pdf",
        "edition": "February 2026", "published": "2026-03-13", "effective": None,
        "dateNote": "INFOBulletin 260314 announces this edition on March 13. No separate effective date is stated.",
        "sha256": "a9ac28f05eeffd3de34a01535db11da855ea71b5adcf9016bd6d9f4ce82759f4",
    },
    "fee": {
        "title": "Schedule of Benefits — Physician Services Under the Health Insurance Act",
        "url": "https://www.ontario.ca/files/2026-08/moh-schedule-benefit-effective-2026-07-01.pdf",
        "published": "2026-07-22", "effective": "2026-07-01",
        "sha256": "506ef76cb9a10f31175d526947f66818a3f2a22a9b26b4a0e1d2d9b714700f60",
    },
    "master": {
        "title": "OHIP Physician Fee Schedule Master",
        "url": "https://ontario.ca/files/2026-11/moh-ohip-fee-schedule-master-text-2026-11-09.txt",
        "effective": "2026-11-01",
        "sha256": "4ac3f588158c6555ae5bd22d6cd9b68cedf44f7776223b282866a49c4e082289",
    },
}


def clean(text):
    return " ".join(text.split())


def diagnostic_rows(document):
    rows = []
    for number in range(4, 42):  # The following supplement uses four-digit codes.
        page = document[number - 1]
        tables = page.find_tables().tables
        assert len(tables) == 1 and tables[0].col_count == 2, number
        for row in tables[0].rows[1:]:
            code, description = (clean(page.get_textbox(pymupdf.Rect(cell))) for cell in row.cells)
            assert re.fullmatch(r"\d{3}", code) and description, (number, code, description)
            rows.append([code, description, number, "Physiotherapy" if number >= 40 else ""])
    return rows


def page_lines(page):
    lines, headings = [], []
    for block in page.get_text("dict", flags=pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES)["blocks"]:
        for line in block.get("lines", []):
            spans = line["spans"]
            text = clean("".join(span["text"] for span in spans))
            if text and max(span["size"] for span in spans) > 5:
                x, y = line["bbox"][:2]
                lines.append((round(y), round(x), text))
                if (55 <= x <= 62 and 45 < y < 740 and not text.endswith(":")
                        and not text.startswith("[") and all("Bold" in s["font"] for s in spans if s["text"].strip())):
                    headings.append((round(y), text))
    return sorted(lines), sorted(headings)


def fee_rows(document, master):
    # Record positions 1–4, 5–12 and 13–20 are code, effective date and termination date.
    active = {line[:4] for line in master.splitlines() if line[4:12] <= MASTER_DATE <= line[12:20]}
    rows = {}
    for page in document:
        lines, headings = page_lines(page)
        titles = [text for y, x, text in lines if 25 < y < 52 and text.isupper() and x < 70]
        if not titles or any("INDEX" in t for t in titles):
            continue
        context = titles[0]
        for i, (y, x, text) in enumerate(lines):
            match = re.fullmatch(r"[#*]?\s*([A-Z]\d{3})(?:\s+(.*))?", text)
            if x > 58 or not match or match[1] not in active:
                continue
            code, description = match.groups()
            title = next((t for baseline, t in reversed(headings) if baseline < y), "")
            # The printed primary-care groups on A4 and A21 also have indented
            # variants. Bind the named group and (on A21) the printed subheading.
            reviewed_group = ((page.number + 1 == 132 and title == "Periodic health visit")
                              or (page.number + 1 == 149 and title == "Counselling"))
            if not description and reviewed_group:
                description = next((t for baseline, col, t in lines[i + 1:] if baseline == y and 75 <= col <= 100), "")
            if not description or (not description[0].isupper() and not reviewed_group):
                continue
            if reviewed_group and not description[0].isupper():
                subgroup = ""
                if title == "Counselling":
                    subgroup = next((t for baseline, col, t in reversed(lines[:i]) if col >= 60
                                     and t in ("Individual care", "Group counselling - 2 or more persons")), "")
                description = " — ".join(part for part in (title, subgroup, description.lstrip("- ")) if part)
            # Join only the indented continuation inside the descriptor column.
            for next_y, next_x, continuation in lines[i + 1:]:
                if re.search(r"\.{2,}", description) or next_y - y > 19:
                    break
                if next_x > 400 or next_y == y:
                    continue
                if not 65 <= next_x <= 160 or re.match(r"[A-Z]\d{3}\s+(?!\.)", continuation):
                    break
                description += " " + continuation
                y = next_y
            # Dot leaders distinguish the priced listing from cross-references and rules.
            if not re.search(r"\.{2,}", description):
                continue
            description, suffix = re.split(r"\.{2,}", description, maxsplit=1)
            description = description.strip().rstrip("*").strip()
            unit = re.match(r"\s*(per (?:unit|visit|day|patient))\b", suffix)
            if unit:
                description += " (" + unit[1] + ")"
            if not description or description in ("H", "P", "T"):
                continue
            # A repeated listing retains the first source page. The context is a
            # locator in this edition, not an exhaustive list of eligible specialties.
            locator = context
            if title and title != context and title.lower() not in description.lower():
                locator += " / " + title
            rows.setdefault(code, [code, description, page.number + 1, locator])
    return list(rows.values())


def main():
    diagnostic, schedule, master = map(Path, sys.argv[1:])
    for source, file in zip(SOURCES.values(), (diagnostic, schedule, master)):
        if hashlib.sha256(file.read_bytes()).hexdigest() != source["sha256"]:
            raise ValueError("File does not match the pinned Ministry edition: " + source["title"])
    with pymupdf.open(diagnostic) as doc:
        diagnoses = diagnostic_rows(doc)
    with pymupdf.open(schedule) as doc:
        fees = fee_rows(doc, master.read_text(encoding="ascii"))
    output = ["// Generated by scripts/import-ohip.py from Ontario Ministry of Health publications.",
              "export const sources = " + json.dumps(SOURCES, ensure_ascii=False, indent=2) + " as const;",
              "export type CodeRow = readonly [code: string, description: string, page: number, context: string];"]
    for name, rows in (("diagnosticRows", diagnoses), ("feeRows", fees)):
        output.append("export const " + name + ": readonly CodeRow[] = [")
        output.extend("  " + json.dumps(row, ensure_ascii=False) + "," for row in sorted(rows))
        output.append("];")
        print(name, len(rows), "rows,", len({r[0] for r in rows}), "distinct codes")
    dest = ROOT / "server/src/ohip/data.ts"
    dest.parent.mkdir(exist_ok=True)
    dest.write_bytes(("\n".join(output) + "\n").encode("utf-8"))


if __name__ == "__main__":
    main()
