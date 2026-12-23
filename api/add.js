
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

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST")
    return gagal(res, 405, "Metode tidak diizinkan.");

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const adminCode = process.env.AI_ADMIN_CODE;
  const branch = process.env.GITHUB_BRANCH || "main";

  if (!token || !repo || !adminCode)
    return gagal(res, 500, "Konfigurasi GitHub belum lengkap.");

  if (!/^[\w.-]+\/[\w.-]+$/.test(repo))
    return gagal(res, 500, "Format GITHUB_REPO tidak valid.");

  if (!samaAman(req.headers["x-admin-code"], adminCode)) {
    await new Promise(r => setTimeout(r, 800));
    return gagal(res, 401, "Kode admin salah.");
  }

  const app = req.body?.app;

  if (!app || typeof app !== "object" || Array.isArray(app))
    return gagal(res, 400, "Data aplikasi tidak valid.");

  const wajib = ["id", "slug", "nama", "kategori", "logo", "versi", "ukuran", "link"];

  for (const k of wajib) {
    if (typeof app[k] !== "string" || !app[k].trim())
      return gagal(res, 400, "Data " + k + " belum lengkap.");
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(app.id))
    return gagal(res, 400, "ID aplikasi tidak valid.");

  if (!/^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(app.slug))
    return gagal(res, 400, "Slug aplikasi tidak valid.");

  if (!Array.isArray(app.build) || !app.build.length)
    return gagal(res, 400, "Arsitektur APK belum dipilih.");

  if (!Array.isArray(app.gambar) || !app.gambar.length)
    return gagal(res, 400, "Screenshot aplikasi belum tersedia.");

  try {
    for (const link of [app.link, app.logo, ...app.gambar]) {
      const u = new URL(link, "https://anxero.my.id");
      if (link === app.link && !["http:", "https:"].includes(u.protocol))
        throw new Error("Link download tidak valid.");
      if (link !== app.link && !u.pathname.startsWith("/images/"))
        throw new Error("Lokasi gambar tidak valid.");
    }
  } catch (e) {
    return gagal(res, 400, e.message || "Link aplikasi tidak valid.");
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

    if (!file.content)
      return gagal(res, 500, "Isi apps.json tidak ditemukan.");

    const data = JSON.parse(
      Buffer.from(file.content, "base64").toString("utf8")
    );

    if (!Array.isArray(data.apps))
      return gagal(res, 500, "Format apps.json tidak sesuai.");

    if (data.apps.some(x => String(x.id) === app.id))
      return gagal(res, 409, "ID aplikasi sudah digunakan. Muat ulang data.");

    if (data.apps.some(x => String(x.slug).toLowerCase() === app.slug.toLowerCase()))
      return gagal(res, 409, "Alamat halaman sudah digunakan. Buat slug baru.");

    const baru = {
      ...app,
      diperbarui: waktuWIB()
    };

    data.apps.unshift(baru);

    const hasil = await gh("/contents/apps.json", {
      method: "PUT",
      body: {
        message: "Tambah APK: " + baru.nama,
        content: Buffer.from(
          JSON.stringify(data, null, 2) + "\n"
        ).toString("base64"),
        sha: file.sha,
        branch
      }
    });

    return res.status(200).json({
      ok: true,
      message: "APK berhasil ditambahkan.",
      nama: baru.nama,
      total: data.apps.length,
      commit: hasil.commit.sha
    });

  } catch (e) {
    console.error("Tambah APK gagal:", e.status, e.message);

    return gagal(
      res,
      e.status === 409 || e.status === 422 ? 409 : e.status || 500,
      e.status === 401 || e.status === 403
        ? "GitHub menolak token. Periksa izin Contents: Read and write."
        : e.status === 404
          ? "Repository, branch, atau apps.json tidak ditemukan."
          : e.message
    );
  }
}
