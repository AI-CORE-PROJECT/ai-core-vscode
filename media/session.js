const get = id => document.getElementById(id);

// Recovery is independent of the transcript. Never replay a request automatically.
let recoveryTimer;
let recoveryReady = false;
let lastRecovery;
function scheduleRecovery() {
    if (!recoveryReady || historyLoading || historyError || recoveryTimer) return;
    recoveryTimer = setTimeout(flushRecovery, 200);
}
function flushRecovery() {
    clearTimeout(recoveryTimer);
    recoveryTimer = undefined;
    if (!recoveryReady || historyLoading || historyError) return;
    const pending = new Map(drafts);
    if (conversation) {
        if (input.value || attachments.length || fileContext.length) {
            pending.set(conversation, { provider: activeProvider, text: input.value, attachments, files: fileContext });
        } else pending.delete(conversation);
    }
    const running = turnConversation && previousSubmission ? {
        id: turnConversation, provider: activeProvider, submission: previousSubmission,
        messageId: conversations.get(turnConversation)?.records[previousSubmission.index]?.id,
        partial: busy ? turnItems.filter(item => item.role === 'assistant').map(item => item.text).join('\n') : '',
    } : undefined;
    const state = historyPersistent ? { drafts: [...pending], queues: [...followUps], running } : null;
    let json = JSON.stringify(state);
    if (json.length > 16000000) {
        // Keep the text, but require a new attachment before a queued prompt can run.
        const reduce = item => {
            if (!item.attachments?.length && !item.files?.length) return item;
            return { ...item, attachments: [], files: [], missingAttachments: true };
        };
        state.drafts = state.drafts.map(([id, draft]) => [id, reduce(draft)]);
        state.queues = state.queues.map(([id, queue]) => [id, { ...queue, items: queue.items.map(reduce) }]);
        if (state.running) state.running = { ...running, submission: reduce(running.submission) };
        json = JSON.stringify(state);
        if (json !== lastRecovery) showError('La sesión es demasiado grande. Los adjuntos pendientes no se guardarán.');
    }
    if (json === lastRecovery) return;
    lastRecovery = json;
    vscode.postMessage({ type: 'session-save', state });
}
function restoreSession(state) {
    if (recoveryReady) return;
    recoveryReady = true;
    if (!state || !historyPersistent) return;
    for (const [id, draft] of state.drafts ?? []) {
        if (draft.missingAttachments) draft.text = uiText('[Vuelve a adjuntar los archivos antes de enviar]\n') + draft.text;
        drafts.set(id, draft);
    }
    for (const [id, queue] of state.queues ?? []) {
        for (const item of queue.items) {
            delete item.awaitingStop;
            // Restore an unfinished inline edit in place; never send it implicitly.
        }
        queue.paused = 'Cola recuperada · Revisa antes de enviar.';
        followUps.set(id, queue);
    }
    const running = state.running;
    if (!running?.submission) return;
    const { id, submission, partial, messageId, provider } = running;
    const entry = conversations.get(id);
    if (messageId && entry?.records.at(-1)?.id === messageId) {
        if (partial) entry.records.push({ id: crypto.randomUUID(), role: 'assistant', text: partial, interrupted: true });
        entry.records.push({ role: 'tool', label: 'Estado del turno', status: uiText('Interrumpido'), detail: uiText('Conexión interrumpida') });
        turnResults.set(id, { submission, error: uiText('Sesión recuperada. Comprueba el último turno antes de continuar.') });
        saveHistory();
    } else if (!messageId || !entry?.records.some(record => record.id === messageId)) {
        if (!drafts.has(id)) drafts.set(id, { ...submission, provider });
        else {
            const queue = followUps.get(id) ?? { items: [] };
            queue.items.unshift(submission);
            queue.paused = 'Verifica si se envió el mensaje antes de continuar.';
            followUps.set(id, queue);
        }
    }
}
function initRecovery() {
    document.addEventListener('input', scheduleRecovery);
    window.addEventListener('pagehide', flushRecovery);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushRecovery(); });
}
