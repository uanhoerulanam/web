
const COOKIE = "anxero_pass";
const SITE_KEY = "0x4AAAAAAG8DngOtL_1kmz5l";

function base64url(bytes) {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function createSignature(expires, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    {
      name: "HMAC",
      hash: "SHA-256"
    },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode("anxero:" + expires)
  );

  return base64url(new Uint8Array(signature));
}

async function validCookie(request, secret) {
  const cookieHeader = request.headers.get("cookie") || "";

  const match = cookieHeader.match(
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

  const expected = await createSignature(
    expires,
    secret
  );

  return parts[1] === expected;
}

function challengePage() {
  const page = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#080d18">
<title>Verifikasi | ANXERO</title>

<style>
*{box-sizing:border-box}

body{
  margin:0;
  min-height:100vh;
  background:#080d18;
  color:#f5f8ff;
  font-family:system-ui,sans-serif;
  display:grid;
  place-items:center;
  padding:22px
}

.wrap{
  text-align:center;
  width:min(100%,420px)
}

h1{
  font-size:25px;
  margin-bottom:22px
}

.box{
  display:flex;
  justify-content:center;
  min-height:66px
}

.info{
  color:#a9bdd5;
  font-size:14px;
  margin-top:18px;
  line-height:1.6
}

.retry{
  display:none;
  margin-top:15px;
  padding:11px 17px;
  border:0;
  border-radius:10px;
  background:#2878ed;
  color:white;
  font-weight:700
}
</style>
</head>

<body>
<main class="wrap">

<h1>Verifikasi keamanan</h1>

<div class="box" id="turnstile"></div>

<p class="info" id="info">
Memastikan koneksi aman...
</p>

<button
  class="retry"
  id="retry"
  onclick="location.reload()">
  Coba lagi
</button>

</main>

<script>
const info = document.getElementById("info");
const retry = document.getElementById("retry");

function fail(message) {
  info.textContent = message;
  retry.style.display = "inline-block";
}

function onTurnstile() {
  if (!window.turnstile) {
    fail("Verifikasi gagal dimuat. Periksa koneksi.");
    return;
  }

  window.turnstile.render("#turnstile", {
    sitekey: "${SITE_KEY}",
    theme: "dark",

    callback: async function(token) {
      info.textContent = "Memeriksa verifikasi...";
      retry.style.display = "none";

      try {
        const response = await fetch("/api/verify", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            token: token
          })
        });

        const result = await response.json();

        if (!response.ok || !result.ok) {
          fail(
            result.error || "Verifikasi gagal."
          );
          return;
        }

        info.textContent = "Memeriksa penyimpanan...";

        const check = await fetch("/api/verify", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store"
        });

        const checkResult = await check.json();

        if (!check.ok || !checkResult.ok) {
          fail(
            "Cookie belum terbaca oleh server. Periksa pengaturan cookie browser."
          );
          return;
        }

        info.textContent =
          "Verifikasi berhasil. Membuka ANXERO...";

        // Tetap di halaman yang dituju pengunjung.
        location.reload();

      } catch (error) {
        fail(
          "Koneksi bermasalah. Silakan coba lagi."
        );
      }
    },

    "error-callback": function() {
      fail(
        "Verifikasi gagal dimuat. Muat ulang halaman."
      );
    }
  });
}
</script>

<script
  src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstile"
  async
  defer>
</script>

</body>
</html>`;

  return new Response(page, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Pragma": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
}

export default async function middleware(request) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (
    path === "/api/verify" ||
    path.startsWith("/_vercel/")
  ) {
    return;
  }

  if (
    request.method !== "GET" &&
    request.method !== "HEAD"
  ) {
    return;
  }

  const protectedPath =
    path === "/" ||
    path === "/index.html" ||
    path === "/tambah.html" ||
    path === "/apps.json" ||
    // Memakai kuota YouTube: hanya untuk pengunjung terverifikasi.
    path === "/api/music" ||
    /^\/[A-Za-z0-9-]+\/?$/.test(path);

  if (!protectedPath) {
    return;
  }

  const secret = process.env.TURNSTILE_SECRET;

  if (!secret) {
    return new Response(
      "TURNSTILE_SECRET belum diatur di Vercel.",
      {
        status: 500,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store"
        }
      }
    );
  }

  try {
    const isValid = await validCookie(
      request,
      secret
    );

    if (!isValid) {
      // Permintaan data dibalas JSON, bukan halaman HTML.
      if (path === "/apps.json" || path === "/api/music") {
        return new Response(
          JSON.stringify({ ok: false, error: "Verifikasi diperlukan." }),
          {
            status: 401,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store"
            }
          }
        );
      }

      return challengePage();
    }

    return;

  } catch (error) {
    return new Response(
      "Terjadi kesalahan saat memeriksa verifikasi.",
      {
        status: 500,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store"
        }
      }
    );
  }
}

export const config = {
  matcher: [
    "/((?!favicon\\.ico|logo\\.png|images/|static/|assets/|.*\\.(?:css|js|mjs|png|jpg|jpeg|webp|svg|ico|woff2?)$).*)"
  ]
};
