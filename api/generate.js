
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
    !link.trim() ||
    !Array.isArray(kategori)
  ) {
    return res.status(400).json({
      error: "Lengkapi data aplikasi terlebih dahulu."
    });
  }

  if (
    nama.length > 100 ||
    versi.length > 40 ||
    ukuran.length > 40 ||
    link.length > 2000
  ) {
    return res.status(400).json({
      error: "Data aplikasi terlalu panjang."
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

  const prompt = `
Kamu adalah analis aplikasi untuk katalog ANKRAIXMOTION.

DATA APLIKASI:
Nama: ${nama}
Versi: ${versi}
Ukuran APK: ${ukuran}
Link: ${link}

${isPlayStore ? `
ID paket Google Play:
${packageId}

BACA LINK GOOGLE PLAY STORE DI ATAS MENGGUNAKAN URL CONTEXT.

TUGAS VERIFIKASI:
- Periksa apakah halaman benar-benar milik aplikasi yang dimaksud.
- Cocokkan ID paket: ${packageId}.
- Periksa nama aplikasi dan pengembang jika tersedia.
- Gunakan informasi yang benar-benar ditemukan pada halaman.
- Jangan menyimpulkan fitur hanya dari nama aplikasi.
` : `
Gunakan URL yang diberikan sebagai sumber informasi.
Jika halaman tidak dapat dibaca, jelaskan keterbatasannya.
`}

BUAT INFORMASI:
1. Kategori aplikasi.
2. Tagline singkat.
3. Deskripsi aplikasi dalam bahasa Indonesia.
4. Fitur utama aplikasi.
5. Kelebihan aplikasi.
6. Kegunaan aplikasi.
7. Catatan verifikasi.

ATURAN:
- Utamakan informasi dari halaman sumber.
- Jangan mencampur informasi aplikasi lain.
- Jangan mengarang fitur.
- Jangan mengarang rating atau jumlah unduhan.
- Jangan menganggap aplikasi aman atau resmi tanpa bukti.
- Jangan mengarang nama pengembang.
- Jika informasi tidak ditemukan, tulis dengan jelas di catatan.
- Jangan memilih kategori dewasa.
- Jangan mengarang informasi yang tidak tersedia.

PILIH KATEGORI HANYA DARI DAFTAR:
${daftarKategori}

KEMBALIKAN JSON SAJA DENGAN STRUKTUR:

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
          contents: [{
            role: "user",
            parts: [{ text: prompt }]
          }],
          tools: [{
            url_context: {}
          }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 2500
          }
        }),
        signal: AbortSignal.timeout(60000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini API error:", {
        status: response.status,
        details: data.error?.message
      });

      if (response.status === 429) {
        return res.status(429).json({
          error: "Batas penggunaan Gemini tercapai. Coba lagi nanti."
        });
      }

      if (response.status === 503) {
        return res.status(503).json({
          error: "Server Gemini sedang sibuk. Coba lagi nanti."
        });
      }

      return res.status(502).json({
        error: "Gemini gagal menganalisis aplikasi. Periksa konfigurasi API."
      });
    }

    const candidate = data.candidates?.[0];

    const textResult = candidate?.content?.parts
      ?.map(p => p.text || "")
      .join("")
      .trim();

    if (!textResult) {
      return res.status(502).json({
        error: "AI tidak memberikan hasil analisis."
      });
    }

    // Periksa apakah URL benar-benar berhasil dibaca.
    const metadata = candidate?.urlContextMetadata?.urlMetadata || [];

    const retrievedUrls = metadata
      .filter(item =>
        item.urlRetrievalStatus === "URL_RETRIEVAL_STATUS_SUCCESS"
      )
      .map(item => item.retrievedUrl);

    if (isPlayStore && retrievedUrls.length === 0) {
      return res.status(502).json({
        error: "Gemini belum berhasil membaca halaman Play Store. Informasi belum dapat diverifikasi."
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
            .map(x => x.slice(0, 500))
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
        ? "Google Play Store melalui Gemini URL Context"
        : "URL melalui Gemini URL Context",
      terverifikasi: retrievedUrls.length > 0,
      linkDibaca: retrievedUrls,
      result
    });

  } catch (error) {
    console.error("Server error:", error);

    return res.status(500).json({
      error: "Terjadi kesalahan server atau waktu analisis habis."
    });
  }
}
