# pi-extensions

Personal extensions for the [pi](https://pi.dev) coding agent.

| Extension                                 | What it does                                                                                       |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [prompt-stash](#prompt-stash)             | Stash the prompt draft with <kbd>Ctrl</kbd>+<kbd>S</kbd> and restore it later, like Claude Code    |
| [save-default-model](#save-default-model) | `/model-default` opens the `/model` picker and saves the choice as the default for new sessions    |
| [hide-bedrock](#hide-bedrock)             | Hides the Amazon Bedrock provider that an ambient `AWS_PROFILE` turns on, and a few retired models |
| [cmux-meta](#cmux-meta)                   | Read existing cmux panels, compare their status, and draft replies from a META workspace           |
| [session-search](#session-search)         | Find excerpts from prior Pi sessions without resuming them                                         |
| [pi-hint](#pi-hint)                       | Press <kbd>Tab</kbd> in an empty editor to get a suggested next prompt                             |

## Install

```bash
pi install git:github.com/PhilBug/pi-extensions
```

Run `/reload` in pi afterwards. To select individual resources, use [Pi package filters](https://pi.dev/docs/latest/packages#select-package-resources).

Update with `pi update git:github.com/PhilBug/pi-extensions`.

---

## prompt-stash

Set a half-written prompt aside, ask something else, then bring the draft back.

| Editor state           | <kbd>Ctrl</kbd>+<kbd>S</kbd> does                                   |
| ---------------------- | ------------------------------------------------------------------- |
| Has text               | Stashes the text, clears the editor, and shows `› stashed` above it |
| Empty, draft stashed   | Restores the draft                                                  |
| Empty, nothing stashed | Nothing                                                             |

> [!NOTE]
> - One slot per session, so drafts never leak between sessions, terminals, or projects.
> - Slots are persisted under `~/.pi/agent/prompt-stash/` (or `$PI_CODING_AGENT_DIR`), so the draft survives `/reload`, and comes back after a restart when you resume the same session. `/new`, `/resume` of another session, and `/fork` switch slots; unused slots are pruned after 30 days.
> - <kbd>Ctrl</kbd>+<kbd>S</kbd> replaces pi's built-in `app.thinking.save` in the main editor. pi warns about this on load.

---

## save-default-model

`/model` changes the model for the current session only. `/model-default` opens the same fuzzy picker, switches to the selected model, and saves it with the current thinking level to global `settings.json`, so new sessions start with them. `/model-default <search>` prefills the search.

This does the same as <kbd>Ctrl</kbd>+<kbd>S</kbd> in the `/model` and `/thinking` pickers, without needing that shortcut.

---

## hide-bedrock

pi turns on its built-in Amazon Bedrock provider whenever `AWS_PROFILE` is set, which fills `/model` with Bedrock models. This extension registers Bedrock with an empty model list, so they disappear.

It also:

- hides the retired `claude-fable-5-1` model from the `anthropic` and `github-copilot` providers (edit `HIDDEN_MODEL_IDS` to change the list);
- rebuilds the Ctrl+P model cycle from `enabledModels` on `/reload`, which pi does not do on its own.

## cmux-meta

Run `/skill:cmux-meta status` from a META workspace and confirm the panels to track. The skill requires cmux and Bun 1.4.5 or later. It reads panels without sending input and stores the approved targets and status summaries locally. `changes` shows meaningful differences; `reply` drafts text for you to copy.

Installation does not start a timer. To enable one, follow the [schedule reference](skills/cmux-meta/references/schedule.md). It requires a `pi-subagents` build with `schedule_precheck` and a restricted observer that cannot fall back to a more privileged agent.

## session-search

Run `/find-sessions --role=user --since=2026-11-25 --max=5 search terms` to find excerpts from older Pi sessions, newest first. Results appear in the TUI and are saved as a custom entry, not sent to the model. The current session is excluded from search, but its exports can include the saved excerpts; review them before sharing.

For agent-assisted history search, start Pi with `PI_SESSION_SEARCH_ENABLE_TOOLS=1` to register `search_sessions` and `read_session`. These tools use Pi's model-visible projection of the last persisted branch: replaced or omitted text, abandoned branches, and messages compacted out of context are not returned. Use this only in trusted sessions: retrieved excerpts still enter the model's context. Model queries are literal text; only the manual command accepts `/pattern/flags`. A complex regular expression can stall the manual search. The extension makes no network calls and creates no separate index.

It supports Pi's default session store and custom flat session directories. `PI_SESSION_SEARCH_ROOT` selects an explicit root. Files over 5 MiB are skipped by default; raise `PI_SESSION_SEARCH_MAX_BYTES` for a known larger session and narrow the search to that work. Search covers user and assistant text. The manual command searches raw history, including abandoned branches and original text retained after context edits. Model tools include assistant tool calls only on explicit request.

Vendored from [Adobe's pi-session-search at `5a36613`](https://github.com/adobe/pi-session-search/tree/5a36613b70098544126a79c1bdc3c02f6829d9c1), under [Apache-2.0](extensions/session-search/LICENSE) with its [copyright notice](extensions/session-search/COPYRIGHT). The original extensions in this repository remain under [MIT](LICENSE).

## pi-hint

After a reply, press <kbd>Tab</kbd> in the empty editor. A small model suggests your next prompt below the editor. Press <kbd>Tab</kbd> again to insert it, then edit it or send it with <kbd>Enter</kbd>. <kbd>Esc</kbd> or typing dismisses it.

To change the model or thinking level, create `~/.pi/agent/pi-hint.json` (or `$PI_CODING_AGENT_DIR/pi-hint.json`) and run `/reload`. Both keys are optional; these are the defaults:

```json
{
	"model": "github-copilot/claude-sonnet-5.6",
	"thinking": "low"
}
```

`model` is a `provider/model` from `pi --list-models`. `thinking` is `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`.

| Environment variable | What it does                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `PI_HINT_MODEL`      | Overrides `model`                                                                          |
| `PI_HINT_THINKING`   | Overrides `thinking`                                                                       |
| `PI_HINT_AUTO_MS`    | Also asks without <kbd>Tab</kbd>, this many milliseconds after each reply (off by default) |

`/hint` shows the current settings and the config path. `/hint off` and `/hint on` toggle the extension for the session.

> [!NOTE]
> - Each hint is a separate model request. It sends the end of your last prompt and of the reply, plus the start of up to five earlier prompts, to the provider of the hint model. Tool results, images and thinking are left out, but the text itself can quote them.
> - <kbd>Tab</kbd> in an empty editor no longer opens Pi's file completion once the session has a finished reply. It still works after you type something.

## Development

```bash
bun install
bun run check                    # Biome lint + format check, same as CI
bun run fix                      # apply fixes and formatting
bun run typecheck:session-search # check against the pinned Pi SDK
bun test                         # run all tests
```
