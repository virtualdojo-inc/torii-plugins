---
description: Update the Torii sessions plugin to the latest version
disable-model-invocation: true
allowed-tools: Bash(claude plugin marketplace update virtualdojo-torii), Bash(claude plugin update torii-sessions@virtualdojo-torii)
---
The user ran /torii-update. Run exactly these two commands, one after the other, and show the user each output:

1. `claude plugin marketplace update virtualdojo-torii`
2. `claude plugin update torii-sessions@virtualdojo-torii`

If a command fails, stop and say so. Run nothing else and edit no file. When both succeed, tell the user to restart Claude Code for the update to take effect.
