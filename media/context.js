function contextReading(usage) {
    const { used, size } = usage ?? {};
    if (!Number.isSafeInteger(used) || used < 0 || !Number.isSafeInteger(size) || size <= 0) return;
    return { used, size, percent: Math.min(100, Math.round(100 * used / size)) };
}

// Extract locally. The user can correct the handoff before it becomes context.
function contextDigest(entry) {
    const messages = entry.records.slice(entry.contextStart ?? 0)
        .filter(record => record.role !== 'tool' && record.text);
    const selected = messages.length > 10 ? [messages[0], ...messages.slice(-9)] : messages;
    return [entry.digest, ...selected.map(({ role, text }) =>
        (role === 'user' ? uiText('Usuario: ') : uiText('Asistente: ')) +
        (text.length > 700 ? text.slice(0, 340) + ' … ' + text.slice(-340) : text))]
        .filter(Boolean).join('\n\n').slice(-10000);
}
function handoffSummary(entry) {
    const files = new Set();
    const checks = [];
    for (const record of entry.records) {
        for (const change of record.changes ?? []) files.add(change.displayPath || change.path);
        if (record.role !== 'tool') continue;
        const command = record.heading || record.detail?.split('\n')[0] || record.label || '';
        if (/\b(test|check|lint|build|pytest|jest|vitest|tsc|verify)\b/i.test(command)) {
            const result = Number.isInteger(record.exitCode) ? uiText('salida ') + record.exitCode : record.status;
            checks.push(command.slice(0, 160) + ' · ' + (result || uiText('sin resultado')));
        }
    }
    const objective = entry.records.find(item => item.role === 'user')?.text || entry.title;
    const last = entry.records.findLast(item => item.role === 'assistant')?.text || '';
    const pending = last.split('\n').filter(line => /pendiente|falta |queda |por hacer|next step|todo\b|\[ \]/i.test(line));
    return [
        uiText('Objetivo\n') + objective.slice(0, 1000),
        uiText('Contexto\n') + contextDigest(entry),
        uiText('Archivos modificados\n') + ([...files].join('\n').slice(0, 3000) || uiText('Sin archivos registrados.')),
        uiText('Comprobaciones\n') + (checks.slice(-8).join('\n') || uiText('Sin comprobaciones registradas.')),
        uiText('Pendiente\n') + (pending.join('\n').slice(0, 1000) || uiText('Revisa el estado actual y continúa con el objetivo.')),
    ].join('\n\n');
}

let pendingDraft;
function openPendingDraft() {
    if (!pendingDraft || pendingDraft.provider !== activeProvider || historyLoading || submitting || readingImages) return;
    const id = crypto.randomUUID();
    drafts.set(id, { ...pendingDraft, attachments: [], files: [] });
    pendingDraft = undefined;
    openConversation(id);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
}

function updateContext() {
    const entry = currentEntry();
    const reading = contextReading(entry?.windowUsage);
    const button = get('context-picker');
    const full = !!entry && contextBlocks.has(conversation);
    const percent = full ? 100 : reading?.percent ?? 0;
    get('context-ring').setAttribute('stroke-dasharray', percent + ' ' + (100 - percent));
    button.title = full ? uiText('Opciones de contexto · Límite alcanzado') : reading ?
        uiText('Opciones de contexto · Última medición: ') + percent + '%' :
        uiText('Opciones de contexto · Sin medición');
    button.setAttribute('aria-label', button.title);
    for (const id of ['compact-context', 'branch-context', 'handoff-chat', 'worktree-chat']) {
        get(id).disabled = busy || submitting || readingImages || !entry?.records.length;
    }
}
function initContext() {
    const panel = get('context-menu');
    get('handoff-chat').onclick = () => {
        get('chat-actions').open = false;
        vscode.postMessage({ type: 'choose-agent', source: conversation });
    };
    get('worktree-chat').onclick = () => {
        get('chat-actions').open = false;
        vscode.postMessage({ type: 'open-worktree', text: handoffSummary(currentEntry()) });
    };
    get('branch-context').onclick = () => {
        const text = currentEntry() && contextDigest(currentEntry()).trim();
        if (!text || busy || submitting || readingImages) return;
        panel.hidePopover();
        newConversation();
        input.value = uiText('Resumen de la conversación anterior:\n') + text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
    };
    get('compact-context').onclick = () => {
        const entry = currentEntry();
        if (!entry || busy || submitting || readingImages) return;
        const summary = contextDigest(entry).trim();
        if (!summary) return;
        panel.hidePopover();
        entry.digest = summary;
        entry.contextStart = entry.records.length;
        entry.runtimeId = crypto.randomUUID();
        delete entry.resumeId;
        contextBlocks.delete(conversation);
        showLimit();
        delete entry.storedThreadId;
        saveHistory();
        updateControls();
        showError('Contexto compactado. El próximo envío iniciará una sesión con el resumen.');
    };
}
