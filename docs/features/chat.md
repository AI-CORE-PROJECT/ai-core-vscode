# Chat and providers

Open **Ayuda** with the question mark beside Settings. Search by topic or expand
a section to read instructions. Close the dialog with the cross or Escape.

## Dictation

Press F9 in the chat to start or stop dictation without sending. In **Preferencias → Dictado**,
choose F1 through F12 or **Sin atajo** under **Tecla del micrófono** and save.
The shortcut leaves editor keys and modified key combinations unchanged.

In a local Windows window, select **Dictar mensaje** to the left of Send.
Choose **Micrófono de entrada** in **Preferencias → Dictado**
and save to use that device on the next dictation. The default follows Windows.

Choose Whisper (default) or Windows under **Motor de reconocimiento**.
Whisper starts with Spanish and balanced quality. Choose automatic detection
or a language independently of the interface. Fast, balanced and highest use
tiny, base and small respectively. Windows uses its installed recognizer.
Select **Preparar Whisper** to prepare the chosen quality without opening the
microphone. Save to apply the settings. If setup is still needed, saving or
first use prompts for the download from PyPI and Hugging Face.
The Windows Python launcher and Python 3.13 are required for Whisper. Press the
microphone again after setup. Audio stays in memory and recognition runs offline
on the CPU. Only the submitted draft goes to the chat provider.

The recognizer updates provisional words at the cursor or selection
and replaces them with the confirmed phrase. Pauses
leave dictation active. Select **Escuchando** to stop and keep editing, or
press Enter to stop and send after the final phrase. Switching chats or
hiding the panel cancels listening.

## Update AI-CORE

The extension checks both components once per activation. Reopening chat reuses the result.
**Actualizar extensión** appears if either component has changes. It checks the
extension repository’s main commit against the revision embedded by VSCE.
Installation requires Git, Node.js, npm, repository access and registry access.
The installer builds the detected commit in a temporary directory, installs the
VSIX and checks its installed ID, version and revision. Reopen VS Code or run
**Developer: Reload Window** after the completion notification.

Automatic checks use git ls-remote without fetching objects. Clicking the button
allows a fetch even with git_fetch disabled. The core checkout at `~/.ai-core`
updates its tracked branch by fast-forward only and verifies HEAD.
Commit or stash local changes and resolve divergence before retrying.

## Find agents and skills

The extension scans the tool directories once at activation. Reload the VS Code
window to refresh the catalog after adding, editing or removing tools.

Type `/` at the start of a message or after whitespace. The menu filters by command
and tool name. **Herramientas AI-CORE** lists agents and skills under
`~/.ai-core/engine/core` and `~/.ai-core/engine/library`. **Tus herramientas**
lists personal definitions under `~/.ai-core/agents` and `~/.ai-core/skills`.

Use the arrow keys to navigate, then Enter, Tab or a click to insert a command.
Space ends completion and Escape dismisses it. Tools without a slash trigger
use their name as a shortcut. Selection edits the draft locally. The provider
interprets the command when you send the message.

## Interface language

Open chat controls, search results and queued-message notices refresh in place. If a native VS Code dialog is already open, its labels use the new language the next time it opens.

Open **Ajustes → Preferencias → General → Idioma de la interfaz**, choose **Usar el idioma de VS Code** (default), **Español**, **English** or **简体中文** and select **Guardar cambios**. The language changes immediately across providers and workspaces in the current VS Code profile. The same preference is available as `aiCore.interfaceLanguage` in VS Code settings. Conversation text, attachments, command output and provider-supplied content keep their original language.

## Choose a provider and sign in

In the AI-CORE sidebar, open **Ajustes** from the gear or the provider name in the header. Under **Cuenta**, choose Codex, Claude Code or GitHub Copilot to view that provider's account and available quota. **Activo en el chat** identifies the provider currently used by the sidebar. Use **Guardar cambios** to switch the chat to the selected provider.

When the active provider is signed out, the message field is disabled and the chat prompts you to sign in.

Messages and attachments appear as soon as you send them. The chat saves them to history after confirmation.

You can sign in or sign out of the selected account before saving the provider selection. Choose Codex, Claude Code, or GitHub Copilot and click the sign-in button with its logo. Missing clients are downloaded into extension storage using npm in a trusted workspace. The extension checks for sign-in for up to five minutes and refreshes the account when the terminal closes. The provider CLI starts authentication. If the browser does not open automatically, follow the instructions in the VS Code terminal. **Cerrar sesión** runs in the background and stays disabled until the account check finishes. Signing out of the active provider returns you to the provider chooser, even when another account is connected.

| Provider           | Account and runtime                                                                                     | Model and permission controls                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Codex              | Reads the App Server account. Can use the binary bundled with the Codex extension.                      | Models and effort reported by App Server. Manual approval, automatic review or full access. |
| Claude Code        | Requires its CLI. Reads the account from `claude auth status`.                                          | Sonnet, Opus and Haiku aliases, supported effort levels and native CLI permission modes.    |
| GitHub Copilot CLI | Requires an ACP-capable CLI. Use **Ver o cambiar cuenta en Copilot CLI** for native account management. | Models when advertised by the ACP session. Permission defaults come from Copilot CLI.       |

If executable discovery fails, set `aiCore.codexExecutable`, `aiCore.claudeExecutable` or `aiCore.copilotExecutable` to an absolute path in VS Code user settings.

## Manage plans and credits

The **Cuenta** tab has browser shortcuts for the selected provider's account settings, plans and additional usage. The provider handles plan changes and payments on its website.

| Provider       | Subscription                     | Additional usage                                                                                                                                                                      |
| -------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex          | ChatGPT plans                    | ChatGPT **Settings → Usage** for eligible credit purchases. [OpenAI credit and usage guide](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business) |
| Claude Code    | Claude **Settings → Billing**    | Claude **Settings → Usage** for subscription usage credits. [Claude usage credits guide](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans)  |
| GitHub Copilot | GitHub **Billing and licensing** | GitHub billing budgets for additional metered AI usage. [GitHub budget guide](https://docs.github.com/en/billing/how-tos/set-up-budgets)                                              |

When Codex or Claude Code reports API authentication, the credit shortcut opens its separate API billing portal. Managed plans may require a billing administrator.

## Work plans

When a visible plan card already shows the same steps and checkmarks, the reply omits the matching checklist. Other reply text and code samples remain visible.

Choose **Solicitar plan** from the attachment menu, describe the task and send the draft. This asks the provider to return a numbered plan and wait. It does not change tool permissions. To create or edit a checklist in an existing chat, choose **Plan de trabajo** from the conversation menu. Enter one step per line. Review the steps before selecting **Aprobar y ejecutar**. If Claude is in Plan mode, select an execution mode first.

When the workflow runs `work_plan.py`, the installed reducer sends each revision directly to the extension over a local Windows named pipe or Unix socket. The provider process must inherit `AI_CORE_PLAN_CHANNEL` and allow local IPC. No setup or console is required. Expand a step to inspect its prerequisites, acceptance criterion and evidence. A blocked step shows the reason. Only the engine's verified completion closes an engine plan. Resume sends the saved snapshot in the new turn. Approving a plan does not grant tool permissions.

The latest revision is saved with each local chat history update. If direct delivery is unavailable, the extension checks successful reducer command results, then falls back to native or requested checklists. With history disabled, new plan updates stay in memory. It does not scan unrelated terminal output or monitor files in the workspace.

Automatic progress cards appear for plans with at least three steps outside fast mode. Short plans still allow manual editing and required approval. During execution the plan stays above the scrolling conversation. When the turn ends, the same card moves below its activity summary. The newest plan opens automatically and remembers manual folding during the session. Older turns retain collapsed, read-only copies. **Modificar plan** requests a pause during execution and opens the editor once the turn stops. Save the revised steps and approve them to continue.

The collapsible panel tracks steps reported by Codex, Claude TodoWrite or Copilot ACP. A provider can publish a plan during execution without waiting for approval. When live updates are unavailable, requested lists and matching final checklists can supply the steps. Verify outstanding steps manually. A successful turn alone does not complete the list.

**Pausar** requests interruption and keeps the checklist. **Reanudar** sends a new turn with the saved steps using the current model and permissions. **Cancelar** ends tracking for this plan. Check any external processes after interruption. Pending queue items stay paused until resumed. **Recuperar plan anterior** restores one of up to five earlier checklists for review. It does not undo file changes. Use the existing file review controls for that.

Plans persist with saved workspace chats when local history is enabled. Reopening an interrupted plan never runs it automatically. Provider-only threads must be saved locally for persistence.

## Compose and follow a response

The message field grows as you type. Attachments and permissions sit on the left of the bottom row. On the right, the model button shows the current model and available reasoning effort. Click it to change either setting. The send or stop button sits beside it.

The Codex selectors display the default model and reasoning effort when the App Server reports them.

During a turn, the picker shows **Auto ( MODEL EFFORT )** for a known automatic
selection. The effort is the model's reported default or the localized
label for Default when the provider omits the level. If the provider keeps its choice private, the label stays **Automático**.

**Automático** is the initial model selection. It uses the provider's Auto option
when the session advertises one. Otherwise, it can pick a lighter model for a
short explanation, summary or translation, and prefers the provider's default
model for other tasks. Image attachments restrict the choice to models compatible
with images. The chosen model uses its default effort. You can select a model
manually, and the extension remembers that choice for the provider.

- Press **Enter** to send or **Shift+Enter** for a new line. Use the stop button to keep a partial response and end generation.
- The turn status shows when VS Code is waiting for approval or an answer. At the end, the send button returns and the turn shows its result and elapsed time. The transcript keeps its scroll position.
- **Actividad del turno** shows a single step and failure count. Failed rows appear first and open the activity list when a turn ends. Select **Solo fallos** to filter the list. Consecutive successful commands share a collapsed row with their total duration when known. Each command shows a short title, its exit code and its duration when reported.
- Expand a command to see its invocation and a preview of up to three output lines. Use **Copiar comando** to copy the original invocation and **Ver salida completa** to inspect the output retained by the adapter. **Copiar error** appears on commands with a nonzero exit code.
- Expand the completed turn to see the same file review as above the composer. Select a row to inspect that file or **Ver cambios** for the whole turn. The file menu includes **Abrir archivo** and available restore actions. Earlier turns keep their own collapsed review.
- Plain mentions such as README stay as text. The extension checks local paths in inline code and Markdown links before making them clickable. Each assistant turn shows one link per file location, preferring explicit Markdown links. References to different lines can each have a link.
- In inline code, Git branch references such as `origin/main` show a branch icon. Commit hashes show a tag icon.
- Standalone Markdown image links with image syntax can display a compact thumbnail for PNG, JPEG, GIF and WebP files up to 2 MiB inside a local workspace folder. Select the caption path to open the image in VS Code.
- In **Ajustes → Preferencias → Notificaciones**, **Activadas** sends a Windows notification when a prompt finishes and its conversation has no queued messages left. Only the last result in a queue is eligible for a notification. Choose **Solo en segundo plano** for results outside the focused chat or **Solo importantes** for final errors and warnings. **Desactivadas** keeps unread badges only. Save changes to update `aiCore.turnNotifications`.
- Questions, approvals, progress updates, interruptions and turns with outstanding subagents do not trigger completion alerts. The notification title shows the project folder name. The body reads **Completado** even for warnings and errors. Details remain in the chat. They omit message contents, file names and command output.
- On Windows, AI-CORE sends one native notification under Visual Studio Code, including when the editor is in the foreground with **Activadas**. Select it to open the conversation at the start of the final answer for that prompt. Windows notification settings and Do Not Disturb control banner visibility. If a turn has no answer, the shortcut opens its summary.
- The notification link contains a random identifier. AI-CORE keeps up to 64 destinations per workspace and saves them across sessions only when local history is enabled. The original conversation must still be available.
- In the message field, press **↑** from the first line to recall earlier messages from the current chat. Press **↓** to move toward newer messages and recover your draft.
- While a turn streams, keep drafting in the composer. Press **Enter** or select **Encolar** to add the message to the current conversation's queue. Queued instructions run one at a time after the preceding turn closes. Change the model or reasoning effort while a turn is running to use that choice on the next message you add to the queue. Each queued message retains its selection. In automatic mode the queue shows the model chosen for each message from the current catalog. Editing the message can change the choice. If the provider decides later, the chip stays **Automático**. The queue holds up to eight messages and stays in the sidebar session.
- Use **Subir**, **Bajar**, **Editar** or **Cancelar** on a pending message. Editing changes its text and keeps its attachments. **Redirigir** puts the new instruction first and requests cancellation of the active turn. AI-CORE waits for the provider to close that turn before starting the next one.
- Use **Parar cola** beside the queue count to hold upcoming messages while the active turn continues. Select **Reanudar cola** to resume automatic sending. A queued or redirected instruction starts a new turn with a transition in **Actividad del turno**.
- At the end of a turn, the transcript follows the latest result when you are already near the bottom. If the conversation finished in the background, it opens at the latest result.
- Open **+** to attach files or the editor selection. You can also paste images and drop supported files onto the composer. When the provider identifies a text-only model, image attachments are unavailable for that model. Remove previews before sending as needed.
- Under **+**, choose **Añadir archivo de una pestaña abierta** to select a text file from any editor group. The attachment captures the editor contents, including unsaved edits, and counts toward the three-item text context limit.
- Read Markdown and tool activity in the transcript. Use **Copiar código** or **Guardar código** for a code block. Token and cost fields appear when reported.
- Hover over a message or tab to its actions to reveal the controls below it. New user messages show their send time there.

- Hover over a web or file link, or focus it with the keyboard, to see its destination. Pasted web links support the same preview before sending. Drafts display each URL inline, including repeated links. Hover over the URL to preview it, click to edit, or use Ctrl+click (Cmd+click on macOS) to open it. Web links open in the browser. Hover over a public HTTPS link or focus it to see a preview with the page title, description and image when available. The preview requests the page and its preview image without URL query parameters. The original link remains available when the site offers no preview. File links open directly in VS Code and jump to a line when specified. VSIX packages and folders are shown in the system file manager. Relative paths resolve from the active workspace directory.
- Use **Preparar reintento** after a failed, interrupted or truncated turn. Edit a message in a branch or use **Regenerar** to create an alternate response.
- The first send in a chat shows **Conectando con [proveedor]…**. If a send is still awaiting confirmation after five seconds, **Problemas con la conexión** offers **Reintentar**. The retry starts after the pending send is cancelled. If the original send is confirmed first, that turn continues.
- The endpoint and other provider-specific defaults come from the provider configuration.

## Generación de output en Codex (VS Code y CLI)

La salida de Codex es un flujo de eventos del agente. En un mismo turno, Codex puede responder en Markdown, ejecutar comandos y escribir archivos. El hilo reúne la respuesta y la actividad del turno.

### Texto enriquecido, referencias y planes

- Las respuestas y los planes usan Markdown con encabezados, listas, énfasis y tablas.
- Las rutas y líneas pueden aparecer como enlaces al espacio de trabajo. En CLI pueden verse marcas de cita sin interpretar, como `:codex-file-citation{...}`.
- El hilo muestra listas y citas anidadas, casillas de tareas, tablas con alineación por columna, fórmulas LaTeX y secciones plegables con `details` y `summary`. Los diagramas Mermaid compatibles se adaptan al tema claro u oscuro de VS Code y ofrecen una vista ampliable y acceso al código fuente.
- Para previsualizar una imagen HTTPS, selecciona **Cargar imagen externa**. La vista previa requiere un espacio de trabajo de confianza y admite PNG, JPEG, GIF y WebP de menos de 2 MiB.
- AI-CORE permite exportar una conversación a Markdown o JSON. Codex CLI puede conservar varios turnos en registros JSONL bajo `~/.codex/sessions/`.

### Código y cambios en archivos

- Codex aplica cambios directamente en disco según el modo de permisos activo.
- En AI-CORE, **Cambios en archivos** agrupa los archivos y muestra las líneas añadidas y eliminadas cuando dispone de esos datos. Puedes abrir el diff desde la revisión o consultar los cambios en **Control de código fuente** de VS Code y con `git diff` en la CLI.

### Imágenes y salidas visuales

- Puedes adjuntar capturas y diagramas si el modelo admite imágenes. También puedes compartir una ruta local para que el agente inspeccione un archivo.
- Los gráficos y las capturas generados pueden guardarse como archivos del proyecto. Abre la ruta que indique Codex para verlos. La previsualización depende del cliente y del formato.

### Salida de comandos y artefactos

- La actividad del turno muestra el estado, el código de salida y la duración cuando están disponibles. La salida extensa se consulta en la herramienta o consola que ejecutó el comando.
- Los informes, scripts y otros artefactos pueden quedar en el espacio de trabajo como archivos Markdown, PDF, CSV o JSON. Abre la ruta indicada con el visor adecuado.

## Manage conversations

The sidebar opens on the project and global conversation lists. The transcript scrolls independently of the composer. Pinned conversations appear first. The list shows recent activity and a message preview, with indicators for drafts, archived conversations and turns in progress. Search by title or message text. Expand **Conversaciones archivadas** below the global list to see archived chats. Use **Nueva conversación** to start a clean thread. Your first sent message adds the thread to history and supplies its initial title.

Use the back button or **Alt+Left** to return to the list. The history keeps its filters and scroll position. A response keeps running in its original thread, where you can reopen it to see progress. The history card for the active turn shows **Detener**. If filters hide that card, the action is available below the search filters. The sidebar accepts one generation at a time.

Select a photo in a message to open it at a larger size. Local history saves photos sent in AI-CORE along with the transcript, drafts and pending messages. Transcript positions last for the sidebar session. When you reopen a conversation, its queue keeps the pause setting you chose. An unsent draft from a new thread appears under **Borradores sin enviar**. Use a conversation's menu to rename, pin, archive, duplicate, export to Markdown or JSON, or delete it after confirmation. The history card menu offers provider switching, rename, pin, archive, duplicate, worktree creation, Markdown and JSON export, and deletion with confirmation.  Each card shows a two-line plain-text preview, a relative date with the exact timestamp on hover, and any queue or activity state. The list shows its result count. Use **Esc** or the clear button to reset the search.

AI-CORE loads saved conversations for the selected provider when the sidebar opens. **Guardar historial local** is enabled by default for a workspace without a saved preference. Change it in **Ajustes** and select **Guardar cambios**.

The history view lists the current workspace's conversations across providers under **Conversaciones relacionadas con el proyecto**. **Conversaciones globales** lists up to 100 matching saved conversations from other workspaces, newest first, with their workspace, provider, last activity date and a message preview when available. The project section initially shows three cards and keeps any active turn visible. The global section initially shows two cards. Select **Ver todos los chats** within either section to expand it. Search and **Filtrar por fecha** filter all three sections. Open **Filtrar por fecha** at the right end of the search field. Set either or both dates and select **Aplicar** to filter by last activity, including the full final day. The centered **Conversaciones archivadas** control expands or collapses the archived project and global chats. Chat card actions are available in the current project. Global search also matches workspace and provider. Selecting a global chat opens it in its original workspace.

Use **Buscar en todos los espacios** to open the VS Code picker, which includes the current workspace and archived chats. Open an existing workspace once after updating AI-CORE to add its saved conversations to the index. The header shows the current history setting, pending saves and errors.

Codex also lists up to 50 recent native conversations per local workspace folder. Select one to load up to its latest 30 turns. The first follow-up resumes that Codex session. Native session metadata and retention stay with Codex. Claude Code and GitHub Copilot display AI-CORE's local history. See the [rules and limits](../BUSINESS_RULES.md) and [storage reference](../DATA_CONTRACTS.md).

Expand **Completado** to see the commands and other steps for that turn. Select a step to inspect its captured output. Local history keeps up to 4,096 characters per step and labels truncated output. Older chats can show steps without output.

## Account quota

Open **Ajustes** to see **Uso de cuota** directly below the account. Codex, Claude Code and Copilot CLI use the
same three rows for short-term, long-term and extra capacity. The initial route
uses the short window when both included windows have capacity. An exhausted
included window blocks that route. The meter shows an extra route when the
provider reports usable extra capacity. Percentages from different periods stay
separate. Expired readings remain unconfirmed until the provider supplies fresh data.
The header badge prefers the short-term remaining percentage and falls back to the longer period when needed. Exhausted quotas and confirmed extra capacity still apply. Codex reports usage in its primary and secondary rate-limit windows.
Claude Code reports utilization in five-hour and seven-day windows. Copilot
reports its premium or chat quota as a percentage or as used requests and an
entitlement. Hover over or focus the badge to see the quota breakdown and reported
reset times. Both the tooltip and the account panel show **Restante** for each measured period. The bar represents the remaining share. Its color warns when quota is low or exhausted.

Codex and Claude Code update the badge when their session reports quota changes.
Codex and Copilot also refresh after a turn and every 30 seconds while the sidebar
is visible. The badge uses reported values from the provider.
When the active plan reports a measured balance in AI credits, the header shows
the remaining credits next to the usage icon. Extra credits use the same
indicator and show a balance when the provider supplies one.

Codex supplies rolling limits and may report a credit balance. Claude Code reports
the rolling windows observed in the chat. Copilot CLI shows its account allowance
under long-term quota. Slots without a known reading display **Sin datos**.

## Default approvals

Choose the default approval mode for your provider in **Ajustes → Preferencias** and
select **Guardar cambios**. The preference is stored in VS Code and applies to
chats that have no explicit selection. A selection made from the chat composer
takes precedence for that chat during the sidebar session. Copilot can use its native CLI settings, assisted approval or allow-all.
You can change the mode while a turn is running. Each queued message or redirection
keeps the mode selected when you submitted it. The active turn keeps its original
permissions. Copilot restarts the ACP connection when the next turn needs a different mode.

## Turn activity

The activity accordion appears above the assistant response. While the turn runs,
it shows the current step when available. At the end it becomes the turn’s single
completion summary and shows the total duration.
The activity groups contain command statuses, output and available details. The header starts collapsed
and respects a manual selection. An approval request or the first tool failure
can reopen the affected group.
AI-CORE presents supported approvals in the chat above the composer. Review the command, network scope or proposed changes before allowing the request. Permission grants in Codex are limited to the requested turn. Other supported actions use a single approval. Stopping a turn clears pending requests.

## Questions and usage limits

Answers submitted during a turn appear as user messages in the transcript
without starting another turn. Multiple choices share one line and each
question gets its own line. Secret answers, approvals and cancellations
stay out of the transcript.

The chat automatically brings a pending question or approval request into view when it appears in the current conversation or when you open its conversation.

The interaction card sits above the composer. It keeps the transcript and draft available, shows the current request and counts any requests waiting behind it. Approval details include the command or affected paths when supplied. The card reports reversibility as unconfirmed unless it can be verified.

Use **Tab** to focus an action and **Enter** to activate it. With focus inside an approval card, **M** opens the inline plan adjustment and **Esc** rejects. Submitting an adjustment stops the active turn and queues the instruction for the next turn.

Agents should continue routine reads, isolated checks and small decisions covered by the conversation. Ask for input when a consequential choice, an action with side effects or a material departure from the agreed plan needs a decision. Present related choices together when the provider supports it. Each provider permission request is resolved separately within its original scope.

Structured Codex questions and Claude Code **AskUserQuestion** requests appear one at a time. Select an option or enter a custom answer when offered. Use **Atrás** to review previous answers and **Responder** to submit. **Cancelar** dismisses the request without approving it. A direct question at the end of a successful reply can also open the response card. Common confirmations offer **Sí** and **No** alongside a custom answer. Open questions accept free text. You can dismiss the card and use the composer. Copilot displays permission requests exposed through ACP.

A compact banner above the composer distinguishes exhausted quota, temporary rate limits, a full context window and truncated output. It displays the provider's reported reset in local time when available. Confirmed quota exhaustion pauses sending, retries and queued messages for that provider. Drafts remain editable. **Actualizar** checks the account without sending a prompt. **Créditos y uso** opens the provider's usage page. **Cambiar proveedor** opens account settings.

Each command inspector can copy the invocation separately from the captured
output. If the output exceeds the capture limit, the disclosure identifies it
as truncated. The turn header shows its status and, when available, duration.
Historical turns start collapsed, and local history retains metadata rather than
captured tool output.

## Review modified files

The composer previews up to three files that Git tracked when the current turn began. Git ignore rules exclude files from the review, including force-added files and matching paths in saved turns. Use **Mostrar más**
to expand the list or use the header chevron to collapse the whole card. Known
change types appear beside the filenames. Totals appear when every listed file
has reliable line counts. **Ver diff parcial** opens the changes detected so far
while the turn is running. Completed reviews with more than five files start
collapsed. Older turns offer their recorded capture in the transcript.

**Ver cambios** opens the native VS Code diff editor for files
with Git changes or complete text captures. The Git view compares HEAD with
the working tree and can include existing edits in the same files. Historical
turns open their recorded captures. If no comparable contents are available,
the editor opens a read-only report of the changes the provider supplied.

**Revertir** in the header applies to the turn’s displayed file set. The floating file menu opens the workspace file, copies its path or patch when available, and offers individual restoration when eligible. Restoration is available for existing workspace text files with complete
snapshots and absolute paths. AI-CORE checks that the current text still matches
the reported after state. It restores the prior text in the editor for review
before saving. **Rehacer** reapplies the captured result. Use the actions in the expanded historical turn for earlier changes in this session. Added, deleted and renamed files require separate review.

Captures use local UTF-8 files of at most 512 KiB, up to 1,500 candidates and a 24 MiB baseline budget per workspace folder selected for a turn. AI-CORE retains up to 200 changed pairs within 24 MiB in memory. Dirty files, concurrent editor changes, symlinks and binary files are excluded from local checkpoints. Changes observed solely by the file watcher are review-only. An external process writing to the same file during a turn can still affect the capture. Review the diff before confirming.

## Continue a conversation

Choose **Cambiar de proveedor** from a saved conversation's menu or from **?** in an open conversation. Choose a provider with a configured account. The same chat keeps its messages and draft and shows the new provider alongside its original provider. The next message starts a session with the selected provider using the chat's text context. Finish the active turn and clear the chat's queue before switching.

After a turn finishes, open **⋯** in the conversation heading. These actions work with Codex, Claude Code and GitHub Copilot.

- **Continuar con otro agente** lets you select a different provider. Review the new draft before sending it. AI-CORE extracts the objective, recent messages, changed paths, recognizable checks and possible remaining work locally. The summary can miss details. Attach files again if needed. The original conversation keeps its draft.
- **Abrir en un worktree** shows the branch, commit and destination for the active workspace folder. Confirm to create a sibling Git worktree on a new branch and open a separate window with the same provider. The new checkout starts at HEAD. Uncommitted edits stay in the original folder. Review the draft against the new checkout before sending. The window transfer uses temporary local storage for up to ten minutes, even with history disabled.

Select a photo in the composer to enlarge it. Use the arrows to browse photos that extend beyond the visible row, or the close button to remove a photo.

## Turn notifications

Finished turns share the **Completado** label and show their duration. It includes a file count when changes were recorded and the latest verified Node test pass count when complete output is available. If you scroll up during a turn, **Ver último resumen** jumps to the summary. With local history enabled, the summary and unread marker survive reloads. Restoring history does not send notifications.

The AI-CORE view badge counts unread conversations and identifies pending approvals in its tooltip. Enable `aiCore.turnStatusInTitle` in VS Code to show the status next to the view title.

Queued messages run automatically with the permissions chosen for each message.

## Context and recovery

With **Guardar historial local** enabled, eligible captures linked to saved chat records survive a restart for up to seven days within the same 200-pair and 24 MiB limits. Open a saved turn to review or revert its files. Save a reverted file to make **Rehacer** available after restart. AI-CORE checks the current file before editing. Disabling local history clears stored captures.

Open the context ring beside the three-dot menu in the conversation header to inspect reported tokens. The local summary contains editable extracts of the first and most recent messages. **Compactar contexto** keeps the transcript and starts a fresh session on the next send with the summary as prior context. **Nuevo chat con resumen** prepares an unsent draft. No summarization request is made.

AI-CORE attempts native continuation on the next explicit send for listed Codex threads, Claude sessions and Copilot sessions with ACP loading support. Ephemeral Codex sessions use bounded local history after restart. A lost connection can leave an action running remotely. Check the result before retrying.

## Queue

Queued messages are formatted before they appear. Each preview uses compact chips for
available context. Previews show up to two lines and can be expanded on demand.
Drag the grip or use **Subir**, **Bajar** or **Alt** with an arrow key to reorder.
With two or more messages, the queue defaults to collapsed. Use the header to open or close it. Adding a message reapplies the default unless an inline edit is in progress. **Enviar ahora** moves
the selected message to the front and requests that the active turn stop, if
needed. The next request waits for the current turn to close. Inline edits stay in place,
and **Enter** inserts a new line. Use **Guardar** or **Ctrl+Enter** (**Cmd+Enter** on macOS) to save. **Cancelar** or **Esc** discards the edit and keeps the original message. Outside the editor, **Cancelar** in the message menu removes it from the queue and offers **Deshacer** for six seconds.

The file review also includes filesystem changes observed in the open workspace
while a turn runs. These may include concurrent edits when the provider supplies no
matching file-change event. A detected file
can be reviewed by path, while line counts, patch content and revert controls
require provider data. Git metadata and dependency directories are excluded
from filesystem observation.
