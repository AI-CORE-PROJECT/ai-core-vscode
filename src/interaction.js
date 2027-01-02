const { randomUUID } = require('node:crypto');

// The host owns the original requests. Only use the selected decision or validated answers.
function createInteractions(publish, onWaiting = () => {}) {
    const pending = new Map();
    function ask(payload, signal) {
        if (signal?.aborted) return Promise.resolve(null);
        const id = randomUUID();
        return new Promise(resolve => {
            const cancel = () => finish(null);
            function finish(answer) {
                if (!pending.delete(id)) return;
                signal?.removeEventListener('abort', cancel);
                publish({ type: 'interaction-end', id });
                resolve(answer);
            }
            pending.set(id, finish);
            signal?.addEventListener('abort', cancel, { once: true });
            publish({ type: 'interaction', id, ...payload });
            onWaiting();
        });
    }
    async function approve(title, details, signal, scope = 'once') {
        if (!details || details.length > 200000) {
            publish({ type: 'notice', text: 'Solicitud denegada porque no se pudo mostrar completa.' });
            return false;
        }
        return (await ask({ title, details, scope, kind: 'approval' }, signal))?.allowed === true;
    }
    async function questions(items, signal, claude = false) {
        if (!Array.isArray(items) || !items.length || items.length > 32) return;
        const questions = items.map(q => ({
            header: q.header, question: q.question, options: q.options ?? [],
            other: claude || !!q.isOther || !q.options?.length,
            multi: claude && !!q.multiSelect, secret: !!q.isSecret,
        }));
        const response = await ask({ kind: 'input', questions }, signal);
        if (!Array.isArray(response?.answers) || response.answers.length !== items.length) return;
        const result = Object.create(null);
        for (const [i, q] of questions.entries()) {
            const values = response.answers[i];
            if (!Array.isArray(values) || !values.length || (!q.multi && values.length !== 1) ||
                values.some(v => typeof v !== 'string' || !v.trim() || v.length > 12000 ||
                    (!q.other && !q.options.some(o => o.label === v)))) return;
            if (claude) result[q.question] = values.join(', ');
            else result[items[i].id] = { answers: values };
        }
        const pairs = questions.flatMap((q, i) => q.secret ? [] : [{
            question: q.question, answer: response.answers[i].join(', '),
        }]);
        if (pairs.length) publish({ type: 'interaction-reply', pairs });
        return result;
    }
    async function codex(method, params, changes, signal) {
        const network = params.networkApprovalContext;
        switch (method) {
            case 'item/tool/requestUserInput':
                return { answers: await questions(params.questions, signal) ?? {} };
            case 'item/permissions/requestApproval': {
                const details = [params.reason, params.cwd, JSON.stringify(params.permissions, null, 2)].filter(Boolean).join('\n');
                const grant = await approve('Permisos para este turno', details, signal, 'turn');
                return { permissions: grant ? params.permissions : {}, scope: 'turn' };
            }
            case 'item/commandExecution/requestApproval': {
                const details = [params.command, params.cwd, network?.host, params.reason].filter(Boolean).join('\n');
                const allow = (params.command || network?.host) &&
                    await approve(network ? 'Permitir acceso a la red' : 'Ejecutar comando', details, signal);
                return { decision: allow ? 'accept' : 'decline' };
            }
            case 'item/fileChange/requestApproval': {
                const preview = changes?.map(change => {
                    const lines = (change.diff ?? '').split('\n');
                    const counts = lines.some(line => line.startsWith('@@')) ?
                        '  +' + lines.filter(line => /^\+(?!\+\+)/.test(line)).length +
                        ' −' + lines.filter(line => /^-(?!--)/.test(line)).length : '';
                    return change.path + counts + '\n' + (change.diff ?? '');
                }).join('\n\n');
                const details = [preview, params.grantRoot, params.reason].filter(Boolean).join('\n');
                const allow = (preview || params.grantRoot) && await approve('Modificar archivos', details, signal);
                return { decision: allow ? 'accept' : 'decline' };
            }
        }
    }
    async function claude(request, signal) {
        if (!request.input || typeof request.tool_name !== 'string') return false;
        if (request.tool_name === 'AskUserQuestion') {
            const answers = await questions(request.input.questions, signal, true);
            return answers ? { ...request.input, answers } : false;
        }
        const details = JSON.stringify(request.input, null, 2);
        return details.length <= 12000 && approve(request.tool_name, details, signal);
    }
    async function copilot({ toolCall, options }) {
        const allow = options?.find(o => o.kind === 'allow_once');
        const deny = options?.find(o => o.kind === 'reject_once');
        const details = JSON.stringify(toolCall?.rawInput ?? toolCall?.content, null, 2);
        return allow && details && details.length <= 12000 && await approve(toolCall.title || 'Permiso de herramienta', details)
            ? allow.optionId : deny?.optionId;
    }
    return {
        codex, claude, copilot,
        async copilotQuestion({ question, choices }, signal) {
            const result = await questions([{ id: 'reply', question, isOther: true,
                options: choices.map(label => ({ label })) }], signal);
            return result?.reply.answers[0];
        },
        answer(message) { pending.get(message.id)?.(message); },
        cancel() { for (const finish of pending.values()) finish(null); },
    };
}
module.exports = { createInteractions };
