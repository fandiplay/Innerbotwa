module.exports = {
    name: 'channel',
    aliases: ['saluran'],
    hidden: true,
    description: 'Akses saluran resmi.',

    async execute({ sock, msg, remoteJid }) {
        const channelUrl = 'https://whatsapp.com/channel/ISI_LINK_KAMU';

        await sock.sendMessage(
            remoteJid,
            {
                text: `📢 *SALURAN RESMI*\n\nKlik link ini untuk masuk:\n${channelUrl}`,
                footerText: 'Basic Bot WhatsApp',
            },
            { quoted: msg }
        );

        return true;
    },
};
