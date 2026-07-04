module.exports = {
    name: 'balas',
    aliases: ['reply'],
    adminOnly: true,
    description: 'Admin membalas pesan ke nomor tertentu. Format: !balas 628xxx isi pesan',
    async execute({ sock, remoteJid, args }) {
        const target = args.shift();
        const text = args.join(' ').trim();

        if (!target || !text) {
            await sock.sendMessage(remoteJid, {
                text: 'Format salah. Contoh: *!balas 628123456789 Halo, pesanan kamu sedang diproses.*',
            });
            return true;
        }

        const digits = target.replace(/\D/g, '');
        const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
        const targetJid = `${normalized}@s.whatsapp.net`;

        await sock.sendMessage(targetJid, { text });
        await sock.sendMessage(remoteJid, { text: `✅ Pesan berhasil dikirim ke ${normalized}.` });
        return true;
    },
};
