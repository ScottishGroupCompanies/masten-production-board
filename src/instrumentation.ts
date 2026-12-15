export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Once setup is current, this is one meta read. Pages call it again and reuse that result.
    // A busy D1 must not fail the request here: Next turns that into a 500 before the page can retry.
    const { isTransientDatabaseError } = await import("./lib/d1");
    const { ensureDatabase } = await import("./lib/seed");
    try {
      await ensureDatabase();
    } catch (error) {
      if (!isTransientDatabaseError(error)) throw error;
      console.error("Database was busy during startup. This request will read it again.");
    }
  }
}
