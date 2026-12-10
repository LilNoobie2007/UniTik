import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ['10.13.4.60', '10.218.170.60', 'localhost'],

  turbopack: {
    root: __dirname,
  },
};

export default nextConfig;