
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

  const { nama, versi, ukuran, kategori, link } = req.body || {};

  if (
    typeof nama !== "string" ||
    typeof versi !== "string" ||
    typeof ukuran !== "string" ||
    typeof link !== "string" ||
    !nama.trim() ||
    !versi.trim() ||
    !ukuran.trim() ||
    !link.trim()
  ) {
    return res.status(400).json({
      error: "Lengkapi nama, versi, ukuran, dan link aplikasi."
    });
  }

  if (
    nama.length > 100 ||
    versi.length > 40 ||
    ukuran.length > 40 ||
    link.length > 2000 ||
    !Array.isArray(kategori)
  ) {
    return res.status(400).json({
      error: "Data aplikasi tidak valid."
    });
  }

  let appUrl;

  try {
    appUrl = new URL(link);

    if (!["http:", "https:"].includes(appUrl.protocol)) {
      throw new Error();
    }
  } catch {
    return res.status(400).json({
      error: "Link aplikasi tidak valid."
    });
  }

  const isPlayStore =
    appUrl.hostname === "play.google.com" &&
    appUrl.pathname === "/store/apps/details" &&
    !!appUrl.searchParams.get("id");

  const packageId = isPlayStore
    ? appUrl.searchParams.get("id")
    : "";

  const daftarKategori = kategori
    .filter(k => k && k.id !== "dewasa")
    .map(k => `${k.id}: ${k.label}`)
    .join("\n");

  const sumber = isPlayStore
    ? `
SUMBER UTAMA:
Link Google Play Store: ${link}
ID paket aplikasi: ${packageId}

Cari informasi aplikasi menggunakan Google Search.
Utamakan halaman Google Play Store yang memiliki ID paket:
${packageId}

Cocokkan nama aplikasi dan ID paket sebelum menggunakan informasi.
`
    : `
SUMBER:
Link aplikasi: ${link}

Cari informasi publik yang relevan mengenai aplikasi tersebut.
Pastikan hasil pencarian cocok dengan nama aplikasi.
`;

  const prompt = `
Kamu adalah analis aplikasi untuk katalog ANKRAIXMOTION.

DATA APLIKASI:
Nama: ${nama}
Versi: ${versi}
Ukuran: ${ukuran}

${sumber}

TUGAS:
Cari dan analisis informasi aplikasi berdasarkan sumber internet yang ditemukan.

Buat:
1. Kategori aplikasi.
2. Tagline singkat.
3. Deskripsi aplikasi dalam bahasa Indonesia.
4. Fitur utama aplikasi.
5. Kelebihan aplikasi.
6. Kegunaan aplikasi.
7. Catatan tentang informasi yang belum dapat dipastikan.

ATURAN:
- Utamakan sumber Google Play Store.
- Cocokkan ID paket jika tersedia.
- Jangan mengambil informasi aplikasi lain yang namanya mirip.
- Jangan mengarang fitur.
- Jangan mengarang rating atau jumlah unduhan.
- Jangan menganggap aplikasi aman atau resmi tanpa bukti.
- Jika informasi tidak ditemukan, tulis keterbatasannya di catatan.
- Jangan memilih kategori dewasa.
- Pilih kategori hanya dari daftar berikut:

${daftarKategori}

Kembalikan JSON dengan struktur berikut:

{
  "kategori": "id_kategori",
  "tagline": "Tagline aplikasi",
  "deskripsi": "Deskripsi aplikasi",
  "fitur": [
    {
      "judul": "Nama fitur",
      "poin": ["Penjelasan fitur"]
    }
  ],
  "kelebihan": ["Kelebihan aplikasi"],
  "kegunaan": ["Kegunaan aplikasi"],
  "catatan": ["Catatan informasi"]
}

Jangan menambahkan teks di luar JSON.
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
          contents: [{
            role: "user",
            parts: [{ text: prompt }]
          }],
          tools: [{
            googleSearch: {}
          }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.3,
            maxOutputTokens: 2500
          }
        }),
        signal: AbortSignal.timeout(60000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini error:", data);

      return res.status(502).json({
        error: "Gemini gagal mencari informasi. Periksa API dan dukungan Google Search."
      });
    }

    const textResult = data.candidates?.[0]?.content?.parts
      ?.map(p => p.text || "")
      .join("");

    if (!textResult) {
      return res.status(502).json({
        error: "AI tidak memberikan hasil analisis."
      });
    }

    let result;

    try {
      const cleaned = textResult
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      result = JSON.parse(cleaned);
    } catch {
      console.error("Hasil AI bukan JSON:", textResult);

      return res.status(502).json({
        error: "Format hasil AI tidak dapat dibaca. Silakan coba lagi."
      });
    }

    const validCategories = kategori
      .filter(k => k && k.id !== "dewasa")
      .map(k => k.id);

    if (!validCategories.includes(result.kategori)) {
      result.kategori = "lainnya";
    }

    const cleanList = value =>
      Array.isArray(value)
        ? value
            .filter(x => typeof x === "string")
            .slice(0, 15)
        : [];

    result.tagline = String(result.tagline || "").slice(0, 250);
    result.deskripsi = String(result.deskripsi || "").slice(0, 1500);

    result.kelebihan = cleanList(result.kelebihan);
    result.kegunaan = cleanList(result.kegunaan);
    result.catatan = cleanList(result.catatan);

    result.fitur = Array.isArray(result.fitur)
      ? result.fitur.slice(0, 10).map(f => ({
          judul: String(f.judul || "Fitur").slice(0, 100),
          poin: cleanList(f.poin)
        }))
      : [];

    return res.status(200).json({
      success: true,
      sumber: isPlayStore
        ? "Google Search dan Google Play Store"
        : "Google Search",
      result
    });

  } catch (error) {
    console.error("Server error:", error);

    return res.status(500).json({
      error: "Terjadi kesalahan server atau waktu analisis habis."
    });
  }
}
