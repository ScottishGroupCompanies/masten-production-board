import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// No incremental-cache bucket. The app is force-dynamic. It calls the D1 HTTP
// API and the R2 S3 API. A Blob token is only a temporary read fallback.
export default defineCloudflareConfig();
