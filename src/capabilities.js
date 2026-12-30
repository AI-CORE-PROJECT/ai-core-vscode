// Provider contracts are distinct from measurements (unknown is never zero).
function catalog(provider, models, acp) {
    const copilot = provider === 'copilot';
    const capabilities = {
        images: copilot ? (acp ? !!acp.promptCapabilities?.image : null) : true,
        resume: copilot ? (acp ? !!acp.loadSession : null) : true,
        questions: true,
        questionSource: copilot ? 'mcp' : 'native',
        nativeHistory: provider === 'codex',
        context: { codex: 'tokenUsage', claude: 'message', copilot: 'usage_update' }[provider],
        quota: { codex: 'account', claude: 'events', copilot: 'cli' }[provider],
    };
    return { type: 'models', provider, capabilities, models: models.map(model => {
        const modes = model.inputModalities;
        const images = capabilities.images === false ? false :
            Array.isArray(modes) && modes.length ? modes.includes('image') : capabilities.images;
        return { ...model, capabilities: { images, effort: !!model.supportedReasoningEfforts?.length } };
    }) };
}

function claudeWindow(last, result) {
    const usage = last?.usage;
    const size = result.modelUsage?.[last?.model]?.contextWindow;
    const counts = [usage?.input_tokens, usage?.cache_creation_input_tokens ?? 0, usage?.cache_read_input_tokens ?? 0];
    if (!Number.isSafeInteger(size) || size <= 0 ||
        !counts.every(value => Number.isSafeInteger(value) && value >= 0)) return {};
    return { used: counts.reduce((sum, n) => sum + n, 0), size };
}

function selectConfig(session, category) {
    const config = session.configOptions?.find(item => item.category === category && item.type === 'select');
    const values = (config?.options ?? []).flatMap(item => item.options ?? [item])
        .filter(item => typeof item.value === 'string' && item.value);
    return { config, values };
}

function automaticModel(models, text, hasImages) {
    const compatible = models.filter(entry =>
        !hasImages || !entry.inputModalities?.length || entry.inputModalities.includes('image'));
    const native = compatible.find(entry => entry.model === 'auto');
    if (native) return native.model;
    const simple = !hasImages && text.length <= 280 &&
        /^(?:define|explica|resume|traduce|explain|summari[sz]e|translate)\b/i.test(text.trim());
    if (simple) {
        const quick = compatible.find(entry => /(?:^|[-_.\s])(?:mini|haiku|flash|nano)(?:$|[-_.\s])/i.test(entry.model));
        if (quick) return quick.model;
    }
    return (compatible.find(entry => entry.isDefault) ?? compatible[0])?.model;
}

module.exports = { catalog, claudeWindow, selectConfig, automaticModel };
