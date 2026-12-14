# Tistory via Ego

[한국어](README.md) · **English**

Write a Tistory post with your AI agent, check it in the real editor on desktop and mobile, and save it as a draft. **You publish it yourself.** The agent never presses the publish button.

![A request on the left and the desktop and mobile previews on the right. Photos, a highlighted sentence and a table follow each heading](docs/preview.png)

The agent drives [Ego Lite](https://github.com/citrolabs/ego-lite), a browser where you are already signed in to Tistory. It needs no Open API key and never asks for your password.

## What it does and does not do

| Does | Does not |
|---|---|
| Turns notes into a post with headings, tables and quotes | Publish or schedule a post |
| Places photos between paragraphs with alt text and captions | Edit or delete published posts |
| Compares text and photo order with both previews | Edit or delete saved drafts |
| Reopens the saved draft and checks that nothing is missing | Change your skin, ads or blog settings |

## Choose where it stops

| Step | What changes on your blog | Needs |
|---|---|---|
| **Manuscript only** | Nothing | Any AI agent |
| **Enter and preview** | The autosave is replaced by the new post | Ego Lite |
| **Save a draft** | The autosave is replaced and one draft is added | Ego Lite |

> Tistory keeps a single autosave, and typing a new post replaces it. If one exists, the agent stops and asks you first.

## Install

You need Windows or macOS, an agent that supports skills such as Codex or Claude Code, and [Ego Lite](https://github.com/citrolabs/ego-lite) signed in to Tistory. Nothing else needs installing.

In Claude Code, install the plugin.

```text
/plugin install tistory-via-ego --marketplace azucatoku/tistory-via-ego
```

For Codex and other agents, use Node.js in a terminal.

```sh
npx skills add azucatoku/tistory-via-ego
```

Or download `tistory-via-ego.zip` from the [latest release](../../releases/latest) and place the folder so that the entry point is `~/.codex/skills/tistory-via-ego/SKILL.md` for Codex or `~/.claude/skills/tistory-via-ego/SKILL.md` for Claude Code. For chats without skills, attach `tistory-via-ego-guide.md` for writing and review only. The detailed instructions are in Korean.

## Try it

Start with `$tistory-via-ego` in Codex or `/tistory-via-ego` in Claude Code.

> $tistory-via-ego Turn these notes into a beginner's guide to houseplants with headings and a watering table. Don't enter it into my blog.

> $tistory-via-ego Put this post into a new draft on my blog (address), with one photo under each heading. Check both previews and don't save.

> $tistory-via-ego If the previews are fine, save the draft, then reopen it and compare it with the manuscript.

## If it stops

| Situation | What to do |
|---|---|
| An autosaved post exists | Restore and save it yourself if you need it. Otherwise tell the agent it may be replaced. |
| The result of a save is unknown | **Do not save again.** Check the draft list first. |
| An upload stopped partway | Start again in a new tab. |
| The preview differs from the manuscript | Find the difference before saving. |

Alt text for uploaded photos cannot contain `"`, `&`, `<` or `>`, because Tistory escapes them twice. Check the featured image before you publish.

The skill also includes read-only tools for [archiving](skills/tistory-via-ego/references/data.md), [accessibility](skills/tistory-via-ego/references/frontend.md) and [SEO, ads and Lighthouse](skills/tistory-via-ego/references/seo.md).

---

See [CONTRIBUTING.md](CONTRIBUTING.md) for development. Released under the [MIT License](LICENSE). Not affiliated with Tistory or Ego Lite.
