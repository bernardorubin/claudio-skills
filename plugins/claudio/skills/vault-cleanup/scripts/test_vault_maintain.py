"""Self-check for vault_maintain.py: python3 test_vault_maintain.py"""
import os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ALPHA = ("---\nsummary: Alpha does one thing: it works. Second sentence here.\ntags:\tx: y\n---\n\n# Alpha\n\n"
         "Dangling [[missing-page]] and [[gone\\|escaped]]. Kept: [[beta|the beta page]], [[index]], [[log]], "
         "[[deep]], [[projects/beta]], [[Beta]], [[beta\\|in a table]], `[[in-code]]`.\n\n~~~\n[[in-tilde-fence]]\n~~~\n")
FILES = {
    "index.md": "---\nsummary: Table of contents.\n---\n\n# Index\n\n## Projects / Areas\n\n"
                "- [[gone]] — a page that no longer exists\n- [[old-system]] — archived page still listed\n"
                "- [[nosum]] — hand-written text to keep\n- [[a/b/deep]] — nested page\n\n"
                "## Concepts\n\n- [[alpha]] — stale summary text\n- [[Alpha]] — duplicate in another case\n\n"
                "## Tickets / Epics\n\n",
    "log.md": "# Log\n",
    "concepts/alpha.md": ALPHA,
    "projects/beta.md": "---\nsummary: Beta page.\n---\n# Beta\n[[alpha]]\n",
    "projects/nosum.md": "# No frontmatter at all\n[[alpha]]\n",
    "a/b/deep.md": "---\nsummary: Deep page.\n---\n# Deep\n",
    "archive/old-system.md": "---\nsummary: Old system.\n---\n# Old\n",
    "tickets/ACME-1.md": "---\nsummary: A ticket.\n---\n# T\n[[alpha]]\n",
    "people/twin.md": "---\nsummary: First twin.\n---\n# Twin\n",
    "sources/twin.md": "---\nsummary: Second twin: needs quoting.\n---\n# Twin\n[[missing-page]]\n",
}

with tempfile.TemporaryDirectory() as wiki:
    for path, text in FILES.items():
        os.makedirs(os.path.dirname(os.path.join(wiki, path)), exist_ok=True)
        open(os.path.join(wiki, path), "w").write(text)
    read = lambda p: open(os.path.join(wiki, p)).read()
    run = lambda *a: subprocess.run([sys.executable, os.path.join(HERE, "vault_maintain.py"), "--wiki", wiki, *a],
                                    check=True, capture_output=True, text=True).stdout

    dry = run()
    assert read("index.md") == FILES["index.md"] and read("concepts/alpha.md") == ALPHA, "report mode wrote files"
    for label in ("index entries dropped (page missing): 1", "index entries dropped (unlisted folder): 1",
                  "index entries rewritten from summary: 2", "duplicate index entry: 1", "filename collisions: 1"):
        assert label in dry, f"report lacks {label!r}:\n{dry}"

    run("--fix")
    index, alpha = read("index.md"), read("concepts/alpha.md")
    assert "[[gone]]" not in index, "dead entry kept"
    assert "[[old-system]]" not in index, "archive entry kept"
    assert index.lower().count("[[alpha]]") == 1, "duplicate kept"
    assert "- [[alpha]] — Alpha does one thing: it works." in index, "entry not rewritten from summary"
    assert "- [[nosum]] — hand-written text to keep" in index, "entry of a page with no summary was blanked"
    assert "- [[a/b/deep]] — Deep page." in index, "nested page's entry dropped"
    assert index.index("[[beta]]") < index.index("## Concepts"), "missing page not added under its section"
    assert index.index("[[ACME-1]]") > index.index("## Tickets"), "tickets are listed by default"
    assert 'summary: "Alpha does one thing: it works. Second sentence here."' in alpha, "invalid YAML not quoted"
    assert 'tags: "x: y"' in alpha, "tab-separated key not quoted"
    assert "Dangling missing-page and escaped." in alpha, "dangling links not unlinked: " + alpha
    for kept in ("[[beta|the beta page]]", "[[index]]", "[[log]]", "[[deep]]", "[[projects/beta]]", "[[Beta]]",
                 "[[beta\\|in a table]]", "`[[in-code]]`", "[[in-tilde-fence]]"):
        assert kept in alpha, f"valid link damaged: {kept}"
    twin = read("sources/twin.md")
    assert 'summary: "Second twin: needs quoting."' in twin and "[[missing-page]]" not in twin, "collision twin skipped"

    run("--fix", "--unlisted", "tickets,archive")
    assert "ACME-1" not in read("index.md"), "--unlisted ignored"
    again = read("index.md")
    run("--fix", "--unlisted", "tickets,archive")
    assert read("index.md") == again, "second run changed the index"
print("ok")
