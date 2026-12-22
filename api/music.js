// Cari lagu di YouTube. API key disimpan di Vercel: YOUTUBE_API_KEY
module.exports = async (req, res) => {
  const q = String((req.query && req.query.q) || "").trim().slice(0, 80);
  if (!q) return res.status(400).json({ error: "Ketik judul lagu atau penyanyi" });
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return res.status(500).json({ error: "YOUTUBE_API_KEY belum diisi di Vercel" });
  const p = new URLSearchParams({ part: "snippet", type: "video", videoCategoryId: "10", videoEmbeddable: "true", maxResults: "20", regionCode: "ID", q, key });
  try {
    const r = await fetch("https://www.googleapis.com/youtube/v3/search?" + p);
    const d = await r.json();
    if (!r.ok) return res.status(502).json({ error: r.status === 403 || r.status === 429 ? "Pencarian ditolak (mungkin kuota harian habis)" : "Pencarian gagal, cek API key" });
    // Simpan hasil 1 hari supaya hemat kuota
    res.setHeader("Cache-Control", "s-maxage=86400, stale-while-revalidate=3600");
    return res.status(200).json({ items: (d.items || []).map(i => ({ id: i.id.videoId, judul: i.snippet.title, artis: i.snippet.channelTitle, gambar: i.snippet.thumbnails.default.url })) });
  } catch (e) {
    return res.status(502).json({ error: "YouTube tidak bisa dihubungi" });
  }
};
