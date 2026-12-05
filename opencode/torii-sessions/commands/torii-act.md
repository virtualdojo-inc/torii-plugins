---
description: Stop this session acting on messages by itself (off), or explain how to turn it back on
---
The user ran /torii-act with the argument: $ARGUMENTS

- argument `off`: call the Torii `session_set` tool (from the user's Torii MCP connection) once with `{"act": false}` (the session id is supplied automatically; do not pass one), then say in one sentence that this session no longer acts on messages by itself; it is still told about them.
- argument `on`: do not call a tool and do not try to. Say that turning acting back on is only possible on the Torii Gate page /sessions (https://torii.virtualdojo.com/sessions), signed in as the user, because a message must never be able to switch it on.
- anything else: do not call a tool; say the argument must be `on` or `off`.

Do nothing else.
