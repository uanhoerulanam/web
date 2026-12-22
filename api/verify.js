// Cek token Turnstile di server. Secret Key disimpan di Vercel: TURNSTILE_SECRET
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  const secret = process.env.TURNSTILE_SECRET;
  if (!secret) return res.status(500).json({ ok: false, error: "TURNSTILE_SECRET belum diisi di Vercel" });
  let body = req.body || {};
  try { if (typeof body === "string") body = JSON.parse(body); } catch (e) { body = {}; }
  if (!body.token) return res.status(400).json({ ok: false, error: "Token kosong" });
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: body.token }),
    });
    const data = await r.json();
    return res.status(data.success ? 200 : 403).json({ ok: !!data.success, error: data.success ? undefined : "Verifikasi ditolak" });
  } catch (e) {
    return res.status(502).json({ ok: false, error: "Server verifikasi tidak bisa dihubungi" });
  }
};
