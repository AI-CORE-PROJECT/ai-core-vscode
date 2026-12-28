# Project overview

AI-CORE for VS Code is a sidebar extension that gives Codex, Claude Code and GitHub Copilot CLI a shared chat interface. Each provider runs through its own local CLI and uses its own authentication, model availability and tool permissions.

## Current functionality

Choose a provider in **Ajustes** and manage the account in **Perfil**. The chat supports incremental responses, cancellation, retries, branching, optional local history, attachments, selected editor text and Markdown export. See the [chat guide](features/chat.md) for provider differences.

The extension loads from [package.json](../package.json). The [extension host](../src/extension.js) connects the [Webview](../media/chat.js) to provider processes. The [provider tests](../test/provider-chat.test.js) exercise those processes through synthetic protocol messages.

## Planned functionality

The product scope in the [README](../README.md) includes discovery of AI-CORE agents and skills, a slash-command menu and the `/create-agent` milestone. These are roadmap items. The current implementation also leaves account quota, binary PDF and Word attachments, and shared endpoint, temperature and output-limit controls pending.
