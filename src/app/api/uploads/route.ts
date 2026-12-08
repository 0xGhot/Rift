import { json, route, requireUser, HttpError } from "@/lib/server/http";
import { rateLimit } from "@/lib/server/ratelimit";
import { MAX_IMAGE_BYTES, sniffImage, uploadImage } from "@/lib/server/storage";

/** Uploads one image for a play. Multipart form with a `file` field; returns its public URL. */
export const POST = route(async (req: Request) => {
  const user = await requireUser();
  rateLimit(`upload:${user.id}`, 20, 10 * 60_000);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new HttpError(400, "Send the image as multipart form data.");
  }
  const file = form.get("file");
  if (!(file instanceof Blob)) throw new HttpError(400, "No image attached.");
  if (file.size > MAX_IMAGE_BYTES) throw new HttpError(413, "Images can be up to 5 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffImage(bytes);
  if (!type) throw new HttpError(415, "Use a PNG, JPG, WebP or GIF image.");
  const url = await uploadImage(user.id, bytes, type);
  return json({ url }, 201);
});
