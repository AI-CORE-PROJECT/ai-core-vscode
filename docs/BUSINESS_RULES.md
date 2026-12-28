# Business rules

## Providers and permissions

- The extension runs in trusted VS Code workspaces. Only one turn can run at a time in the active chat view. Provider switching and account actions are blocked while a turn is active.
- The sidebar can queue up to eight follow-up messages per conversation. A follow-up waits for the active turn to close. When the provider reports ongoing subagents or cannot confirm cancellation, the queue waits for explicit resumption.
- Work starts in the local workspace folder for the active editor, or the first local workspace folder. If neither exists, the extension uses the system temporary directory.
- Codex starts in manual approval mode unless the user saves another default or selects a mode in the chat. Automatic approval routes eligible requests to the configured reviewer. Full access uses the unrestricted Codex sandbox mode with approval policy set to never, subject to provider policy.
- Claude passes its selected permission mode to the CLI. Copilot uses the permissions configured in its CLI and sends compatible requests to the VS Code host for an approval decision.

## Messages, attachments and retention

- A message needs text, an image or attached text context. The composer caps typed messages at 20,000 characters.
- Each turn accepts up to four PNG, JPEG, WebP or GIF images of 5 MiB each. Copilot needs ACP image support.
- The composer accepts up to three text or code attachments and editor selections in total. Individual text files are limited to 32,000 bytes. Editor selections are capped at 32,000 characters.
- Editing a message or regenerating a response forks the conversation. Retry prepares a draft so the user can review it before sending again.
- Local history persistence defaults to enabled in workspaces without a saved preference. The settings dialog controls retention in AI-CORE. Returning to history keeps a running turn in its original conversation. Local history includes pending drafts and queued messages with their attachments. Restored queues start paused. Archiving changes the history view. Deletion affects AI-CORE records. The provider may retain separate session data, and completed tool actions already took effect.
- Global search covers AI-CORE conversations saved in indexed folders and saved multi-root workspaces. Disabling local history removes that workspace's index. Provider-native conversations retain their separate history.

See the [chat guide](features/chat.md) for the UI and the [data contracts](DATA_CONTRACTS.md) for the persistence projection.
