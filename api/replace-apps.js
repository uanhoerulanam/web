
import { timingSafeEqual } from "node:crypto";

export const config = { maxDuration: 30 };

function samaAman(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

function gagal(res, kode, pesan) {
  return res.status(kode).json({ ok: false, error: pesan });
}

function waktuWIB() {
  const d = new Date(Date.now() + 7 * 3600000);
  return d.toISOString().replace("Z", "+07:00");
}

// Membandingkan JSON tanpa terpengaruh urutan properti objek.
function samaData(a, b) {
  if (a === b) return true;

  if (
    a === null ||
    b === null ||
    typeof a !== "object" ||
    typeof b !== "object"
  ) {
    return false;
  }

  if (Array.isArray(a) !== Array.isArray(b)) return false;

  if (Array.isArray(a)) {
    return a.length === b.length &&
      a.every((v, i) => samaData(v, b[i]));
  }

  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();

  return ka.length === kb.length &&
    ka.every((k, i) => k === kb[i] && samaData(a[k], b[k]));
}

function validasiKategori(kategoriLama, kategoriBaru) {
  if (!Array.isArray(kategoriLama) || !Array.isArray(kategoriBaru)) {
    return "Properti kategori harus berupa array.";
  }

  if (kategoriBaru.length < kategoriLama.length) {
    return "Upload ditolak: kategori lama tidak boleh dihapus.";
  }

  const idDipakai = new Set();

  // Semua kategori lama wajib tetap sama dan urutannya tidak berubah.
  for (let i = 0; i < kategoriLama.length; i++) {
    const lama = kategoriLama[i];
    const baru = kategoriBaru[i];

    if (!baru || !samaData(lama, baru)) {
      return "Upload ditolak: kategori lama tidak boleh diubah atau dipindahkan.";
    }

    if (
      !lama ||
      typeof lama.id !== "string" ||
      !lama.id.trim() ||
      idDipakai.has(lama.id)
    ) {
      return "ID kategori lama bermasalah atau duplikat.";
    }

    idDipakai.add(lama.id);
  }

  // Kategori baru hanya boleh ditambahkan setelah kategori lama.
  for (let i = kategoriLama.length; i < kategoriBaru.length; i++) {
    const k = kategoriBaru[i];

    if (!k || typeof k !== "object" || Array.isArray(k)) {
      return "Format kategori baru tidak valid.";
    }

    if (
      typeof k.id !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(k.id)
    ) {
      return "ID kategori baru tidak valid.";
    }

    if (idDipakai.has(k.id)) {
      return "ID kategori " + k.id + " sudah digunakan.";
    }

    if (typeof k.label !== "string" || !k.label.trim()) {
      return "Nama kategori baru belum diisi.";
    }

    if (
      k.ikon !== undefined &&
      typeof k.ikon !== "string"
    ) {
      return "Ikon kategori baru tidak valid.";
    }

    idDipakai.add(k.id);
  }

  return null;
}

function validasiAplikasi(app, semuaKategori) {
  if (!app || typeof app !== "object" || Array.isArray(app)) {
    return "Data aplikasi baru tidak valid.";
  }

  const wajib = [
    "id",
    "slug",
    "nama",
    "kategori",
    "logo",
    "versi",
    "ukuran",
    "link"
  ];

  for (const k of wajib) {
    if (typeof app[k] !== "string" || !app[k].trim()) {
      return "Data " + k + " pada aplikasi baru belum lengkap.";
    }
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(app.id)) {
    return "ID aplikasi baru tidak valid.";
  }

  if (!/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(app.slug)) {
    return "Slug aplikasi baru tidak valid.";
  }

  if (!semuaKategori.has(app.kategori)) {
    return "Kategori utama aplikasi tidak ditemukan.";
  }

  if (app.kategoriTambahan !== undefined) {
    if (
      !Array.isArray(app.kategoriTambahan) ||
      !app.kategoriTambahan.every(
        x => typeof x === "string" && semuaKategori.has(x)
      )
    ) {
      return "Kategori tambahan aplikasi tidak valid.";
    }
  }

  if (
    !Array.isArray(app.build) ||
    !app.build.length ||
    !app.build.every(x => typeof x === "string" && x.trim())
  ) {
    return "Arsitektur APK aplikasi baru tidak valid.";
  }

  if (
    !Array.isArray(app.gambar) ||
    !app.gambar.length ||
    !app.gambar.every(x => typeof x === "string" && x.trim())
  ) {
    return "Screenshot aplikasi baru belum tersedia.";
  }

  try {
    const download = new URL(app.link);

    if (!["http:", "https:"].includes(download.protocol)) {
      return "Link download tidak valid.";
    }

    for (const link of [app.logo, ...app.gambar]) {
      const u = new URL(link, "https://anxero.my.id");

      if (
        !["http:", "https:"].includes(u.protocol) ||
        !u.pathname.startsWith("/images/")
      ) {
        return "Lokasi gambar harus berada di folder /images/.";
      }
    }
  } catch {
    return "Format link aplikasi atau gambar tidak valid.";
  }

  return null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return gagal(res, 405, "Metode tidak diizinkan.");
  }

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const adminCode = process.env.AI_ADMIN_CODE;
  const branch = process.env.GITHUB_BRANCH || "main";

  if (!token || !repo || !adminCode) {
    return gagal(res, 500, "Konfigurasi GitHub belum lengkap.");
  }

  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    return gagal(res, 500, "Format GITHUB_REPO tidak valid.");
  }

  if (!samaAman(req.headers["x-admin-code"], adminCode)) {
    await new Promise(r => setTimeout(r, 800));
    return gagal(res, 401, "Kode admin salah.");
  }

  const appsJson = req.body?.appsJson;

  if (typeof appsJson !== "string" || !appsJson.trim()) {
    return gagal(res, 400, "Hasil JSON dari Gemini belum diisi.");
  }

  if (Buffer.byteLength(appsJson, "utf8") > 4 * 1024 * 1024) {
    return gagal(res, 413, "Ukuran JSON terlalu besar.");
  }

  let hasilData;

  try {
    hasilData = JSON.parse(appsJson);
  } catch {
    return gagal(res, 400, "JSON tidak valid. Periksa hasil dari Gemini.");
  }

  if (
    !hasilData ||
    typeof hasilData !== "object" ||
    Array.isArray(hasilData) ||
    !Array.isArray(hasilData.apps) ||
    !Array.isArray(hasilData.kategori)
  ) {
    return gagal(
      res,
      400,
      "Struktur JSON tidak sesuai. Properti apps dan kategori harus berupa array."
    );
  }

  async function gh(path, opsi = {}) {
    const r = await fetch(
      "https://api.github.com/repos/" + repo + path,
      {
        method: opsi.method || "GET",
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "anxero-admin",
          "Content-Type": "application/json"
        },
        body: opsi.body ? JSON.stringify(opsi.body) : undefined,
        signal: AbortSignal.timeout(20000)
      }
    );

    const data = await r.json().catch(() => ({}));

    if (!r.ok) {
      const e = new Error(data.message || "HTTP " + r.status);
      e.status = r.status;
      throw e;
    }

    return data;
  }

  try {
    const file = await gh(
      "/contents/apps.json?ref=" + encodeURIComponent(branch)
    );

    if (!file.content) {
      return gagal(res, 500, "Isi apps.json lama tidak ditemukan.");
    }

    const dataLama = JSON.parse(
      Buffer.from(file.content, "base64").toString("utf8")
    );

    if (
      !dataLama ||
      !Array.isArray(dataLama.apps) ||
      !Array.isArray(dataLama.kategori)
    ) {
      return gagal(res, 500, "Format apps.json lama tidak sesuai.");
    }

    // Data utama selain apps dan kategori harus tetap sama.
    const rootLama = { ...dataLama };
    const rootBaru = { ...hasilData };

    delete rootLama.apps;
    delete rootBaru.apps;

    delete rootLama.kategori;
    delete rootBaru.kategori;

    if (!samaData(rootLama, rootBaru)) {
      return gagal(
        res,
        400,
        "Upload ditolak: data utama seperti link atau tutorial berubah."
      );
    }

    // Validasi kategori lama dan kategori baru.
    const errorKategori = validasiKategori(
      dataLama.kategori,
      hasilData.kategori
    );

    if (errorKategori) {
      return gagal(res, 400, errorKategori);
    }

    const semuaKategori = new Set(
      hasilData.kategori.map(k => k.id)
    );

    // Pastikan semua aplikasi lama masih ada dan tidak berubah.
    const lamaById = new Map();

    for (const app of dataLama.apps) {
      if (
        !app ||
        typeof app.id !== "string" ||
        lamaById.has(app.id)
      ) {
        return gagal(
          res,
          500,
          "ID aplikasi pada apps.json lama bermasalah."
        );
      }

      lamaById.set(app.id, app);
    }

    if (hasilData.apps.length !== dataLama.apps.length + 1) {
      return gagal(
        res,
        400,
        "Upload ditolak: hasil Gemini harus berisi semua aplikasi lama dan tepat satu aplikasi baru."
      );
    }

    const baru = [];

    for (const app of hasilData.apps) {
      if (!app || typeof app.id !== "string") {
        return gagal(res, 400, "Ada aplikasi tanpa ID yang valid.");
      }

      if (lamaById.has(app.id)) {
        if (!samaData(lamaById.get(app.id), app)) {
          return gagal(
            res,
            400,
            "Upload ditolak: data aplikasi lama dengan ID " +
              app.id +
              " berubah."
          );
        }
      } else {
        baru.push(app);
      }
    }

    if (baru.length !== 1) {
      return gagal(
        res,
        400,
        "Hanya satu aplikasi baru yang boleh ditambahkan."
      );
    }

    const aplikasiBaru = baru[0];

    const errorValidasi = validasiAplikasi(
      aplikasiBaru,
      semuaKategori
    );

    if (errorValidasi) {
      return gagal(res, 400, errorValidasi);
    }

    const slugBaru = aplikasiBaru.slug.toLowerCase();

    if (
      hasilData.apps.some(app =>
        app.id !== aplikasiBaru.id &&
        String(app.slug || "").toLowerCase() === slugBaru
      )
    ) {
      return gagal(res, 409, "Slug aplikasi baru sudah digunakan.");
    }

    // Atur tanggal pembaruan dari server.
    aplikasiBaru.diperbarui = waktuWIB();

    const hasil = await gh("/contents/apps.json", {
      method: "PUT",
      body: {
        message:
          "Tambah APK via Gemini: " + aplikasiBaru.nama,
        content: Buffer.from(
          JSON.stringify(hasilData, null, 2) + "\n"
        ).toString("base64"),
        sha: file.sha,
        branch
      }
    });

    return res.status(200).json({
      ok: true,
      message: "apps.json berhasil diperbarui.",
      nama: aplikasiBaru.nama,
      total: hasilData.apps.length,
      totalKategori: hasilData.kategori.length,
      commit: hasil.commit.sha
    });

  } catch (e) {
    console.error(
      "Upload hasil Gemini gagal:",
      e.status,
      e.message
    );

    return gagal(
      res,
      e.status === 409 || e.status === 422
        ? 409
        : e.status || 500,
      e.status === 401 || e.status === 403
        ? "GitHub menolak token. Periksa izin Contents: Read and write."
        : e.status === 404
          ? "Repository, branch, atau apps.json tidak ditemukan."
          : e.message ||
            "Terjadi kesalahan saat mengunggah apps.json."
    );
  }
}
