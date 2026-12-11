export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Once setup is current, this is one meta read. Pages call it again and reuse that result.
    const { ensureDatabase } = await import("./lib/seed");
    await ensureDatabase();
  }
}
