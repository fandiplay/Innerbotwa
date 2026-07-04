const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    Browsers,
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const readline = require("readline");
const { tiktokPlugin } = require("./src/plugins/tiktok");
const commandHandler = require("./src/commands");

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const question = (text) => new Promise((resolve) => rl.question(text, resolve));
let isStarting = false;
let currentSock = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_DELAY = 60_000;

function normalizePhoneNumber(phoneNumber) {
    const digits = String(phoneNumber || '').replace(/\D/g, '');
    if (digits.startsWith('0')) return `62${digits.slice(1)}`;
    return digits;
}

async function startBot() {
    if (isStarting) return;
    isStarting = true;

    // Bersihin socket lama biar gak numpuk
    if (currentSock) {
        try { currentSock.ev.removeAllListeners(); } catch (_) {}
        try { currentSock.ws?.close(); } catch (_) {}
        try { currentSock.end(new Error('restart')); } catch (_) {}
        currentSock = null;
    }

    const { state, saveCreds } = await useMultiFileAuthState('auth_session');
    const { version } = await fetchLatestBaileysVersion();
    const sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        auth: state,
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'),
        markOnlineOnConnect: false,
        connectTimeoutMs: 60_000,
        keepAliveIntervalMs: 30_000,
        retryRequestDelayMs: 500,
    });

    currentSock = sock;
    isStarting = false;
    let pairingTimer;

    if (!sock.authState.creds.registered) {
        const phoneNumber = normalizePhoneNumber(await question('Masukkan nomor WhatsApp (Format: 628xxx): '));
        pairingTimer = setTimeout(async () => {
            try {
                if (!phoneNumber) throw new Error('Nomor WhatsApp kosong/tidak valid');
                const code = await sock.requestPairingCode(phoneNumber);
                console.log(`\n🚀 KODE PAIRING LU: ${code}\n`);
            } catch (error) {
                console.error('\n❌ Gagal mengambil kode pairing:', error?.message || error);
                console.log('Tips: pastikan internet stabil, nomor format 628xxx, lalu jalankan ulang. Jika tetap error, hapus folder auth_session dan pairing ulang.\n');
            }
        }, 5000);
    }

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect } = update;

        if (connection === 'open') {
            if (pairingTimer) clearTimeout(pairingTimer);
            reconnectAttempts = 0;
            console.log('✅ Bot WhatsApp Modular Aktif!');
            return;
        }

        if (connection === 'close') {
            if (pairingTimer) clearTimeout(pairingTimer);
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            const reason = lastDisconnect?.error?.message || 'Unknown reason';

            if (statusCode === DisconnectReason.loggedOut) {
                console.log('❌ Session logout/rusak. Hapus folder auth_session lalu pairing ulang.');
                return;
            }

            // Status 515 (restartRequired) butuh fresh start, cleanup dulu
            if (statusCode === DisconnectReason.restartRequired || statusCode === 515) {
                console.log(`⚠️ Koneksi tertutup: ${reason} (${statusCode}) — restart total...`);
                if (currentSock) {
                    try { currentSock.ev.removeAllListeners(); } catch (_) {}
                    try { currentSock.ws?.close(); } catch (_) {}
                    currentSock = null;
                }
                reconnectAttempts++;
                const delay = Math.min(3000 * reconnectAttempts, MAX_RECONNECT_DELAY);
                setTimeout(() => startBot(), delay);
                return;
            }

            console.log(`⚠️ Koneksi tertutup: ${reason} (${statusCode || '-'}) — reconnect...`);
            reconnectAttempts++;
            const delay = Math.min(3000 * reconnectAttempts, MAX_RECONNECT_DELAY);
            setTimeout(() => startBot(), delay);
        }
    });

    sock.ev.on('messages.upsert', async (m) => {
        try {
            const msg = m.messages[0];
            if (!msg.message || msg.key.fromMe) return;

            const remoteJid = msg.key.remoteJid;
            
            // JANGAN gunakan toLowerCase() di sini agar URL tidak rusak
            const rawMessage = (msg.message.conversation || msg.message.extendedTextMessage?.text || msg.message.imageMessage?.caption || msg.message.videoMessage?.caption || '').trim();

            // Jalankan command dari folder src/commands
            const handledCommand = await commandHandler.handle(sock, msg);
            if (handledCommand) return;

            // Gunakan toLowerCase() HANYA untuk deteksi perintah teks biasa seperti ping
            if (rawMessage.toLowerCase() === 'ping') {
                return await sock.sendMessage(remoteJid, { text: 'pong 🏓' }, { quoted: msg });
            }

            if (['halo', 'hai', 'hi'].includes(rawMessage.toLowerCase())) {
                return await sock.sendMessage(remoteJid, { text: 'Halo! Ketik *!menu* untuk melihat daftar perintah.' }, { quoted: msg });
            }

            if (['produk', 'harga', 'list produk'].includes(rawMessage.toLowerCase())) {
                return await sock.sendMessage(remoteJid, { text: 'Ketik *!produk* untuk melihat list produk dan harga.' }, { quoted: msg });
            }

            // Oper link asli (tanpa diubah huruf kecil) ke plugin TikTok
            await tiktokPlugin(sock, msg, remoteJid, rawMessage);
        } catch (error) {
            console.error('[❌] Error saat memproses pesan:', error?.message || error);
        }
    });

    sock.ev.on('creds.update', saveCreds);
}

startBot();
