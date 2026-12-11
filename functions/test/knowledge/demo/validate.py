"""Checks the demo client content files. No network, standard library only.

Run from the repo root:  python3 -I functions/test/knowledge/demo/validate.py

Checks, per form:
- every recommendation area is a verbatim TOPIC_AREAS entry for its pillar
  (read from functions/src/knowledge/types.ts), with no area used twice;
- the form covers most (at least 60%) of its pillar's areas;
- at least one recommendation is No and one is Pending, read the way
  functions/src/knowledge/form.ts parseAgreed reads the Agreed? cell;
- dates are DD/MM/YYYY, 3 to 5 discussion rows, the lead is an attendee,
  the next-session date starts with a date or is TBC.
Per client: 11 forms (review and 1 to 10), dates weekly from 07/09/2026,
at least one TBC next-session date and at least one date with a note.
"""
import json, os, re, sys
from datetime import date, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", "..", ".."))
TYPES = os.path.join(ROOT, "functions", "src", "knowledge", "types.ts")
CONTENT = os.path.join(HERE, "content")
PILLARS = ["review"] + [str(n) for n in range(1, 11)]


def topic_areas():
    src = open(TYPES, encoding="utf-8").read()
    block = src[src.index("export const TOPIC_AREAS"):]
    block = block[: block.index("};")]
    areas = {}
    for m in re.finditer(r'(?:"(\d+)"|(review)):\s*\[(.*?)\]', block, re.S):
        key = m.group(1) or m.group(2)
        areas[key] = re.findall(r'"([^"]+)"', m.group(3))
    return areas


def parse_agreed(raw):
    t = raw.strip().lower()
    if not t:
        return "unspecified"
    first = re.split(r"[\s,.;:!-]+", t)[0]
    if first in ("y", "yes", "agreed"):
        return "yes"
    if first in ("n", "no", "declined", "rejected") or t.startswith("not agreed"):
        return "no"
    return "pending"


def uk_date(s):
    m = re.match(r"^(\d{2})/(\d{2})/(\d{4})", s)
    return date(int(m.group(3)), int(m.group(2)), int(m.group(1))) if m else None


def main():
    areas = topic_areas()
    assert set(areas) == set(PILLARS), f"TOPIC_AREAS keys read wrongly: {sorted(areas)}"
    errors, lines = [], []
    files = sorted(f for f in os.listdir(CONTENT) if f.endswith(".content.json"))
    clients = sorted({f.split("__")[0] for f in files})
    for slug in clients:
        tbc = noted = 0
        for i, p in enumerate(PILLARS):
            name = f"{slug}__{p}.content.json"
            path = os.path.join(CONTENT, name)
            if not os.path.exists(path):
                errors.append(f"{name}: missing")
                continue
            d = json.load(open(path, encoding="utf-8"))
            e = []
            if d["pillar"] != p:
                e.append(f"pillar field {d['pillar']!r}")
            want = date(2026, 9, 7) + timedelta(weeks=i)
            if uk_date(d["date"]) != want:
                e.append(f"date {d['date']} (expected {want:%d/%m/%Y})")
            if not d["clientField"] == f"DEMO - {d['client']}":
                e.append("clientField is not 'DEMO - <client>'")
            if not 3 <= len(d["discussion"]) <= 5:
                e.append(f"{len(d['discussion'])} discussion rows")
            if not any(d["lead"] in a for a in d["attendees"]):
                e.append("lead not among attendees")
            used = [r["area"] for r in d["recommendations"]]
            for a in used:
                if a not in areas[p]:
                    e.append(f"area not verbatim for pillar {p}: {a!r}")
            if len(set(used)) != len(used):
                e.append("an area is used twice")
            cover = len(set(used) & set(areas[p]))
            if cover < 0.6 * len(areas[p]):
                e.append(f"covers only {cover}/{len(areas[p])} areas")
            status = [parse_agreed(r["agreed"]) for r in d["recommendations"]]
            if "no" not in status:
                e.append("no 'No' recommendation")
            if "pending" not in status:
                e.append("no 'Pending' recommendation")
            if "unspecified" in status:
                e.append("blank Agreed? cell")
            nd = d["nextDate"].strip()
            if nd.upper() == "TBC":
                tbc += 1
            elif uk_date(nd) is None:
                e.append(f"next date {nd!r}")
            elif nd[10:].strip():
                noted += 1
            counts = {s: status.count(s) for s in ("yes", "no", "pending")}
            notes = sum(1 for r in d["recommendations"] if not re.fullmatch(r"(?i)(yes|no|pending)\.?", r["agreed"].strip()))
            lines.append(f"{'OK  ' if not e else 'FAIL'} {name:32} areas {cover:2}/{len(areas[p]):<2} "
                         f"yes {counts['yes']} no {counts['no']} pending {counts['pending']} notes {notes}  next {nd}")
            errors += [f"{name}: {x}" for x in e]
        if tbc < 1:
            errors.append(f"{slug}: no TBC next-session date")
        if noted < 1:
            errors.append(f"{slug}: no next-session date with a note")
    print("\n".join(lines))
    print(f"\n{len(files)} files, {len(clients)} clients: {', '.join(clients)}")
    if errors:
        print("\nERRORS:\n" + "\n".join(errors))
        sys.exit(1)
    print("All checks passed.")


if __name__ == "__main__":
    main()
