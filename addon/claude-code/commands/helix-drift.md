---
description: Check this project's code against its declared .cwl (Helix HX-CODE-DRIFT)
allowed-tools: Bash(node:*)
---
Run `node "${CLAUDE_PLUGIN_ROOT}/hooks/helix-guard.mjs" check` from the project directory and report the result as is. Exit 0 with no output means the project has no helix-guard.json. Exit 2 means drift or a failed check; quote the Helix line and do not try to work around it.
