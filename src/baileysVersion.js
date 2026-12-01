// WhatsApp Web revision guard. Baileys may return its bundled revision when
// fetching web.whatsapp.com/sw.js fails; never connect using that fallback.
const WA_VERSION_FETCH_TIMEOUT_MS = 10_000;
const CLIENT_REVISION_REJECTED_STATUS = 405;

class WaVersionError extends Error {
    constructor(message, options = {}) {
        super(message, options.cause === undefined ? undefined : { cause: options.cause });
        this.name = 'WaVersionError';
        this.code = 'WA_VERSION_UNAVAILABLE';
    }
}

function isValidWaVersion(version) {
    return Array.isArray(version) &&
        version.length === 3 &&
        version.every((part) => Number.isSafeInteger(part) && part > 0);
}

function isClientRevisionRejected(statusCode) {
    return statusCode === CLIENT_REVISION_REJECTED_STATUS;
}

function describeFailure(error) {
    if (typeof error === 'string' && error) return error;
    return error?.message || 'unknown error';
}

async function resolveLatestWaWebVersion(fetchLatestWaWebVersion, timeoutMs = WA_VERSION_FETCH_TIMEOUT_MS) {
    if (typeof fetchLatestWaWebVersion !== 'function') {
        throw new TypeError('fetchLatestWaWebVersion must be a function');
    }

    let result;
    try {
        result = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
        throw new WaVersionError(
            `Could not fetch the latest WhatsApp Web version: ${describeFailure(error)}`,
            { cause: error }
        );
    }

    if (result?.isLatest !== true) {
        throw new WaVersionError(
            'Could not fetch the latest WhatsApp Web version; refusing to fall back to ' +
            `the bundled revision (${describeFailure(result?.error)})`,
            { cause: result?.error }
        );
    }

    if (!isValidWaVersion(result.version)) {
        throw new WaVersionError(
            `WhatsApp Web returned an invalid client revision: ${JSON.stringify(result.version)}`
        );
    }

    return { version: [...result.version], label: result.version.join('.') };
}

function createRevisionGuard({ maxRemembered = 10, baseDelayMs = 60_000, maxDelayMs = 15 * 60_000 } = {}) {
    const rejected = new Set();
    let blockedStreak = 0;

    return {
        reject(label) {
            rejected.delete(label);
            rejected.add(label);
            while (rejected.size > maxRemembered) {
                rejected.delete(rejected.values().next().value);
            }
        },
        isRejected(label) {
            return rejected.has(label);
        },
        blockedDelayMs() {
            const delay = Math.min(baseDelayMs * 2 ** blockedStreak, maxDelayMs);
            blockedStreak = Math.min(blockedStreak + 1, 10);
            return delay;
        },
        reset() {
            blockedStreak = 0;
        }
    };
}

async function planConnectionStart({ fetchLatestWaWebVersion, revisionGuard, timeoutMs }) {
    const { version, label } = await resolveLatestWaWebVersion(fetchLatestWaWebVersion, timeoutMs);
    if (revisionGuard.isRejected(label)) {
        return { action: 'defer', label, delayMs: revisionGuard.blockedDelayMs() };
    }
    revisionGuard.reset();
    return { action: 'connect', version, label };
}

module.exports = {
    CLIENT_REVISION_REJECTED_STATUS,
    WaVersionError,
    createRevisionGuard,
    isClientRevisionRejected,
    planConnectionStart
};
