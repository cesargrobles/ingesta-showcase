import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // The worker endpoint renders PDFs and decodes images with native and
  // WebAssembly packages that must be loaded by Node, not bundled.
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas", "sharp", "heic-convert"],
  // pdf.js reads its decoders, fonts and character maps from disk at run time.
  outputFileTracingIncludes: {
    "/api/worker": [
      "./node_modules/pdfjs-dist/wasm/**",
      "./node_modules/pdfjs-dist/standard_fonts/**",
      "./node_modules/pdfjs-dist/cmaps/**",
    ],
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
