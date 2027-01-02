# Sidebar design

The view title is **AI-CORE CHAT**. Inside the sidebar, the header shows the active provider name.

The header reports the local history setting, in-progress saves and errors. The usage indicator uses the Lucide `circle-gauge` icon for quota and credits. The sidebar lists **Conversaciones relacionadas con el proyecto** above **Conversaciones globales**, with a shared search field. The filter button at the right end opens the sidebar dialog for the last activity date range. **Aplicar** confirms the range, and closing the dialog discards pending edits. The centered **Conversaciones archivadas** control below the two lists expands and collapses the archive. Chat card actions are available in the current project. A folder and a globe identify the two sections. Chat cards show relative time through 24 hours and a local date in `dd/mm/yyyy` after that. Horizontal rules separate the sections, and each chat card has its own border. The project and global sections group chat cards above their respective **Ver todos los chats** controls. Chat cards show the title, then badges for the provider, last activity and available statuses, then the preview. The provider badge shows the original provider after a switch. Global cards add the workspace after the shared badges. **Buscar en todos los espacios** opens a native VS Code picker from the global section.

- The toolbar has controls for new chat and settings. The active provider icon and name in the header open settings. The Copilot mark uses [VS Code Codicons](https://github.com/microsoft/vscode-codicons/blob/main/src/icons/copilot.svg) under its [license](https://github.com/microsoft/vscode-codicons/blob/main/LICENSE). It separates saved preferences from the active account and shows available quota alongside the account actions.
- The sidebar opens on history, with search, an archive filter, conversation previews and a visible new-conversation action. The empty thread displays the [AI-CORE logo](../media/ai-core.svg). The Activity Bar uses a [thin outline icon](../media/ai-core-activity.svg) colored by the VS Code theme.
- A conversation shows its title and actions above a scrolling transcript. The transcript scrolls inside the panel while the toolbar and composer remain in view. User messages appear in right-aligned bubbles. Assistant responses use the main column. Message actions appear below each message on hover or keyboard focus. Turn activity, groups and individual steps start collapsed. Only user interaction opens them. Waiting for approval, failed commands and history restoration must never expand them. Preserve manually opened details when a live turn finishes. The expanded list puts failures first, groups consecutive successful commands and bounds previews. The expanded turn and composer share a file review card with per-file actions and native diffs.
- The compact composer uses the sidebar width and accepts draft text while a turn is running. The queue above it shows pending messages, their order and the controls for editing or cancelling them. Attachment previews can be removed before sending. The permission control reflects the active integration. One model button opens the model and reasoning effort selectors.
- The Webview maps panel, card, muted surface, border and text tokens to VS Code theme variables with browser fallbacks. Icons use the current foreground color where appropriate. Buttons have text or accessible labels, and overlay panels support keyboard dismissal.
- The transcript groups submitted questions in bold with plain answers underneath, before subsequent result text. Secret fields are omitted.
- Requests with multiple questions show a position badge such as `1 / 7` before the question. Queued requests are counted separately.
- When a question or approval request appears in the current conversation, the transcript moves to the latest activity and the composer area brings the request into view.
- The Webview renders permitted Markdown elements through DOM nodes and text. Web and file links use the same underlined style. File links show their path on hover or keyboard focus. Web links show a preview card with an action to open the original page. The card stays open while the pointer or focus is inside it. Long code, tool output and wide tables scroll within their containers. Workspace image thumbnails stay within the transcript column.

The source of truth is the [Webview template](../src/extension.js), [shared styles](../media/chat.css) and [rendering code](../media/chat.js). The logo change described here is present in the workspace source and requires a fresh package to reach an installed copy.


The model button shows the active reasoning effort as a short label beside the model name when the provider supplies it. The effort selector shows the default level when available.

## Transcript typography

Prose follows the VS Code UI font and uses an 80-character reading measure.
Commands, code, paths and execution metadata use the editor font.
Descriptive file link labels use the VS Code UI font. Text links
underline on hover and keyboard focus. Tables scroll within their container,
with a sticky header on long tables. Open an image thumbnail to inspect it in
a larger dialog.

Common LaTeX commands and numeric exponents have a readable text fallback. Diffs use a colored inline preview when patch
text is available. The chat continues to show bounded tool previews instead
of including raw MCP request payloads in the transcript.


Use Lucide SVG icons throughout the UI, including history, plans and chat replies. Never use emoji, emoticons, ASCII art or Unicode characters as icons. Preserve literal code and stored messages. Common status labels in table cells keep their text and display a Lucide icon. Chat prose uses the Lucide right arrow for → and leaves repository mentions as plain text. Times and measurements use inline code styling.
Consecutive equivalent symbols in plain text share one icon.
Inline Git references show the icon inside the code background. Branch names such as
`fix/chat-rich-text-recovery` use a branch icon and commit hashes use a tag icon.
Links keep their icons beside their text. Table cells wrap
to fit the panel and tables scroll when their minimum width exceeds it. Code blocks use a compact copy toolbar, with export
for patches. Formula tooltips retain the original LaTeX source.
Completed-turn metadata sits in the activity header.

Completed turns show a compact metrics chip beside their status. The latest-result control appears beside the scroll-to-end button when the reader is above the latest messages. Approval states use a text label and the theme warning color.

## Visible text and separators

The borderless circular microphone sits immediately before Send and expands into a rounded **Escuchando** button with a waveform while listening.

Composer alerts use a tinted border, a warning icon and a compact text column.
Actions sit beside the text and wrap below it in narrow sidebars. The quota
alert stays visible while sending is blocked.

Use the shared Webview tooltip for control hints, including dynamic commands. Set `data-tooltip` for pointer hover and keyboard focus. Keep accessible labels on icon buttons.

All user-facing UI text must render with correct UTF-8 accents, punctuation and
symbols. Separate short labels and metadata with a middle dot surrounded by
spaces (`·`). For example, write `Completado · 4 s` or
`Actividad del turno · 5 pasos` when a view shows a step count. The current
turn header spans the transcript content and shows the latest command and its
icon on a separate line below the status. A successful turn shows a check before
**Completado** and displays the elapsed time in the adjacent badge.

When modifying the UI, review the rendered text for damaged accents, the
replacement character, and question marks standing in for separators or other
symbols. Pay particular attention to labels assembled from multiple values,
tooltips and error messages. Use literal UTF-8 characters or explicit escapes
in source code so the final text displays the intended characters.


The Help search field uses the theme input and placeholder colors.
Preferences use larger section headings and icons beside each option.
Agent permissions use extra vertical spacing instead of horizontal rules.
Permissions by agent use the same provider icons as the chat header.
Conversation actions, context actions, help topics and provider options use
Lucide icons in a fixed-width column beside their labels. The help disclosure
arrow and the provider selection check have their own positions.

Large dialogs fill the sidebar and keep a visible title and a close action.
Only the content region scrolls. Settings uses a continuous white surface in
light themes and the sidebar background in dark and high-contrast themes.
Spacing separates the sections in both tabs. Only the account profile has a
card border. Its status badges use rounded fills and its actions have outlined
buttons. The provider selector has a single outline around the whole field.
Image zoom uses the same dialog shell.


Code blocks and inline snippets use the editor font with explicit monospaced
fallbacks. Code surfaces and borders contrast with the surrounding transcript.
Unified diffs use separate colors for additions, removals and hunk headings.
Main headings have extra space before and after each section.


**Cuenta** shows the provider selector, session, usage and billing in that order.
The active provider’s section shows a checked **Activo en el chat** label.
The account appears below the heading. The footer aligns the plan and connection
status on the left and sign-out on the right, wrapping in narrow panels.
The provider button in the chat header opens this tab directly. **Preferencias**
groups general settings, dictation and per-agent permissions separately, with full-width
selectors for the sidebar. The tabs and save controls stay visible while content scrolls.
Switch tabs with the arrow keys, Home or End. Draft preferences are retained
until the dialog is saved or dismissed.


The header shows a plain usage icon beside the remaining percentage or credit
balance for the active quota. Hover or keyboard focus
shows the short, long and extra quota summary. Settings uses semantic quota
colors, account badges, contextual permission warnings and a pending-changes
label. Save is enabled only while a setting differs from its applied value.
