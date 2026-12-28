# Chat and providers

## Choose a provider and sign in

In the AI-CORE sidebar, open **Ajustes** from the gear or the provider name in the header. Choose Codex, Claude Code or GitHub Copilot, then use **Guardar cambios** to apply your preference. The account card shows the active provider's status, account name and plan when reported. Sign-in opens the provider CLI in a terminal. Refresh the account after authentication if needed.

| Provider | Account and runtime | Model and permission controls |
| --- | --- | --- |
| Codex | Reads the App Server account. Can use the binary bundled with the Codex extension. | Models and effort reported by App Server. Manual approval, automatic review or full access. |
| Claude Code | Requires its CLI. Reads the account from `claude auth status`. | Sonnet, Opus and Haiku aliases, supported effort levels and native CLI permission modes. |
| GitHub Copilot CLI | Requires an ACP-capable CLI. Use **Ver o cambiar cuenta en Copilot CLI** for native account management. | Models when advertised by the ACP session. Permission defaults come from Copilot CLI. |

If executable discovery fails, set `aiCore.codexExecutable`, `aiCore.claudeExecutable` or `aiCore.copilotExecutable` to an absolute path in VS Code user settings.

**Ajustes** shows the percentage available for the first current quota period with a reported limit. Open **Uso de cuota** for period details. Codex fetches its current rolling limits and GitHub Copilot queries the signed-in account using the CLI's `account.getQuota` RPC. Claude Code shows the latest percentages received during chat for windows that have yet to reset. **Consultar /usage en Claude Code** opens the native CLI for a current reading. The dialog shows the percentage, numeric allowance and reset time when the provider supplies them.

A red exclamation badge appears on **Ajustes** when any current quota window for the active account is at least 90% used. The badge updates when the account loads, after a chat turn and when the dialog opens.

Use the arrows in the quota dialog to switch periods when the provider reports more than one.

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
- While a turn streams, keep drafting in the composer. Press **Enter** or select **Encolar** to add the message to the current conversation's queue. Queued instructions run one at a time after the preceding turn closes. The queue holds up to eight messages and stays in the sidebar session.
- Use **Subir**, **Bajar**, **Editar** or **Cancelar** on a pending message. Editing changes its text and keeps its attachments. **Redirigir** puts the new instruction first and requests cancellation of the active turn. AI-CORE waits for the provider to close that turn before starting the next one.
- After a manual stop, a failed turn or an unconfirmed cancellation, AI-CORE keeps the queue paused. Review the last turn and select **Reanudar cola** when it is safe to continue. Claude Code stops its CLI process and requires this confirmation after cancellation. A queued or redirected instruction starts a new turn with a transition in **Actividad del turno**.
- At the end of a turn, the conversation scrolls to the latest result. If the conversation was in the background, it opens at the latest result.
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

Use the back button or **Alt+Left** to return to the list. The history keeps its filters and scroll position. A response keeps running in its original thread, where you can reopen it to see progress. The history also offers a stop button. The sidebar accepts one generation at a time.

Drafts and transcript positions are kept while the sidebar session is open. An unsent draft from a new thread appears under **Borradores sin enviar**. Use a conversation's menu to rename, pin, archive, duplicate, export to Markdown or JSON, or delete it after confirmation. The history menu offers rename, pin, archive and delete.

AI-CORE loads saved conversations for the selected provider when the sidebar opens. **Guardar historial local** is enabled by default for a workspace without a saved preference. Change it in **Ajustes** and select **Guardar cambios**.

Codex also lists up to 50 recent native conversations per local workspace folder. Select one to load up to its latest 30 turns. The first follow-up resumes that Codex session. Native session metadata and retention stay with Codex. Claude Code and GitHub Copilot display AI-CORE's local history. See the [rules and limits](../BUSINESS_RULES.md) and [storage reference](../DATA_CONTRACTS.md).
