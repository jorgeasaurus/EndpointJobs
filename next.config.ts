import type { NextConfig } from "next";

import { buildSecurityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  typedRoutes: true,
  // Next's development gzip streaming retains drain listeners under backpressure.
  compress: process.env.NODE_ENV !== "development",
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders({
          isDev: process.env.NODE_ENV === "development",
          supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL
        })
      }
    ];
  }
};

export default nextConfig;
