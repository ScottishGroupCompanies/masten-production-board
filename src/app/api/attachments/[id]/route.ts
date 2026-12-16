import { requireApiUser } from "@/lib/auth";
import { getAttachment } from "@/lib/queries";
import { locateAttachment } from "@/lib/storage";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await context.params;
  const file = await getAttachment(id);
  if (!file) return Response.json({ error: "Not found" }, { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  const filename = file.filename.replace(/[\r\n"]/g, "");
  const located = await locateAttachment(file.storage_key, {
    filename,
    mimeType: file.mime_type,
    download,
  });
  if (located.kind === "missing") return Response.json({ error: "Not found" }, { status: 404 });
  if (located.kind === "redirect") {
    return new Response(null, {
      status: 302,
      headers: {
        Location: located.url,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return new Response(new Uint8Array(located.bytes), {
    headers: {
      "Content-Type": file.mime_type,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
