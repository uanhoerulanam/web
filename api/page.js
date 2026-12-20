
import fs from "node:fs/promises";
import path from "node:path";

const SITE_BAWAAN = "https://anxero.my.id";
const NAMA_SITUS = "ANXERO";
const ID18 = "dewasa";

const RESERVED = [
  "api", "app", "apps", "tambah", "images", "index",
  "admin", "sitemap", "robots", "logo", "favicon",
  "tutorial", "kategori", "jelajahi", "static",
  "assets", "vercel", "404", "www"
];

const ALIH = {
  tambah: "/tambah.html",
  admin: "/tambah.html",
  tutorial: "/#/tutorial",
  kategori: "/#/kategori",
  jelajahi: "/#/jelajahi",
  index: "/",
  app: "/",
  apps: "/"
};

function buatSlug(nama) {
  const kata = String(nama || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return kata.map((k) =>
    k === k.toLowerCase()
      ? k.charAt(0).toUpperCase() + k.slice(1)
      : k
  ).join("-").slice(0, 60).replace(/-+$/, "");
}

function slugValid(s) {
  return typeof s === "string" &&
    s.length <= 80 &&
    /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(s)
    ? s : "";
}

function hitungSlug(apps) {
  const pakai = new Set(RESERVED);
  const slugDari = new Map();
  const peta = new Map();
  const lama = new Map();
  const tanpa = [];

  apps.forEach((a) => {
    const s = slugValid(a.slug);
    if (s && !pakai.has(s.toLowerCase())) {
      slugDari.set(a, s);
      pakai.add(s.toLowerCase());
      peta.set(s.toLowerCase(), a);
    } else {
      tanpa.push(a);
    }
  });

  apps.forEach((a) =>
    (Array.isArray(a.slugLama) ? a.slugLama : []).forEach((o) => {
      const s = slugValid(o);
      if (s) pakai.add(s.toLowerCase());
    })
  );

  tanpa.forEach((a) => {
    let dasar = buatSlug(a.nama);

    if (!dasar) {
      const k = String(a.id || "")
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(0, 12);
      dasar = k ? "App-" + k : "App";
    }

    let c = dasar;
    let n = 2;

    while (pakai.has(c.toLowerCase())) {
      c = dasar + "-" + n++;
    }

    pakai.add(c.toLowerCase());
    slugDari.set(a, c);
    peta.set(c.toLowerCase(), a);
  });

  apps.forEach((a) =>
    (Array.isArray(a.slugLama) ? a.slugLama : []).forEach((o) => {
      const s = slugValid(o);
      if (s && !peta.has(s.toLowerCase())) {
        lama.set(s.toLowerCase(), a);
      }
    })
  );

  return { slugDari, peta, lama };
}

const esc = (s) =>
  String(s == null ? "" : s).replace(
    /[&<>"']/g,
    (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c])
  );

const aset = (u) => {
  u = String(u || "").trim();
  return !u ? "" :
    (/^https?:\/\//i.test(u) || u.startsWith("/")) ? u : "/" + u;
};

function urlSitus() {
  const e = String(process.env.SITE_URL || "").replace(/\/+$/, "");
  return /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(e)
    ? e : SITE_BAWAAN;
}

function hostAman(req) {
  const h = String(req.headers.host || "").toLowerCase().split(":")[0];
  const utama = new URL(urlSitus()).hostname.toLowerCase();

  return h === utama ||
    h.endsWith("." + utama) ||
    /^[a-z0-9-]+\.vercel\.app$/.test(h)
    ? h : utama;
}

function ambilSubdomain(req) {
  const host = String(req.headers.host || "")
    .toLowerCase()
    .split(":")[0];

  const utama = new URL(urlSitus()).hostname.toLowerCase();

  if (!host.endsWith("." + utama)) return "";

  const sub = host.slice(0, -(utama.length + 1));

  // Hanya menerima satu tingkat subdomain.
  if (!/^[a-z0-9-]+$/.test(sub)) return "";

  if (RESERVED.includes(sub)) return "";

  return sub;
}

async function ambilFile(nama, req) {
  for (const dasar of [
    process.cwd(),
    path.resolve(process.cwd(), ".."),
    "/var/task"
  ]) {
    try {
      return await fs.readFile(path.join(dasar, nama), "utf8");
    } catch {
      // Coba lokasi berikutnya.
    }
  }

  const r = await fetch(
    "https://" + hostAman(req) + "/" + nama +
    (nama.endsWith(".json") ? "?v=" + Date.now() : ""),
    {
      signal: AbortSignal.timeout(6000),
      headers: { "User-Agent": "anxero-page" }
    }
  );

  if (!r.ok) throw new Error(nama + " HTTP " + r.status);
  return r.text();
}

function ringkas(a) {
  const t = [a.tagline, a.deskripsi]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 155);

  return t || a.nama +
    " - informasi, fitur, dan link download aplikasi.";
}

function blokSEO({ judul, deskripsi, url, gambar, noindex }) {
  const t = [];

  t.push("<title>" + esc(judul) + "</title>");

  if (deskripsi) {
    t.push('<meta name="description" content="' + esc(deskripsi) + '">');
  }

  t.push(
    '<meta name="robots" content="' +
    (noindex ? "noindex,follow" : "index,follow") + '">'
  );

  t.push('<link rel="canonical" href="' + esc(url) + '">');
  t.push('<meta property="og:type" content="website">');
  t.push('<meta property="og:site_name" content="' + NAMA_SITUS + '">');
  t.push('<meta property="og:title" content="' + esc(judul) + '">');

  if (deskripsi) {
    t.push('<meta property="og:description" content="' + esc(deskripsi) + '">');
  }

  t.push('<meta property="og:url" content="' + esc(url) + '">');

  if (gambar) {
    t.push('<meta property="og:image" content="' + esc(gambar) + '">');
  }

  t.push('<meta name="twitter:card" content="summary">');

  return "<!--SEO-START-->\n" +
    t.join("\n") +
    "\n<!--SEO-END-->";
}

function sisipSEO(tpl, blok) {
  if (tpl.includes("<!--SEO-START-->")) {
    return tpl.replace(
      /<!--SEO-START-->[\s\S]*?<!--SEO-END-->/,
      () => blok
    );
  }

  return tpl.replace("</head>", () => blok + "\n</head>");
}

export default async function handler(req, res) {
  const base = urlSitus();
  const q = req.query || {};
  const subdomain = ambilSubdomain(req);

  const kirim = (kode, tipe, isi, cache) => {
    res.status(kode);
    res.setHeader("Content-Type", tipe);
    res.setHeader("Cache-Control", cache);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(isi);
  };

  const alih = (kode, tujuan, cache) => {
    res.setHeader("Cache-Control", cache || "public, s-maxage=300");
    res.setHeader("Location", tujuan);
    res.status(kode).end();
  };

  try {
    let apps = [];
    let dataOk = false;

    try {
      const j = JSON.parse(await ambilFile("apps.json", req));

      if (j && Array.isArray(j.apps)) {
        apps = j.apps.filter((a) => a && a.id && a.nama);
        dataOk = true;
      }
    } catch (e) {
      console.error("apps.json gagal dibaca:", e && e.message);
    }

    // Sitemap utama.
    if (q.sitemap) {
      if (!dataOk) {
        return kirim(503, "text/plain; charset=utf-8",
          "Data belum tersedia.", "no-store");
      }

      const { slugDari } = hitungSlug(apps);

      const urls = [base + "/"].concat(
        apps
          .filter((a) => a.kategori !== ID18)
          .map((a) => base + "/" + slugDari.get(a))
      );

      const xml =
        '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        urls.map((u) => "  <url><loc>" + esc(u) + "</loc></url>").join("\n") +
        "\n</urlset>\n";

      return kirim(200, "application/xml; charset=utf-8", xml,
        "public, s-maxage=300, stale-while-revalidate=3600");
    }

    // Domain utama tanpa slug menampilkan katalog.
    if (!q.slug && !subdomain) {
      try {
        const tpl = await ambilFile("index.html", req);
        return kirim(200, "text/html; charset=utf-8", tpl,
          "public, s-maxage=120, stale-while-revalidate=3600");
      } catch {
        return kirim(500, "text/plain; charset=utf-8",
          "Halaman sementara tidak tersedia.", "no-store");
      }
    }

    const slug = String(q.slug || subdomain || "");

    if (!/^[A-Za-z0-9-]{1,80}$/.test(slug)) {
      return kirim(404, "text/plain; charset=utf-8",
        "Not found", "public, s-maxage=60");
    }

    const low = slug.toLowerCase();

    if (RESERVED.includes(low)) {
      if (ALIH[low] && !subdomain) return alih(302, ALIH[low]);

      return kirim(404, "text/plain; charset=utf-8",
        "Not found", "public, s-maxage=60");
    }

    let tpl;

    try {
      tpl = await ambilFile("index.html", req);
    } catch (e) {
      console.error("index.html gagal dibaca:", e && e.message);
      return kirim(500, "text/plain; charset=utf-8",
        "Halaman sementara tidak tersedia. Silakan muat ulang.", "no-store");
    }

    if (!dataOk) {
      return kirim(503, "text/plain; charset=utf-8",
        "Data aplikasi belum tersedia.", "no-store");
    }

    const { slugDari, peta, lama } = hitungSlug(apps);

    const app =
      peta.get(low) ||
      lama.get(low) ||
      apps.find((a) => String(a.id).toLowerCase() === low) ||
      null;

    if (!app) {
      const blok = blokSEO({
        judul: "Halaman tidak ditemukan | " + NAMA_SITUS,
        deskripsi: "Halaman yang kamu cari tidak ditemukan.",
        url: base + "/",
        noindex: true
      });

      return kirim(404, "text/html; charset=utf-8",
        sisipSEO(tpl, blok), "public, s-maxage=10");
    }

    const kanon = slugDari.get(app);

    // URL utama menggunakan /Slug, sedangkan subdomain tetap di subdomain.
    if (!subdomain && slug !== kanon) {
      return alih(301, "/" + kanon);
    }

    const dewasa = app.kategori === ID18;

    const gambar = dewasa ? "" : (() => {
      const g = aset(app.logo);
      return !g ? "" :
        /^https?:\/\//i.test(g) ? g : base + g;
    })();

    const alamatHalaman = subdomain
      ? "https://" + String(req.headers.host).split(":")[0] + "/"
      : base + "/" + kanon;

    const blok = blokSEO({
      judul: dewasa
        ? "Konten 18+ | " + NAMA_SITUS
        : app.nama + " - Download & Info Aplikasi | " + NAMA_SITUS,
      deskripsi: dewasa
        ? "Konten khusus pengguna 18 tahun ke atas."
        : ringkas(app),
      url: alamatHalaman,
      gambar,
      noindex: dewasa
    });

    let html = sisipSEO(tpl, blok);

    // Buka detail aplikasi yang sesuai secara otomatis di halaman katalog.
    if (subdomain) {
      const hash = "#/app/" + String(app.id);
      const script =
        "<script>location.hash=" +
        JSON.stringify(hash).replace(/</g, "\\u003c") +
        ";</script>";

      html = html.replace("</head>", script + "\n</head>");
    }

    return kirim(200, "text/html; charset=utf-8", html,
      "public, s-maxage=120, stale-while-revalidate=3600");

  } catch (e) {
    console.error("Halaman gagal dibuat:", e && e.message);

    return kirim(500, "text/plain; charset=utf-8",
      "Terjadi kesalahan. Silakan muat ulang.", "no-store");
  }
}
