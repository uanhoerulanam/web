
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
      error: "Data aplikasi belum lengkap."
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

  if (!isPlayStore) {
    return res.status(422).json({
      error: "Untuk analisis otomatis yang akurat, gunakan link halaman Google Play Store."
    });
  }

  const packageId = appUrl.searchParams.get("id");

  const daftarKategori = kategori
    .filter(k => k && k.id && k.id !== "dewasa")
    .map(k => `${k.id}: ${k.label}`)
    .join("\n");

  // 1. Ambil halaman Google Play Store
  let html;

  try {
    const playUrl = new URL(
      "https://play.google.com/store/apps/details"
    );

    playUrl.searchParams.set("id", packageId);
    playUrl.searchParams.set("hl", "id");
    playUrl.searchParams.set("gl", "ID");

    const playResponse = await fetch(playUrl, {
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
        "Accept":
          "text/html,application/xhtml+xml",
        "Accept-Language": "id-ID,id;q=0.9,en;q=0.8"
      },
      signal: AbortSignal.timeout(20000)
    });

    if (!playResponse.ok) {
      console.error(
        "Play Store HTTP:",
        playResponse.status
      );

      return res.status(502).json({
        error: "Google Play Store tidak dapat diakses. Silakan coba lagi nanti."
      });
    }

    html = await playResponse.text();

  } catch (error) {
    console.error("Play Store fetch error:", error);

    return res.status(504).json({
      error: "Waktu pengambilan data Google Play Store habis."
    });
  }

  // 2. Cari data aplikasi JSON-LD
  let appData = null;

  const scripts = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );

  for (const match of scripts) {
    try {
      const parsed = JSON.parse(match[1]);

      const objects = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed["@graph"])
          ? parsed["@graph"]
          : [parsed];

      for (const item of objects) {
        if (
          !item ||
          typeof item !== "object" ||
          !item.applicationCategory
        ) {
          continue;
        }

        const itemUrl = item.url || item["@id"];

        if (typeof itemUrl !== "string") {
          continue;
        }

        try {
          const parsedUrl = new URL(itemUrl);

          if (
            parsedUrl.searchParams.get("id") === packageId
          ) {
            appData = item;
            break;
          }
        } catch {
          // Abaikan URL yang tidak valid
        }
      }

      if (appData) break;

    } catch {
      // Abaikan JSON-LD yang tidak dapat dibaca
    }
  }

  if (!appData || !appData.description || !appData.name) {
    console.error(
      "Data Play Store tidak ditemukan untuk:",
      packageId
    );

    return res.status(422).json({
      error: "Data aplikasi tidak berhasil diverifikasi dari Google Play Store. Halaman mungkin berubah atau tidak menyediakan data yang dapat dibaca."
    });
  }

  const author = Array.isArray(appData.author)
    ? appData.author[0]
    : appData.author;

  const developer =
    typeof author === "object"
      ? author?.name || "Tidak tersedia"
      : author || "Tidak tersedia";

  const playData = {
    packageId,
    nama: appData.name,
    pengembang: developer,
    kategoriPlayStore: appData.applicationCategory,
    deskripsi: String(appData.description).slice(0, 12000),
    rating: appData.aggregateRating?.ratingValue || null,
    jumlahRating: appData.aggregateRating?.ratingCount || null
  };

  // 3. Minta Gemini menganalisis data yang sudah diambil
  const prompt = `
Kamu adalah analis aplikasi untuk katalog ANKRAIXMOTION.

DATA DARI GOOGLE PLAY STORE:
${JSON.stringify(playData, null, 2)}

DATA TAMBAHAN ADMIN:
Nama: ${nama}
Versi APK: ${versi}
Ukuran APK: ${ukuran}
ID Paket: ${packageId}

TUGAS:
Analisis aplikasi berdasarkan data Google Play Store di atas.

Buat:
1. Kategori aplikasi.
2. Tagline singkat.
3. Deskripsi aplikasi dalam bahasa Indonesia.
4. Fitur utama aplikasi.
5. Kelebihan aplikasi.
6. Kegunaan aplikasi.
7. Catatan informasi.

ATURAN:
- Data Google Play Store adalah sumber utama.
- Nama aplikasi harus cocok dengan data Play Store.
- Jangan mengarang fitur yang tidak didukung deskripsi.
- Jangan mengarang rating atau jumlah unduhan.
- Jangan menganggap aplikasi aman atau resmi tanpa bukti.
- Versi dan ukuran APK berasal dari admin, bukan hasil verifikasi Play Store.
- Jika fitur tidak dijelaskan, jangan membuat klaim spesifik.
- Gunakan bahasa Indonesia yang jelas dan mudah dipahami.
- Jangan memilih kategori dewasa.
- Pilih kategori hanya dari daftar berikut:

${daftarKategori}

Kembalikan JSON saja:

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
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
            maxOutputTokens: 2000
          }
        }),
        signal: AbortSignal.timeout(50000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini API error:", {
        status: response.status,
        message: data.error?.message
      });

      if (response.status === 429) {
        return res.status(429).json({
          error: "Kuota Gemini API mencapai batas. Tunggu kuota tersedia kembali atau periksa Rate Limits Google AI Studio."
        });
      }

      return res.status(502).json({
        error: "Gemini gagal membuat analisis. Periksa Runtime Logs Vercel."
      });
    }

    const textResult = data.candidates?.[0]?.content?.parts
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
      result = JSON.parse(textResult);
    } catch {
      console.error("JSON Gemini tidak valid:", textResult);

      return res.status(502).json({
        error: "Format hasil analisis tidak dapat dibaca."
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
          judul: String(f?.judul || "Fitur").slice(0, 100),
          poin: cleanList(f?.poin)
        }))
      : [];

    result.catatan.push(
      "Data dasar diperoleh dari halaman Google Play Store. Versi dan ukuran APK mengikuti input admin."
    );

    return res.status(200).json({
      success: true,
      sumber: "Google Play Store (data halaman) + Gemini AI",
      verifikasi: {
        nama: playData.nama,
        pengembang: playData.pengembang,
        packageId: playData.packageId
      },
      result
    });

  } catch (error) {
    console.error("Gemini server error:", error);

    if (error.name === "TimeoutError") {
      return res.status(504).json({
        error: "Gemini terlalu lama membuat analisis. Silakan coba lagi nanti."
      });
    }

    return res.status(500).json({
      error: "Terjadi kesalahan server saat membuat analisis."
    });
  }
}
