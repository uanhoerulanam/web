
const crypto = require("crypto");

const COOKIE = "anxero_pass";
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

function verifyCookie(req, secret) {
  const raw = req.headers.cookie || "";

  const match = raw.match(
    /(?:^|;\s*)anxero_pass=([^;]+)/
  );

  if (!match) return false;

  const parts = match[1].split(".");

  if (parts.length !== 2) return false;

  const expires = Number(parts[0]);
  const now = Math.floor(Date.now() / 1000);

  if (
    !Number.isSafeInteger(expires) ||
    expires <= now
  ) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", secret)
    .update("anxero:" + expires)
    .digest("base64url");

  const actualBuffer = Buffer.from(parts[1]);
  const expectedBuffer = Buffer.from(expected);

  if (
    actualBuffer.length !== expectedBuffer.length
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    actualBuffer,
    expectedBuffer
  );
}

module.exports = async (req, res) => {
  res.setHeader(
    "Cache-Control",
    "no-store, no-cache, must-revalidate"
  );

  res.setHeader("Pragma", "no-cache");

  const secret = process.env.TURNSTILE_SECRET;

  if (!secret) {
    return res.status(500).json({
      ok: false,
      error: "TURNSTILE_SECRET belum diisi di Vercel."
    });
  }

  // Pemeriksaan cookie yang sudah tersimpan.
  if (req.method === "GET") {
    const valid = verifyCookie(req, secret);

    return res.status(valid ? 200 : 401).json({
      ok: valid
    });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");

    return res.status(405).json({
      ok: false,
      error: "Metode tidak diizinkan."
    });
  }

  let body = req.body || {};

  try {
    if (typeof body === "string") {
      body = JSON.parse(body);
    }
  } catch {
    body = {};
  }

  if (
    !body.token ||
    typeof body.token !== "string"
  ) {
    return res.status(400).json({
      ok: false,
      error: "Token verifikasi kosong."
    });
  }

  try {
    const check = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: {
          "Content-Type":
            "application/x-www-form-urlencoded"
        },
        body: new URLSearchParams({
          secret: secret,
          response: body.token
        })
      }
    );

    const result = await check.json();

    if (!check.ok || !result.success) {
      return res.status(403).json({
        ok: false,
        error: "Verifikasi Cloudflare ditolak."
      });
    }

    const expires =
      Math.floor(Date.now() / 1000) +
      COOKIE_MAX_AGE;

    const signature = crypto
      .createHmac("sha256", secret)
      .update("anxero:" + expires)
      .digest("base64url");

    const cookieValue =
      expires + "." + signature;

    res.setHeader(
      "Set-Cookie",
      COOKIE + "=" + cookieValue +
      "; Path=/" +
      "; Max-Age=" + COOKIE_MAX_AGE +
      "; Expires=" + new Date(
        expires * 1000
      ).toUTCString() +
      "; HttpOnly" +
      "; Secure" +
      "; SameSite=Lax"
    );

    return res.status(200).json({
      ok: true,
      expires: expires
    });

  } catch (error) {
    return res.status(502).json({
      ok: false,
      error:
        "Server verifikasi Cloudflare tidak bisa dihubungi."
    });
  }
};
