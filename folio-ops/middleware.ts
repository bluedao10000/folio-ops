import { NextRequest, NextResponse } from "next/server";

const machineEndpoints = new Set(["/api/metrics", "/api/copyright/callback"]);

function reject(status: number, error: string) {
  const response = NextResponse.json({ error }, { status });
  if (status === 401) response.headers.set("WWW-Authenticate", 'Basic realm="Folio Ops", charset="UTF-8"');
  return response;
}

async function authorized(auth: string, secret: string) {
  const digest = (input: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  const expected = "Basic " + btoa("ops:" + secret);
  const [a, b] = await Promise.all([digest(auth), digest(expected)]);
  const bytes = new Uint8Array(b);
  return new Uint8Array(a).reduce((n, v, i) => n | (v ^ bytes[i]), 0) === 0;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (machineEndpoints.has(pathname)) return NextResponse.next(); // dedicated bearer checks in routes
  const host = request.headers.get("host") || "";
  const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
  const token = process.env.OPS_ACCESS_TOKEN;
  if (token) {
    if (!await authorized(request.headers.get("authorization") ?? "", token)) return reject(401, "需要运营账号");
  } else if (process.env.OPS_DEMO !== "1" || !local) {
    return reject(503, "未配置工作台访问凭证");
  }
  if (request.method === "POST") {
    const origin = process.env.OPS_ORIGIN || request.nextUrl.protocol + "//" + host;
    if (request.headers.get("origin") !== origin) return reject(403, "请求来源不匹配");
    if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") || "")) return reject(415, "需要 JSON");
  }
  const response = NextResponse.next();
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
  if (pathname.startsWith("/api/")) response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = { matcher: ["/", "/api/:path*"] };
