const products = [
    { name: 'Produk A', price: 'Rp10.000', description: 'Deskripsi produk A' },
    { name: 'Produk B', price: 'Rp25.000', description: 'Deskripsi produk B' },
    { name: 'Produk C', price: 'Rp50.000', description: 'Deskripsi produk C' },
];

function formatProducts() {
    return products
        .map((product, index) => `${index + 1}. *${product.name}*\n   Harga: ${product.price}\n   ${product.description}`)
        .join('\n\n');
}

module.exports = {
  name: 'produk',
  aliases: ['listproduk', 'harga', 'price', 'list'],
  description: 'Menampilkan list produk dan harga.',
  async execute({ reply }) {
    await reply({
      text: `🛒 *LIST PRODUK & HARGA*\n\n${formatProducts()}\n\nKetik *order* atau hubungi admin untuk membeli.`,
    });
    return true;
  },
};
