# Tistory via Ego

[한국어](README.md) · **English** · [MIT](LICENSE)

**Draft with AI. Review in Tistory. Publish it yourself.**

Tistory via Ego is a lightweight Agent Skill that works with the Tistory editor through your signed-in [Ego Lite](https://github.com/citrolabs/ego-lite) browser. It needs no Tistory Open API key or dedicated MCP server. You can also compose HTML and inspect saved files entirely offline.

## Install

1. Download **`tistory-via-ego.zip`** from the repository's **Releases** tab. If you cloned the repository, use the [skills/tistory-via-ego](skills/tistory-via-ego/SKILL.md) directory.
2. Copy the extracted `tistory-via-ego` folder into your agent's skills directory. In Codex the entry point should be `~/.codex/skills/tistory-via-ego/SKILL.md`, with no extra folder level.
3. Start a new conversation and invoke `$tistory-via-ego`. For browser actions, install `ego-browser` and its skill, then sign in to Tistory in Ego. Keep your credentials out of chat.

For chat apps that accept documents, attach **`tistory-via-ego-guide.md`** for writing and review. The guide contains instructions only. The skill's detailed references and the standalone guide are in Korean. Browser control requires a compatible local runtime.

## Try it

Start with a local draft.

> $tistory-via-ego Turn my notes into a beginner's guide to caring for houseplants. Include two headings and a watering schedule. Show the title and HTML separately. Keep everything local.

When you're ready to use the editor, specify the blog and the step where you want the agent to stop.

> $tistory-via-ego Enter this draft as a new post on the blog I specified. Add alt text to each photo. Check desktop and mobile previews, save a draft if both pass, then reopen it and compare it with the original.

## Capabilities

| Task | What the skill does |
|---|---|
| [Writing and HTML](skills/tistory-via-ego/references/compose.md) | Uses writing samples you select and builds headings, tables of contents, quotes, tables and code blocks. Node.js 24 is recommended for local helpers. |
| [Editor workflow](skills/tistory-via-ego/references/write.md) | Uses [Ego](skills/tistory-via-ego/references/ego.md) to enter a title, category, tags and body, then checks both previews and the reopened draft. |
| [Images and files](skills/tistory-via-ego/references/media.md) | Handles alt text and captions separately. Stops if photo order or descriptions change in preview. |
| [Archives](skills/tistory-via-ego/references/data.md) | Stores public and editor HTML separately with resumable JSONL collection and SQLite search. Requires Python 3.11+ and SQLite FTS5 with trigram support. |
| [Accessibility](skills/tistory-via-ego/references/frontend.md) | Checks headings, anchors and alt text. Ego can measure text contrast and horizontal overflow at 320, 375, 768 and 1280 CSS pixels. |
| [SEO, AdSense and Lighthouse](skills/tistory-via-ego/references/seo.md) | Reviews skin templates, served HTML, ad markup and Lighthouse JSON. A separate mobile `/m/` path is supported. |

## Boundaries and privacy

- The editor can autosave as soon as typing starts. Specify whether you want a local review, editor preview or explicit draft save.
- The skill does not publish, schedule, delete, overwrite existing posts or drafts, or change skins or ad settings. It does not retry an uncertain save.
- Changes to Tistory's editor or a custom skin can prevent verification. Confirm the featured image separately after reopening. Public markup cannot establish AdSense approval.
- Keep manuscripts, media, credentials, databases, skin files and audit reports outside the repository. Tests use synthetic data and a simulated editor.

## Develop and verify

Run from the repository root. Only the tests need jsdom.

```sh
npm install --no-save --package-lock=false --ignore-scripts jsdom@27.3.0
node --test tests/draft.test.cjs
python -B -m unittest discover -s tests -p "test_*.py"
python -B tools/check_release.py
```

When adding release files, update both `.gitignore` and `tools/check_release.py`. Stage the changes, run the checker and inspect `git diff --cached` before committing.

```sh
python -B tools/check_release.py --skill-zip ../tistory-via-ego.zip --guide ../tistory-via-ego-guide.md
```

Released under the [MIT License](LICENSE). This is an independent project unaffiliated with Tistory or Ego Lite.
