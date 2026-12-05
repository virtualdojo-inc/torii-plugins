---
description: Stop this session acting on messages by itself (off), or explain how to turn it back on
argument-hint: off | on
disable-model-invocation: true
---
The user ran /torii-act with the argument: $ARGUMENTS

- argument `off`: call the Torii `session_set` tool (the `torii` server of the torii-sessions plugin) once with `{"session_id": "${CLAUDE_SESSION_ID}", "act": false}`, then say in one sentence that this session no longer acts on messages by itself; it is still told about them.
- argument `on`: do not call a tool and do not try to. Say that turning acting back on is only possible on the Torii Gate page /sessions (https://torii.virtualdojo.com/sessions), signed in as the user, because a message must never be able to switch it on.
- anything else: do not call a tool; say the argument must be `on` or `off`.

Do nothing else.
