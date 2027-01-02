# Changes

## Unreleased

- Keep each interaction question and answer together before the result, including in saved chats.
- Show progress before each question in a multi-question request.
- Match Mermaid previews and zoomed diagrams to the VS Code theme and use a Lucide chevron for source disclosure.

- Load independent tool directories and history checks concurrently. Start provider checks during preference saves and skip unchanged Markdown blocks during streaming.

## 0.6.10

- Move the context ring from the composer to the conversation header.
- Check for updates only at extension startup. Keep the [update button](features/chat.md#update-ai-core) for both components and show reload steps in Help.
- Prefer short-term remaining quota in the provider badge.

- Display Lucide icons in conversation titles and previews, plan steps, replies and table statuses.

- Match work plan header, row and button spacing to the changed files panel. Use the same Lucide chevron for [work plans](features/chat.md#work-plans) and activity summaries.

- Scroll wide chat tables horizontally and tall tables vertically. Keep headers opaque while scrolling and wrap long cell contents.
- Keep plan headers opaque and suppress duplicate [plan checklists](features/chat.md#work-plans).

- Show the [response card](features/chat.md#questions-and-usage-limits) for direct closing questions even without a list of choices.

- Use the file review card colors for work plans in light themes. Hide automatic progress for fast plans and plans with fewer than three steps. Keep [work plans](features/chat.md#work-plans) pinned during execution and save them with each reply, including step evidence, blocked steps and an option to pause and edit.

- Receive versioned work plans directly from the local engine, fall back to provider command results and restore their evidence and dependencies with chat history.

- Track provider plans in the chat and review, pause, resume or restore saved checklists.

- Show outgoing messages and attachments immediately, then save them to history on confirmation.
- Restore account actions for all three providers and overlap connection setup with file checks on the first message.
- Show a provider chooser until a signed-in account is detected.

- Show provider-specific sign-in buttons in chat and account settings, download missing clients privately with npm and detect browser sign-in automatically.

- Match Help search to the VS Code theme and clarify preference groups with headings, icons and spacing between agents.

- Show the selected model for each queued automatic message when the provider catalog allows it.

- Show confirmed, non-secret answers from question cards as user messages in the current turn.

- Keep the focus outline visible on all four sides of free-text answers in chat questions.

- Group microphone, shortcut, engine, language, quality and offline Whisper setup under **Preferencias → Dictado**.

- Show **Auto ( MODEL EFFORT )** during automatic turns with a known model.

- Toggle dictation with F9 in chat. Change or disable the shortcut in General.

- Remove the microphone border and center the microphone, send and stop icons at the same size.

- Choose a microphone in General and see live dictation in the [chat draft](features/chat.md#dictation) on Windows. Select **Escuchando** to stop or press Enter to stop and send.

- Keep the chat toolbar and composer at the panel edges when focus moves between messages and the draft.

- Show a Lucide right arrow, plain repository mentions and inline measurements in chat. Rename the summary shortcut to **Ver último resumen**.

- Preload chat scripts and build additional project and global history rows only when expanded.

- Default to automatic model selection for each provider and remember explicit model choices.

- Show a download action in the chat toolbar when the local AI-CORE repository has an update. [Chat guide](features/chat.md#update-ai-core)

- Give Settings a continuous white surface in light themes and separate Account and Preferences sections with more space.

- Align the pause and resume button with the right edge of the queue header.

## 0.6.9

- Recall previous messages from the current chat with Up and Down in the composer and recover the original draft.

- Show remaining quota in both usage views, compact the active profile card, and keep the selected provider name and logo visible.

## 0.6.8

- Use the same remaining credits label for plan and extra balances in the header.

- Align sign-out with the plan and connection badges in the account card.

- Show matching used and remaining quota values in the header tooltip and account settings.

- Add Lucide Pause and Play controls beside the queue count. Keep the chosen state across turns and restarts.

- Disable the message field and show a sign-in alert when the active provider is signed out.

- Use the same browser sign-in button for Codex, Claude Code, and GitHub Copilot. Start Copilot with the web flow in local VS Code.

- Let the Settings tab bar use the dialog background.

- Add aligned Lucide icons to conversation and context actions, help topics, and the provider selector.

## 0.6.7

- Add searchable, localized help to the chat header.
- Allow approval changes during a running turn and capture the selected mode for each queued or redirected instruction across all three providers.
- Keep rich text and validated links stable as replies finish, preserve composer focus during background updates, and show remaining credits beside the usage icon.
- Show the remaining provider quota in the header, align the working activity with the reply, and show a check and duration on completed turns.
- Show the connection notice on the first chat send and offer a retry when send confirmation takes five seconds.

## 0.6.6

- Exclude ignored paths from current and saved turn file reviews, including files added to Git by force.
- Show compact chat alerts and pause sending, retries and queued messages when provider quota is exhausted.

## 0.6.5

- Limit turn file reviews to files tracked by Git at the start of the turn.
- Remove the outer frames from the project and global conversation lists while retaining section dividers and individual card borders.

## 0.6.4

- Move the date filter into a themed dialog opened from history search, divide history sections with horizontal rules, and align badge order across chat cards.

## 0.6.3

- Center the archived chats control below global conversations, add a last activity date filter, and keep chat actions in the current project with a compact tooltip.

## 0.6.2

- Use the Lucide `circle-gauge` icon for quota in the top bar and show chat dates as `dd/mm/yyyy` after 24 hours.

- Separate history sections with spacing and keep borders on individual chat cards.

## 0.6.1

- Align the icon and label in **Reintentar turno** and give the button spacing above the composer.

## 0.6.0

- Show control hints and running commands in themed Webview tooltips with wrapped text.

- Open a worktree or export a selected chat from its history card. Global cards can open the conversation menu in the original workspace.

- Show the current and original chat providers and switch a conversation to another configured provider while keeping its history and draft.

- Show the current workspace history under **Conversaciones relacionadas con el proyecto** and saved chats from other workspaces under **Conversaciones globales**, with expandable lists and workspace labels on global cards.

## 0.5.0

- Show the current workspace history under **Chats del proyecto** and saved chats from other workspaces under **Chats globales**.

- Keep rendered Markdown and validated file links stable while the assistant streams more text.

- Expand **Completado** to see the steps for that turn. Local history retains a bounded preview of each step's output.

- The **Guardar historial local** switch shows the workspace preference as soon as the chat opens and starts enabled in new workspaces.

- Search saved chats across workspaces by title or message and open the result in its original workspace. The chat header shows whether local history is enabled, saving or in error.

- Photos in sent messages open in the image viewer and restore with local history. Recovery preserves pending photo attachments and keeps restored queues paused.

- Chat renders nested lists and quotes, task checkboxes, aligned tables, LaTeX, Mermaid previews and collapsible sections. External HTTPS image previews load on request.

- The active command appears below the working status in the chat header for each turn.

- Preferences add icons to General settings and show provider icons beside agent permissions.

- Descriptive file link labels use the chat font. File paths keep the editor font.

- Chat displays one icon for consecutive symbols with the same meaning.

- Chat shows branch and commit icons inside inline Git references. Table cells wrap to fit narrow panels.

## 0.4.5

- Windows notifications use the project folder name as their title and show the result or message in the body.

## 0.4.4

- Windows shows AI-CORE as the notification title and the result or message as the body. Windows supplies the Visual Studio Code app label.

## 0.4.3

- Windows notifications use Visual Studio Code as the title and show the result or message in the body.

## 0.4.2

- AI-CORE sends passive notifications through Windows, including feedback for editor actions. Confirmation dialogs still open in VS Code when an action requires a decision.
- Lucide icons mark branch and repository mentions in chat responses.

## 0.4.1

- Completion notifications appear only in Windows and are enabled by default. Select a notification to open the final answer in its chat.

## 0.4.0

- The queue editor grows with the message. Cancel keeps the original message, and Ctrl+Enter or Cmd+Enter saves the edit.

- Notifications appear once when a prompt finishes. When VS Code is in the background, select the Windows notification to open the chat at the start of the final answer. Questions and approval requests only update the chat.

- Chat checks local file destinations before linking them and keeps one link per location in each assistant turn.

- Draft URLs appear inline with individual previews and Ctrl+click or Cmd+click navigation. The [README](../README.md) now walks through setup and a sample task.

## 0.3.0

- Added turn summaries, approval and unread badges, a jump to the latest result and permission checks before queued messages start. [Turn notifications](features/chat.md#turn-notifications) are opt-in.

## 0.2.1

- Added draft link previews and a scrollable row of zoomable image attachments.

- Added previews for public HTTPS links in chat on hover and keyboard focus.

- Chat links open their file directly or reveal VSIX packages in the system file manager. File review controls open diffs.

- Removed the turn details panel from chat. The turn header still shows duration and status.

## 0.2.0

- Refresh dynamic chat labels when the interface language changes, including open search results, queue pause reasons, attachments, model options and turn activity.

- Straightened conversation history separators and aligned the stop and menu buttons with the active conversation title.

- Added a shared [interface language setting](features/chat.md#interface-language) for Spanish, English and Simplified Chinese. It follows the VS Code display language by default.

- Added editable handoffs between providers, Git worktree conversations and seven-day checkpoint recovery for locally saved chats. See [chat actions](features/chat.md#continue-a-conversation).

- Turn summaries and the composer share the same modified-file list, totals, diff controls and restore actions.

- Separated the provider toolbar from the conversation heading and made the history button and current chat title easier to distinguish.

- When a visible turn finishes, the composer regains focus and the send button returns to full color even with an empty draft.

- Markdown emphasis in chat messages now uses semibold text.

- Command reviews group status and copy controls with their content. Long output expands in place.

- Balanced hover and focus spacing in activity rows, menus, search and message actions. Long commands truncate before the disclosure icon.

- Centered the queue count with its clock and disclosure icons.

- The extension preloads the tool catalog at activation and reuses it across chat views.

- Added local [slash suggestions for agents and skills](features/chat.md#find-agents-and-skills) in the composer.

- Vertically centered directory paths beside file names in change reviews.

- Account quota bars now show remaining capacity using the header preview style. Dropdown arrows align to the trailing edge.

- Account and Preferences cards now expand to the full sidebar width with 10 px side margins.

- Removed decorative side stripes from running chats, quota summaries and the active account card.

- Highlighted the active chat account, removed the feature list and unified dropdown, search and action icons.

- Reorganized the Account and Preferences tabs for the sidebar, with clearer session actions, quota and billing sections, and separate general and permission settings.

- The model button shows the active reasoning effort as text beside the model name.

- The chat automatically scrolls to show questions and approval requests.

- Removed the new chat instructions field from the message composer and fixed session recovery so it no longer blocks sending messages.

- Added workspace recovery, turn checkpoints with redo, a context meter and editable local handoff summaries. Split webview scripts by feature and added VS Code integration tests.

- The file review card now separates status and line counts from diff and restore actions. Long reviews expand in place and restoration shows progress and the result.

- The toolbar shows a usage icon while included quota is available and displays the remaining balance when extra credits take over.

- Added provider-specific account, subscription and credit shortcuts. Preferences groups approval controls by provider and uses an accessible switch for local history.

- The **Cuenta** tab previews each provider’s account and quota and opens its session actions independently of the active chat provider. Saving applies the new chat provider.

- Turn activity shows the current task above the response and becomes the turn’s single completion summary. Common formulas use a readable fallback, and patch blocks use a lighter surface.

- Updated the [README](../README.md), [chat guide](features/chat.md) and [local installation steps](DEVELOPMENT.md#install-a-vsix) to match the current sidebar, provider settings and VSIX workflow.

- Copilot has its own saved approval mode. Changes take effect on the next turn with a fresh ACP connection.

- Attachment menu entries align their icons and labels, including the open-file action.

- Settings highlights low quota and groups preferences by purpose. Unsaved changes enable the save button. The chat header shows a separate quota alert with a compact hover and keyboard-focus summary.

- File review includes workspace changes observed during a turn, including edits made by shell commands. Provider-confirmed entries take precedence over observed paths.

- Queued messages render Markdown immediately, show their position and context, and can be promoted with Send now. The queue and message field share a frame.

- Streaming replies use the Markdown renderer from their first visible frame. Image previews load when the message is finalized.

- Settings separates account and quota from chat preferences in keyboard-accessible tabs with icons.

- Command activity uses a compact group and individual expandable rows. Expanded commands show a bounded Shell panel with the invocation, captured output and outcome.

- The composer stays at the bottom while loading or switching conversations, including when both the welcome screen and transcript are hidden.

- The latest turn outcome is visible above the composer independently of the collapsed activity summary.

- Code, paths and formulas use explicit monospace fallbacks. Snippets have clearer contrast, diffs color their changes, and main headings have more space.

- Modified files appear above the composer. Large batches have a searchable file list, and captured diffs open in a read-only editor tab. Verified before/after snapshots can restore existing workspace text after confirmation.

- The transcript hides the general activity indicator during execution and shows the activity summary when the turn ends. Approval requests and tool failures can still surface immediately.

- Settings and image zoom fill the sidebar with persistent dialog controls. Account, quota and preferences use flat sections instead of nested cards.

- The shared transcript uses a compact elapsed-time header for completed turns and the latest command while working. Codex, Claude Code and Copilot use the same presentation for text and available tool output.

- The activity header shows the latest command and starts collapsed. Opening it reveals the command list, with status and a per-command inspector.

- Transcript links, tables, code actions and completion metadata use a more compact layout. Formulas display separately from executable code, and the final turn view preserves manually opened activity.

- Send and Stop share the primary composer position. Queue and Redirect appear beside it as separate icon buttons. Project instructions require a UTF-8 and visible-text review.

- Settings show quota directly below the account. Provider history responses no longer overwrite the account profile.

- The transcript follows VS Code typography and link states. The renderer adds inline emphasis, horizontal rules, readable LaTeX source, image zoom and retry, and colored diff lines.

- Turn activity groups steps by category and stays collapsed until the user opens it, including on approval and failure. Command inspectors distinguish complete output from bounded captures and offer separate copy actions. Turn details show available usage and changed paths.

- The composer uses a clock to queue a follow-up and a send arrow to redirect an active turn. Composer controls explain their actions in tooltips.

- Settings can save separate approval defaults for Codex and Claude Code. An explicit chat selection takes precedence.

- Account quota uses a shared three-row view for short-term, long-term and extra capacity. The summary describes the available route without combining reset periods. Missing or expired data remains visible as such.

- The approval menu opens above the composer in a native popover so the scrollable composer does not clip the permission options.

- The transcript scrolls independently of the composer. History loads on startup, including recent native Codex sessions from the open workspace. Local AI-CORE history is enabled by default where no preference exists.

- The composer queues follow-up instructions during streaming and can request cancellation to prioritize a redirection. The transcript scrolls to the final result when a turn ends. See the [chat guide](features/chat.md#compose-and-follow-a-response).

- Turn activity prioritizes failures, condenses successful command runs and bounds output previews. A **Cambios en archivos** card groups available diffs, and workspace image artifacts can render as thumbnails. See the [chat guide](features/chat.md#compose-and-follow-a-response).

- The settings dialog exposes all three end-of-turn notification modes. The chat guide describes Codex output across VS Code and CLI.

- The settings dialog groups preferences and active account details, shows available quota, and applies preference edits through **Guardar cambios**.

- The composer groups model and effort settings in one menu. The active provider appears in the header. The attachment menu can add text files from open editor tabs.

- The sidebar opens on conversation history. Threads can be pinned, duplicated and exported as JSON. Returning to history keeps the current turn running and retains drafts and scroll positions during the sidebar session.
- Web and file links show their destination on hover or keyboard focus. The composer accepts the next draft while the current turn runs.
- Message actions appear below the message on hover or keyboard focus. Each turn uses a single expandable activity row that shows the elapsed time when the turn ends. See the [chat guide](features/chat.md#compose-and-follow-a-response).
