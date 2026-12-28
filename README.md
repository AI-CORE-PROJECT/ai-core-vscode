# AI-CORE for VS Code

AI-CORE is a sidebar chat for Codex, Claude Code and GitHub Copilot CLI. Send a prompt with workspace context, follow the agent's response and commands, and review modified files in the VS Code diff editor.

## Quick start

1. Use desktop VS Code 1.100 or later in a trusted workspace. [Install a VSIX](docs/DEVELOPMENT.md#install-a-vsix), or open this repository and press **F5** to launch the Extension Development Host.
2. Select **AI-CORE** in the Activity Bar. Open **Ajustes ? Cuenta** and choose a provider to view its account, quota and session actions.
3. Sign in if needed and select **Guardar cambios** to use that provider in chat. Select **Nueva conversaci?n** to start.

| Provider | Runtime and account | Models and permissions |
| --- | --- | --- |
| Codex | Codex App Server. AI-CORE can discover the executable bundled with the Codex extension. | Models and reasoning effort reported by App Server. Manual approval, automatic review or full access. |
| Claude Code | Claude Code CLI. Account status comes from `claude auth status`. | Sonnet, Opus and Haiku aliases, supported effort levels and native permission modes. |
| GitHub Copilot CLI | ACP-capable Copilot CLI. Manage the account in its terminal. Authentication is checked when opening an ACP session. | Models advertised by ACP. The saved approval mode applies to the next turn after the connection restarts. |

If executable discovery fails, set the absolute CLI path with `aiCore.codexExecutable`, `aiCore.claudeExecutable` or `aiCore.copilotExecutable` in VS Code user settings.

## Use the chat

- **Compose and attach context.** Press **Enter** to send or **Shift+Enter** for a new line. Use **+** to attach text files, a selection or the contents of an open editor, including unsaved edits. Paste or drop images when the model supports them. Copilot also needs image support from the ACP session.
- **Read the response and inspect activity.** Replies stream with Markdown formatting, including tables, code blocks and workspace links. Common formulas have a readable fallback with their LaTeX source in a tooltip. Expand turn activity to inspect commands, captured output, exit codes and durations when available.
- **Queue a follow-up.** While the agent is working, add a message to the current thread's queue. Reorder it, edit it in place, or use **Enviar ahora** to request a stop and send it once the active turn closes. **Deshacer** is available briefly after removing a queued message.
- **Review file changes.** The composer shows up to three modified files. **Ver diff** or **Ver todos** opens the native diff editor when Git data or comparable snapshots are available. The Git view compares `HEAD` with the working tree for the listed paths, so it can include edits made outside the turn.
- **Find conversations.** Search the current provider's history, clear the search with **Esc**, or use **Mostrar archivadas**. An active conversation can be stopped from its history card. Open a conversation's menu for options such as duplication and export to Markdown or JSON.

## Settings and local data

- **Cuenta** shows the account, plan and available quota, with shortcuts to the provider?s account settings, subscription and usage billing. The header badge shows reported credits or remaining quota. Hover or focus it to see the provider?s quota breakdown and reset times.
- **Preferencias** contains approval defaults for each provider, local history and turn notifications. The composer exposes permission choices when supported.
- **Guardar historial local** is enabled for workspaces without a saved preference. It retains conversation text and metadata across VS Code sessions. Codex also lists recent native conversations and can resume those sessions. Attachment contents, captured tool output and provider-side retention follow separate rules. See the [storage reference](docs/DATA_CONTRACTS.md#storage).

## Develop and verify

Run these commands from the repository root with Node.js available.

```sh
npm run check
npm test
```

The automated tests use simulated provider sessions. For installation, live checks and packaging, see the [development guide](docs/DEVELOPMENT.md). For setup, shortcuts and provider-specific behavior, see the [chat guide](docs/features/chat.md). The [documentation index](docs/INDEX.md) lists the maintainer references.
