import { timingSafeEqual } from "node:crypto";

export const config = { maxDuration: 30 };

const NAMA_AMAN = /^[a-z0-9][a-z0-9-]{0,90}\.(jpg|jpeg|png|webp)$/;
const MAKS_FILE = 3 * 1024 * 1024;   /* 3 MB per gambar (sudah dikecilkan di browser) */
const MAKS_JUMLAH = 12;

function samaAman(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

function jenisGambar(buf) {
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buf.length > 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  return null;
}

function pesanGitHub(e) {
  if (e.status === 401 || e.status === 403) return "GitHub menolak token. Periksa izin Contents: Read and write dan masa berlaku token.";
  if (e.status === 404) return "Repository atau branch tidak ditemukan. Periksa GITHUB_REPO (contoh: uanhoerulanam/web) dan akses token.";
  if (e.status === 409 || e.status === 422) return "Perubahan bentrok di GitHub. Coba upload lagi.";
  if (e.name === "TimeoutError") return "GitHub terlalu lama merespons. Coba lagi.";
  return "Upload ke GitHub gagal: " + e.message;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const gagal = (kode, pesan, tambahan) => res.status(kode).json({ error: pesan, ...(tambahan || {}) });

  if (req.method !== "POST") return gagal(405, "Metode tidak diizinkan.");

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const adminCode = process.env.AI_ADMIN_CODE;
  const branch = process.env.GITHUB_BRANCH || "main";

  if (!token || !repo || !adminCode || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    return gagal(500, "Upload gambar belum diatur di Vercel (GITHUB_TOKEN dan GITHUB_REPO).", { kode: "belum-diatur" });
  }

  if (!samaAman(req.headers["x-admin-code"], adminCode)) {
    await new Promise((r) => setTimeout(r, 800));
    return gagal(401, "Kode admin salah.");
  }

  const body = req.body || {};
  const daftar = Array.isArray(body.files) ? body.files : [];
  if (!daftar.length || daftar.length > MAKS_JUMLAH) return gagal(400, "Jumlah gambar harus 1 sampai " + MAKS_JUMLAH + ".");

  const files = [];
  const dipakai = new Set();
  for (const f of daftar) {
    const name = String((f && f.name) || "");
    if (!NAMA_AMAN.test(name)) return gagal(400, "Nama file tidak valid: " + name.slice(0, 60));
    if (dipakai.has(name)) return gagal(400, "Nama file ganda: " + name);
    dipakai.add(name);

    const data = String((f && f.data) || "").replace(/^data:[^,]*,/, "");
    const buf = Buffer.from(data, "base64");
    if (!buf.length || buf.length > MAKS_FILE) return gagal(400, "Ukuran gambar tidak valid (maksimal 3 MB): " + name);

    const ext = name.split(".").pop() === "jpeg" ? "jpg" : name.split(".").pop();
    if (jenisGambar(buf) !== ext) return gagal(400, "Isi file bukan gambar yang sesuai: " + name);
    files.push({ name, buf });
  }

  const pesan = String(body.pesan || "Upload gambar dari halaman admin").replace(/[\r\n]+/g, " ").slice(0, 100);

  async function gh(path, opsi = {}) {
    const r = await fetch("https://api.github.com/repos/" + repo + path, {
      method: opsi.method || "GET",
      headers: {
        "Authorization": "Bearer " + token,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ankraixmotion-admin",
        "Content-Type": "application/json"
      },
      body: opsi.body ? JSON.stringify(opsi.body) : undefined,
      signal: AbortSignal.timeout(20000)
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(data.message || "HTTP " + r.status);
      e.status = r.status;
      throw e;
    }
    return data;
  }

  try {
    /* Jangan menimpa gambar yang sudah ada */
    let ada = new Set();
    try {
      const isi = await gh("/contents/images?ref=" + encodeURIComponent(branch));
      if (Array.isArray(isi)) ada = new Set(isi.map((x) => x.name));
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    const bentrok = files.find((f) => ada.has(f.name));
    if (bentrok) return gagal(409, "Nama file sudah ada di folder images: " + bentrok.name + ". Pilih ulang gambarnya.");

    /* Satu commit untuk semua gambar */
    const ref = await gh("/git/ref/heads/" + branch);
    const commitSha = ref.object.sha;
    const commit = await gh("/git/commits/" + commitSha);

    const tree = [];
    for (const f of files) {
      const blob = await gh("/git/blobs", { method: "POST", body: { content: f.buf.toString("base64"), encoding: "base64" } });
      tree.push({ path: "images/" + f.name, mode: "100644", type: "blob", sha: blob.sha });
    }

    const pohon = await gh("/git/trees", { method: "POST", body: { base_tree: commit.tree.sha, tree } });
    const baru = await gh("/git/commits", { method: "POST", body: { message: pesan, tree: pohon.sha, parents: [commitSha] } });
    await gh("/git/refs/heads/" + branch, { method: "PATCH", body: { sha: baru.sha } });

    return res.status(200).json({ ok: true, files: files.map((f) => ({ path: "images/" + f.name })), commit: baru.sha });
  } catch (e) {
    console.error("Upload gagal:", e.status, e.message);
    return gagal(e.status === 404 ? 502 : e.status || 500, pesanGitHub(e));
  }
}
