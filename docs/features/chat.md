# Chat and providers

## Choose a provider and sign in

In the AI-CORE sidebar, open **Ajustes** from the gear or the provider name in the header. Under **Cuenta**, choose Codex, Claude Code or GitHub Copilot to view that provider's account and available quota. **Activo en el chat** identifies the provider currently used by the sidebar. Use **Guardar cambios** to switch the chat to the selected provider.

You can sign in or sign out of the selected account before saving the provider selection. Session actions open the provider CLI in a terminal. For Copilot, **Cerrar sesi?n** opens the CLI so you can run `/logout`. Closing the terminal refreshes that provider's account.

| Provider | Account and runtime | Model and permission controls |
| --- | --- | --- |
| Codex | Reads the App Server account. Can use the binary bundled with the Codex extension. | Models and effort reported by App Server. Manual approval, automatic review or full access. |
| Claude Code | Requires its CLI. Reads the account from `claude auth status`. | Sonnet, Opus and Haiku aliases, supported effort levels and native CLI permission modes. |
| GitHub Copilot CLI | Requires an ACP-capable CLI. Use **Ver o cambiar cuenta en Copilot CLI** for native account management. | Models when advertised by the ACP session. Permission defaults come from Copilot CLI. |

If executable discovery fails, set `aiCore.codexExecutable`, `aiCore.claudeExecutable` or `aiCore.copilotExecutable` to an absolute path in VS Code user settings.

## Manage plans and credits

The selected provider's **Cuenta** card has browser shortcuts for account settings, plans and additional usage. The provider handles plan changes and payments on its website.

| Provider | Subscription | Additional usage |
| --- | --- | --- |
| Codex | ChatGPT plans | ChatGPT **Settings ? Usage** for eligible credit purchases. [OpenAI credit and usage guide](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business) |
| Claude Code | Claude **Settings ? Billing** | Claude **Settings ? Usage** for subscription usage credits. [Claude usage credits guide](https://support.claude.com/en/articles/12429409-manage-usage-credits-for-paid-claude-plans) |
| GitHub Copilot | GitHub **Billing and licensing** | GitHub billing budgets for additional metered AI usage. [GitHub budget guide](https://docs.github.com/en/billing/how-tos/set-up-budgets) |

When Codex or Claude Code reports API authentication, the credit shortcut opens its separate API billing portal. Managed plans may require a billing administrator.

## Compose and follow a response

The message field grows as you type. Attachments and permissions sit on the left of the bottom row. On the right, the model button shows the current model and available reasoning effort. Click it to change either setting. The send or stop button sits beside it.

The Codex selectors display the default model and reasoning effort when the App Server reports them.

- Press **Enter** to send or **Shift+Enter** for a new line. Use the stop button to keep a partial response and end generation.
- The turn status shows when VS Code is waiting for approval or an answer. At the end, the send button returns and the turn shows its result and elapsed time. The transcript keeps its scroll position.
- **Actividad del turno** shows a single step and failure count. Failed rows appear first and open the activity list when a turn ends. Select **Solo fallos** to filter the list. Consecutive successful commands share a collapsed row with their total duration when known. Each command shows a short title, its exit code and its duration when reported.
- Expand a command to see its invocation and a preview of up to three output lines. Use **Copiar comando** to copy the original invocation and **Ver salida completa** to inspect the output retained by the adapter. **Copiar error** appears on commands with a nonzero exit code.
- **Cambios en archivos** groups completed edits by path above the response. Use **Ver diff** or **Ver antes y después** when the provider supplies that data, **Revisar todos** to expand the available previews, and **Abrir archivo** to open a file in VS Code. Line counts and change status appear when reported. This card reviews edits the provider has already applied.
- Standalone Markdown image links with image syntax can display a compact thumbnail for PNG, JPEG, GIF and WebP files up to 2 MiB inside a local workspace folder. Select the caption path to open the image in VS Code.
- In **Ajustes → Notificaciones al finalizar un turno**, choose **Activadas**, **Solo en segundo plano**, or **Desactivadas**, then select **Guardar cambios**. Background notifications require a turn of at least 15 seconds that ends while VS Code is unfocused. This control uses the same `aiCore.turnNotifications` preference as VS Code Settings.
- While a turn streams, keep drafting in the composer. Press **Enter** or select **Encolar** to add the message to the current conversation's queue. Queued instructions run one at a time after the preceding turn closes. Change the model or reasoning effort while a turn is running to use that choice on the next message you add to the queue. Each queued message retains its selection. The queue holds up to eight messages and stays in the sidebar session.
- Use **Subir**, **Bajar**, **Editar** or **Cancelar** on a pending message. Editing changes its text and keeps its attachments. **Redirigir** puts the new instruction first and requests cancellation of the active turn. AI-CORE waits for the provider to close that turn before starting the next one.
- After a manual stop, a failed turn or an unconfirmed cancellation, AI-CORE keeps the queue paused. Review the last turn and select **Reanudar cola** when it is safe to continue. Claude Code stops its CLI process and requires this confirmation after cancellation. A queued or redirected instruction starts a new turn with a transition in **Actividad del turno**.
- At the end of a turn, the transcript follows the latest result when you are already near the bottom. If the conversation finished in the background, it opens at the latest result.
- Open **+** to attach files or the editor selection. You can also paste images and drop supported files onto the composer. When the provider identifies a text-only model, image attachments are unavailable for that model. Remove previews before sending as needed.
- Under **+**, choose **Añadir archivo de una pestaña abierta** to select a text file from any editor group. The attachment captures the editor contents, including unsaved edits, and counts toward the three-item text context limit.
- Read Markdown and tool activity in the transcript. Use **Copiar código** or **Guardar código** for a code block. Token and cost fields appear when reported.
- Hover over a message or tab to its actions to reveal the controls below it. New user messages show their send time there.

- Hover over a web or file link, or focus it with the keyboard, to see its destination. File links open in VS Code. Relative paths resolve from the active workspace directory.
- Use **Preparar reintento** after a failed, interrupted or truncated turn. Edit a message in a branch or use **Regenerar** to create an alternate response.
- Add instructions when starting a new Codex or Claude conversation. The endpoint and other provider-specific defaults come from the provider configuration.

## Generación de output en Codex (VS Code y CLI)

La salida de Codex es un flujo de eventos del agente. En un mismo turno, Codex puede responder en Markdown, ejecutar comandos y escribir archivos. El hilo reúne la respuesta y la actividad del turno.

### Texto enriquecido, referencias y planes

- Las respuestas y los planes usan Markdown con encabezados, listas, énfasis y tablas.
- Las rutas y líneas pueden aparecer como enlaces al espacio de trabajo. En CLI pueden verse marcas de cita sin interpretar, como `:codex-file-citation{...}`.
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

The sidebar opens on the selected provider's history. The transcript scrolls independently of the composer. Pinned conversations appear first. The list shows recent activity and a message preview, with indicators for drafts, archived conversations and turns in progress. Search by title or message text, or enable **Mostrar archivadas**. Use **Nueva conversación** to start a clean thread. Your first sent message adds the thread to history and supplies its initial title.

Use the back button or **Alt+Left** to return to the list. The history keeps its filters and scroll position. A response keeps running in its original thread, where you can reopen it to see progress. The history card for the active turn shows **Detener**. If filters hide that card, the action is available below the search filters. The sidebar accepts one generation at a time.

Drafts and transcript positions are kept while the sidebar session is open. An unsent draft from a new thread appears under **Borradores sin enviar**. Use a conversation's menu to rename, pin, archive, duplicate, export to Markdown or JSON, or delete it after confirmation. The local history card menu offers rename, pin, archive, duplicate and delete. Each card shows a two-line plain-text preview, a relative date with the exact timestamp on hover, and any queue or activity state. The list shows its result count. Use **Esc** or the clear button to reset the search.

AI-CORE loads saved conversations for the selected provider when the sidebar opens. **Guardar historial local** is enabled by default for a workspace without a saved preference. Change it in **Ajustes** and select **Guardar cambios**.

Codex also lists up to 50 recent native conversations per local workspace folder. Select one to load up to its latest 30 turns. The first follow-up resumes that Codex session. Native session metadata and retention stay with Codex. Claude Code and GitHub Copilot display AI-CORE's local history. See the [rules and limits](../BUSINESS_RULES.md) and [storage reference](../DATA_CONTRACTS.md).


## Account quota

Open **Ajustes** to see **Uso de cuota** directly below the account. Codex, Claude Code and Copilot CLI use the
same three rows for short-term, long-term and extra capacity. The initial route
uses the short window when both included windows have capacity. An exhausted
included window blocks that route. The meter shows an extra route when the
provider reports usable extra capacity. Percentages from different periods stay
separate. Expired readings remain unconfirmed until the provider supplies fresh data.
The header badge shows a reported credit balance or the lowest remaining percentage
from current periods. Hover over or focus the badge to see the quota breakdown and
reported reset times. Its color warns when quota is low or exhausted.

Codex and Claude Code update the badge when their session reports quota changes.
Codex and Copilot also refresh after a turn and every 30 seconds while the sidebar
is visible. The badge uses reported values from the provider.
Extra credits display as a balance when the provider supplies no percentage.

Codex supplies rolling limits and may report a credit balance. Claude Code reports
the rolling windows observed in the chat. Copilot CLI shows its account allowance
under long-term quota. Slots without a known reading display **Sin datos**.


## Default approvals

Choose the default approval mode for your provider in **Ajustes ? Preferencias** and
select **Guardar cambios**. The preference is stored in VS Code and applies to
chats that have no explicit selection. A selection made from the chat composer
takes precedence for that chat during the sidebar session. Copilot can use its native CLI settings, assisted approval or allow-all.
Changing the Copilot default restarts the ACP connection before the next turn.


## Turn activity

The activity accordion appears above the assistant response. While the turn runs,
it shows the current step when available. At the end it becomes the turn?s single
completion summary and shows the total duration.
The activity groups contain command statuses, output and available details. The header starts collapsed
and respects a manual selection. An approval request or the first tool failure
can reopen the affected group.
VS Code presents the approval decision through its native prompt.

Each command inspector can copy the invocation separately from the captured
output. If the output exceeds the capture limit, the disclosure identifies it
as truncated. **Detalles del turno** shows available usage and changed paths.
Historical turns start collapsed, and local history retains metadata rather than
captured tool output.

## Review modified files

The composer previews up to three files for the current turn. Use **Mostrar m?s**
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

**Revertir** in the footer applies to the turn?s displayed file set. The floating file menu opens the workspace file, copies its path or patch when available, and offers individual restoration when eligible. Restoration is available for existing workspace text files with complete
snapshots and absolute paths. AI-CORE checks that the current text still matches
the reported after state. It restores the prior text in the editor for review
before saving. Added, deleted and renamed files require separate review.


Queued messages are formatted before they appear. Each preview shows its queue position and uses compact chips for
available context. Previews show up to two lines and can be expanded on demand.
Drag the grip or use **Subir**, **Bajar** or **Alt** with an arrow key to reorder.
With two or more messages, the queue defaults to collapsed. Use the header to open or close it. Adding a message reapplies the default unless an inline edit is in progress. **Enviar ahora** moves
the selected message to the front and requests that the active turn stop, if
needed. The next request waits for the current turn to close. Unsafe or
unconfirmed interruptions keep the queue paused. Inline edits stay in place,
and **Esc** exits without saving. **Cancelar** removes the message from the queue and offers **Deshacer** for six seconds.


The file review also includes filesystem changes observed in the open workspace
while a turn runs. These may include concurrent edits when the provider supplies no
matching file-change event. A detected file
can be reviewed by path, while line counts, patch content and revert controls
require provider data. Git metadata and dependency directories are excluded
from filesystem observation.
