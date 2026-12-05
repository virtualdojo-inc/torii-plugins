---
description: Update the Torii sessions plugin to the latest version
---
The user ran /torii-update. Run exactly this one shell block, show the user its output, and run nothing else; edit no settings or config file by hand. If it fails, stop and say so.

```
C="${XDG_CONFIG_HOME:-$HOME/.config}/opencode" && mkdir -p "$C/plugins" "$C/commands" "$C/skills/torii-sessions" && B=https://raw.githubusercontent.com/virtualdojo-inc/torii-plugins/main/opencode/torii-sessions && curl -fsSL "$B/index.ts" -o "$C/plugins/torii-sessions.ts" && for c in torii-session torii-act torii-update; do curl -fsSL "$B/commands/$c.md" -o "$C/commands/$c.md"; done && curl -fsSL "$B/skill/SKILL.md" -o "$C/skills/torii-sessions/SKILL.md" && echo updated
```

When it succeeds, tell the user to restart opencode for the update to take effect.
