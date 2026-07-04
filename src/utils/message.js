const { normalizeNumber } = require('../config');

function getMessageText(message) {
    return (
        message?.conversation ||
        message?.extendedTextMessage?.text ||
        message?.imageMessage?.caption ||
        message?.videoMessage?.caption ||
        ''
    ).trim();
}

function getSenderNumber(msg) {
    const jid = msg.key.participant || msg.key.remoteJid || '';
    return normalizeNumber(jid.split('@')[0]);
}

function isGroupJid(jid) {
    return String(jid || '').endsWith('@g.us');
}

module.exports = { getMessageText, getSenderNumber, isGroupJid };
