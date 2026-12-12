# Changelog

- 2026-12-11: Claude Code plugin `addon/claude-code` (helix-guard). It blocks agent edits that drift from the declared `.cwl` (routes, auth/CSRF/rate, value shapes, AI tools) and MCP calls outside the declared allowlist. Code drift now covers AI tools, and the attack corpus adds drop-auth and new-AI-tool cases. `npm run addon-smoke`.
