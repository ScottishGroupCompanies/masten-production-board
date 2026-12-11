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
