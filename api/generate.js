
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Metode tidak diizinkan."
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const adminCode = process.env.AI_ADMIN_CODE;

  if (!apiKey || !adminCode) {
    return res.status(500).json({
      error: "Pengaturan AI di Vercel belum lengkap."
    });
  }

  if (req.headers["x-admin-code"] !== adminCode) {
    return res.status(401).json({
      error: "Kode admin salah."
    });
  }

  const { nama, versi, ukuran, kategori } = req.body || {};

  if (
    typeof nama !== "string" ||
    typeof versi !== "string" ||
    typeof ukuran !== "string" ||
    !nama.trim() ||
    !versi.trim() ||
    !ukuran.trim()
  ) {
    return res.status(400).json({
      error: "Nama, versi, dan ukuran wajib diisi."
    });
  }

  if (
    nama.length > 100 ||
    versi.length > 40 ||
    ukuran.length > 40 ||
    !Array.isArray(kategori) ||
    kategori.length > 30
  ) {
    return res.status(400).json({
      error: "Data yang dikirim tidak valid."
    });
  }

  const daftarKategori = kategori
    .map(k => `${k.id}: ${k.label}`)
    .join("\n");

  const prompt = `
Kamu adalah asisten pengelola katalog aplikasi ANKRAIXMOTION.

Buat informasi aplikasi berdasarkan data berikut:

Nama: ${nama.trim()}
Versi: ${versi.trim()}
Ukuran: ${ukuran.trim()}

Pilihan kategori yang tersedia:
${daftarKategori}

Tugas:
1. Tentukan kategori paling sesuai dari daftar yang tersedia.
2. Buat tagline singkat.
3. Buat deskripsi aplikasi dalam bahasa Indonesia.
4. Buat daftar fitur.
5. Buat daftar kelebihan.
6. Buat daftar kegunaan.
7. Buat catatan jika ada informasi yang belum dapat dipastikan.

PENTING:
- Jangan mengarang fitur khusus, angka rating, jumlah unduhan, atau status premium.
- Jika informasi aplikasi tidak cukup dikenal, tulis informasi secara umum dan beri catatan bahwa detail perlu diverifikasi.
- Jangan membuat klaim bahwa aplikasi resmi atau aman tanpa bukti.
- Gunakan bahasa Indonesia yang jelas.
- Kategori harus memakai salah satu ID yang tersedia.
- Kembalikan JSON saja, tanpa Markdown.

Format JSON:
{
  "kategori": "id_kategori",
  "tagline": "Kalimat singkat",
  "deskripsi": "Deskripsi aplikasi",
  "fitur": [
    {
      "judul": "Nama bagian",
      "poin": ["Fitur 1", "Fitur 2"]
    }
  ],
  "kelebihan": ["Kelebihan 1", "Kelebihan 2"],
  "kegunaan": ["Kegunaan 1", "Kegunaan 2"],
  "catatan": ["Catatan verifikasi"]
}
`;

  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }]
            }
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.3,
            maxOutputTokens: 1800
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini API error:", data);
      return res.status(502).json({
        error: "AI gagal membuat informasi. Periksa pengaturan API atau coba lagi."
      });
    }

    const text = data.candidates?.[0]?.content?.parts
      ?.map(p => p.text || "")
      .join("");

    if (!text) {
      return res.status(502).json({
        error: "AI tidak memberikan hasil."
      });
    }

    let result;

    try {
      result = JSON.parse(text);
    } catch {
      return res.status(502).json({
        error: "Hasil AI tidak dapat dibaca. Silakan coba lagi."
      });
    }

    const validCategories = kategori.map(k => k.id);

    if (!validCategories.includes(result.kategori)) {
      result.kategori = "lainnya";
    }

    const cleanList = value =>
      Array.isArray(value)
        ? value.filter(x => typeof x === "string").slice(0, 15)
        : [];

    result.tagline = String(result.tagline || "").slice(0, 250);
    result.deskripsi = String(result.deskripsi || "").slice(0, 1500);
    result.kelebihan = cleanList(result.kelebihan);
    result.kegunaan = cleanList(result.kegunaan);
    result.catatan = cleanList(result.catatan);

    result.fitur = Array.isArray(result.fitur)
      ? result.fitur.slice(0, 8).map(f => ({
          judul: String(f.judul || "Fitur").slice(0, 100),
          poin: cleanList(f.poin)
        }))
      : [];

    return res.status(200).json({
      success: true,
      result
    });

  } catch (error) {
    console.error(error);

    return res.status(500).json({
      error: "Terjadi kesalahan pada server."
    });
  }
}
