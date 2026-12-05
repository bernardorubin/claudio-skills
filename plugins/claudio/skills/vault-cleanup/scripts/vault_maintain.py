"""Mechanical lint (and safe fixes) for a vault's wiki/. Nothing under raw/ is ever touched.

    python3 vault_maintain.py --wiki <vault>/wiki          # report only
    python3 vault_maintain.py --wiki <vault>/wiki --fix    # apply the safe fixes, then report
    ... --unlisted tickets,archive   # folders whose pages stay out of index.md (default: archive)

Safe fixes: quote frontmatter values that are invalid YAML (an unquoted ": "), unlink
[[wiki-links]] whose page doesn't exist (outside code spans), drop duplicate index entries and
entries for pages that no longer exist or sit in an unlisted folder, rewrite each index entry
from its page's `summary:` (first sentence, capped at 140 chars), and add pages missing from
the index under their section heading. Content judgement (stale claims, merges, deletions) is
the vault-cleanup skill's job, not this script's.
"""
import collections, glob, os, re, sys

def arg(name, default=None):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv[:-1] else default


WIKI = arg("--wiki")
if not WIKI or not os.path.isfile(os.path.join(WIKI, "index.md")):
    sys.exit("usage: vault_maintain.py --wiki <vault>/wiki [--fix] [--unlisted tickets,archive]")
FIX = "--fix" in sys.argv
os.chdir(WIKI)

LINK = re.compile(r"\[\[([^\]|#]+)((?:[|#][^\]]*)?)\]\]")
CODE = re.compile(r"(```.*?```|`[^`\n]*`)", re.S)
UNLISTED = tuple(f.strip("/") + "/" for f in arg("--unlisted", "archive").split(",") if f.strip())
ENTRY = re.compile(r"^- \[\[([^\]|#]+)\]\]\s+—\s+(.*)$")
# index section headings are matched by prefix ("## Projects" also finds "## Projects / Areas")
SECTION = {"people": "## People", "projects": "## Projects", "integrations": "## Integrations",
           "concepts": "## Concepts", "playbooks": "## Playbooks", "tickets": "## Tickets",
           "sources": "## Sources"}


def page_map():
    pages = collections.defaultdict(list)
    for f in glob.glob("*/*.md") + [f for f in glob.glob("*.md") if f not in ("index.md", "log.md")]:
        pages[os.path.splitext(os.path.basename(f))[0]].append(f)
    return pages


def outside_code(text, fn):
    return "".join(p if i % 2 else fn(p) for i, p in enumerate(CODE.split(text)))


def frontmatter(text):
    if not text.startswith("---\n"):
        return None, None
    end = text.find("\n---\n", 4)
    return (None, None) if end < 0 else (text[4:end].split("\n"), end)


def bad_yaml(value):
    v = value.strip()
    return bool(v) and v[0] not in "'\"[{|>" and (": " in v or " #" in v or v[0] in "*&!%@`")


def summary_of(path):
    fm, _ = frontmatter(open(path).read())
    for line in fm or []:
        if line.startswith("summary:"):
            v = line[8:].strip()
            if len(v) > 1 and v[0] == v[-1] == '"':
                v = v[1:-1].replace('\\"', '"').replace("\\\\", "\\")
            elif len(v) > 1 and v[0] == v[-1] == "'":
                v = v[1:-1].replace("''", "'")
            if len(v) > 140:  # index is read on every query: one short line per page
                cut = v.rfind(". ", 0, 140)
                v = v[:cut + 1] if cut > 50 else v[:140].rsplit(" ", 1)[0] + "…"
            return v
    return ""


pages = page_map()
report = collections.defaultdict(list)
report["filename collisions"] = [k for k, v in pages.items() if len(v) > 1]

for name, files in pages.items():
    path = files[0]
    text = original = open(path).read()
    fm, end = frontmatter(text)
    if fm is None:
        report["no frontmatter"].append(path)
    else:
        if not any(l.startswith("summary:") for l in fm):
            report["no summary"].append(path)
        bad = [i for i, l in enumerate(fm) if (m := re.match(r"^([A-Za-z_]+):\s(.*)$", l)) and bad_yaml(m.group(2))]
        if bad:
            report["invalid YAML value"].append(path)
            if FIX:
                for i in bad:
                    k, v = fm[i].split(": ", 1)
                    fm[i] = f'{k}: "' + v.strip().replace("\\", "\\\\").replace('"', '\\"') + '"'
                text = "---\n" + "\n".join(fm) + text[end:]
    dangling = []

    def unlink(seg):
        def sub(m):
            t = m.group(1).strip()
            if t in pages:
                return m.group(0)
            dangling.append(t)
            return m.group(2)[1:] if m.group(2).startswith("|") else t
        return LINK.sub(sub, seg)

    fixed = outside_code(text, unlink)
    if dangling:
        report["dangling links"].append(f"{path}: {', '.join(sorted(set(dangling)))}")
        if FIX:
            text = fixed
    if FIX and text != original:
        open(path, "w").write(text)

# index
lines = open("index.md").read().split("\n")
seen, out = set(), []
for line in lines:
    m = ENTRY.match(line)
    if m and (m.group(1) not in pages or pages[m.group(1)][0].startswith(UNLISTED)):
        continue  # dead entry, or a ticket/archive page (opened by key or by link, never listed)
    if m and m.group(1) in pages:
        n = m.group(1)
        if n in seen:
            report["duplicate index entry"].append(n)
            continue
        seen.add(n)
        tail = " *(archived)*" if m.group(2).endswith("*(archived)*") else ""
        line = f"- [[{n}]] — {summary_of(pages[n][0])}{tail}"
    out.append(line)
linked = {t.strip() for t, _ in LINK.findall("\n".join(out))}
for n in sorted(n for n in set(pages) - linked if not pages[n][0].startswith(UNLISTED)):
    report["missing from index"].append(n)
    head = SECTION.get(pages[n][0].split("/")[0])
    at = next((i for i, l in enumerate(out) if head and l.startswith(head)), None)
    if at is not None:
        j = at + 1
        while j < len(out) and not out[j].startswith("## "):
            j += 1
        while out[j - 1].strip() == "":
            j -= 1
        out.insert(j, f"- [[{n}]] — {summary_of(pages[n][0])}")
if FIX:
    open("index.md", "w").write("\n".join(out))

inbound = collections.Counter()
for name, files in pages.items():
    body = "".join(p for i, p in enumerate(CODE.split(open(files[0]).read())) if i % 2 == 0)
    for t, _ in LINK.findall(body):
        if t.strip() != name:
            inbound[t.strip()] += 1
report["orphans (no inbound links but the index)"] = sorted(n for n in pages if not inbound[n] and not pages[n][0].startswith("archive/"))

print(f"{'FIXED' if FIX else 'LINT'}: {len(pages)} pages")
for key, items in report.items():
    print(f"\n{key}: {len(items)}")
    for item in items[:40]:
        print(f"  {item}")
