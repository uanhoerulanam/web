
const crypto = require("crypto");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false });
  }

  const secret = process.env.TURNSTILE_SECRET;

  if (!secret) {
    return res.status(500).json({
      ok: false,
      error: "TURNSTILE_SECRET belum diisi di Vercel"
    });
  }

  let body = req.body || {};

  try {
    if (typeof body === "string") body = JSON.parse(body);
  } catch {
    body = {};
  }

  if (!body.token || typeof body.token !== "string") {
    return res.status(400).json({
      ok: false,
      error: "Token kosong"
    });
  }

  try {
    const check = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          secret,
          response: body.token
        })
      }
    );

    const result = await check.json();

    if (!check.ok || !result.success) {
      return res.status(403).json({
        ok: false,
        error: "Verifikasi ditolak"
      });
    }

    // Masa berlaku cookie: 30 hari.
    const expires = Math.floor(Date.now() / 1000) + 2592000;

    const signature = crypto
      .createHmac("sha256", secret)
      .update("anxero:" + expires)
      .digest("base64url");

    const cookie = expires + "." + signature;

    res.setHeader(
      "Set-Cookie",
      "anxero_pass=" + cookie +
      "; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax"
    );

    return res.status(200).json({
      ok: true,
      expires
    });

  } catch {
    return res.status(502).json({
      ok: false,
      error: "Server verifikasi tidak bisa dihubungi"
    });
  }
};
