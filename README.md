# AI-CORE for VS Code

AI-CORE brings Codex, Claude Code and GitHub Copilot CLI into one sidebar in desktop VS Code. Start a conversation with your provider, attach context from open editors, and review the tools and file changes reported during a turn.

## Get started

1. Use desktop VS Code 1.100 or later in a trusted workspace. Install the extension from a [local VSIX](docs/DEVELOPMENT.md#install-a-vsix), or open this repository and press **F5** with **Run AI-CORE Extension**.
2. Select **AI-CORE** in the Activity Bar. Open **Ajustes**, choose a provider and select **Guardar cambios**.
3. Sign in through the provider CLI from **Ajustes** and refresh the account if needed. From the provider's history, select **Nueva conversación**.

| Provider | Runtime and sign-in | Chat controls |
| --- | --- | --- |
| Codex | Uses Codex App Server. AI-CORE can discover the executable bundled with the Codex extension. | Models and reasoning effort reported by App Server. Manual approval, automatic review or full access. |
| Claude Code | Requires the Claude Code CLI. Account status comes from `claude auth status`. | Sonnet, Opus and Haiku, with supported effort levels and native permission modes. |
| GitHub Copilot CLI | Requires an ACP-capable CLI. Use **Ver o cambiar cuenta en Copilot CLI** to manage the account in its terminal. Sign-in is checked when opening an ACP session. | Models advertised by the session and permission defaults from Copilot CLI. |

If AI-CORE cannot find a CLI, set its absolute path in VS Code user settings using `aiCore.codexExecutable`, `aiCore.claudeExecutable` or `aiCore.copilotExecutable`.

## Work in a conversation

- Choose the model and reasoning effort from the composer menu when supported. Codex and Claude Code also accept instructions when starting a conversation.
- Open **+** to attach text files, a selection from the editor or the contents of an open tab, including unsaved edits. Paste or drop images when the model supports them. Copilot also requires image support from the ACP session. See the [attachment limits](docs/BUSINESS_RULES.md#messages-attachments-and-retention).
- Press **Enter** to send or **Shift+Enter** for a new line. Responses stream into the transcript. While a turn is active, use **Encolar** to send a follow-up after it closes or **Redirigir** to request cancellation and prioritize the new instruction. You can stop generation and keep the partial response, prepare a retry as a draft, or edit and regenerate in a branch.
- Read Markdown, tables and highlighted code, and copy or save code blocks. Hover over a link or focus it with the keyboard to see its destination. Local file links open in VS Code.
- Expand **Actividad del turno** to inspect tool calls, exit codes and durations. Failed steps appear first and can be isolated with **Solo fallos**. **Cambios en archivos** lists edited paths and shows diffs or before-and-after contents when the provider supplies them. Token and cost details appear when reported.

## Manage conversations

The sidebar opens on the selected provider's history. Search titles and message text, pin frequently used conversations, or use **Mostrar archivadas** to find archived threads. A conversation's menu offers renaming, duplication, deletion and export to Markdown or JSON.

Use the back button or **Alt+Left** to return to history. An active turn continues in its original thread, and you can reopen or stop it from the list. The sidebar runs one turn at a time and keeps drafts and scroll positions during the session. Drafts for new threads appear under **Borradores sin enviar**.

AI-CORE saves conversation text and metadata across VS Code sessions by default and respects existing **Guardar historial local** preferences. Codex also lists recent native conversations saved for the open workspace. Select one to read it and send a follow-up to continue the same session. The saved history omits attachment contents and tool previews. Continuing a restored conversation starts a new provider session with a bounded text transcript. Provider session data follows the provider's own retention settings. See [storage and messaging](docs/DATA_CONTRACTS.md#storage).

## Account quota and notifications

**Ajustes** shows the active account and plan when available. Open **Uso de cuota** to see available allowance and reset times for each reported period. Codex and Copilot query their provider for quota. Claude Code uses the latest quota reported during a conversation and offers **Consultar /usage en Claude Code** for a current reading. The settings icon shows a warning when a current quota period reaches 90% usage.

Under **Notificaciones al finalizar un turno**, choose **Activadas**, **Solo en segundo plano** or **Desactivadas**, then select **Guardar cambios**. Background notifications require a turn of at least 15 seconds that ends while the VS Code window is unfocused. The same preference is available as `aiCore.turnNotifications` in VS Code Settings.

## Development

The extension uses JavaScript and the built-in VS Code API. With Node.js available, run these checks from the repository root.

```sh
npm run check
npm test
```

The tests use simulated provider sessions. See the [chat guide](docs/features/chat.md), [development guide](docs/DEVELOPMENT.md), [architecture reference](docs/ARCHITECTURE.md) and [documentation index](docs/INDEX.md) for more detail.
