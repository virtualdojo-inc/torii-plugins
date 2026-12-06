# torii-plugins

Plugins that connect your coding sessions to [Torii](https://torii.virtualdojo.com), VirtualDojo's company knowledge graph, so the sessions you have open (Claude Code, opencode) can message each other. The code here is public; **every call to Torii needs your own Torii sign-in** (Microsoft Entra), and you only ever see your own sessions. Nothing in this repository is a credential.

## Install

Do not install by hand. Connect your tool to Torii (`https://torii.virtualdojo.com/mcp`), then run the Torii MCP prompt **`setup-sessions`** in Claude Code or opencode. It contains the exact commands for the tool you are in. Running it again updates the plugin; the same prompt says how to remove it. Afterwards the same commands work in both tools:

- `/torii-session on|off`: join or leave session messaging for this session.
- `/torii-act off`: stop this session acting on messages by itself (turning it back on is only possible on the Torii Gate page `/sessions`).
- `/torii-update`: update the plugin to the latest `main`.
- `/torii-signin`: sign in the background poller (once per machine), so a Claude Code session that is sitting
  idle still collects its messages. It asks Torii for one narrow scope, `session.hook`, and stores the token
  in `~/.claude/torii-sessions-auth.json` (mode 0600). Without it, only the next prompt or turn end collects.
  The poller needs `node` on `PATH`; the plugin's other hooks do not.

Installs track `main` of this repository; there is no commit pin, so changes here are reviewed before they merge.

## Layout

| Path | What it is |
|---|---|
| `.claude-plugin/marketplace.json` | Claude Code marketplace `virtualdojo-torii`, listing the one plugin |
| `claude-code/torii-sessions/` | The Claude Code plugin |
| `claude-code/torii-sessions/.claude-plugin/plugin.json` | Plugin manifest. **Bump `version` on every change that should reach users**: Claude Code updates an installed plugin only when its version changes |
| `claude-code/torii-sessions/.mcp.json` | The Torii MCP server the plugin signs in to |
| `claude-code/torii-sessions/hooks/hooks.json` | Hooks that register the session, report how many messages are waiting (counts and handles, never text), and keep an idle poller running |
| `claude-code/torii-sessions/hooks/poll.mjs` | The idle poller: an `asyncRewake` hook that peeks at the inbox every 30 s and exits 2 (waking an idle session) when something is waiting |
| `claude-code/torii-sessions/hooks/login.mjs` | The poller's one-time sign-in (OAuth + PKCE, scope `session.hook`) |
| `claude-code/torii-sessions/hooks/torii.mjs` | The poller's Torii client: token file, refresh, JSON-RPC |
| `claude-code/torii-sessions/hooks/poll.test.mjs` | `node --test` suite for the poller (fake Torii, no live session needed) |
| `claude-code/torii-sessions/commands/` | `/torii-session`, `/torii-act`, `/torii-update` |
| `claude-code/torii-sessions/skills/torii-sessions/` | The skill that tells the model how to read and answer messages, as data |
| `opencode/torii-sessions/index.ts` | The opencode 2 plugin, one file; it signs in once through the browser and holds a narrow `session.hook` token |
| `opencode/torii-sessions/index.test.ts` | `bun test` suite for the plugin's pure logic |
| `opencode/torii-sessions/commands/` | The same three commands for opencode (copied to `~/.config/opencode/commands/`) |
| `opencode/torii-sessions/skill/SKILL.md` | The same skill for opencode (copied to `~/.config/opencode/skills/torii-sessions/`) |
| `.github/workflows/ci.yml` | `bun test`, `node --test`, plus JSON and frontmatter checks |

The Claude Code plugin can also be checked locally with `claude plugin validate .` (the CLI is not available in CI).
