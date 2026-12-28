
import { timingSafeEqual } from "node:crypto";

export const config = { maxDuration: 30 };

function samaAman(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

function waktuWIB() {
  const d = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return d.toISOString().replace("Z", "+07:00");
}

function pesanGitHub(e) {
  if (e.status === 401 || e.status === 403)
    return "GitHub menolak token. Periksa izin Contents: Read and write.";
  if (e.status === 404)
    return "Repository atau file apps.json tidak ditemukan.";
  if (e.status === 409 || e.status === 422)
    return "Perubahan bentrok di GitHub. Silakan coba lagi.";
  if (e.name === "TimeoutError")
    return "GitHub terlalu lama merespons. Coba lagi.";
  return "Gagal memperbarui APK: " + e.message;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  const gagal = (kode, pesan) =>
    res.status(kode).json({ ok: false, error: pesan });

  if (req.method !== "POST")
    return gagal(405, "Metode tidak diizinkan.");

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const adminCode = process.env.AI_ADMIN_CODE;
  const branch = process.env.GITHUB_BRANCH || "main";

  if (!token || !repo || !adminCode ||
      !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    return gagal(500, "Konfigurasi GitHub belum lengkap di Vercel.");
  }

  if (!samaAman(req.headers["x-admin-code"], adminCode)) {
    await new Promise(r => setTimeout(r, 800));
    return gagal(401, "Kode admin salah.");
  }

  const body = req.body || {};
  const id = String(body.id || "").trim();
  const versi = String(body.versi || "").trim();
  const ukuran = String(body.ukuran || "").trim();
  const link = String(body.link || "").trim();

  // Tidak dikirim = pesan lama dipertahankan; dikirim kosong = dihapus.
  const pesanAdmin = typeof body.pesanAdmin === "string" ? body.pesanAdmin.trim() : null;
  if (pesanAdmin !== null && pesanAdmin.length > 1000)
    return gagal(400, "Pesan admin maksimal 1000 karakter.");

  if (!id) return gagal(400, "ID aplikasi tidak ditemukan.");
  if (!versi || versi.length > 50)
    return gagal(400, "Versi APK tidak valid.");
  if (!ukuran || ukuran.length > 30)
    return gagal(400, "Ukuran APK tidak valid.");

  try {
    const url = new URL(link);
    if (!["http:", "https:"].includes(url.protocol))
      return gagal(400, "Link download harus menggunakan HTTP atau HTTPS.");
  } catch {
    return gagal(400, "Link download tidak valid.");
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
    // Ambil apps.json dari GitHub
    const file = await gh(
      "/contents/apps.json?ref=" + encodeURIComponent(branch)
    );

    if (!file.content)
      return gagal(500, "Isi apps.json tidak ditemukan.");

    const isi = Buffer.from(file.content, "base64").toString("utf8");
    const data = JSON.parse(isi);

    if (!Array.isArray(data.apps))
      return gagal(500, "Format apps.json tidak sesuai.");

    // Cari APK berdasarkan ID
    const index = data.apps.findIndex(
      app => String(app.id) === id
    );

    if (index === -1)
      return gagal(404, "APK yang ingin diperbarui tidak ditemukan.");

    // Pertahankan seluruh informasi APK lainnya
    data.apps[index] = {
      ...data.apps[index],
      versi,
      ukuran,
      link,
      diperbarui: waktuWIB()
    };

    if (pesanAdmin) data.apps[index].pesanAdmin = pesanAdmin;
    else if (pesanAdmin === "") delete data.apps[index].pesanAdmin;

    // Simpan apps.json ke GitHub
    const hasil = await gh("/contents/apps.json", {
      method: "PUT",
      body: {
        message: "Update APK: " + data.apps[index].nama,
        content: Buffer.from(
          JSON.stringify(data, null, 2) + "\n"
        ).toString("base64"),
        sha: file.sha,
        branch
      }
    });

    return res.status(200).json({
      ok: true,
      message: "APK berhasil diperbarui.",
      nama: data.apps[index].nama,
      versi,
      ukuran,
      link,
      commit: hasil.commit.sha
    });

  } catch (e) {
    console.error("Update APK gagal:", e.status, e.message);
    return gagal(
      e.status === 404 ? 502 : e.status || 500,
      pesanGitHub(e)
    );
  }
}
