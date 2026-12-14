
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

  const {
    nama,
    versi,
    ukuran,
    kategori,
    link
  } = req.body || {};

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

  const isDirectApk = /\.apk(?:$|[?#])/i.test(appUrl.pathname);

  if (isDirectApk) {
    return res.status(422).json({
      error: "AI tidak dapat membaca isi file APK secara langsung. Gunakan link halaman Google Play Store untuk verifikasi."
    });
  }

  const packageId = isPlayStore
    ? appUrl.searchParams.get("id")
    : "";

  const daftarKategori = kategori
    .filter(k => k && k.id && k.id !== "dewasa")
    .map(k => `${k.id}: ${k.label}`)
    .join("\n");

  const sumber = isPlayStore
    ? `
SUMBER VERIFIKASI:
Google Play Store: ${link}
ID paket aplikasi: ${packageId}

Baca halaman Google Play Store menggunakan URL Context.
Pastikan informasi yang dibaca cocok dengan ID paket tersebut.
`
    : `
SUMBER VERIFIKASI:
Halaman aplikasi: ${link}

Gunakan URL Context untuk mencoba membaca halaman tersebut.
Pastikan halaman benar-benar berkaitan dengan aplikasi yang dimaksud.
`;

  const prompt = `
Kamu adalah analis aplikasi untuk katalog ANKRAIXMOTION.

DATA APLIKASI:
Nama: ${nama}
Versi yang diberikan admin: ${versi}
Ukuran APK yang diberikan admin: ${ukuran}

${sumber}

TUGAS:
Analisis aplikasi berdasarkan isi halaman sumber yang berhasil dibaca.

Buat informasi:
1. Kategori aplikasi.
2. Tagline singkat.
3. Deskripsi aplikasi.
4. Fitur utama.
5. Kelebihan.
6. Kegunaan.
7. Catatan informasi.

ATURAN WAJIB:
- Gunakan informasi dari halaman sumber yang berhasil dibaca.
- Cocokkan nama aplikasi dan ID paket jika tersedia.
- Jangan menggunakan informasi aplikasi lain yang namanya mirip.
- Jangan mengarang fitur atau kegunaan.
- Jangan mengarang rating, jumlah unduhan, atau informasi pengembang.
- Jangan menganggap aplikasi aman atau resmi tanpa bukti.
- Versi dan ukuran APK berasal dari admin, bukan hasil verifikasi halaman.
- Jika informasi tidak ditemukan, jelaskan dalam catatan.
- Jangan memilih kategori dewasa.
- Pilih kategori hanya dari daftar berikut:

${daftarKategori}

Kembalikan JSON saja dengan struktur:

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
          contents: [
            {
              role: "user",
              parts: [
                { text: prompt }
              ]
            }
          ],
          tools: [
            {
              urlContext: {}
            }
          ],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 2000
          }
        }),
        signal: AbortSignal.timeout(110000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini API error:", {
        status: response.status,
        message: data.error?.message,
        statusText: data.error?.status
      });

      if (response.status === 429) {
        return res.status(429).json({
          error: "Kuota Gemini API sedang habis atau mencapai batas penggunaan. Periksa Rate Limits di Google AI Studio."
        });
      }

      if (
        response.status === 401 ||
        response.status === 403
      ) {
        return res.status(502).json({
          error: "Gemini menolak akses API. Periksa API key dan akses project."
        });
      }

      return res.status(502).json({
        error: "Gemini gagal memproses permintaan. Periksa log Vercel."
      });
    }

    const candidate = data.candidates?.[0];

    const urlMetadata =
      candidate?.urlContextMetadata?.urlMetadata || [];

    const berhasilMembaca = urlMetadata.some(item =>
      item.urlRetrievalStatus ===
      "URL_RETRIEVAL_STATUS_SUCCESS"
    );

    if (!berhasilMembaca) {
      console.error(
        "URL Context tidak berhasil membaca:",
        urlMetadata
      );

      return res.status(422).json({
        error: "Gemini tidak berhasil membaca halaman sumber. Pastikan link Play Store benar dan dapat diakses."
      });
    }

    const textResult = candidate?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!textResult) {
      return res.status(502).json({
        error: "Gemini tidak memberikan hasil analisis."
      });
    }

    let result;

    try {
      const cleaned = textResult
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();

      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");

      if (start === -1 || end === -1 || end < start) {
        throw new Error("JSON tidak ditemukan.");
      }

      result = JSON.parse(
        cleaned.slice(start, end + 1)
      );
    } catch (error) {
      console.error("Hasil AI bukan JSON:", error.message);

      return res.status(502).json({
        error: "Format hasil analisis AI tidak dapat dibaca. Silakan coba lagi."
      });
    }

    const validCategories = kategori
      .filter(k => k && k.id && k.id !== "dewasa")
      .map(k => k.id);

    if (!validCategories.includes(result.kategori)) {
      result.kategori = "lainnya";
    }

    const cleanList = value =>
      Array.isArray(value)
        ? value
            .filter(x => typeof x === "string")
            .map(x => x.trim())
            .filter(Boolean)
            .slice(0, 15)
        : [];

    result.tagline = String(
      result.tagline || ""
    ).slice(0, 250);

    result.deskripsi = String(
      result.deskripsi || ""
    ).slice(0, 1500);

    result.kelebihan = cleanList(result.kelebihan);
    result.kegunaan = cleanList(result.kegunaan);
    result.catatan = cleanList(result.catatan);

    result.fitur = Array.isArray(result.fitur)
      ? result.fitur.slice(0, 10).map(f => ({
          judul: String(
            f?.judul || "Fitur"
          ).slice(0, 100),
          poin: cleanList(f?.poin)
        }))
      : [];

    return res.status(200).json({
      success: true,
      sumber: isPlayStore
        ? "Google Play Store melalui URL Context"
        : "Halaman web melalui URL Context",
      result
    });

  } catch (error) {
    console.error("Server error:", error);

    if (error.name === "TimeoutError") {
      return res.status(504).json({
        error: "Analisis melewati batas waktu. Silakan coba lagi nanti."
      });
    }

    return res.status(500).json({
      error: "Terjadi kesalahan server. Periksa Runtime Logs Vercel."
    });
  }
}
