// Pairing helpers for Baileys 7.0.0-rc14.
// requestPairingCode() returns its locally generated code after writing the IQ;
// it does not wait for WhatsApp's confirmation. Do not display the code until
// the matching IQ result has been received.
const SOCKET_OPEN_TIMEOUT_MS = 30_000;
const QR_WAIT_TIMEOUT_MS = 60_000;
const PAIRING_CONFIRM_TIMEOUT_MS = 20_000;
const WRAPPED_PRIMARY_EPHEMERAL_PUB_LENGTH = 80;
const PAIRING_CODE_PATTERN = /^[1-9A-HJ-NP-TV-Z]{8}$/;

class PairingError extends Error {
    constructor(message, { code, cause } = {}) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'PairingError';
        this.code = code;
    }
}

function assertPairingPhoneNumber(phoneNumber) {
    const value = typeof phoneNumber === 'string' ? phoneNumber : '';
    if (!/^[1-9]\\d{6,14}$/.test(value)) {
        throw new PairingError(
            'Pairing phone number must be 7-15 digits in international format, without + or a leading zero',
            { code: 'PAIRING_INVALID_PHONE' }
        );
    }
    return value;
}

function withTimeout(promise, ms, makeError) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(makeError()), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function childNode(node, tag) {
    return Array.isArray(node?.content) ? node.content.find((child) => child?.tag === tag) : undefined;
}

function bytesOf(node) {
    const content = node?.content;
    if (content instanceof Uint8Array) return Buffer.from(content);
    if (typeof content === 'string' && content.length > 0) return Buffer.from(content);
    return undefined;
}

function pairingRefFromIqResult(node) {
    if (node?.tag !== 'iq' || node.attrs?.type !== 'result') return undefined;
    const ref = bytesOf(childNode(childNode(node, 'link_code_companion_reg'), 'link_code_pairing_ref'));
    return ref?.length ? ref : undefined;
}

function createQrGate(ev) {
    let settled = false;
    let resolveGate;
    let rejectGate;
    const gate = new Promise((resolve, reject) => {
        resolveGate = resolve;
        rejectGate = reject;
    });
    gate.catch(() => {});

    const listener = (update) => {
        if (update?.qr) {
            dispose();
            resolveGate();
        } else if (update?.connection === 'close') {
            dispose();
            rejectGate(new PairingError('Socket closed before pairing QR was issued', {
                code: 'PAIRING_SOCKET_CLOSED',
                cause: update.lastDisconnect?.error
            }));
        }
    };

    function dispose() {
        if (settled) return;
        settled = true;
        ev.off('connection.update', listener);
    }

    ev.on('connection.update', listener);
    return {
        wait(timeoutMs = QR_WAIT_TIMEOUT_MS) {
            return withTimeout(gate, timeoutMs, () =>
                new PairingError('Timed out waiting for pairing QR', { code: 'PAIRING_QR_TIMEOUT' })
            );
        },
        dispose
    };
}

function watchCompanionHelloResult(sock, timeoutMs) {
    const { ws, ev } = sock;
    let cleanup = () => {};
    const waiting = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new PairingError(
            'Timed out waiting for WhatsApp to confirm the pairing request',
            { code: 'PAIRING_NOT_CONFIRMED' }
        )), timeoutMs);

        const onResult = (node) => {
            if (node?.attrs?.type !== 'result') return;
            const ref = pairingRefFromIqResult(node);
            if (ref) resolve(ref);
            else reject(new PairingError(
                'WhatsApp answered without link_code_pairing_ref',
                { code: 'PAIRING_NOT_CONFIRMED' }
            ));
        };
        const onError = (node) => {
            const error = childNode(node, 'error');
            const code = error?.attrs?.code;
            const detail = code ? ` (${code}${error?.attrs?.text ? ' ' + error.attrs.text : ''})` : '';
            reject(new PairingError(`WhatsApp rejected the pairing request${detail}`, {
                code: 'PAIRING_REJECTED'
            }));
        };
        const onUpdate = (update) => {
            if (update?.connection === 'close') reject(new PairingError(
                'Socket closed before pairing confirmation',
                { code: 'PAIRING_SOCKET_CLOSED', cause: update.lastDisconnect?.error }
            ));
        };

        ws.on('CB:iq,,link_code_companion_reg', onResult);
        ws.on('CB:iq,type:error', onError);
        ev.on('connection.update', onUpdate);
        cleanup = () => {
            clearTimeout(timer);
            ws.off('CB:iq,,link_code_companion_reg', onResult);
            ws.off('CB:iq,type:error', onError);
            ev.off('connection.update', onUpdate);
        };
    });

    const promise = waiting.finally(() => cleanup());
    promise.catch(() => {});
    return { promise, dispose: cleanup };
}

async function requestConfirmedPairingCode(sock, phoneNumber, {
    qrGate,
    openTimeoutMs = SOCKET_OPEN_TIMEOUT_MS,
    qrTimeoutMs = QR_WAIT_TIMEOUT_MS,
    confirmTimeoutMs = PAIRING_CONFIRM_TIMEOUT_MS
} = {}) {
    if (!qrGate) throw new TypeError('A QR gate created immediately after makeWASocket() is required');
    assertPairingPhoneNumber(phoneNumber);

    await withTimeout(sock.waitForSocketOpen(), openTimeoutMs, () =>
        new PairingError('Timed out waiting for WhatsApp socket to open', { code: 'PAIRING_SOCKET_OPEN_TIMEOUT' })
    );
    await qrGate.wait(qrTimeoutMs);

    // Register before sending; WhatsApp may answer before requestPairingCode resolves.
    const confirmation = watchCompanionHelloResult(sock, confirmTimeoutMs);
    try {
        const pairingCode = await sock.requestPairingCode(phoneNumber);
        if (typeof pairingCode !== 'string' || !PAIRING_CODE_PATTERN.test(pairingCode)) {
            throw new PairingError('Baileys returned a malformed pairing code', { code: 'PAIRING_INVALID_CODE' });
        }
        const pairingRef = await confirmation.promise;
        return { pairingCode, pairingRef };
    } finally {
        confirmation.dispose();
    }
}

function inspectPairingNotification(node, expectedRef) {
    const problems = [];
    const registration = childNode(node, 'link_code_companion_reg');
    const stage = registration?.attrs?.stage;
    if (!registration) {
        problems.push('missing_link_code_companion_reg');
    } else {
        if (stage !== 'primary_hello') problems.push('unexpected_stage');
        const ref = bytesOf(childNode(registration, 'link_code_pairing_ref'));
        if (!ref?.length) problems.push('missing_pairing_ref');
        else if (expectedRef && !Buffer.from(expectedRef).equals(ref)) problems.push('pairing_ref_mismatch');
        const wrapped = bytesOf(childNode(registration, 'link_code_pairing_wrapped_primary_ephemeral_pub'));
        if (!wrapped || wrapped.length < WRAPPED_PRIMARY_EPHEMERAL_PUB_LENGTH) {
            problems.push('wrapped_primary_ephemeral_pub_too_short');
        }
        if (!bytesOf(childNode(registration, 'primary_identity_pub'))?.length) {
            problems.push('missing_primary_identity_pub');
        }
    }
    return { ok: problems.length === 0, stage, problems };
}

module.exports = {
    PairingError,
    createQrGate,
    inspectPairingNotification,
    requestConfirmedPairingCode
};
