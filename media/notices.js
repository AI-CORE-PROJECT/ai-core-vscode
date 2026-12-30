const pendingRequests = new Map();
const asyncQuestions = new Map();
const providerBlocks = new Map();
const contextBlocks = new Set();
const outputBlocks = new Set();

function sendingLimit() {
    const block = providerBlocks.get(activeProvider);
    if (block?.kind === 'quota') return uiText('Cuota agotada');
    if (block?.resetsAt * 1000 > Date.now()) return uiText('Límite temporal');
    return '';
}

function noticeNode(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}
function noticeButton(parent, label, action, primary = false) {
    const button = noticeNode('button', label, primary ? 'notice-primary' : 'quiet');
    button.type = 'button';
    button.addEventListener('click', action);
    parent.append(button);
    return button;
}
// Only a final, explicit question followed by a short list qualifies.
// Never parse code, commands, approval events or an unfinished stream as a request.
function offerTextQuestion(chat, text) {
    if (!text || [...asyncQuestions.values()].some(q => q.chat === chat)) return;
    const lines = text.trim().split(/\r?\n/);
    const options = [];
    while (lines.length && options.length < 9) {
        const match = /^(?:[-*+] |(?:\d+|[A-H])[.)] )(.{1,180})$/i.exec(lines.at(-1));
        if (!match) break;
        options.unshift({ label: match[1].trim() });
        lines.pop();
    }
    if (options.length < 2 || options.length > 8 || options.some(o => !o.label)) return;
    const intro = lines.join('\n').trim();
    if ((intro.match(/^\s*(?:```|~~~)/gm)?.length ?? 0) % 2) return;
    const question = intro.split('\n').at(-1).replace(/^#+\s+|\*\*/g, '').trim();
    if (!/^.{2,400}\?$/.test(question)) return;
    const id = crypto.randomUUID();
    asyncQuestions.set(id, { id, kind: 'input', chat, live: false, fromText: true,
        questions: [{ question, options, other: true }] });
}

let redrawInteraction;

function showInteraction(relocalize = false) {
    const card = get('interaction-card');
    const pending = get('pending-interaction');
    const blocking = pendingRequests.values().next().value;
    const available = [...asyncQuestions.values()].filter(q => conversations.get(q.chat)?.provider === activeProvider);
    const request = blocking ?? available.find(q => q.chat === conversation) ?? available[0];
    const target = request?.chat ?? turnConversation;
    pending.hidden = !request || conversation === target;
    pending.textContent = activeName + uiText(' necesita tu respuesta · Ir al chat');
    pending.onclick = () => openConversation(target);
    const reveal = request && conversation === target &&
        (card.hidden || card.dataset.request !== request.id);
    card.hidden = !request || conversation !== target;
    if (reveal) {
        requestAnimationFrame(() => {
            if (conversation !== target || card.hidden || card.dataset.request !== request.id) return;
            scrollTranscriptToEnd();
            card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
    }
    const countWaiting = pendingRequests.size + available.length;
    const queued = card.querySelector('.interaction-queued');
    if (queued) queued.textContent = countWaiting > 1 ? '+' + (countWaiting - 1) + uiText(' en cola') : '';
    if (!request) {
        card.replaceChildren();
        delete card.dataset.request;
        redrawInteraction = undefined;
        return;
    }
    if (card.dataset.request === request.id) {
        if (relocalize) redrawInteraction?.();
        return;
    }
    card.dataset.request = request.id;
    let page = 0;
    const answers = request.savedAnswers ??= [];
    function send(response) {
        if (request.chat) {
            if (request.sent || request.chat !== conversation || !asyncQuestions.has(request.id)) return;
            if (response.answers) {
                const text = response.answers.map((values, i) =>
                    request.questions[i].question + '\n' + values.join(', ')).join('\n\n');
                if (text.length > 20000 || !connected || submitting || stopMode || (busy && turnConversation !== conversation)) {
                    showError(text.length > 20000 ? uiText('Acorta la respuesta.') : uiText('Espera a que el chat esté disponible.'));
                    page = 0;
                    draw();
                    return;
                }
                if (busy && request.live) {
                    request.sent = true;
                    request.replyText = response.answers.map(values => values.join(', ')).join('\n');
                    request.promptId = activeTurnId;
                    for (const control of card.querySelectorAll('button,input')) control.disabled = true;
                    vscode.postMessage({ type: 'async-answer', id: request.id, turn: request.turn, text });
                    return;
                }
                if (busy) {
                    page = 0;
                    draw();
                    showError('Espera a que termine el turno actual para responder.');
                    return;
                }
                startSubmission(conversation, { text, attachments: [], files: [], model: model.value,
                    effort: effort.value, permissionMode: selectedPermission() });
            }
            asyncQuestions.delete(request.id);
            showInteraction();
            showLimit();
            return;
        }
        if (request.sent || pendingRequests.get(request.id) !== request) return;
        request.sent = true;
        for (const control of card.querySelectorAll('button,input')) control.disabled = true;
        vscode.postMessage({ type: 'interaction-answer', id: request.id, ...response });
    }
    function draw(preserveInput = false) {
        const keepFocus = card.contains(document.activeElement);
        const previousField = preserveInput && card.querySelector('input[type="text"], input[type="password"]');
        const restoreInput = field => {
            if (!previousField) return;
            field.value = previousField.value;
            if (previousField === focused) {
                field.focus({ preventScroll: true });
                field.setSelectionRange(previousField.selectionStart, previousField.selectionEnd);
            }
        };
        const focused = document.activeElement;
        const approval = request.kind === 'approval';
        const question = request.questions?.[page];
        const heading = noticeNode('div', null, 'notice-heading');
        heading.append(icon(approval ? 'shield' : 'profile'),
            noticeNode('strong', approval ? uiText('Solicitud de permiso') : question.header || uiText('Tu respuesta')));
        const count = request.questions?.length;
        heading.append(noticeNode('small', count > 1 ? (page + 1) + uiText(' de ') + count : activeName));
        const body = noticeNode('div', null, 'notice-body');
        const actions = noticeNode('div', null, 'notice-actions');
        card.replaceChildren(heading, body, actions);
        const waiting = noticeNode('small', null, 'interaction-queued');
        if (countWaiting > 1) waiting.textContent = '+' + (countWaiting - 1) + uiText(' en cola');
        heading.append(waiting);
        if (approval) {
            const summary = noticeNode('div', request.title, 'interaction-summary');
            body.append(noticeNode('pre', request.details),
                noticeNode('small', uiText('Reversibilidad sin confirmar')));
            const feedback = document.createElement('input');
            feedback.type = 'text';
            feedback.maxLength = 1000;
            feedback.placeholder = uiText('Indica un ajuste al plan…');
            feedback.setAttribute('aria-label', uiText('Ajuste al plan'));
            const reject = noticeButton(actions, uiText('Rechazar'), () => send({ allowed: false }));
            const modify = noticeButton(actions, uiText('Modificar plan'), () => {
                if (!feedback.value.trim()) { feedback.focus(); return; }
                if (request.sent || !busy || stopMode || pendingRequests.get(request.id) !== request) return;
                const queue = followUps.get(turnConversation) ?? { items: [] };
                queue.items.unshift({
                    text: feedback.value.trim(), files: [], attachments: [],
                    model: previousSubmission?.model, effort: previousSubmission?.effort,
                    permissionMode: selectedPermission(), followUp: uiText('Ajuste del plan'),
                });
                followUps.set(turnConversation, queue);
                flushRecovery();
                request.sent = true;
                for (const control of card.querySelectorAll('button,input')) control.disabled = true;
                requestStop('steer');
                renderFollowUps();
            });
            const approve = noticeButton(actions, request.scope === 'turn' ? uiText('Permitir este turno') : uiText('Aprobar una vez'),
                () => send({ allowed: true }), true);
            feedback.addEventListener('input', () => { approve.disabled = !!feedback.value.trim(); });
            card.append(feedback);
            restoreInput(feedback);
            approve.disabled = !!feedback.value.trim();
            heading.after(summary);
            const toggle = noticeButton(heading, uiText('Ocultar detalles'), () => {
                body.hidden = !body.hidden;
                toggle.textContent = body.hidden ? uiText('Ver detalles') : uiText('Ocultar detalles');
                toggle.setAttribute('aria-expanded', String(!body.hidden));
            });
            toggle.setAttribute('aria-expanded', 'true');
            card.onkeydown = event => {
                if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
                const typing = event.target === feedback;
                const key = event.key.toLowerCase();
                const action = key === 'escape' ? reject : key === 'm' && !typing ? modify :
                    key === 'enter' && typing ? modify : undefined;
                if (action) { event.preventDefault(); action.click(); }
            };
            return;
        }
        card.onkeydown = null;
        const fieldset = noticeNode('fieldset');
        fieldset.append(noticeNode('legend', question.question));
        body.append(fieldset);
        const previous = answers[page] ?? [];
        const options = [];
        for (const option of question.options) {
            const row = noticeNode('label', null, 'notice-choice');
            const control = document.createElement('input');
            control.name = 'answer-' + request.id + '-' + page;
            control.type = question.multi ? 'checkbox' : 'radio';
            control.value = option.label;
            control.checked = previous.includes(option.label);
            const label = noticeNode('span', option.label);
            if (option.description) label.append(noticeNode('small', option.description));
            row.append(control, label);
            fieldset.append(row);
            options.push(control);
        }
        const free = document.createElement('input');
        if (question.other) {
            free.type = question.secret ? 'password' : 'text';
            free.autocomplete = 'off';
            free.maxLength = 12000;
            free.placeholder = options.length ? uiText('Otra respuesta…') : uiText('Escribe tu respuesta…');
            free.setAttribute('aria-label', free.placeholder);
            free.value = previous.find(answer => !options.some(o => o.value === answer)) ?? '';
            fieldset.append(free);
        }
        const values = () => [...options.filter(o => o.checked).map(o => o.value), free.value.trim()].filter(Boolean);
        noticeButton(actions, uiText('Cancelar'), () => send({}));
        if (page) noticeButton(actions, uiText('Atrás'), () => {
            answers[page--] = values();
            draw();
        });
        const next = noticeButton(actions, page + 1 === count ? uiText('Responder') : uiText('Siguiente'), () => {
            answers[page] = values();
            if (++page === count) send({ answers });
            else draw();
        }, true);
        next.disabled = !values().length;
        fieldset.addEventListener('input', event => {
            if (!question.multi) {
                if (event.target !== free) free.value = '';
                else for (const control of options) control.checked = false;
            }
            answers[page] = values();
            next.disabled = !values().length;
        });
        free.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); next.click(); }
        });
        if (keepFocus) (options[0] ?? free).focus();
        if (question.other) restoreInput(free);
    }
    redrawInteraction = () => {
        draw(true);
        if (request.sent) for (const control of card.querySelectorAll('button,input')) control.disabled = true;
    };
    draw();
    if (request.sent) for (const control of card.querySelectorAll('button,input')) control.disabled = true;
}

function quotaDeadline(windows, now) {
    const blocked = windows.filter(row => row.kind !== 'extra' && !row.unlimited &&
        row.usedPercent >= 100 && (!Number.isFinite(row.resetsAt) || row.resetsAt * 1000 > now));
    if (!blocked.length || blocked.some(row => !Number.isFinite(row.resetsAt))) return;
    return Math.max(...blocked.map(row => row.resetsAt));
}
function syncLimits(data) {
    const previous = providerBlocks.get(data.provider);
    if (data.status === 'ready') {
        const now = Date.now();
        const summary = quotaSummary(data.windows, data.recurringAllowed, now);
        const deadline = quotaDeadline(data.windows, now);
        if (summary.available === false) {
            providerBlocks.set(data.provider, { kind: 'quota', resetsAt: deadline ?? previous?.resetsAt, measured: true });
        } else if (summary.available === true && (previous?.measured || previous?.resetsAt * 1000 <= now ||
            previous?.kind === 'quota' && (previous.refreshRequested || summary.route === 'extra'))) {
            providerBlocks.delete(data.provider);
        } else if (previous?.kind === 'quota' && deadline && !previous.resetsAt) previous.resetsAt = deadline;
    }
    if (data.provider === activeProvider) {
        showLimit();
        updateControls();
        if (previous?.refreshRequested && data.status !== 'ready') {
            previous.refreshRequested = false;
            const description = get('limit-card').querySelector('.notice-description');
            if (description) description.append(uiText(' No se pudo actualizar la lectura.'));
        }
    }
}
function recordLimit(data, id) {
    if (data.truncated && !data.error && !data.limit) outputBlocks.add(id);
    else outputBlocks.delete(id);
    if (data.limit?.kind === 'context') contextBlocks.add(id);
    else if (data.limit) {
        const limit = { ...data.limit };
        if (limit.kind === 'quota') limit.resetsAt ??= quotaDeadline(accountQuotas.get(activeProvider)?.windows ?? [], Date.now());
        providerBlocks.set(activeProvider, limit);
    } else if (!data.error && !data.interrupted) {
        if (providerBlocks.get(activeProvider)?.kind !== 'quota') providerBlocks.delete(activeProvider);
        contextBlocks.delete(id);
    }
}
function showLimit() {
    const card = get('limit-card');
    const block = providerBlocks.get(activeProvider);
    const kind = block?.kind ?? (contextBlocks.has(conversation) ? 'context' : outputBlocks.has(conversation) ? 'output' : '');
    card.hidden = !conversation || !kind || (kind !== 'quota' && !get('interaction-card').hidden);
    if (card.hidden) { card.replaceChildren(); delete card.dataset.key; return; }
    const now = Date.now();
    const key = [activeProvider, kind, block?.resetsAt, conversation, interfaceLanguage].join('/');
    if (card.dataset.key !== key) {
        card.dataset.key = key;
        const title = { context: uiText('Contexto lleno'), output: uiText('Respuesta incompleta'), quota: uiText('Cuota agotada'), rate: uiText('Límite temporal') }[kind];
        const copy = noticeNode('div', null, 'notice-copy');
        copy.append(noticeNode('strong', title + ' · ' + activeName), noticeNode('div', null, 'notice-description'));
        const actions = noticeNode('div', null, 'notice-actions');
        card.replaceChildren(icon('lucide-triangle-alert'), copy, actions);
        if (kind === 'output') {
            noticeButton(actions, uiText('Preparar continuación'), () => {
                if (!input.value.trim()) {
                    input.value = uiText('Continúa desde donde se interrumpió la respuesta.');
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                }
                input.focus();
            });
        } else if (kind === 'context') {
            if (currentEntry()) noticeButton(actions, uiText('Revisar resumen'), () => get('context-picker').click());
            noticeButton(actions, uiText('Nuevo chat'), newConversation, true);
        } else {
            noticeButton(actions, uiText('Cambiar proveedor'), () => {
                setup.click();
                switchSettingsTab(settingsTabs[0]);
                provider.focus();
            }, true);
            if (kind === 'quota') noticeButton(actions, uiText('Créditos y uso'), () =>
                vscode.postMessage({ type: 'open-account-page', provider: activeProvider, page: 'credits' }));
            noticeButton(actions, uiText('Actualizar'), () => {
                block.refreshRequested = true;
                vscode.postMessage({ type: 'account-quota' });
                card.querySelector('.notice-description').textContent = uiText('Consultando cuota…');
            });
        }
    }
    const reset = block?.resetsAt;
    const description = card.querySelector('.notice-description');
    if (kind === 'output') description.textContent = uiText('Se alcanzó el límite de generación. La respuesta parcial se ha conservado.');
    else if (kind === 'context') description.textContent = uiText('La conversación supera el límite de tokens. Reduce el contexto antes de continuar.');
    else if (Number.isFinite(reset) && reset * 1000 <= now) {
        description.textContent = kind === 'quota' ? uiText('Ya pasó la hora indicada. Actualiza la cuota para comprobar si se ha repuesto.') :
            uiText('Ya pasó la hora indicada. Puedes volver a intentarlo.');
    } else if (Number.isFinite(reset)) {
        const when = new Intl.DateTimeFormat(document.documentElement.lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        description.textContent = uiText('Reposición prevista el ') + when.format(new Date(reset * 1000)) +
            ' · en ' + quotaCountdown(block, now) + '.';
    } else description.textContent = kind === 'rate' ? uiText('Espera antes de reintentar. El proveedor no indicó un plazo.') :
        uiText('El proveedor no ha indicado cuándo volverás a tener cuota.');
}
function initNotices() {
    window.addEventListener('message', ({ data }) => {
        if (data.type === 'sent') {
            for (const [id, request] of asyncQuestions) {
                if (request.chat === turnConversation && !request.live) asyncQuestions.delete(id);
            }
        } else if (data.type === 'async-question' && turnConversation && data.questions?.length) {
            const id = JSON.stringify([turnConversation, data.turn, data.item]);
            asyncQuestions.set(id, { ...data, id, kind: 'input', chat: turnConversation, live: true });
        } else if (data.type === 'async-answer-result') {
            const request = asyncQuestions.get(data.id);
            if (!request) return;
            if (data.ok) {
                asyncQuestions.delete(data.id);
                if (request.chat === turnConversation && request.promptId === activeTurnId) {
                    appendInteractionReply(request.replyText);
                }
            } else {
                request.sent = false;
                if (request.chat === conversation) showError('No se confirmó la respuesta. Revisa el turno antes de volver a enviarla.');
                const card = get('interaction-card');
                if (card.dataset.request === data.id) delete card.dataset.request;
            }
        } else if (data.type === 'interaction') pendingRequests.set(data.id, data);
        else if (data.type === 'interaction-end') pendingRequests.delete(data.id);
        else if (data.type === 'done') {
            pendingRequests.clear();
            for (const request of asyncQuestions.values()) request.live = false;
        }
        else return;
        showInteraction();
        showLimit();
    });
    setInterval(() => {
        if (!get('limit-card').hidden) { showLimit(); updateControls(); }
    }, 60000);
}
