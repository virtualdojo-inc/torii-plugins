---
description: Turn session Cross-Talk on or off for this session (on, off)
argument-hint: on | off
disable-model-invocation: true
---
The user ran /torii-session with the argument: $ARGUMENTS

Call the Torii `session_set` tool (the `torii` server of the torii-sessions plugin) once:

- argument `off`: `{"session_id": "${CLAUDE_SESSION_ID}", "opted_out": true}`. This session stops receiving session messages.
- argument `on`: `{"session_id": "${CLAUDE_SESSION_ID}", "opted_out": false}`.
- anything else: do not call a tool; say the argument must be `on` or `off`.

Then tell the user the result in one sentence. Do not do anything else.
