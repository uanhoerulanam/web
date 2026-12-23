
import { timingSafeEqual } from "node:crypto";

export const config = { maxDuration: 60 };

function samaAman(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

function gagal(res, kode, pesan) {
  return res.status(kode).json({ ok: false, error: pesan });
}

function ambilJSON(teks) {
  const bersih = String(teks || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  return JSON.parse(bersih);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST")
    return gagal(res, 405, "Metode tidak diizinkan.");

  const adminCode = process.env.AI_ADMIN_CODE;
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash";

  if (!adminCode || !apiKey)
    return gagal(res, 500, "AI_ADMIN_CODE atau GEMINI_API_KEY belum diatur di Vercel.");

  if (!samaAman(req.headers["x-admin-code"], adminCode)) {
    await new Promise(r => setTimeout(r, 800));
    return gagal(res, 401, "Kode admin salah.");
  }

  const b = req.body || {};
  const nama = String(b.nama || "").trim();
  const playstore = String(b.playstore || "").trim();
  const link = String(b.link || "").trim();

  if (!nama) return gagal(res, 400, "Nama aplikasi belum diisi.");
  if (!/^https?:\/\//i.test(link))
    return gagal(res, 400, "Link download tidak valid.");

  if (playstore) {
    try {
      const u = new URL(playstore);
      if (
        u.hostname !== "play.google.com" ||
        u.pathname !== "/store/apps/details" ||
        !u.searchParams.get("id")
      ) throw new Error();
    } catch {
      return gagal(res, 400, "Link Google Play Store tidak valid.");
    }
  }

  const contoh = Array.isArray(b.contohFormat)
    ? b.contohFormat.slice(0, 2)
    : [];

  const prompt = `
Kamu adalah analis aplikasi Android untuk katalog ANXERO.
Tugasmu melakukan RISET dan ANALISIS aplikasi secara teliti, bukan membuat promosi kosong.

DATA APLIKASI:
Nama: ${nama}
Link Google Play Store: ${playstore || "Tidak tersedia"}
Link download: ${link}
Versi: ${String(b.versi || "")}
Arsitektur: ${JSON.stringify(b.build || [])}

CONTOH FORMAT APLIKASI LAMA:
${JSON.stringify(contoh, null, 2)}

LANGKAH RISET:
1. Cari aplikasi berdasarkan nama dan link Play Store menggunakan Google Search.
2. Prioritaskan halaman Google Play resmi, situs resmi pengembang, dan dokumentasi resmi.
3. Identifikasi fungsi utama aplikasi dan fitur yang benar-benar tersedia.
4. Cari fitur unggulan yang spesifik, termasuk fitur yang sering terlewat dalam deskripsi umum.
5. Periksa apakah fitur tertentu hanya tersedia pada perangkat, versi, wilayah, atau paket tertentu.
6. Bedakan fitur gratis, berbayar, dan fitur yang ketersediaannya belum jelas.
7. Jangan menganggap semua fitur tersedia di semua perangkat.
8. Jangan mengarang fitur, angka, klaim kualitas, atau kemampuan aplikasi.
9. Jika sumber tidak cukup untuk memastikan fitur, tulis bahwa fitur tersebut belum terverifikasi.
10. Jangan hanya menyalin deskripsi Play Store. Buat penjelasan yang informatif dan mudah dipahami.

CONTOH PENTING:
Jika aplikasi BeautyPlus memiliki fitur HD-in foto dan video, jangan hanya menulis "edit foto dan video".
Cari bukti fitur HD tersebut, jelaskan kegunaannya, dan sebutkan batasan ketersediaannya jika sumber menjelaskannya.
Jangan mengklaim fitur tersebut tersedia jika tidak ada bukti.

FORMAT HASIL:
Balas HANYA JSON valid, tanpa Markdown dan tanpa teks pembuka.
Buat objek dengan field:
{
  "tagline": "Kalimat singkat yang menjelaskan keunggulan utama",
  "deskripsi": "Penjelasan aplikasi yang informatif",
  "unggulan": [],
  "fitur": [],
  "kelebihan": [],
  "kegunaan": [],
  "tips": [],
  "catatan": [],
  "statusVerifikasi": "terverifikasi atau perlu pemeriksaan",
  "fiturBelumTerverifikasi": [],
  "sumber": []
}

PENTING:
- Ikuti bentuk dan gaya data contoh aplikasi lama jika tersedia.
- Jika contoh menggunakan objek atau susunan khusus, pertahankan bentuk tersebut.
- Isi fitur, kelebihan, tips, kegunaan, dan catatan dengan format yang sesuai contoh.
- Jangan mengarang sumber. Masukkan URL sumber yang benar-benar ditemukan.
- Gunakan bahasa Indonesia yang profesional, jelas, dan tidak berlebihan.
`;

  try {
    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent?key=" +
      encodeURIComponent(apiKey);

    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{
          role: "user",
          parts: [{ text: prompt }]
        }],
        tools: [{ google_search: {} }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          maxOutputTokens: 8192
        }
      }),
      signal: AbortSignal.timeout(55000)
    });

    const hasil = await r.json().catch(() => ({}));

    if (!r.ok) {
      console.error("Gemini error:", hasil);
      return gagal(
        res,
        r.status === 429 ? 429 : 502,
        hasil.error?.message || "Gemini gagal melakukan analisis."
      );
    }

    const kandidat = hasil.candidates?.[0];
    const teks = kandidat?.content?.parts
      ?.map(p => p.text || "")
      .join("")
      .trim();

    if (!teks)
      return gagal(res, 502, "Gemini tidak menghasilkan jawaban. Coba lagi.");

    const analisis = ambilJSON(teks);
    if (!analisis || typeof analisis !== "object" || Array.isArray(analisis))
      return gagal(res, 502, "Format hasil analisis Gemini tidak valid.");

    const metadata = kandidat.groundingMetadata || {};
    const sumber = (metadata.groundingChunks || [])
      .map(x => x.web)
      .filter(x => x?.uri)
      .map(x => ({
        judul: x.title || x.uri,
        url: x.uri
      }));

    return res.status(200).json({
      ok: true,
      analisis,
      sumber,
      pencarian: metadata.webSearchQueries || [],
      model
    });

  } catch (e) {
    console.error("Analisis Gemini:", e);
    return gagal(
      res,
      500,
      e.name === "TimeoutError"
        ? "Analisis terlalu lama. Silakan coba lagi."
        : "Gagal menghubungi Gemini: " + e.message
    );
  }
}
