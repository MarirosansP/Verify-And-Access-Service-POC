import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";

// ── CVE-2026-44581 (GHSA-ffhc-5mcf-pf4q) defence in depth ───────────────────
// Next.js App Router copies the nonce from an incoming Content-Security-Policy
// REQUEST header into <script>/<link> nonce attributes, and the rendered page
// is cached and served to later visitors. A CSP is a response header; clients
// have no business sending one, so strip both variants before rendering.
const STRIPPED_REQUEST_HEADERS = [
  "content-security-policy",
  "content-security-policy-report-only",
];

function sanitisedRequestHeaders(request: NextRequest): Headers {
  const headers = new Headers(request.headers);
  for (const name of STRIPPED_REQUEST_HEADERS) headers.delete(name);
  return headers;
}

function next(request: NextRequest): NextResponse {
  return NextResponse.next({ request: { headers: sanitisedRequestHeaders(request) } });
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // ── Auth guard: redirect unauthenticated users to /login ──────────────────
  if (pathname.startsWith("/dashboard") || pathname.startsWith("/admin")) {
    const token = await getToken({
      req: request,
      secret: process.env.NEXTAUTH_SECRET,
    });

    if (!token) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("callbackUrl", pathname);
      return NextResponse.redirect(loginUrl);
    }

    // Admin-only: non-admins visiting /admin/* are bounced to /dashboard
    if (pathname.startsWith("/admin") && !token.isAdmin) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
  }

  // ── CORS for /api/worker/* routes ─────────────────────────────────────────
  if (pathname.startsWith("/api/worker")) {
    if (request.method === "OPTIONS") {
      return new NextResponse(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, X-Worker-Key",
          "Access-Control-Max-Age": "86400",
        },
      });
    }
    const response = next(request);
    response.headers.set("Access-Control-Allow-Origin", "*");
    response.headers.set("Access-Control-Allow-Headers", "Content-Type, X-Worker-Key");
    return response;
  }

  return next(request);
}

export const config = {
  // Run on every rendered route (pages, 404s, API) so the CSP request headers
  // are always stripped. Only immutable build assets are skipped. The auth and
  // CORS branches above still only act on their own path prefixes.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
