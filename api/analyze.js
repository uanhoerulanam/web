
import { timingSafeEqual } from "node:crypto";

export const config = { maxDuration: 60 };

function samaAman(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

function gagal(res, kode, pesan, tambahan = {}) {
  return res.status(kode).json({
    ok: false,
    error: pesan,
    ...tambahan
  });
}

function ambilJSON(teks) {
  const bersih = String(teks || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();

  return JSON.parse(bersih);
}

function waktuTunggu(data, headers) {
  const retry = headers?.get("retry-after");

  if (retry && !isNaN(Number(retry))) {
    return Math.max(1, Math.ceil(Number(retry)));
  }

  const detail = data?.error?.details || [];

  for (const item of detail) {
    const seconds = item.retryDelay?.match(/(\d+(?:\.\d+)?)s/);

    if (seconds) {
      return Math.max(1, Math.ceil(Number(seconds[1])));
    }
  }

  return null;
}

function pesanError(status, data, tunggu) {
  const pesanAsli = String(
    data?.error?.message || ""
  ).toLowerCase();

  if (
    status === 429 ||
    pesanAsli.includes("quota") ||
    pesanAsli.includes("rate limit")
  ) {
    return {
      kode: 429,
      pesan: tunggu
        ? `Kuota Gemini sedang mencapai batas. Silakan coba lagi sekitar ${tunggu} detik.`
        : "Kuota Gemini sedang habis atau mencapai batas penggunaan. Periksa kuota Google AI Studio, lalu coba lagi."
    };
  }

  if (status === 401) {
    return {
      kode: 401,
      pesan: "API Key Gemini tidak valid. Periksa GEMINI_API_KEY di Vercel."
    };
  }

  if (status === 403) {
    return {
      kode: 403,
      pesan: "Akses Gemini ditolak. Periksa API Key, izin API, dan pengaturan Google AI Studio."
    };
  }

  if (status === 404) {
    return {
      kode: 404,
      pesan: "Model Gemini tidak ditemukan. Periksa nama GEMINI_MODEL di Vercel."
    };
  }

  if (status >= 500) {
    return {
      kode: 502,
      pesan: "Server Gemini sedang mengalami gangguan. Silakan coba lagi nanti."
    };
  }

  return {
    kode: 502,
    pesan: data?.error?.message
      ? "Gemini gagal melakukan analisis: " + data.error.message
      : "Gemini gagal melakukan analisis. Silakan coba lagi."
  };
}

function tunggu(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return gagal(res, 405, "Metode tidak diizinkan.");
  }

  const adminCode = process.env.AI_ADMIN_CODE;
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash";

  if (!adminCode || !apiKey) {
    return gagal(
      res,
      500,
      "AI_ADMIN_CODE atau GEMINI_API_KEY belum diatur di Vercel."
    );
  }

  if (!samaAman(req.headers["x-admin-code"], adminCode)) {
    await tunggu(800);
    return gagal(res, 401, "Kode admin salah.");
  }

  const b = req.body || {};

  const nama = String(b.nama || "").trim();
  const playstore = String(b.playstore || "").trim();
  const link = String(b.link || "").trim();

  if (!nama) {
    return gagal(res, 400, "Nama aplikasi belum diisi.");
  }

  if (!/^https?:\/\//i.test(link)) {
    return gagal(res, 400, "Link download tidak valid.");
  }

  if (playstore) {
    try {
      const u = new URL(playstore);

      if (
        u.hostname !== "play.google.com" ||
        u.pathname !== "/store/apps/details" ||
        !u.searchParams.get("id")
      ) {
        throw new Error();
      }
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
4. Cari fitur unggulan yang spesifik.
5. Periksa apakah fitur tertentu hanya tersedia pada perangkat, versi, wilayah, atau paket tertentu.
6. Bedakan fitur gratis, berbayar, dan fitur yang belum jelas.
7. Jangan menganggap semua fitur tersedia di semua perangkat.
8. Jangan mengarang fitur, angka, klaim kualitas, atau kemampuan aplikasi.
9. Jika sumber tidak cukup, tulis bahwa fitur belum terverifikasi.
10. Jangan hanya menyalin deskripsi Play Store.

CONTOH PENTING:
Jika aplikasi BeautyPlus memiliki fitur HD-in foto dan video, cari bukti fitur tersebut, jelaskan kegunaannya, dan sebutkan batasan ketersediaannya jika sumber menjelaskan.
Jangan mengklaim fitur tersedia tanpa bukti.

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
- Isi fitur, kelebihan, tips, kegunaan, dan catatan sesuai contoh.
- Jangan mengarang sumber.
- Gunakan bahasa Indonesia yang profesional, jelas, dan tidak berlebihan.
`;

  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(model) +
    ":generateContent?key=" +
    encodeURIComponent(apiKey);

  const maksimalPercobaan = 2;

  for (let percobaan = 1; percobaan <= maksimalPercobaan; percobaan++) {
    try {
      const controller = AbortSignal.timeout(55000);

      const r = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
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
        signal: controller
      });

      const hasil = await r.json().catch(() => ({}));

      if (!r.ok) {
        console.error("Gemini error:", {
          status: r.status,
          error: hasil.error
        });

        const tungguDetik = waktuTunggu(hasil, r.headers);
        const error = pesanError(r.status, hasil, tungguDetik);

        // Coba ulang hanya untuk gangguan server sementara.
        if (
          r.status >= 500 &&
          percobaan < maksimalPercobaan
        ) {
          await tunggu(1500);
          continue;
        }

        return gagal(res, error.kode, error.pesan, {
          model,
          retryAfter: tungguDetik
        });
      }

      const kandidat = hasil.candidates?.[0];

      const teks = kandidat?.content?.parts
        ?.map(p => p.text || "")
        .join("")
        .trim();

      if (!teks) {
        const alasan = kandidat?.finishReason;

        return gagal(
          res,
          502,
          alasan
            ? "Gemini tidak menghasilkan jawaban lengkap. Alasan: " + alasan
            : "Gemini tidak menghasilkan jawaban. Silakan coba lagi.",
          { model }
        );
      }

      let analisis;

      try {
        analisis = ambilJSON(teks);
      } catch {
        return gagal(
          res,
          502,
          "Gemini menghasilkan format yang tidak valid. Silakan ulangi analisis.",
          { model }
        );
      }

      if (
        !analisis ||
        typeof analisis !== "object" ||
        Array.isArray(analisis)
      ) {
        return gagal(
          res,
          502,
          "Format hasil analisis Gemini tidak valid.",
          { model }
        );
      }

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

      if (
        percobaan < maksimalPercobaan &&
        e.name !== "TimeoutError"
      ) {
        await tunggu(1500);
        continue;
      }

      return gagal(
        res,
        500,
        e.name === "TimeoutError"
          ? "Analisis terlalu lama. Silakan coba lagi."
          : "Gagal menghubungi Gemini. Periksa koneksi atau coba lagi nanti.",
        { model }
      );
    }
  }

  return gagal(
    res,
    502,
    "Analisis gagal setelah beberapa percobaan. Silakan coba lagi.",
    { model }
  );
}
