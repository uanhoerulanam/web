
const COOKIE = "anxero_pass";
const SITE_KEY = "0x4AAAAAAG8DngOtL_1kmz5l";

function base64url(bytes) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function signature(expires, secret) {
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const result = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode("anxero:" + expires)
  );

  return base64url(new Uint8Array(result));
}

async function validCookie(request, secret) {
  const raw = request.headers.get("cookie") || "";
  const match = raw.match(/(?:^|;\s*)anxero_pass=([^;]+)/);

  if (!match) return false;

  const parts = match[1].split(".");
  if (parts.length !== 2) return false;

  const expires = Number(parts[0]);

  if (
    !Number.isSafeInteger(expires) ||
    expires <= Math.floor(Date.now() / 1000)
  ) {
    return false;
  }

  const expected = await signature(expires, secret);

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
  margin-top:18px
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
<p class="info" id="info">Memastikan koneksi aman...</p>
<button class="retry" id="retry" onclick="location.reload()">Coba lagi</button>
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

    callback: async token => {
      info.textContent = "Memeriksa verifikasi...";

      try {
        const r = await fetch("/api/verify", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ token })
        });

        const d = await r.json();

        if (!r.ok || !d.ok) {
          fail(d.error || "Verifikasi gagal.");
          return;
        }

        location.reload();
      } catch (e) {
        fail("Koneksi bermasalah. Coba lagi.");
      }
    },

    "error-callback": () => {
      fail("Verifikasi gagal. Muat ulang halaman.");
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
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow"
    }
  });
}

// FIX: gunakan default export untuk Vercel Routing Middleware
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
    path === "/apps.json" ||
    path === "/sitemap.xml" ||
    /^\/[A-Za-z0-9-]+\/?$/.test(path);

  if (!protectedPath) return;

  const secret = process.env.TURNSTILE_SECRET;

  if (!secret || !(await validCookie(request, secret))) {
    return challengePage();
  }
}

export const config = {
  matcher: [
    "/((?!favicon\\.ico|logo\\.png|images/|static/|assets/|.*\\.(?:css|js|mjs|png|jpg|jpeg|webp|svg|ico|woff2?)$).*)"
  ]
};
