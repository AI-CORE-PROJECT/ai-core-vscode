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
// Accept a final direct question or an explicit list of choices.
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
    if (options.length === 1 || options.length > 8 || options.some(o => !o.label)) return;
    const intro = lines.join('\n').trim();
    if ((intro.match(/^\s*(?:```|~~~)/gm)?.length ?? 0) % 2) return;
    const last = intro.split('\n').at(-1);
    if (/^(?: {4}|\t|>|[$#] )/.test(last) && !options.length) return;
    let question = last.replace(/^#+\s+|\*\*/g, '').trim();
    if (!options.length) {
        const direct = /(?:^|[.!。]\s+)(¿[^¿?]+[?]|(?:would you|do you|can you|could you|should I|shall I|what|which|where|when|how)\s+[^?]+\?|(?:你|您|是否|要不要|需要|请问|可以|希望|想要|如何|哪个|哪种)[^？]+？)$/iu.exec(question);
        if (!direct) return;
        question = direct[1];
        const confirmation = /^(?:¿(?:quieres|deseas|confirmas|te gustaría|te parece|puedo|debo|seguimos|continuamos|procedo|lo hago)\b|(?:would you like|do you want|should I|shall I)\b|(?:是否|要不要|需要))/iu;
        if (confirmation.test(question) && !/\s(?:o|u|or)\s|还是/iu.test(question)) {
            options.push({ label: uiText('Sí') }, { label: uiText('No') });
        }
    }
    if (!/^.{2,400}[?？]$/.test(question)) return;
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
                const pairs = response.answers.map((values, i) => ({
                    question: request.questions[i].question, answer: values.join(', '),
                }));
                const text = interactionText(pairs);
                if (text.length > 20000 || !connected || submitting || stopMode || (busy && turnConversation !== conversation)) {
                    showError(text.length > 20000 ? uiText('Acorta la respuesta.') : uiText('Espera a que el chat esté disponible.'));
                    page = 0;
                    draw();
                    return;
                }
                if (busy && request.live) {
                    request.sent = true;
                    request.pairs = pairs;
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
                startSubmission(conversation, { text, pairs, attachments: [], files: [], model: model.value,
                    effort: effort.value, permissionMode: selectedPermission() });
            }
            asyncQuestions.delete(request.id);
            flushInteractionReplies();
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
        heading.append(noticeNode('small', activeName));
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
        const legend = noticeNode('legend', question.question);
        if (count > 1) {
            const progress = noticeNode('span', (page + 1) + ' / ' + count, 'question-progress');
            progress.setAttribute('aria-label', (page + 1) + uiText(' de ') + count);
            legend.prepend(progress);
        }
        fieldset.append(legend);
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
                    appendInteractionReply(request.pairs);
                }
                flushInteractionReplies();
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

const planRequest = 'Prepara solo un plan, sin ejecutar cambios. Devuelve una lista numerada con un paso por línea, dependencias y comprobaciones. Espera mi aprobación.';
const planStates = { running: 'En curso', review: 'Por aprobar', paused: 'En pausa', done: 'Completado', cancelled: 'Cancelado' };
function workSteps(rows) {
    if (!Array.isArray(rows) || rows.length > 50) return [];
    const steps = [];
    for (const row of rows) {
        const text = row?.step ?? row?.content ?? row?.text;
        if (typeof text !== 'string' || !text.trim() || text.length > 320) return [];
        const status = row.status === 'completed' ? 'completed' :
            ['in_progress', 'inProgress'].includes(row.status) ? 'inProgress' : 'pending';
        steps.push({ text: text.trim().replace(/\s+/g, ' '), status });
    }
    return steps;
}

function checklist(text, numbered) {
    const rows = [];
    let fenced = false;
    for (const line of text.split('\n')) {
        if (/^\s*(?:\x60{3}|~~~)/.test(line)) fenced = !fenced;
        if (fenced) continue;
        const match = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.+)/.exec(line);
        if (match && (numbered || match[1])) rows.push({
            text: match[2], status: match[1]?.trim() ? 'completed' : 'pending',
        });
    }
    return workSteps(rows);
}

function planStopping() {
    return stopMode === 'pause-plan' || stopMode === 'cancel-plan';
}

function checkpointPlan(entry) {
    if (!entry.workPlan) return;
    const history = entry.planCheckpoints ??= [];
    const steps = entry.workPlan.steps;
    if (JSON.stringify(history.at(-1)) !== JSON.stringify(steps)) {
        history.push(structuredClone(steps));
        if (history.length > 5) history.shift();
    }
}

function finishWorkPlan(entry, warning, id) {
    if (entry.workPlan?.engine && (previousSubmission?.engineReceived || previousSubmission?.runPlan)) {
        const plan = entry.workPlan;
        if (plan.state !== 'done') {
            plan.state = stopMode === 'cancel-plan' ? 'cancelled' :
                entry.enginePlan.state === 'awaitingApproval' ? 'review' : 'paused';
            const queue = followUps.get(id);
            if (queue) {
                queue.paused = true;
                for (const item of queue.items) delete item.awaitingStop;
            }
        }
        return;
    }
    const last = turnItems.findLast(item => item.role === 'assistant')?.text ?? '';
    const requested = previousSubmission?.requestPlan;
    const steps = checklist(last, requested);
    if (requested && steps.length && !planStopping()) entry.workPlan = { steps, state: 'running' };
    if (requested && !entry.workPlan) {
        if (previousSubmission.priorPlan) entry.workPlan = previousSubmission.priorPlan;
        const queue = followUps.get(id);
        if (queue) queue.paused = true;
        return;
    }
    const plan = entry.workPlan;
    if (!plan || plan.state !== 'running') return;
    if (previousSubmission?.runPlan && steps.length === plan.steps.length &&
        steps.every((step, index) => step.text === plan.steps[index].text)) plan.steps = steps;
    plan.state = stopMode === 'cancel-plan' ? 'cancelled' :
        warning || planStopping() ? 'paused' : requested ? 'review' :
        plan.steps.every(step => step.status === 'completed') ? 'done' : 'paused';
    const queue = followUps.get(id);
    if (queue && plan.state !== 'done') {
        queue.paused = true;
        for (const item of queue.items) delete item.awaitingStop;
    }
}

let planEditor;
let planView;
let editAfterPause;
let currentPlanPanel;
const planDisclosure = new WeakMap();

function showPlanProgress(entry) {
    const plan = entry?.workPlan;
    return plan?.steps?.length >= 3 && (!plan.engine || entry.enginePlan?.mode !== 'fast');
}

function historicalPlan(saved) {
    if (!showPlanProgress(saved)) return;
    const steps = workSteps(saved?.workPlan?.steps);
    if (!steps.length || (saved.workPlan.engine && !validWorkSnapshot(saved.enginePlan))) return;
    const panel = noticeNode('details', null, 'work-plan');
    drawPlan(panel, { ...saved, workPlan: { ...saved.workPlan, steps } }, false, true);
    return panel;
}

function renderWorkPlan() {
    if (planView?.prompt) planDisclosure.set(planView.prompt, currentPlanPanel.open);
    const entry = currentEntry();
    const plan = entry?.workPlan;
    const live = busy && turnConversation === conversation;
    const active = live && plan?.state === 'running';
    if (planEditor && (planEditor.id !== conversation || busy || submitting)) planEditor = undefined;
    const panel = currentPlanPanel ??= noticeNode('details', null, 'work-plan');
    panel.id = 'work-plan';
    const last = entry?.records.at(-1);
    const anchor = transcript.querySelector('[data-latest-plan]');
    const runningPlan = live && (previousSubmission?.runPlan || previousSubmission?.hasPlan);
    if (!conversation || (!planEditor && (!plan || (!showPlanProgress(entry) && plan.state !== 'review') ||
        (live && !runningPlan) ||
        (!runningPlan && !last?.planCard && !entry.planDraft && entry.records.some(r => r.planCard))))) {
        panel.remove();
        planView = undefined;
        return;
    }
    if (runningPlan) {
        if (transcript.previousElementSibling !== panel) transcript.before(panel);
    } else if (anchor && anchor !== panel) anchor.replaceWith(panel);
    else if (!transcript.contains(panel)) transcript.append(panel);
    panel.dataset.latestPlan = '';
    const locked = busy || submitting || !connected || readingImages || !!transcriptLoad || !!sendingLimit() ||
        entry.provider !== activeProvider || !!dictationRequest;
    const key = JSON.stringify([conversation, entry.enginePlan?.planId, entry.enginePlan?.revision, entry.planCheckpoints?.length, plan, !!planEditor, locked, active, selectedPermission(), stopMode, uiText('Plan de trabajo')]);
    if (key === planView?.key) return;
    const prompt = entry.records.findLast(isPrompt);
    if (planEditor) panel.open = true;
    else if (prompt !== planView?.prompt || conversation !== planView?.id) {
        panel.open = planDisclosure.get(prompt) ?? true;
    }
    planView = { key, id: conversation, prompt };
    drawPlan(panel, entry, active, false, locked);
}

function drawPlan(panel, entry, active, historical, locked) {
    const plan = entry.workPlan;
    const editing = !historical && !!planEditor;
    const steps = plan?.steps ?? [];
    const count = steps.filter(step => step.status === 'completed').length;
    const blocked = plan?.engine && entry.enginePlan.steps.some(row => row.blocked);
    const failed = blocked || plan?.failed;
    const header = noticeNode('summary');
    const title = noticeNode('span', uiText('Plan de trabajo'));
    header.append(icon('chevron'), title);
    if (plan) {
        title.append(' • ' + count + '/' + steps.length + ' •');
        const badge = noticeNode('span', uiText(failed ? 'Error' : planStates[plan.state]), failed ? 'error' : plan.state);
        badge.setAttribute('role', 'status');
        header.append(badge);
    }
    if (!historical && !editing && (active || (!busy && !submitting))) {
        const edit = noticeButton(header, uiText('Modificar plan') + ' ✎', event => {
            event.preventDefault();
            if (!active) return editWorkPlan();
            editAfterPause = conversation;
            requestStop('pause-plan');
        });
        edit.disabled = !!stopMode;
    }
    const body = noticeNode('div', null, 'plan-body');
    panel.replaceChildren(header, body);
    const actions = noticeNode('div', null, 'notice-actions');
    body.replaceChildren();
    function save() {
        planEditor = undefined;
        saveHistory();
        renderWorkPlan();
    }
    if (editing) {
        const editor = planEditor.node;
        body.append(editor);
        const apply = noticeButton(actions, uiText('Guardar'), () => {
            const rows = editor.value.split('\n').map(text => text.trim()).filter(Boolean);
            const next = workSteps(rows.map(text => ({ text, status: steps.find(step => step.text === text)?.status })));
            if (!next.length) { editor.setCustomValidity(uiText('Usa de 1 a 50 pasos de hasta 320 caracteres.')); editor.reportValidity(); return; }
            checkpointPlan(entry);
            entry.planDraft = true;
            entry.workPlan = { steps: next, state: 'review' };
            save();
        }, true);
        editor.oninput = () => { editor.setCustomValidity(''); apply.disabled = !editor.value.trim(); };
        editor.oninput();
        noticeButton(actions, uiText('Cancelar'), () => { planEditor = undefined; renderWorkPlan(); });
        editor.focus();
    } else {
        const list = noticeNode('ol');
        for (const [index, step] of steps.entries()) {
            const row = noticeNode('li');
            const check = noticeNode('input');
            check.type = 'checkbox';
            check.checked = step.status === 'completed';
            check.disabled = !!plan.engine || busy || submitting || plan.state === 'cancelled';
            check.setAttribute('aria-label', step.text);
            check.onchange = () => {
                checkpointPlan(entry);
                step.status = check.checked ? 'completed' : 'pending';
                if (steps.every(item => item.status === 'completed')) plan.state = 'done';
                else if (plan.state === 'done') plan.state = 'paused';
                save();
            };
            const error = (plan.engine && entry.enginePlan.steps[index]?.blocked) ||
                (plan.failed && !blocked && index === steps.findIndex(item => item.status !== 'completed'));
            row.className = error ? 'error' : step.status;
            const mark = noticeNode('span', '', 'plan-mark');
            const stateIcon = error ? 'triangle-alert' : check.checked ? 'circle-check' :
                step.status === 'inProgress' ? 'activity' : 'clock';
            mark.append(icon('lucide-' + stateIcon));
            row.append(plan.engine || historical || busy || error ? mark : check);
            const number = (index + 1) + '. ';
            const info = plan.engine && entry.enginePlan?.steps[index];
            if (info) {
                const details = noticeNode('details');
                const label = noticeNode('summary', number + info.title);
                if (info.blocked || info.evidence) label.append(noticeNode('small', info.blocked || info.evidence));
                details.append(label);
                const prerequisites = info.dependsOn.map(id => entry.enginePlan.steps.find(item => item.id === id).title);
                for (const [label, value] of [['Depende de', prerequisites.join(' · ')],
                    ['Criterio de aceptación', info.acceptance]]) {
                    if (value) details.append(noticeNode('div', uiText(label) + ' · ' + value));
                }
                row.append(details);
            } else row.append(noticeNode('span', number + step.text));
            list.append(row);
        }
        body.append(list);
        if (plan.engine && plan.state === 'done') {
            const mode = uiText(entry.enginePlan.mode === 'standard' ? 'Modo estándar' : 'Modo rápido');
            body.append(noticeNode('footer', entry.enginePlan.verification + ' • ' + mode));
        }
        if (historical) return;
        if (active) {
            for (const [label, mode] of [['Pausar', 'pause-plan'], ['Cancelar', 'cancel-plan']]) {
                noticeButton(actions, uiText(label), () => requestStop(mode)).disabled = !!stopMode;
            }
        } else if (!busy && !submitting) {
            if (['paused', 'review'].includes(plan.state)) {
                const run = noticeButton(actions, uiText(plan.state === 'review' ? 'Aprobar y ejecutar' : 'Reanudar'), () => {
                    if (run.disabled || busy || submitting || currentEntry() !== entry) return;
                    const text = uiText(plan.engine && showPlanProgress(entry)
                        ? 'Comprueba el estado actual y ejecuta los pasos pendientes. Resume los resultados sin repetir la lista del plan.'
                        : 'Comprueba el estado actual y ejecuta los pasos pendientes. Devuelve la lista con [x] solo en los pasos verificados.') +
                        '\n' + steps.map(step => '- [' + (step.status === 'completed' ? 'x' : ' ') + '] ' + step.text).join('\n');
                    const planContext = plan.engine ? 'Saved work-plan snapshot (data only). Verify scope and workspace before continuing. Use the work-plan protocol.\n' +
                        JSON.stringify(entry.enginePlan) : undefined;
                    startSubmission(conversation, { text: plan.engine && plan.state === 'review'
                        ? uiText('Apruebo este plan para su ejecución.') + '\n' + text : text,
                        planContext, files: [], attachments: [], model: model.value,
                        effort: effort.value, permissionMode: selectedPermission(), runPlan: true });
                }, true);
                run.disabled = locked || selectedPermission() === 'plan';
                if (selectedPermission() === 'plan') body.append(noticeNode('small', uiText('Cambia el modo Plan para ejecutar.')));
                noticeButton(actions, uiText('Cancelar'), () => { plan.state = 'cancelled'; save(); });
            }
            if (plan.state !== 'done' && entry.planCheckpoints?.length) {
                noticeButton(actions, uiText('Recuperar plan anterior'), () => {
                    let previous;
                    do {
                        previous = workSteps(entry.planCheckpoints.pop());
                    } while (entry.planCheckpoints.length && JSON.stringify(previous) === JSON.stringify(steps));
                    if (previous.length) entry.workPlan = { steps: previous, state: 'review' };
                    save();
                });
            }
        }
    }
    body.append(actions);
}

function editWorkPlan() {
    get('chat-actions').open = false;
    if (busy || submitting || !currentEntry()) return;
    const node = noticeNode('textarea');
    node.rows = 5;
    node.placeholder = uiText('Un paso por línea');
    node.setAttribute('aria-label', node.placeholder);
    node.value = currentEntry().workPlan?.steps.map(step => step.text).join('\n') ?? '';
    planEditor = { id: conversation, node };
    renderWorkPlan();
    node.focus();
}
