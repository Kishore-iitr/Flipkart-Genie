import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  serverExternalPackages: ["@heyputer/puter.js"],
  images: {
    domains: ["images.unsplash.com", "placehold.co"],
  },
};

export default nextConfig;
