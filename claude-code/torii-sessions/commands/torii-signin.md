---
description: Sign in the Torii sessions idle poller (one time per machine), so an idle session can collect messages
disable-model-invocation: true
allowed-tools: Bash(node *), Bash(find *)
---
The user ran /torii-signin. The plugin's background poller needs its own narrow Torii credential (scope
`session.hook`: it can register this session and read counts of waiting messages, never text). Without it,
a session that is idle collects nothing until someone types.

1. Run this one command and show the user its full output:

```
node "$(find "$HOME/.claude/plugins" -path '*torii-sessions/hooks/login.mjs' -print 2>/dev/null | head -1)"
```

2. The browser opens a Torii sign-in page; ask the user to approve it if it does not finish on its own. When
   the command prints "Signed in", tell the user that idle sessions will now collect messages, and that a new
   session is not needed — the poller starts on the next turn's Stop hook.
3. If the command prints that it could not find the script, or the sign-in fails, show the error and stop. Do
   not look for the token file, do not edit any settings, and do not try another way to authenticate.

If the argument is `status`, run the same command with `--status` appended and report the one line it prints.

Do nothing else.