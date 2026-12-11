import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  experimental: {
    // Marketing accounts that open /users get forbidden() from the page.
    authInterrupts: true,
    // Small files still posted as JSON or multipart (contentBase64, order PDF form)
    // stay under 20 MB. Direct uploads bypass this limit and PUT to storage.
    serverActions: { bodySizeLimit: "21mb" },
    proxyClientMaxBodySize: "21mb",
  },
  serverExternalPackages: ["@libsql/client", "libsql", "@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"],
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

// `next dev` only. The app talks to D1 and R2 over HTTPS, so this is not
// required for the Vercel build. Skip it for `next build` so Vercel does not
// start a local Workers runtime while loading this file.
if (process.argv.includes("dev")) {
  void import("@opennextjs/cloudflare").then(({ initOpenNextCloudflareForDev }) => initOpenNextCloudflareForDev());
}
