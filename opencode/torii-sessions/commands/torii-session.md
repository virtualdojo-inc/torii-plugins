---
description: Turn session Cross-Talk on or off for this session (on, off)
---
The user ran /torii-session with the argument: $ARGUMENTS

Call the Torii `session_set` tool (from the user's Torii MCP connection) once. The session id is supplied automatically; do not pass one.

- argument `off`: `{"opted_out": true}`. This session stops receiving session messages.
- argument `on`: `{"opted_out": false}`.
- anything else: do not call a tool; say the argument must be `on` or `off`.

Then tell the user the result in one sentence. Do not do anything else.
