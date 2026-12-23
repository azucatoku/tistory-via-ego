# Tistory via Ego

[한국어](README.md) · **English**

Write a Tistory post with your AI agent, check it in the real editor on desktop and mobile, and save it as a draft or publish it. It can also edit posts that are already live. **Publishing and editing are off at first** and run only on blogs where [you switched them on](#publishing-and-editing), and only when you ask.

![A request on the left and the desktop and mobile previews on the right. Photos, a highlighted sentence and a table follow each heading](docs/preview.png)

The agent drives [Ego Lite](https://github.com/citrolabs/ego-lite), a browser where you are already signed in to Tistory. It needs no Open API key and never asks for your password.

Because it uses the same pages a person does, it is loosely coupled to Tistory. When Tistory rearranges a page, the agent finds the buttons and labels again as a person would. A step that is hard or unclear is not forced: the agent stops and tells you what to do by hand.

## What it does and does not do

| Does | Does not |
|---|---|
| Turns notes into a post with headings, tables and quotes | Publish or edit on a blog where you have not switched it on |
| Adds alt text, captions and source links to photos and sets a separate cover | Make a post public unless you say so |
| Appends native Tistory link cards and removes duplicate URL lines | Save when card order or destinations differ |
| Compares text and photo order with both previews | Schedule posts, or delete posts and drafts |
| Reopens the saved or published post and checks that nothing is missing | Change your skin, ads or blog settings |
| Edits the wording, tables, title, category, tags and thumbnail of live posts, or replaces the whole body and its photos with a new manuscript | Change the visibility or date of live posts |
| Adds a category you ask for, first or last in its group, saved at once | Rename, reorder or delete existing categories |

## Choose where it stops

| Step | What changes on your blog | Needs |
|---|---|---|
| **Manuscript only** | Nothing | Any AI agent |
| **Enter and preview** | The autosave is replaced by the new post | Ego Lite |
| **Save a draft** | The autosave is replaced and one draft is added | Ego Lite |
| **Publish** | The autosave is replaced and a new post goes up, private unless you say public | Ego Lite, [switched on](#publishing-and-editing) |
| **Edit a live post** | The changes you agreed to go live at once | Ego Lite, [switched on](#publishing-and-editing) |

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

After you [switch them on](#publishing-and-editing):

> $tistory-via-ego If the previews are fine, publish it privately, then reopen it and compare it with the manuscript.

> $tistory-via-ego In post 42, change "every 5 days" to "every 7 days".

## Publishing and editing

You can replace a single table with updated rows or rebuild an entire table-based post from structured blocks. A full rebuild also replaces existing links and formatting.

When changing a live post's body and cover together, the tool saves and verifies the body before saving the cover separately. It checks that the new image loads on the public category page and reports partial saves without repeating them.

Both are off at first. To use them, create `.tistory-via-ego.json` in your home folder yourself and list the blog.

```json
{ "https://blog.example.invalid": { "publish": true, "edit": true } }
```

Posts are published privately unless you say public. You can also set the thumbnail, topic and comments. For a published post the agent can change wording, the whole body with its photos, title, category, tags, thumbnail, topic (public posts only) and comments. It backs up the original, shows you each change and applies it to the live post only after you agree. Visibility and the original date stay. Wording is not changed in posts that contain scripts or slides, because the HTML editor can damage them.

## If it stops

| Situation | What to do |
|---|---|
| An autosaved post exists | Restore and save it yourself if you need it. Otherwise tell the agent it may be replaced. |
| The result of a save is unknown | **Do not save again.** Check the draft list first. |
| An upload stopped partway | Start again in a new tab. |
| The preview differs from the manuscript | Find the difference before saving. |
| The category page differs from what was expected after saving | **Do not run it again.** Check the category page yourself. |

Alt text for uploaded photos cannot contain `"`, `&`, `<` or `>`, because Tistory escapes them twice. If you publish a saved draft yourself, check its featured image first.

The skill also includes read-only tools for [archiving](skills/tistory-via-ego/references/data.md), [accessibility](skills/tistory-via-ego/references/frontend.md) and [SEO, ads and Lighthouse](skills/tistory-via-ego/references/seo.md).

---

See [CONTRIBUTING.md](CONTRIBUTING.md) for development. Released under the [MIT License](LICENSE). Not affiliated with Tistory or Ego Lite.
