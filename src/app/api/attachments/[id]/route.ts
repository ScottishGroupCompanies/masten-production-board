import { requireApiUser } from "@/lib/auth";
import { getAttachment } from "@/lib/queries";
import { readUpload } from "@/lib/storage";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await context.params;
  const file = await getAttachment(id);
  if (!file) return Response.json({ error: "Not found" }, { status: 404 });
  const bytes = await readUpload(file.storage_key);
  const download = new URL(_request.url).searchParams.get("download") === "1";
  const filename = file.filename.replace(/[\r\n"]/g, "");
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": file.mime_type,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${filename}"`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
