const config = {
    prefixes: ['!', '.', '/'],
    adminNumbers: ['6281243062755'],
};

function normalizeNumber(number) {
    const digits = String(number || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0')) return `62${digits.slice(1)}`;
    return digits;
}

module.exports = {
    ...config,
    adminNumbers: config.adminNumbers.map(normalizeNumber),
    normalizeNumber,
};
