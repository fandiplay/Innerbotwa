module.exports = {
    name: 'menu',
    aliases: ['help', 'commands'],
    description: 'Menampilkan daftar perintah.',
    async execute({ sock, remoteJid, commandHandler, isAdmin }) {
        const commands = commandHandler.getCommands()
            .filter((command) => !command.adminOnly || isAdmin)
            .filter((command, index, arr) => arr.findIndex((item) => item.name === command.name) === index);

        const list = commands
            .map((command) => `• *!${command.name}* - ${command.description || 'Tidak ada deskripsi'}`)
            .join('\n');

        await sock.sendMessage(remoteJid, {
            text: `📌 *MENU BOT*\n\n${list}\n\nPrefix yang bisa dipakai: *! . /*`,
        });
        return true;
    },
};
