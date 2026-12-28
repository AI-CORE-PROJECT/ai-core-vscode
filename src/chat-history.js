const imageData = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const historyLimit = 16000000;

function isChatImage(url) {
    return typeof url === 'string' && url.length <= 6990550 && imageData.test(url);
}

function packHistory(entries) {
    const images = [];
    const indexes = new Map();
    const recordsWithReferences = entries.map(([id, entry]) => [id, {
        ...entry,
        records: entry.records.map(({ images: attached, ...record }) => {
            if (!attached?.length) return record;
            return { ...record, imageIndexes: attached.map(url => {
                if (!indexes.has(url)) {
                    if (!isChatImage(url)) throw new Error('Invalid chat image');
                    indexes.set(url, images.push(url) - 1);
                }
                return indexes.get(url);
            }) };
        }),
    }]);
    if (JSON.stringify(recordsWithReferences).length > historyLimit) throw new RangeError('History limit exceeded');
    return { entries: recordsWithReferences, images };
}

function unpackHistory(snapshot) {
    return snapshot.entries.map(([id, entry]) => [id, {
        ...entry,
        records: entry.records.map(({ imageIndexes, ...record }) => {
            if (imageIndexes === undefined) return record;
            return { ...record, images: imageIndexes.map(index => {
                const url = snapshot.images?.[index];
                if (!isChatImage(url)) throw new Error('Chat image unavailable');
                return url;
            }) };
        }),
    }]);
}

function recoveryWithinLimit(state) {
    // Image attachments are individually bounded by the same validation used for sending.
    return JSON.stringify(state ?? null, (key, value) =>
        key === 'url' && isChatImage(value) ? '' : value).length <= historyLimit;
}

module.exports = { isChatImage, packHistory, unpackHistory, recoveryWithinLimit };
