// The reducer emits one JSON object per line. Only inspect the result of its command.
function validWorkSnapshot(plan) {
    try {
        return validatePlanFields(plan);
    } catch {
        // Reject values too deeply nested to serialize safely.
        return false;
    }
}

function validatePlanFields(plan) {
    const present = value => typeof value === 'string' && !!value.trim();
    if (plan?.type !== 'work-plan' || plan.version !== 1 || !present(plan.planId) ||
        !Number.isSafeInteger(plan.revision) || plan.revision < 1 ||
        !['fast', 'standard'].includes(plan.mode) || typeof plan.requiresApproval !== 'boolean' ||
        !['ready', 'awaitingApproval', 'completed'].includes(plan.state) ||
        !Array.isArray(plan.steps) || !plan.steps.length || plan.steps.length > 50 ||
        JSON.stringify(plan).length > 262144) return false;
    const seen = new Set();
    const completed = new Set();
    for (const row of plan.steps) {
        if (!present(row?.id) || seen.has(row.id) || !present(row.title) || row.title.length > 300 ||
            !present(row.step) || row.step.length > 320 || !present(row.acceptance) ||
            !Array.isArray(row.dependsOn) || !row.dependsOn.every(id => seen.has(id)) ||
            !['pending', 'inProgress', 'completed'].includes(row.status) ||
            (row.status !== 'pending' && !row.dependsOn.every(id => completed.has(id))) ||
            (row.blocked !== undefined && (!present(row.blocked) || row.status !== 'pending'))) return false;
        seen.add(row.id);
        if (row.status === 'completed') {
            if (!present(row.evidence)) return false;
            completed.add(row.id);
        }
    }
    if (plan.recheck !== undefined && (!Array.isArray(plan.recheck) || !plan.recheck.every(id => seen.has(id)))) return false;
    if (plan.state === 'awaitingApproval') return plan.requiresApproval;
    if (plan.requiresApproval && !present(plan.approval)) return false;
    return plan.state !== 'completed' || (completed.size === seen.size && present(plan.verification));
}

function planTransport(publish) {
    const commands = new Map();
    return event => {
        const { planOutput, ...visible } = event;
        if (event.type === 'sent' || event.type === 'done') commands.clear();
        if (event.type === 'activity' && event.item) {
            if (event.kind === 'command' && /(?:^|[\\/\s"'])work_plan\.py(?:["'\s]|$)/i.test(event.heading ?? '') &&
                !commands.has(event.item)) commands.set(event.item, '');
            if (commands.has(event.item)) {
                const text = typeof planOutput === 'string' ? planOutput : event.detail ?? '';
                const output = (event.append ? commands.get(event.item) + text : text || commands.get(event.item));
                if (event.status === 'failed' || (Number.isInteger(event.exitCode) && event.exitCode !== 0) || output.length > 1048576) commands.delete(event.item);
                else if (event.status === 'completed') {
                    commands.delete(event.item);
                    for (const line of output.split(/\r?\n/)) {
                        if (!line.includes('work-plan')) continue;
                        let snapshot;
                        try { snapshot = JSON.parse(line); } catch { continue; }
                        if (validWorkSnapshot(snapshot)) publish(snapshot);
                    }
                } else commands.set(event.item, output);
            }
        }
        publish(visible);
    };
}


// Keep the authoritative snapshot separate from the editable presentation.
function receiveWorkSnapshot(entry, snapshot) {
    if (!validWorkSnapshot(snapshot)) return false;
    const previous = entry.enginePlan;
    if (previous?.planId === snapshot.planId && previous.revision >= snapshot.revision) return false;
    if (entry.retiredPlans?.includes(snapshot.planId)) return false;
    if (previous && previous.planId !== snapshot.planId) {
        entry.retiredPlans = [...(entry.retiredPlans ?? []), previous.planId].slice(-100);
    }
    entry.enginePlan = snapshot;
    entry.workPlan = {
        engine: true, steps: snapshot.steps.map(row => ({ text: row.step, status: row.status })),
        state: snapshot.state === 'completed' ? 'done' : snapshot.state === 'awaitingApproval' ? 'review' : 'running',
    };
    return true;
}

function snapshotTurnPlan(entry) {
    return structuredClone({
        workPlan: entry.workPlan,
        enginePlan: entry.workPlan.engine ? entry.enginePlan : undefined,
    });
}

// Filter only a complete, matching checklist. Keep the original reply in history.
function withoutPlanChecklist(text, steps) {
    const lines = text.split('\n');
    let fence;
    for (let i = 0; i < lines.length; i++) {
        const marker = /^\s*(\x60{3,}|~{3,})/.exec(lines[i])?.[1];
        if (fence) {
            if (marker?.startsWith(fence) && lines[i].trim() === marker) fence = undefined;
            continue;
        }
        if (marker) { fence = marker; continue; }
        if (!steps.length || !/^\s*[-*+\d]/.test(lines[i])) continue;
        let end = i;
        const matches = steps.every(step => {
            while (end < lines.length && !lines[end].trim()) end++;
            const row = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.+)/.exec(lines[end++]);
            return row && row[2].trim().replace(/\s+/g, ' ') === step.text &&
                !!row[1].trim() === (step.status === 'completed');
        });
        if (matches) return [...lines.slice(0, i), ...lines.slice(end)].join('\n').trimEnd();
    }
    return text;
}

if (typeof module !== 'undefined') module.exports = { snapshotTurnPlan, validWorkSnapshot, planTransport, receiveWorkSnapshot, withoutPlanChecklist };
