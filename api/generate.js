import { timingSafeEqual } from "node:crypto";

export const config = { maxDuration: 60 };

const MODEL_BAWAAN = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.1-flash-lite"];
const BATAS_TOTAL_MS = 55000;
const TIMEOUT_PLAY_MS = 8000;
const TIMEOUT_GEMINI_MS = 25000;

const PLAY_KE_KATEGORI = {
  PHOTOGRAPHY: "foto",
  MUSIC_AND_AUDIO: "musik",
  COMICS: "komik",
  TOOLS: "tools"
};

/* ---------- Fungsi bantu ---------- */
const norm = (s) =>
  String(s || "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const namaCocok = (a, b) => {
  const x = norm(a), y = norm(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
};

function samaAman(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

function kodeKarakter(n) {
  try { return String.fromCodePoint(n); } catch { return ""; }
}

function decodeHtml(s) {
  return String(s || "")
    .replace(/&#(\d+);/g, (_, n) => kodeKarakter(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => kodeKarakter(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function ambilMeta(html, prop) {
  const a = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*?content=["']([^"']*)["']`, "i").exec(html);
  if (a) return decodeHtml(a[1]);
  const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*?(?:property|name)=["']${prop}["']`, "i").exec(html);
  return b ? decodeHtml(b[1]) : "";
}

const bersihkanList = (v, maks = 15) =>
  Array.isArray(v)
    ? v.filter((x) => typeof x === "string").map((x) => x.trim()).filter(Boolean).slice(0, maks)
    : [];

/* ---------- Ambil & baca halaman Google Play ---------- */
async function ambilPlay(packageId) {
  const u = new URL("https://play.google.com/store/apps/details");
  u.searchParams.set("id", packageId);
  u.searchParams.set("hl", "id");
  u.searchParams.set("gl", "ID");

  let terakhir = { timeout: true };
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(u, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
          "Accept": "text/html,application/xhtml+xml",
          "Accept-Language": "id-ID,id;q=0.9,en;q=0.8"
        },
        signal: AbortSignal.timeout(TIMEOUT_PLAY_MS)
      });
      if (r.ok) return { html: await r.text() };
      terakhir = { status: r.status };
      if (r.status === 404) break;
    } catch (e) {
      terakhir = { timeout: e && e.name === "TimeoutError" };
    }
  }
  return { gagal: terakhir };
}

function bacaPlay(html, packageId) {
  let item = null;
  const scripts = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  for (const m of scripts) {
    try {
      const parsed = JSON.parse(m[1]);
      const objs = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed["@graph"]) ? parsed["@graph"] : [parsed];
      for (const o of objs) {
        if (!o || typeof o !== "object" || !o.applicationCategory) continue;
        const u = o.url || o["@id"];
        if (typeof u !== "string") continue;
        try {
          if (new URL(u).searchParams.get("id") === packageId) { item = o; break; }
        } catch { /* abaikan */ }
      }
    } catch { /* abaikan */ }
    if (item) break;
  }

  const judulMeta = ambilMeta(html, "og:title")
    .replace(/\s+[-–—]\s+(Aplikasi|Apps?)\s+(di|on)\s+Google Play.*$/i, "")
    .trim();
  const deskMeta = ambilMeta(html, "og:description") || ambilMeta(html, "description");

  const nama = String((item && item.name) || judulMeta || "").trim();
  const deskripsi = String((item && item.description) || deskMeta || "").trim();
  if (!nama || !deskripsi) return null;

  const author = item && (Array.isArray(item.author) ? item.author[0] : item.author);
  const pengembang = (author && typeof author === "object" ? author.name : author) || "Tidak tersedia";

  return {
    packageId,
    nama,
    pengembang: String(pengembang),
    kategoriPlay: String((item && item.applicationCategory) || ""),
    deskripsi: deskripsi.slice(0, 8000),
    dariJsonLd: !!item,
    deskripsiRingkas: !(item && item.description),
    rating: (item && item.aggregateRating && item.aggregateRating.ratingValue) || null,
    jumlahRating: (item && item.aggregateRating && item.aggregateRating.ratingCount) || null
  };
}

/* ---------- Gemini ---------- */
function infoKuota(data) {
  let harian = false;
  let tunggu = null;
  const details = (data && data.error && data.error.details) || [];
  for (const d of details) {
    const tipe = String((d && d["@type"]) || "");
    if (tipe.includes("QuotaFailure")) {
      for (const v of d.violations || []) {
        if (/PerDay/i.test(`${v.quotaId || ""} ${v.quotaMetric || ""}`)) harian = true;
      }
    }
    if (tipe.includes("RetryInfo") && d.retryDelay) tunggu = String(d.retryDelay);
  }
  return { harian, tunggu };
}

async function panggilGemini(model, apiKey, prompt, pakaiThinking, timeoutMs) {
  const generationConfig = {
    responseMimeType: "application/json",
    temperature: 0.2,
    maxOutputTokens: 4096
  };
  if (pakaiThinking) generationConfig.thinkingConfig = { thinkingLevel: "low" };

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig
      }),
      signal: AbortSignal.timeout(timeoutMs)
    }
  );
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}

function jelaskanAlasan(alasan) {
  if (!alasan.length) return "waktu analisis habis.";
  if (alasan.every((a) => a.jenis === "kuota")) {
    const harian = alasan.some((a) => a.kuota && a.kuota.harian);
    const tunggu = alasan.map((a) => a.kuota && a.kuota.tunggu).find(Boolean);
    return harian
      ? "kuota harian Gemini API habis (reset tengah malam waktu Pasifik, sekitar 14.00-15.00 WIB)."
      : "batas permintaan per menit Gemini API terlampaui" + (tunggu ? ` (coba lagi sekitar ${tunggu})` : "") + ".";
  }
  if (alasan.some((a) => a.jenis === "timeout")) return "Gemini terlalu lama menjawab.";
  return "Gemini gagal membuat analisis (rincian ada di Runtime Logs Vercel).";
}

function buatPrompt(play, admin, daftarKategori) {
  return `
Kamu adalah analis aplikasi untuk katalog ANKRAIXMOTION.

DATA DARI GOOGLE PLAY STORE (sumber utama dan satu-satunya sumber fakta):
${JSON.stringify(
  {
    packageId: play.packageId,
    nama: play.nama,
    pengembang: play.pengembang,
    kategoriPlayStore: play.kategoriPlay,
    deskripsi: play.deskripsi
  },
  null,
  2
)}

DATA TAMBAHAN ADMIN (tidak diverifikasi):
Nama: ${admin.nama}
Versi APK: ${admin.versi}
Ukuran APK: ${admin.ukuran}

TUGAS:
Buat ringkasan aplikasi dalam bahasa Indonesia berdasarkan deskripsi Google Play Store di atas.

ATURAN KETAT:
- Gunakan HANYA isi deskripsi Play Store. Jangan memakai pengetahuan lain, dan jangan memakai informasi aplikasi lain yang namanya mirip.
- Untuk SETIAP poin fitur, sertakan "kutipan": salin PERSIS satu potongan kalimat (minimal 4 kata) dari deskripsi Play Store yang mendukung poin itu.
- Jika tidak ada kalimat pendukung di deskripsi, JANGAN membuat poin tersebut.
- Jangan mengarang rating, jumlah unduhan, atau klaim keamanan.
- Jangan mengklaim fitur MOD atau Premium terbuka.
- Pilih kategori hanya dari daftar berikut:

${daftarKategori}

Kembalikan JSON saja, tanpa teks lain:

{
  "kategori": "id_kategori",
  "tagline": "Satu kalimat kegunaan utama",
  "deskripsi": "Deskripsi singkat, maksimal 3 kalimat",
  "fitur": [
    { "judul": "Nama kelompok fitur", "poin": [ { "teks": "Penjelasan fitur", "kutipan": "potongan kalimat persis dari deskripsi" } ] }
  ],
  "kelebihan": ["Kelebihan yang tertulis di deskripsi"],
  "kegunaan": ["Kegunaan aplikasi"]
}
`;
}

function hasilTanpaAI(play, idValid) {
  const c = play.kategoriPlay;
  let k = /^GAME/.test(c) ? "game" : PLAY_KE_KATEGORI[c] || "lainnya";
  if (!idValid.includes(k)) k = idValid.includes("lainnya") ? "lainnya" : idValid[0] || "lainnya";
  return {
    kategori: k,
    tagline: "",
    deskripsi: play.deskripsi.slice(0, 600),
    fitur: [],
    kelebihan: [],
    kegunaan: [],
    catatan: []
  };
}

/* ---------- Handler utama ---------- */
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const mulai = Date.now();
  const sisa = () => BATAS_TOTAL_MS - (Date.now() - mulai);
  const gagal = (kode, pesan) => res.status(kode).json({ error: pesan });

  if (req.method !== "POST") return gagal(405, "Metode tidak diizinkan.");

  const apiKey = process.env.GEMINI_API_KEY;
  const adminCode = process.env.AI_ADMIN_CODE;
  if (!apiKey || !adminCode) return gagal(500, "Pengaturan AI di Vercel belum lengkap.");

  if (!samaAman(req.headers["x-admin-code"], adminCode)) {
    await new Promise((r) => setTimeout(r, 800));
    return gagal(401, "Kode admin salah.");
  }

  const { nama, versi, ukuran, kategori, link } = req.body || {};
  if (
    typeof nama !== "string" || typeof versi !== "string" ||
    typeof ukuran !== "string" || typeof link !== "string" ||
    !nama.trim() || !versi.trim() || !ukuran.trim() || !link.trim() ||
    !Array.isArray(kategori)
  ) {
    return gagal(400, "Data aplikasi belum lengkap.");
  }

  let appUrl;
  try {
    appUrl = new URL(link);
    if (!["http:", "https:"].includes(appUrl.protocol)) throw new Error();
  } catch {
    return gagal(400, "Link aplikasi tidak valid.");
  }

  const packageId = appUrl.searchParams.get("id") || "";
  const adalahPlayStore =
    appUrl.hostname === "play.google.com" &&
    appUrl.pathname === "/store/apps/details" &&
    /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/.test(packageId);

  if (!adalahPlayStore) {
    return gagal(422, "Untuk analisis otomatis yang akurat, gunakan link halaman Google Play Store (https://play.google.com/store/apps/details?id=...).");
  }

  const kategoriAman = kategori.filter((k) => k && k.id && k.id !== "dewasa");
  const idValid = kategoriAman.map((k) => String(k.id));
  const daftarKategori = kategoriAman.map((k) => `${k.id}: ${k.label}`).join("\n");

  /* 1. Ambil data Google Play Store */
  const ambil = await ambilPlay(packageId);
  if (ambil.gagal) {
    console.error("Play Store gagal:", JSON.stringify(ambil.gagal), packageId);
    if (ambil.gagal.status === 404) return gagal(422, "ID paket tidak ditemukan di Google Play Store. Periksa kembali linknya.");
    if (ambil.gagal.timeout) return gagal(504, "Waktu pengambilan data Google Play Store habis. Coba lagi.");
    return gagal(502, "Google Play Store tidak dapat diakses (kode " + (ambil.gagal.status || "?") + "). Coba lagi nanti.");
  }

  const play = bacaPlay(ambil.html, packageId);
  if (!play) {
    console.error("Data Play Store tidak terbaca untuk:", packageId);
    return gagal(422, "Data aplikasi belum berhasil diverifikasi dari Google Play Store. Halaman mungkin berubah atau tidak menyediakan data yang dapat dibaca.");
  }

  const cocok = namaCocok(nama, play.nama);
  if (!play.dariJsonLd && !cocok) {
    console.error("Verifikasi nama gagal (hanya meta):", play.nama, "vs", nama);
    return gagal(422, `Data belum berhasil diverifikasi: nama di Play Store ("${play.nama}") berbeda dengan nama yang kamu isi ("${nama}"), dan halamannya tidak menyediakan data terstruktur.`);
  }

  /* 2. Minta Gemini merangkum (dengan model cadangan) */
  const modelList = (process.env.GEMINI_MODELS || MODEL_BAWAAN.join(","))
    .split(",").map((s) => s.trim()).filter(Boolean);
  const prompt = buatPrompt(play, { nama, versi, ukuran }, daftarKategori);

  let ai = null;
  const alasan = [];

  for (const model of modelList) {
    if (ai || sisa() < 9000) break;
    let pakaiThinking = true;

    for (let i = 0; i < 2 && !ai; i++) {
      const batas = Math.min(TIMEOUT_GEMINI_MS, sisa() - 3000);
      if (batas < 5000) break;

      let r;
      try {
        r = await panggilGemini(model, apiKey, prompt, pakaiThinking, batas);
      } catch (e) {
        alasan.push({ model, jenis: e && e.name === "TimeoutError" ? "timeout" : "jaringan" });
        break;
      }

      if (r.status === 400 && pakaiThinking) { pakaiThinking = false; continue; }

      if (!r.ok) {
        const jenis = r.status === 429 ? "kuota" : r.status === 404 ? "model-tidak-ada" : "error";
        const kuota = r.status === 429 ? infoKuota(r.data) : null;
        alasan.push({ model, jenis, status: r.status, kuota });
        console.error("Gemini error:", JSON.stringify({
          model, status: r.status,
          pesan: r.data && r.data.error && r.data.error.message,
          rincian: r.data && r.data.error && r.data.error.details
        }));
        break;
      }

      const teks = (((r.data.candidates || [])[0] || {}).content || {}).parts;
      const gabung = Array.isArray(teks) ? teks.map((p) => p.text || "").join("").trim() : "";
      let obj = null;
      try { obj = JSON.parse(gabung); } catch { /* kosong */ }

      if (obj && typeof obj === "object") {
        ai = { obj, model };
      } else {
        alasan.push({ model, jenis: "format", selesai: ((r.data.candidates || [])[0] || {}).finishReason });
        break;
      }
    }
  }

  if (!ai) console.error("Semua model gagal:", JSON.stringify(alasan));

  /* 3. Susun hasil */
  const catatan = [];
  let result;
  let dibuang = 0;

  if (ai) {
    const obj = ai.obj;
    const deskNorm = norm(play.deskripsi);
    const buktiAda = (k) => {
      const q = norm(k);
      return q.length >= 12 && deskNorm.includes(q);
    };

    const fitur = (Array.isArray(obj.fitur) ? obj.fitur : [])
      .slice(0, 10)
      .map((f) => {
        const poin = [];
        for (const p of (Array.isArray(f && f.poin) ? f.poin : []).slice(0, 12)) {
          const teks = typeof p === "string" ? p : p && p.teks;
          const kutipan = p && typeof p === "object" ? p.kutipan : "";
          if (typeof teks === "string" && teks.trim() && buktiAda(kutipan)) poin.push(teks.trim().slice(0, 300));
          else dibuang++;
        }
        return { judul: String((f && f.judul) || "Fitur").slice(0, 100), poin };
      })
      .filter((f) => f.poin.length);

    let kat = String(obj.kategori || "");
    if (!idValid.includes(kat)) kat = idValid.includes("lainnya") ? "lainnya" : idValid[0] || "lainnya";

    result = {
      kategori: kat,
      tagline: String(obj.tagline || "").slice(0, 250),
      deskripsi: String(obj.deskripsi || "").slice(0, 1500),
      fitur,
      kelebihan: bersihkanList(obj.kelebihan),
      kegunaan: bersihkanList(obj.kegunaan),
      catatan
    };

    if (dibuang > 0) catatan.push(`${dibuang} poin fitur dibuang karena kutipan buktinya tidak ditemukan di deskripsi Google Play Store.`);
    if (!fitur.length) catatan.push("Fitur belum berhasil diverifikasi: deskripsi Google Play Store tidak menjelaskan fitur secara spesifik.");
    catatan.push("Kelebihan dan kegunaan merupakan rangkuman AI dari deskripsi Google Play Store, bukan hasil uji aplikasi.");
  } else {
    result = hasilTanpaAI(play, idValid);
    result.catatan = catatan;
    catatan.push("Analisis AI belum tersedia: " + jelaskanAlasan(alasan));
    catatan.push("Deskripsi di atas diambil langsung dari Google Play Store. Fitur, kelebihan, dan kegunaan belum dibuat. Coba analisis lagi nanti.");
  }

  if (!cocok) {
    catatan.push(`Nama yang kamu isi ("${nama}") berbeda dengan nama di Google Play Store ("${play.nama}"). Pastikan link Play Store sudah benar.`);
  }
  if (play.deskripsiRingkas) {
    catatan.push("Deskripsi Google Play Store yang terbaca hanya ringkasan singkat, sehingga informasi terbatas.");
  }
  catatan.push(`Data dasar diperoleh dari halaman Google Play Store (ID paket: ${play.packageId}). Versi dan ukuran APK mengikuti input admin.`);
  catatan.push("Fitur MOD (jika ada) tidak ikut diverifikasi dan perlu diisi manual.");

  return res.status(200).json({
    success: true,
    aiTersedia: !!ai,
    sumber: ai
      ? "Google Play Store (data halaman) + Gemini AI"
      : "Google Play Store (data halaman), tanpa AI",
    verifikasi: {
      nama: play.nama,
      pengembang: play.pengembang,
      packageId: play.packageId,
      namaCocok: cocok,
      model: ai ? ai.model : null,
      poinFiturDibuang: dibuang
    },
    result
  });
                  }
