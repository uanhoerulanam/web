import { timingSafeEqual } from "node:crypto";

export const config = { maxDuration: 60 };

/*
  Isi Otomatis dengan AI (dipanggil dari tambah.html -> POST /api/generate)
  Yang diambil dari Google Play Store: logo, screenshot, rating, deskripsi resmi.
  Yang ditulis AI dari deskripsi itu: kategori, tagline, deskripsi, fitur lengkap, kelebihan, kegunaan, tips, catatan.
  Variabel Vercel:
    AI_ADMIN_CODE   kode admin (wajib)
    GEMINI_API_KEY  kunci Google AI Studio (opsional; tanpa ini hanya logo, screenshot, dan deskripsi Play Store yang terisi)
    GEMINI_MODEL    opsional, bawaan gemini-3.5-flash-lite
*/

function samaAman(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

const dekode = (s) => String(s || "")
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

function metaIsi(html, prop) {
  const re = new RegExp('<meta[^>]+(?:property|name)="' + prop + '"[^>]+content="([^"]*)"', "i");
  const m = html.match(re);
  return m ? dekode(m[1]).trim() : "";
}

/* Hanya gambar dari server gambar Google; ukuran diatur lewat akhiran =wNNN */
function bersihGambar(u, w) {
  try {
    const x = new URL(String(u || "").trim().replace(/^\/\//, "https://"));
    if (x.protocol !== "https:" || !/(^|\.)googleusercontent\.com$/.test(x.hostname)) return "";
    return x.origin + x.pathname.replace(/=[^/]*$/, "") + "=w" + w;
  } catch { return ""; }
}
const dasarGambar = (u) => String(u || "").replace(/=w\d+$/, "");
const daftarGambar = (v) => (Array.isArray(v) ? v : v ? [v] : [])
  .map((x) => (typeof x === "string" ? x : (x && (x.url || x.contentUrl)) || ""));

function bacaPlayStore(html) {
  let ld = {};
  const m = html.match(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i);
  if (m) { try { ld = JSON.parse(m[1]); } catch { /* abaikan */ } }
  const judul = metaIsi(html, "og:title").replace(/\s*-\s*Apps on Google Play$/i, "").replace(/\s*-\s*Aplikasi di Google Play$/i, "");

  const logo = bersihGambar(daftarGambar(ld.image)[0] || metaIsi(html, "og:image"), 512);
  let shots = [...new Set(daftarGambar(ld.screenshot).map((u) => bersihGambar(u, 720)).filter(Boolean))];
  if (!shots.length) {
    const ketemu = html.match(/https:\/\/play-lh\.googleusercontent\.com\/[\w-]+=w526-h296[^"'\s)\\]*/g) || [];
    shots = [...new Set(ketemu.map((u) => bersihGambar(u, 720)).filter(Boolean))];
  }
  shots = shots.filter((u) => dasarGambar(u) !== dasarGambar(logo)).slice(0, 8);

  const rv = Number(ld.aggregateRating && ld.aggregateRating.ratingValue);
  return {
    nama: String(ld.name || judul || "").trim(),
    pengembang: String((ld.author && ld.author.name) || "").trim(),
    kategoriPlay: String(ld.applicationCategory || "").trim(),
    deskripsi: String(ld.description || metaIsi(html, "og:description") || metaIsi(html, "description") || "").trim(),
    logo, gambar: shots,
    rating: rv > 0 ? rv.toFixed(1) : ""
  };
}

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const bersih = (a, n) => (Array.isArray(a) ? a : []).map((x) => String(x || "").trim()).filter(Boolean).slice(0, n);

export default async function handler(req, res) {
  try { return await proses(req, res); }
  catch (e) {
    console.error("generate crash:", e && e.message);
    if (!res.headersSent) return res.status(500).json({ error: "Server error: " + (e && e.message ? String(e.message).slice(0, 150) : "tidak diketahui") });
  }
}

async function proses(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const gagal = (kode, pesan) => res.status(kode).json({ error: pesan });

  if (req.method !== "POST") return gagal(405, "Metode tidak diizinkan.");

  const adminCode = process.env.AI_ADMIN_CODE;
  if (!adminCode) return gagal(500, "AI_ADMIN_CODE belum diatur di Vercel.");
  if (!samaAman(req.headers["x-admin-code"], adminCode)) {
    await new Promise((r) => setTimeout(r, 800));
    return gagal(401, "Kode admin salah.");
  }

  const b = req.body || {};
  const nama = String(b.nama || "").trim().slice(0, 120);
  const versi = String(b.versi || "").trim().slice(0, 40);
  const ukuran = String(b.ukuran || "").trim().slice(0, 40);
  const kategori = (Array.isArray(b.kategori) ? b.kategori : []).filter((k) => k && /^[a-z0-9-]{1,30}$/.test(k.id));
  if (!nama || !versi || !ukuran) return gagal(400, "Nama, versi, dan ukuran wajib diisi.");

  let packageId = "";
  try {
    const u = new URL(String(b.link || ""));
    if (u.hostname !== "play.google.com" || u.pathname !== "/store/apps/details") throw new Error("x");
    packageId = u.searchParams.get("id") || "";
    if (!/^[A-Za-z0-9._]{3,150}$/.test(packageId)) throw new Error("x");
  } catch {
    return gagal(400, "Link Google Play Store tidak valid.");
  }

  /* 1. Baca halaman Google Play Store */
  let play;
  try {
    const r = await fetch("https://play.google.com/store/apps/details?id=" + encodeURIComponent(packageId) + "&hl=id&gl=ID", {
      headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36", "Accept-Language": "id-ID,id;q=0.9" },
      signal: AbortSignal.timeout(10000)
    });
    if (r.status === 404) return gagal(404, "Aplikasi tidak ditemukan di Google Play Store. Periksa link-nya.");
    if (!r.ok) throw new Error("HTTP " + r.status);
    play = bacaPlayStore(await r.text());
  } catch (e) {
    return gagal(502, "Gagal membaca Google Play Store: " + (e && e.message ? e.message : "coba lagi."));
  }
  if (!play.nama && !play.deskripsi) return gagal(502, "Data aplikasi tidak terbaca dari Google Play Store.");

  const verifikasi = {
    nama: play.nama, pengembang: play.pengembang, packageId,
    namaCocok: !play.nama || norm(play.nama).includes(norm(nama)) || norm(nama).includes(norm(play.nama))
  };

  const hasil = {
    kategori: "", tagline: "", deskripsi: play.deskripsi.slice(0, 800),
    logo: play.logo, gambar: play.gambar, rating: play.rating,
    fitur: [], kelebihan: [], kegunaan: [], tips: [], catatan: []
  };
  const kirim = (aiTersedia) => res.status(200).json({ result: hasil, sumber: "Google Play Store", verifikasi, aiTersedia });

  /* 2. Rangkum dengan AI (jika kunci tersedia) */
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!key) {
    hasil.catatan = ["Analisis AI belum aktif: GEMINI_API_KEY belum diatur di Vercel."];
    return kirim(false);
  }

  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const prompt =
    "Kamu menulis halaman katalog aplikasi dalam Bahasa Indonesia yang ramah, jelas, dan selengkap mungkin, tetapi tetap AKURAT.\n" +
    "ATURAN KETAT:\n" +
    "- Gunakan HANYA informasi yang ada di deskripsi Google Play Store di bawah. Dilarang mengarang fitur, angka, harga, atau klaim.\n" +
    "- Jangan menyebut MOD, premium gratis, crack, tanpa iklan, atau fitur yang terbuka. Itu bukan data dari Play Store.\n" +
    "- Jangan memakai emoji. Tulis kalimat pendek satu baris per poin.\n" +
    "- Jika informasi kurang, tulis lebih sedikit daripada mengarang.\n\n" +
    "Nama: " + nama + "\nVersi: " + versi + "\nUkuran: " + ukuran + "\n" +
    "Nama di Play Store: " + play.nama + "\nPengembang: " + play.pengembang + "\nKategori Play Store: " + play.kategoriPlay + "\n" +
    "Deskripsi Play Store:\n" + play.deskripsi.slice(0, 5000) + "\n\n" +
    "Pilihan id kategori katalog: " + kategori.map((k) => k.id + " (" + k.label + ")").join(", ") + "\n\n" +
    "Isi JSON dengan ketentuan:\n" +
    "- kategori: salah satu id di atas yang paling cocok.\n" +
    "- tagline: satu kalimat kegunaan utama.\n" +
    "- deskripsi: 3 sampai 4 kalimat tentang apa aplikasi ini dan untuk siapa.\n" +
    "- fitur: 3 sampai 7 kelompok fitur. Tiap kelompok punya judul ringkas dan 3 sampai 8 poin yang spesifik (apa yang bisa dilakukan).\n" +
    "- kelebihan: 4 sampai 6 poin.\n" +
    "- kegunaan: 4 sampai 6 situasi nyata kapan aplikasi ini dipakai.\n" +
    "- tips: 3 sampai 5 tips memakai aplikasi, hanya dari fitur yang disebut di deskripsi. Kosongkan jika tidak ada dasarnya.\n" +
    "- catatan: 2 sampai 4 catatan jujur (misalnya hasil bisa berbeda tiap perangkat atau butuh internet, hanya jika deskripsi mendukung).\n\n" +
    'Balas HANYA JSON: {"kategori":"","tagline":"","deskripsi":"","fitur":[{"judul":"","poin":[""]}],"kelebihan":[""],"kegunaan":[""],"tips":[""],"catatan":[""]}';

  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.3, maxOutputTokens: 4096 }
      }),
      signal: AbortSignal.timeout(45000)
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((data.error && data.error.message) || "HTTP " + r.status);
    const teks = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts
      ? data.candidates[0].content.parts.map((p) => p.text || "").join("") : "";
    const j = JSON.parse(teks.replace(/^```(?:json)?|```$/g, "").trim());

    hasil.kategori = kategori.some((k) => k.id === j.kategori) ? j.kategori : "";
    hasil.tagline = String(j.tagline || "").slice(0, 160);
    hasil.deskripsi = String(j.deskripsi || hasil.deskripsi).slice(0, 800);
    hasil.fitur = (Array.isArray(j.fitur) ? j.fitur : []).slice(0, 8).map((f) => ({
      judul: String((f && f.judul) || "").trim().slice(0, 80),
      poin: bersih(f && f.poin, 10)
    })).filter((f) => f.judul);
    hasil.kelebihan = bersih(j.kelebihan, 8);
    hasil.kegunaan = bersih(j.kegunaan, 8);
    hasil.tips = bersih(j.tips, 6);
    hasil.catatan = bersih(j.catatan, 5);
    return kirim(true);
  } catch (e) {
    console.error("AI gagal:", e && e.message);
    hasil.catatan = ["Analisis AI gagal: " + (e && e.message ? String(e.message).slice(0, 160) : "tidak diketahui") + ". Deskripsi diambil langsung dari Play Store."];
    return kirim(false);
  }
}
