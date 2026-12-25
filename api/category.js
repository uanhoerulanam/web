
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

  const kategori = req.body?.kategori || {};
  const id = String(kategori.id || "").trim().toLowerCase();
  const label = String(kategori.label || "").trim();
  const ikon = String(kategori.ikon || "").trim();

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    return gagal(res, 400, "ID kategori tidak valid. Gunakan huruf kecil dan tanda hubung.");
  }

  if (!label || label.length > 40) {
    return gagal(res, 400, "Nama kategori wajib diisi, maksimal 40 karakter.");
  }

  if (id === "dewasa") {
    return gagal(res, 400, "ID kategori tersebut tidak dapat ditambahkan melalui halaman ini.");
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
      return gagal(res, 500, "Isi apps.json tidak ditemukan.");
    }

    const data = JSON.parse(
      Buffer.from(file.content, "base64").toString("utf8")
    );

    if (!Array.isArray(data.kategori) || !Array.isArray(data.apps)) {
      return gagal(res, 500, "Struktur apps.json tidak sesuai.");
    }

    if (data.kategori.some(k => String(k.id) === id)) {
      return gagal(res, 409, "ID kategori sudah digunakan.");
    }

    if (data.kategori.some(
      k => String(k.label || "").toLowerCase() === label.toLowerCase()
    )) {
      return gagal(res, 409, "Nama kategori sudah digunakan.");
    }

    const baru = { id, label };

    if (ikon) baru.ikon = ikon;

    data.kategori.push(baru);

    const hasil = await gh("/contents/apps.json", {
      method: "PUT",
      body: {
        message: "Tambah kategori: " + label,
        content: Buffer.from(
          JSON.stringify(data, null, 2) + "\n"
        ).toString("base64"),
        sha: file.sha,
        branch
      }
    });

    return res.status(200).json({
      ok: true,
      message: "Kategori berhasil ditambahkan.",
      kategori: baru,
      total: data.kategori.length,
      commit: hasil.commit.sha
    });

  } catch (e) {
    console.error("Tambah kategori gagal:", e.status, e.message);

    return gagal(
      res,
      e.status === 409 || e.status === 422 ? 409 : e.status || 500,
      e.status === 401 || e.status === 403
        ? "GitHub menolak token. Periksa izin Contents: Read and write."
        : e.status === 404
          ? "Repository, branch, atau apps.json tidak ditemukan."
          : e.message || "Gagal menyimpan kategori."
    );
  }
}
