# Data contracts

The Webview and extension host exchange messages with a `type` discriminator through VS Code's Webview messaging API. Read the handlers in [src/extension.js](../src/extension.js) and [media/chat.js](../media/chat.js) before extending a message.

| Direction | Events | Payload or ownership |
| --- | --- | --- |
| Webview to host | `select`, `refresh`, `login`, `logout`, `account` | Active provider selection and account actions. The host resolves the executable and validates the selected provider. |
| Webview to host | `send`, `stop`, `models` | Conversation identifier, text, image data URLs, optional attached text, prior transcript, instructions, model, effort and permission mode. |
| Host to Webview | `models`, `sent`, `delta`, `reply`, `activity`, `usage`, `done` | Shared provider events. Item identifiers correlate response and tool updates within a turn. Usage fields depend on the adapter. |
| Both directions | `history-load`, `history-action` | Persisted entries or a confirmed rename or deletion. |
| Webview to host | `history-save`, `selection`, `export` | Local history snapshot, request for editor text or user-selected file export. |

## Storage

| Location | Data |
| --- | --- |
| VS Code global state | `activeProvider` |
| VS Code workspace state | `chatHistoryEnabled` and `chatHistory` when local history is enabled |
| Webview memory | Conversations, drafts, attached contents, transient tool details and per-conversation permission selections |
| Provider CLI | Authentication, native sessions and provider-controlled retention |

Persisted entries carry a provider, title, archive flag, optional instructions and ordered records. Records distinguish user messages, assistant messages and tool or turn metadata. The saved projection omits image payloads, attached file contents and tool previews. The host limits a history snapshot to 16,000,000 serialized characters. Provider identifiers and protocol payloads stay inside their adapters. Export produces text or Markdown and excludes binary attachments.

## Trust boundaries

The Webview content security policy restricts resources to the extension's permitted sources and permits data URLs for local image previews. Provider output is rendered as text or explicitly constructed elements. Sign-in remains in the provider CLI, and chat messages and selected context are processed under the provider's own configuration and retention terms.
