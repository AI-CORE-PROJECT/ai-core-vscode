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

if (typeof module !== 'undefined') module.exports = { automaticModel };
