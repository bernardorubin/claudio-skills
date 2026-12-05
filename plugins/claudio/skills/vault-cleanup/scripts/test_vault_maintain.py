"""Self-check for vault_maintain.py: python3 test_vault_maintain.py"""
import os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = {
    "index.md": "---\nsummary: Table of contents.\n---\n\n# Index\n\n## Projects / Areas\n\n"
                "- [[gone]] — a page that no longer exists\n- [[old-system]] — archived page still listed\n\n"
                "## Concepts\n\n- [[alpha]] — stale summary text\n- [[alpha]] — duplicate\n\n## Tickets / Epics\n\n",
    "concepts/alpha.md": "---\nsummary: Alpha does one thing: it works. Second sentence here.\n---\n\n# Alpha\n\n"
                         "See [[missing-page]] and [[beta|the beta page]] and `[[in-code]]`.\n",
    "projects/beta.md": "---\nsummary: Beta page.\n---\n# Beta\n[[alpha]]\n",
    "archive/old-system.md": "---\nsummary: Old system.\n---\n# Old\n",
    "tickets/ACME-1.md": "---\nsummary: A ticket.\n---\n# T\n[[alpha]]\n",
}

with tempfile.TemporaryDirectory() as wiki:
    for path, text in FILES.items():
        os.makedirs(os.path.dirname(os.path.join(wiki, path)), exist_ok=True)
        open(os.path.join(wiki, path), "w").write(text)
    run = lambda *a: subprocess.run([sys.executable, os.path.join(HERE, "vault_maintain.py"), "--wiki", wiki, *a],
                                    check=True, capture_output=True)
    run("--fix")
    index, alpha = open(os.path.join(wiki, "index.md")).read(), open(os.path.join(wiki, "concepts/alpha.md")).read()
    assert "[[gone]]" not in index, "dead entry kept"
    assert "[[old-system]]" not in index, "archive entry kept"
    assert index.count("[[alpha]]") == 1, "duplicate kept"
    assert "- [[alpha]] — Alpha does one thing: it works." in index, "entry not rewritten from summary"
    assert index.index("[[beta]]") < index.index("## Concepts"), "missing page not added under its section"
    assert index.index("[[ACME-1]]") > index.index("## Tickets"), "tickets are listed by default"
    assert 'summary: "Alpha does one thing: it works. Second sentence here."' in alpha, "invalid YAML not quoted"
    assert "[[missing-page]]" not in alpha and "missing-page" in alpha, "dangling link not unlinked"
    assert "[[beta|the beta page]]" in alpha and "`[[in-code]]`" in alpha, "good links damaged"
    run("--fix", "--unlisted", "tickets,archive")
    assert "ACME-1" not in open(os.path.join(wiki, "index.md")).read(), "--unlisted ignored"
print("ok")
