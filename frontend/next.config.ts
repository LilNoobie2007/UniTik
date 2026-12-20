import os from "node:os";
import type { NextConfig } from "next";

function getLocalLanIps(): string[] {
  const ips = new Set<string>();
  for (const entries of Object.values(os.networkInterfaces())) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === "IPv4" && !info.internal) {
        ips.add(info.address);
      }
    }
  }
  return Array.from(ips);
}

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  allowedDevOrigins: [...getLocalLanIps(), "*.trycloudflare.com"],
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: "http://127.0.0.1/UniTik/backend/:path*",
      },
      {
        source: "/radar/:path*",
        destination: "http://127.0.0.1:8002/:path*",
      },
    ];
  },
};

export default nextConfig;