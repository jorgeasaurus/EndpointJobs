type SecurityHeaderOptions = { isDev?: boolean; supabaseUrl?: string };

function supabaseConnectOrigins(supabaseUrl: string): string[] {
  if (!URL.canParse(supabaseUrl)) return [];
  const { protocol, origin, host } = new URL(supabaseUrl);
  return /^https?:$/.test(protocol) ? [origin, `${protocol.replace("http", "ws")}//${host}`] : [];
}

export function buildContentSecurityPolicy({ isDev = false, supabaseUrl = "" }: SecurityHeaderOptions = {}): string {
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
    ...supabaseConnectOrigins(supabaseUrl),
    "https://appreciate-button.com",
    "https://*.basemaps.cartocdn.com",
    "https://demotiles.maplibre.org",
    "https://va.vercel-scripts.com",
    "https://vitals.vercel-insights.com",
    ...(isDev ? ["ws:", "wss:"] : [])
  ];

  return [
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
  ].join("; ");
}

export function buildSecurityHeaders(options?: SecurityHeaderOptions) {
  return [
    { key: "Content-Security-Policy", value: buildContentSecurityPolicy(options) },
    { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
  ];
}
