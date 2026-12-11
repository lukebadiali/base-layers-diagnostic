"""Build the demo clients' Session Capture Forms (.docx) from content/*.content.json.

Usage (from the repo root):  python3 -I functions/test/knowledge/demo/build.py [template.docx]
Default template: functions/test/knowledge/fixtures/pillar-1-template.docx (Luke's Pillar 1
form; every pillar's form and the Review share its layout, only section 3's Area rows differ,
and those are written per row here). Writes functions/test/knowledge/demo/out/<slug>__<pillar>.docx.
The clients are fictional. No network.
"""
import json, os, re, sys, zipfile
from xml.sax.saxutils import escape

HERE = os.path.dirname(os.path.abspath(__file__))
TEMPLATE = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "fixtures", "pillar-1-template.docx")
OUT = os.path.join(HERE, "out")
TITLE_P1 = "Strategy, ICP & Market Positioning"


def run(text):
    parts = text.split("\n")
    inner = "<w:br/>".join(f'<w:t xml:space="preserve">{escape(p)}</w:t>' for p in parts)
    return f'<w:r><w:rPr><w:sz w:val="18"/></w:rPr>{inner}</w:r>'


def fill_cell(cell, text):
    m = re.search(r"<w:p(?:\s[^>]*)?>.*?</w:p>", cell, re.S)
    p = m.group(0)
    ppr = re.search(r"<w:pPr>.*?</w:pPr>", p, re.S)
    open_tag = re.match(r"<w:p(?:\s[^>]*)?>", p).group(0)
    newp = open_tag + (ppr.group(0) if ppr else "") + run(text) + "</w:p>"
    # Keep only the first paragraph of the cell (drop template placeholder paragraphs).
    rest = re.sub(r"<w:p(?:\s[^>]*)?>.*?</w:p>", "", cell[m.end():], flags=re.S)
    return cell[: m.start()] + newp + rest


def table_spans(xml):
    return list(re.finditer(r"<w:tbl(?:\s[^>]*)?>.*?</w:tbl>", xml, re.S))


def ensure_rows(xml, ti, data_rows, model_row):
    """Make table ti have at least data_rows rows after the header by cloning row model_row."""
    tm = table_spans(xml)[ti]
    tbl = tm.group(0)
    rows = list(re.finditer(r"<w:tr(?:\s[^>]*)?>.*?</w:tr>", tbl, re.S))
    need = data_rows + 1 - len(rows)
    if need <= 0:
        return xml
    model = rows[model_row].group(0)
    last = rows[-1]
    tbl = tbl[: last.end()] + model * need + tbl[last.end():]
    return xml[: tm.start()] + tbl + xml[tm.end():]


def fill(xml, spec):
    tables = table_spans(xml)
    pieces, last = [], 0
    for ti, tm in enumerate(tables):
        tbl = tm.group(0)
        rows = list(re.finditer(r"<w:tr(?:\s[^>]*)?>.*?</w:tr>", tbl, re.S))
        tparts, tlast = [], 0
        for ri, rm in enumerate(rows):
            row = rm.group(0)
            cells = list(re.finditer(r"<w:tc(?:\s[^>]*)?>.*?</w:tc>", row, re.S))
            rparts, rlast = [], 0
            for ci, cm in enumerate(cells):
                cell = cm.group(0)
                key = f"{ti},{ri},{ci}"
                if key in spec:
                    cell = fill_cell(cell, spec[key])
                rparts += [row[rlast: cm.start()], cell]
                rlast = cm.end()
            rparts.append(row[rlast:])
            tparts += [tbl[tlast: rm.start()], "".join(rparts)]
            tlast = rm.end()
        tparts.append(tbl[tlast:])
        pieces += [xml[last: tm.start()], "".join(tparts)]
        last = tm.end()
    pieces.append(xml[last:])
    return "".join(pieces)


def build(content, template_xml):
    title = content["pillarField"].split(": ", 1)[1]
    label = "Review " if content["pillar"] == "review" else f"Pillar {content['pillar']} "
    xml = template_xml.replace(escape(TITLE_P1), escape(title)).replace("Pillar 1 ", label)
    disc, recs, acts = content["discussion"], content["recommendations"], content.get("actions", [])
    # Discussion: 4 data rows in the template; recommendations: 8 (+ Other); actions: 5.
    xml = ensure_rows(xml, 2, len(disc), 2)
    xml = ensure_rows(xml, 3, len(recs), 2)
    xml = ensure_rows(xml, 4, len(acts), 2)
    spec = {
        "0,0,1": content["pillarField"],
        "0,1,1": content["clientField"],
        "0,2,1": content["date"],
        "0,3,1": content["sessionName"],
        "0,4,1": "\n".join(content["attendees"]),
        "0,5,1": content["capturedBy"],
        "1,0,1": content["summary"],
        "5,0,1": content["nextDate"],
        "5,1,1": content["nextFocus"],
        "5,2,1": content["nextPreparation"],
    }
    for i, d in enumerate(disc):
        spec[f"2,{i + 1},0"] = d["topic"]
        spec[f"2,{i + 1},1"] = d["keyPoints"]
    rows3 = max(len(recs), 8)
    for i in range(rows3):
        r = recs[i] if i < len(recs) else None
        spec[f"3,{i + 1},0"] = r["area"] if r else ""
        spec[f"3,{i + 1},1"] = r["recommendation"] if r else ""
        spec[f"3,{i + 1},2"] = r["agreed"] if r else ""
    for i, a in enumerate(acts):
        spec[f"4,{i + 1},0"] = a.get("action", "")
        spec[f"4,{i + 1},1"] = a.get("owner", "")
        spec[f"4,{i + 1},2"] = a.get("due", "")
    return fill(xml, spec)


def main():
    os.makedirs(OUT, exist_ok=True)
    zin = zipfile.ZipFile(TEMPLATE)
    # Read every member once: writestr(ZipInfo) rewrites the info's offsets,
    # so the template's own infolist must not be reused across outputs.
    members = [(item.filename, item.compress_type, zin.read(item.filename)) for item in zin.infolist()]
    template_xml = zin.read("word/document.xml").decode()
    cdir = os.path.join(HERE, "content")
    names = sorted(f for f in os.listdir(cdir) if f.endswith(".content.json"))
    for f in names:
        content = json.load(open(os.path.join(cdir, f)))
        out = os.path.join(OUT, f.replace(".content.json", ".docx"))
        new_xml = build(content, template_xml)
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zout:
            for name, ctype, data in members:
                zout.writestr(zipfile.ZipInfo(name, date_time=(2026, 12, 11, 0, 0, 0)), new_xml.encode() if name == "word/document.xml" else data, compress_type=zipfile.ZIP_DEFLATED)
    print(f"built {len(names)} forms in {OUT}")


if __name__ == "__main__":
    main()
