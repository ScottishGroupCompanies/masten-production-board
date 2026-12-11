import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental-cache bucket. The app is force-dynamic and keeps using the
// D1 HTTP API, the R2 S3 API, and the Vercel Blob fallback.
export default defineCloudflareConfig();
