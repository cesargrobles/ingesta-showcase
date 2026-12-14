import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // The dev server only answers this machine by default. DEV_ALLOWED_ORIGINS
  // (from .env.local) lets other devices on the local network use it too.
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  // The worker endpoint renders PDFs and decodes images with native and
  // WebAssembly packages that must be loaded by Node, not bundled.
  serverExternalPackages: ["pdfjs-dist", "@napi-rs/canvas", "sharp", "heic-convert", "tesseract.js"],
  // pdf.js reads its decoders, fonts and character maps from disk at run time,
  // and the OCR engine its WebAssembly core, worker script and language data.
  outputFileTracingIncludes: {
    "/api/worker": [
      "./node_modules/pdfjs-dist/wasm/**",
      "./node_modules/pdfjs-dist/standard_fonts/**",
      "./node_modules/pdfjs-dist/cmaps/**",
      "./node_modules/tesseract.js/src/worker-script/**",
      "./node_modules/tesseract.js-core/**",
      "./node_modules/@tesseract.js-data/spa/4.0.0_best_int/**",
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
