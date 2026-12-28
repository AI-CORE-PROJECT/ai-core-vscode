# AI-CORE for VS Code

Use Codex, Claude Code and GitHub Copilot CLI from one sidebar in VS Code. Give your agent workspace context, follow its work as it happens, and review file changes in the editor.

[Quickstart](#quickstart) · [Supported providers](#supported-providers) · [Features](#features) · [Documentation](#documentation)

## Quickstart

1. Open a trusted workspace in desktop VS Code 1.100 or later.
2. Install a VSIX through **Extensions: Install from VSIX**. To run from source, open this repository and press **F5**. [Installation and development guide](docs/DEVELOPMENT.md).
3. Open **AI-CORE CHAT** from the Activity Bar. In **Ajustes → Cuenta**, choose a provider, sign in if needed, and select **Guardar cambios**.
4. Select **Nueva conversación**. Send with **Enter**, add a line with **Shift+Enter**, or use **+** to attach workspace context.

Try a small task such as asking the agent to read an attached file, explain a change, and run the relevant check. Expand the turn activity to review what the agent did. If it edits files, use **Ver cambios** to inspect the diff.

## Supported providers

| Provider | Connection | Available controls |
| --- | --- | --- |
| Codex | Codex App Server, including the executable bundled with the Codex extension when found | Models and effort levels reported by App Server, structured questions, manual approval, automatic review and full access |
| Claude Code | Claude Code CLI, with account status reported by `claude auth status` | Models and effort levels from the CLI initialization response, with Sonnet, Opus and Haiku as a fallback, structured questions and native permission modes |
| GitHub Copilot CLI | ACP-capable Copilot CLI, with account management in its terminal | Account status when available, ACP model selection, session image support, active model effort options and permission requests |

Open **Ajustes → Cuenta → Funciones del chat** for the selected provider. Copilot reads the active session’s reasoning options after a model switch. When the CLI cannot identify the account, use the terminal to check it. Codex supports synchronous and asynchronous questions. Claude Code uses AskUserQuestion. Copilot ACP receives a local stdio MCP tool named ask_user for clarifications. It uses a session-specific channel and never grants execution permissions. CLI policies may restrict MCP tools. All three providers can also end a reply with a question and a list of 2–8 choices. In that case the card sends your answer as a new message. Claude context uses the last main request including cached input and requires the matching model’s window size. Missing measurements stay unknown.

If automatic discovery fails, set the absolute executable path in VS Code user settings using `aiCore.codexExecutable`, `aiCore.claudeExecutable` or `aiCore.copilotExecutable`.

## Features

### Compose and follow a turn

- Chat links, attached files and change lists follow the file icon theme selected in the current VS Code profile. Changing the theme refreshes existing icons automatically. No specific icon pack is required. AI-CORE uses a generic file symbol if the theme is disabled or its icon cannot be loaded.
- Right-click a file in the Explorer or editor to add it to the prompt. Attach text files, an editor selection or an open tab, including unsaved edits. Paste, drop or pick images when the provider and model support them.
- Read streamed replies with Markdown, tables, code blocks, file links, image previews and a readable fallback for common formulas. Copy messages, edit in a branch or regenerate from an earlier prompt.
- Expand turn activity to see commands, captured output, exit codes and durations when reported. Stop a running turn or prepare a retry after an interruption.
- Answer structured questions and review permission requests above the composer. The chat preserves your draft while you respond.

### Queue and recover work

- Queue follow-ups while the agent works. The **⋯** menu lets you edit, reorder, send next or cancel a message. You can also drag to reorder and briefly undo a cancellation. **Enviar ahora** requests a stop and sends once the active turn closes.
- Use **⋯ → Buscar en este chat** to find text in a conversation. Press Enter or Shift+Enter to navigate and Esc to close. **Reintentar turno** resubmits an eligible failed request without replacing your draft.
- Search, pin, rename, archive, duplicate or export eligible conversations as Markdown or JSON. Codex also lists recent native conversations for the workspace.
- With **Guardar historial local** enabled, reopening the workspace restores drafts, pending attachments, queued messages and locally saved partial replies. Recovered queues start paused. Native continuation depends on the provider and session.

### Review file changes

- See a compact preview of the files changed during the turn. Open an individual file diff or the combined view in the native VS Code editor.
- Use **Revertir** or **Rehacer** on eligible files or sets with a verified checkpoint. Review and save the resulting editor changes. With local history enabled, saved conversations retain bounded checkpoints for up to seven days.
- When a checkpoint is unavailable, the Git diff can compare `HEAD` with the working tree for the listed paths. That comparison can include earlier edits.

### Manage agent, context and usage

- AI-CORE follows the VS Code display language by default. Choose **Español**, **English** or **简体中文** under **Ajustes → Preferencias → General → Idioma de la interfaz**. Save changes to apply the language across providers.

- In a conversation’s **⋯** menu, use **Continuar con otro agente** to prepare an editable summary for another provider or **Abrir en un worktree** to continue from Git HEAD in a separate VS Code window. Both actions wait for you to send the draft.

- Switch providers in **Ajustes → Cuenta**. The model menu shows the selected agent and the effort levels available for the model. Filled dots indicate the selected effort. VS Code remembers the last model and effort you select for each provider across workspaces, even with local history disabled. Unavailable options fall back to the provider default. Copilot verifies pending effort settings when activating the model, before sending your message.
- The context ring beside the model fills when the provider reports a measurement. Open it for **Compactar contexto** or **Nuevo chat con resumen**. The ring stays visible between measurements.
- Check the provider's account, plan and reported quota. Hover or focus the header badge for a breakdown. A notice above the composer distinguishes quota exhaustion, temporary limits, a full context window and truncated output. When the provider supplies a reset time, the notice shows it in local time.
- Set default approvals and turn notifications in **Preferencias**. Disabling local history clears AI-CORE's stored history and recovery data. Provider-side retention is managed separately. [Storage reference](docs/DATA_CONTRACTS.md#storage).

## Documentation

- [Chat guide](docs/features/chat.md) for accounts, shortcuts, queues, permissions and provider differences.
- [Development and local installation](docs/DEVELOPMENT.md) for building a VSIX, running the extension and verifying changes.
- [Architecture](docs/ARCHITECTURE.md) and [documentation index](docs/INDEX.md) for contributor references.
- [Changelog](docs/CHANGES.md) for recent changes.

Run `npm run check` and `npm test` from the repository root. Use `npm run test:vscode` to test the webview and editor in an isolated VS Code instance, or `npm run test:providers` for CLI checks without sending a prompt.

## License

Released under the [MIT License](LICENSE), matching the [AI-CORE project](https://github.com/AI-CORE-PROJECT/AI-CORE#license).
