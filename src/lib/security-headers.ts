export type SecurityHeader = {
  key: string;
  value: string;
};

export type SecurityHeaderOptions = {
  isDev?: boolean;
  supabaseUrl?: string;
};

function extraConnectOrigins(supabaseUrl: string | undefined): string[] {
  if (!supabaseUrl) return [];
  try {
    const parsed = new URL(supabaseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return [];
    const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    return [parsed.origin, `${wsProtocol}//${parsed.host}`];
  } catch {
    return [];
  }
}

export function buildContentSecurityPolicy(options: SecurityHeaderOptions = {}): string {
  const isDev = options.isDev ?? false;
  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    ...(isDev ? ["'unsafe-eval'"] : []),
    "https://appreciate-button.com",
    "https://va.vercel-scripts.com"
  ];
  const connectSrc = [
    "'self'",
    "https://*.supabase.co",
    "wss://*.supabase.co",
    ...extraConnectOrigins(options.supabaseUrl),
    "https://appreciate-button.com",
    "https://*.basemaps.cartocdn.com",
    "https://demotiles.maplibre.org",
    "https://va.vercel-scripts.com",
    "https://vitals.vercel-insights.com",
    ...(isDev ? ["ws:", "wss:"] : [])
  ];

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "form-action 'self'",
    `script-src ${scriptSrc.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.basemaps.cartocdn.com",
    "font-src 'self' data:",
    `connect-src ${[...new Set(connectSrc)].join(" ")}`,
    "worker-src 'self' blob:"
  ];

  return directives.join("; ");
}

export function buildSecurityHeaders(options: SecurityHeaderOptions = {}): SecurityHeader[] {
  return [
    { key: "Content-Security-Policy", value: buildContentSecurityPolicy(options) },
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
  ];
}
