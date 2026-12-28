// Only return a category and timing. Raw errors can contain private request data.
function providerLimit(error, now = Date.now()) {
    if (!error) return;
    const data = error.data ?? error;
    const info = data.codexErrorInfo ?? error.codexErrorInfo;
    const code = typeof info === 'object' && info ? Object.keys(info)[0] : info;
    const description = [code, error.code, data.type, data.code, data.error?.type, data.error?.message, data.error?.code, data.status, error.status,
        data.message, data.additionalDetails, error.message, typeof error === 'string' && error]
        .filter(Boolean).join(' ').replace(/[_-]/g, ' ');
    let kind;
    if (/contextWindowExceeded|context (?:window |length )?(?:limit|exceeded|too long|full)|context length exceeded|prompt is too long|prompt too long|maximum context length|too many input tokens/i.test(description)) kind = 'context';
    else if (/usageLimitExceeded|usage limit (?:exceeded|reached)|exceeded your (?:monthly )?(?:premium request|usage) (?:limit|allowance)|exhausted your (?:quota|credits)|token (?:quota|budget) (?:exceeded|exhausted)|insufficient credits|payment required|hit your (?:usage |session |weekly )?limit|insufficient quota|quota (?:has been )?(?:exceeded|exhausted|reached)|exceeded (?:your |the )?(?:current )?quota|credit balance is too low|out of credits|no (?:more )?(?:credits|premium requests)|premium request limit|billing hard limit/i.test(description)) kind = 'quota';
    else if (/\b429\b|rate limit|too many requests|tooManyRequests/i.test(description)) kind = 'rate';
    if (!kind) return;
    const detail = typeof info === 'object' && info?.[code] || {};
    const raw = detail.resetsAt ?? detail.resets_at ?? data.resetsAt ?? data.resets_at ?? data.resetAt ?? data.error?.resets_at;
    const seconds = Number(detail.retryAfterSeconds ?? data.retryAfterSeconds ?? data.retry_after ?? data.retryAfter ?? data.error?.retry_after);
    const reset = Number(raw) > 0 ? Number(raw) * (Number(raw) > 1e12 ? 1 : 1000)
        : typeof raw === 'string' ? Date.parse(raw) : now + seconds * 1000;
    return { kind, ...(kind !== 'context' && reset > now && reset < 8640000000000000 && { resetsAt: reset / 1000 }) };
}
module.exports = { providerLimit };
