// Read only the existing 403 response. Never parse markup into the page or
// serialize arbitrary server strings, headers or URLs into the report.
const patterns = {
    'network-block': /blocked by network security|network has been blocked|blocked your request|blocked due to a network policy/i,
    'login': /log ?in to (?:continue|proceed)|log ?in to your reddit account|sign ?in required|login_required/i,
    'age-check': /confirm your age|verify your age|age verification|over 18|mature content/i,
    'verification': /captcha|verify (?:that )?you(?:'re| are) human|js_challenge/i,
    'private-community': /private community|private subreddit|"reason"\s*:\s*"private"/i,
    'rate-limit': /too many requests|rate limit exceeded/i
};

export async function inspectDenial(response) {
    const result = { format: 'other', retryAfter: false, sample: 'unavailable', hints: [] };
    let reader;
    try {
        const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
        if (mime === 'application/json') result.format = 'json';
        if (mime === 'text/html') result.format = 'html';
        if (mime === 'text/plain') result.format = 'text';
        result.retryAfter = response.headers.has('retry-after');
        const delay = response.headers.get('retry-after');
        if (/^\d{1,9}$/.test(delay)) result.retryAfterSeconds = Number(delay);
        if (result.format === 'other' || !response.body) return result;
        reader = response.body.getReader();
        // HTML often starts with a large block of styles before the message.
        const bytes = new Uint8Array((result.format === 'html' ? 256 : 16) * 1024);
        let size = 0;
        while (size < bytes.length) {
            const { done, value } = await reader.read();
            if (done) break;
            const part = value.subarray(0, bytes.length - size);
            bytes.set(part, size);
            size += part.length;
        }
        result.sample = size === bytes.length ? 'prefix' : size ? 'complete' : 'empty';
        let text = new TextDecoder().decode(bytes.subarray(0, size));
        if (result.format === 'html') {
            result.bodySeen = /<body(?:\s|>)/i.test(text);
            text = text.replace(/<[^<>]{1,1024}>|&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ');
        }
        for (const [label, pattern] of Object.entries(patterns)) {
            if (pattern.test(text)) result.hints.push(label);
        }
    } catch {
        // An unavailable or aborted body must not change the original HTTP outcome.
    } finally {
        reader?.cancel().catch(() => {});
    }
    return result;
}
