import json
import os
import re
import subprocess
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).parent
SECTIONS = {
    "Getting started": "Начало работы",
    "Guides": "Руководства",
    "Integrations": "Интеграции",
    "API": "API",
    "Architecture": "Архитектура",
    "Project": "Проект",
}


def on_config(config):
    russian = [
        {SECTIONS[section]: ["ru/" + path for path in paths]}
        for group in config.nav
        for section, paths in group.items()
    ]
    config.nav = [
        {"English": ["index.md", *config.nav]},
        {"Русский": ["ru/index.md", *russian]},
    ]
    config.extra.update(
        base=urlsplit(config.site_url).path,
        version=json.loads((ROOT / "../../packages/core/package.json").read_text())[
            "version"
        ],
        github="https://github.com/"
        + os.environ.get("GITHUB_REPOSITORY", "yaroslavlky/threadlyjs"),
    )


FENCE = re.compile(r'^```(\w+)(?: title="([^"]+)")?\n(.*?)^```$', re.M | re.S)


def on_files(files, config, **kwargs):
    # Highlight all examples in one Shiki process, including the live worker source.
    demo = (ROOT / "src/components/brightness.ts").read_text()
    snippets = {("ts", demo)}
    for page in files.documentation_pages():
        for language, _, code in FENCE.findall(page.content_string):
            if language != "mermaid":
                snippets.add((language, code))

    snippets = sorted(snippets)
    html = subprocess.check_output(
        ["node", "highlight.mjs"], input=json.dumps(snippets), text=True, cwd=ROOT
    )
    config.extra["snippets"] = dict(zip(snippets, json.loads(html), strict=True))
    config.extra["demo"] = snippet(
        "brightness.ts", config.extra["snippets"][("ts", demo)]
    )


def snippet(title, html):
    return (
        f'<div class="snippet"><div class="filename">{escape(title)}</div>{html}</div>'
    )


def on_page_markdown(markdown, config, **kwargs):
    def code_block(match):
        language, title, source = match.groups()
        if language == "mermaid":
            return f'<pre data-mermaid="" data-pagefind-ignore>{escape(source)}</pre>'
        return snippet(title or language, config.extra["snippets"][(language, source)])

    return FENCE.sub(code_block, markdown)


def on_post_build(config):
    subprocess.run(
        ["node", "build.mjs", "assets", config.site_dir], cwd=ROOT, check=True
    )
