const { execFile } = require('child_process');
const { writeFile, unlink, readFile } = require('fs/promises');
const { tmpdir } = require('os');
const { join } = require('path');
const { randomBytes } = require('crypto');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

function createExif(packname, author) {
    const json = JSON.stringify({
        'sticker-pack-id': 'com.bot.termux',
        'sticker-pack-name': packname,
        'sticker-pack-publisher': author,
    });
    const str = json + '\0';

    // Format: TIFF little-endian (TANPA "Exif\0\0" prefix — webpmux handles that)
    const buf = Buffer.alloc(8 + 2 + 12 + 4 + str.length);
    let p = 0;

    // TIFF header (little-endian)
    buf.write('II', p, 'ascii'); p += 2;
    buf.writeUInt16LE(0x002A, p); p += 2;
    buf.writeUInt32LE(0x0008, p); p += 4; // IFD offset = 8

    // IFD: 1 entry (ImageDescription tag 0x010E)
    buf.writeUInt16LE(1, p); p += 2;
    buf.writeUInt16LE(0x010E, p); p += 2;
    buf.writeUInt16LE(0x0002, p); p += 2;
    buf.writeUInt32LE(str.length, p); p += 4;
    buf.writeUInt32LE(8 + 2 + 12 + 4, p); p += 4; // value offset = 26

    // Next IFD = 0
    buf.writeUInt32LE(0, p); p += 4;

    // JSON string
    buf.write(str, p, 'utf-8');
    p += str.length;

    return buf.subarray(0, p);
}

async function toWebpSticker(inputPath) {
    const tmpWebp = join(tmpdir(), `stkr_${randomBytes(4).toString('hex')}.webp`);
    const tmpExif = join(tmpdir(), `exif_${randomBytes(4).toString('hex')}.bin`);
    const tmpFinal = join(tmpdir(), `final_${randomBytes(4).toString('hex')}.webp`);

    // 1. Convert to WebP
    await new Promise((resolve, reject) => {
        execFile('cwebp', ['-q', '80', '-resize', '512', '512', inputPath, '-o', tmpWebp], (err) => {
            err ? reject(err) : resolve();
        });
    });

    // 2. Create EXIF & embed
    const exifBuf = createExif('my bot', 'tokocoding');
    await writeFile(tmpExif, exifBuf);

    await new Promise((resolve, reject) => {
        execFile('webpmux', ['-set', 'exif', tmpExif, tmpWebp, '-o', tmpFinal], (err) => {
            err ? reject(err) : resolve();
        });
    });

    // 3. Read final buffer, patch VP8X flag agar WhatsApp baca EXIF
    let result = await readFile(tmpFinal);
    // VP8X flags byte di offset 20 (RIFF 12 + VP8X fourcc 4 + size 4)
    if (result.length > 20 && !(result[20] & 0x04)) {
        result[20] |= 0x04; // set EXIF bit
    }

    // Cleanup
    await Promise.all([tmpWebp, tmpExif, tmpFinal].map(f => unlink(f).catch(() => {})));

    return result;
}

module.exports = {
    name: 'sticker',
    aliases: ['s', 'stiker'],
    description: 'Ubah gambar jadi stiker WhatsApp. Kirim gambar dengan caption !sticker atau reply gambar dengan !sticker.',

    async execute({ sock, msg, remoteJid, reply }) {
        const imageMsg = msg.message?.imageMessage;
        const contextInfo = msg.message?.extendedTextMessage?.contextInfo;
        const quotedImageMsg = contextInfo?.quotedMessage?.imageMessage;

        if (!imageMsg && !quotedImageMsg) {
            await reply({ text: '❌ Kirim/reply gambar dengan caption *!sticker*' });
            return true;
        }

        const downloadMsg = imageMsg
            ? msg
            : {
                key: {
                    ...msg.key,
                    id: contextInfo.stanzaId,
                    participant: contextInfo.participant,
                },
                message: contextInfo.quotedMessage,
            };

        const buffer = await downloadMediaMessage(downloadMsg, 'buffer', {}, sock);
        if (!buffer) {
            await reply({ text: '❌ Gagal mengunduh gambar.' });
            return true;
        }

        const tmpInput = join(tmpdir(), `sticker_in_${randomBytes(4).toString('hex')}`);
        await writeFile(tmpInput, buffer);

        try {
            const webpBuffer = await toWebpSticker(tmpInput);
            await reply({ sticker: webpBuffer });
        } catch (err) {
            console.error('[STICKER]', err);
            await reply({ text: '❌ Gagal mengkonversi gambar ke stiker.' });
        } finally {
            await unlink(tmpInput).catch(() => {});
        }

        return true;
    },
};
