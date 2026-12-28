# Chat and providers

## Choose a provider and sign in

In the AI-CORE sidebar, use **Ajustes** to select Codex, Claude Code or GitHub Copilot. Open **Perfil** to see the provider, account status and the account or plan when reported. Sign-in opens the provider CLI in a terminal. Refresh the profile after authentication if needed.

| Provider | Account and runtime | Model and permission controls |
| --- | --- | --- |
| Codex | Reads the App Server account. Can use the binary bundled with the Codex extension. | Models and effort reported by App Server. Manual approval, automatic review or full access. |
| Claude Code | Requires its CLI. Reads the account from `claude auth status`. | Sonnet, Opus and Haiku aliases, supported effort levels and native CLI permission modes. |
| GitHub Copilot CLI | Requires an ACP-capable CLI. Use **Ver o cambiar cuenta en Copilot CLI** for native account management. | Models when advertised by the ACP session. Permission defaults come from Copilot CLI. |

If executable discovery fails, set `aiCore.codexExecutable`, `aiCore.claudeExecutable` or `aiCore.copilotExecutable` to an absolute path in VS Code user settings.

## Compose and follow a response

- Press **Enter** to send or **Shift+Enter** for a new line. Use the stop button to keep a partial response and end generation.
- Paste, drop or select images with **+**. Use **+** or drag and drop for plain-text documents and code files. Use the editor selection control to attach selected text. Remove previews before sending as needed.
- Read Markdown and tool activity in the transcript. Use **Copiar c?digo** or **Guardar c?digo** for a code block. Token and cost fields appear when reported.
- Use **Preparar reintento** after a failed, interrupted or truncated turn. Edit a message in a branch or use **Regenerar** to create an alternate response.
- Add instructions when starting a new Codex or Claude conversation. The endpoint and other provider-specific defaults come from the provider configuration.

## Manage conversations

Search recent chats by title or message text. In a conversation, use its actions menu to rename, archive, export or delete it. Enable **Mostrar archivadas** in the history view to find archived entries again. Enable **Guardar historial local** in **Ajustes** to keep text history between VS Code sessions. See the [rules and limits](../BUSINESS_RULES.md) and [storage reference](../DATA_CONTRACTS.md).
