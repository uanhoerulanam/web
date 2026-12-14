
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
      error: "Nama, versi, ukuran, dan link wajib diisi."
    });
  }

  if (
    nama.length > 100 ||
    versi.length > 40 ||
    ukuran.length > 40 ||
    link.length > 2000 ||
    !Array.isArray(kategori) ||
    kategori.length > 30
  ) {
    return res.status(400).json({
      error: "Data yang dikirim tidak valid."
    });
  }

  let appInfo = {
    judul: "",
    deskripsi: "",
    pengembang: ""
  };

  const isPlayStore =
    /^https:\/\/play\.google\.com\/store\/apps\/details\?/i.test(link.trim());

  if (isPlayStore) {
    try {
      const url = new URL(link.trim());

      if (
        url.hostname !== "play.google.com" ||
        !url.searchParams.get("id")
      ) {
        throw new Error("Link Play Store tidak valid.");
      }

      const response = await fetch(url.toString(), {
        headers: {
          "User-Agent": "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36",
          "Accept-Language": "id-ID,id;q=0.9,en;q=0.8"
        },
        signal: AbortSignal.timeout(15000)
      });

      if (!response.ok) {
        throw new Error("Halaman Play Store tidak dapat dibaca.");
      }

      const html = await response.text();

      function decodeHTML(value) {
        return value
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .replace(/&#39;|&apos;/g, "'")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&#(\d+);/g, (_, n) =>
            String.fromCodePoint(Number(n))
          )
          .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
            String.fromCodePoint(parseInt(n, 16))
          );
      }

      function getMeta(key) {
        const tags = html.match(/<meta\b[^>]*>/gi) || [];

        for (const tag of tags) {
          const name = tag.match(
            /\b(?:name|property|itemprop)=["']([^"']+)["']/i
          );

          const content = tag.match(
            /\bcontent=["']([\s\S]*?)["']/i
          );

          if (
            name &&
            content &&
            name[1].toLowerCase() === key.toLowerCase()
          ) {
            return decodeHTML(content[1]);
          }
        }

        return "";
      }

      const titleMatch = html.match(
        /<title[^>]*>([\s\S]*?)<\/title>/i
      );

      const descriptionMatch = html.match(
        /<div[^>]*itemprop=["']description["'][^>]*>([\s\S]*?)<\/div>/i
      );

      appInfo.judul =
        getMeta("og:title") ||
        (titleMatch ? titleMatch[1] : "");

      appInfo.deskripsi =
        getMeta("description") ||
        getMeta("og:description") ||
        getMeta("itemprop:description") ||
        (descriptionMatch ? descriptionMatch[1] : "");

      appInfo.pengembang =
        getMeta("author") ||
        getMeta("og:site_name") ||
        "";

      appInfo.judul = appInfo.judul
        .replace(/<[^>]*>/g, " ")
        .trim();

      appInfo.deskripsi = decodeHTML(
        appInfo.deskripsi.replace(/<[^>]*>/g, " ")
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 12000);

      if (appInfo.deskripsi.length < 40) {
        throw new Error(
          "Informasi Play Store tidak berhasil dibaca. Coba lagi atau periksa link."
        );
      }

    } catch (error) {
      return res.status(422).json({
        error: error.message ||
          "Gagal mengambil informasi dari Play Store."
      });
    }
  }

  const daftarKategori = kategori
    .filter(k => k.id !== "dewasa")
    .map(k => `${k.id}: ${k.label}`)
    .join("\n");

  const prompt = `
Kamu adalah asisten analisis aplikasi untuk katalog ANKRAIXMOTION.

DATA YANG DIMASUKKAN:
Nama aplikasi: ${nama.trim()}
Versi: ${versi.trim()}
Ukuran: ${ukuran.trim()}
Link: ${link.trim()}

INFORMASI DARI GOOGLE PLAY STORE:
Judul: ${appInfo.judul || "Tidak tersedia"}
Pengembang: ${appInfo.pengembang || "Tidak tersedia"}
Deskripsi:
${appInfo.deskripsi || "Tidak tersedia atau bukan link Play Store."}

TUGAS:
Analisis informasi aplikasi berdasarkan data yang tersedia.

1. Tentukan kategori yang paling sesuai.
2. Buat tagline singkat.
3. Buat deskripsi aplikasi dalam bahasa Indonesia.
4. Susun fitur utama berdasarkan informasi sumber.
5. Jelaskan kelebihan aplikasi.
6. Jelaskan kegunaan aplikasi.
7. Berikan catatan jika ada informasi yang belum dapat dipastikan.

ATURAN PENTING:
- Utamakan informasi dari halaman Play Store.
- Jangan mengarang fitur yang tidak didukung sumber.
- Jangan mengarang rating, jumlah unduhan, atau status premium.
- Jika sumber tidak cukup, jelaskan keterbatasannya dalam catatan.
- Jangan menganggap aplikasi aman atau resmi tanpa bukti.
- Gunakan bahasa Indonesia yang mudah dipahami.
- Jangan memilih kategori dewasa.
- Pilih kategori hanya dari daftar berikut:

${daftarKategori}

KEMBALIKAN JSON SAJA:
{
  "kategori": "id_kategori",
  "tagline": "Tagline singkat",
  "deskripsi": "Deskripsi aplikasi",
  "fitur": [
    {
      "judul": "Nama bagian",
      "poin": ["Fitur 1", "Fitur 2"]
    }
  ],
  "kelebihan": ["Kelebihan 1"],
  "kegunaan": ["Kegunaan 1"],
  "catatan": ["Catatan informasi"]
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
        error: "AI gagal menganalisis aplikasi. Periksa pengaturan API."
      });
    }

    const textResult = data.candidates?.[0]?.content?.parts
      ?.map(p => p.text || "")
      .join("");

    if (!textResult) {
      return res.status(502).json({
        error: "AI tidak memberikan hasil."
      });
    }

    let result;

    try {
      result = JSON.parse(textResult);
    } catch {
      return res.status(502).json({
        error: "Hasil AI tidak dapat dibaca."
      });
    }

    const validCategories = kategori
      .filter(k => k.id !== "dewasa")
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
      ? result.fitur.slice(0, 8).map(f => ({
          judul: String(f.judul || "Fitur").slice(0, 100),
          poin: cleanList(f.poin)
        }))
      : [];

    return res.status(200).json({
      success: true,
      result,
      sumber: isPlayStore ? "Google Play Store" : "Data manual"
    });

  } catch (error) {
    console.error(error);

    return res.status(500).json({
      error: "Terjadi kesalahan pada server."
    });
  }
}
