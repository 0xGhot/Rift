import "server-only";
import { serverEnv } from "./env";
import { HttpError } from "./http";

/**
 * Public images (play attachments) in Supabase Storage. Uploads go through RIFT's server with the
 * secret key; the bucket is public-read so feed images load straight from the CDN.
 */
const BUCKET = "media";
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
} as const;
export type ImageType = keyof typeof TYPES;

/** Identifies an image by its bytes, not the client's claimed type. */
export function sniffImage(b: Uint8Array): ImageType | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return null;
}

function headers(extra?: Record<string, string>) {
  const key = serverEnv.supabaseSecretKey();
  return { authorization: `Bearer ${key}`, apikey: key, ...extra };
}

let bucketReady = false;
async function ensureBucket() {
  if (bucketReady) return;
  const res = await fetch(`${serverEnv.supabaseUrl()}/storage/v1/bucket`, {
    method: "POST",
    headers: headers({ "content-type": "application/json" }),
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true, file_size_limit: MAX_IMAGE_BYTES, allowed_mime_types: Object.keys(TYPES) }),
  });
  // 409/400 "already exists" is the normal case after the first upload.
  if (!res.ok && res.status !== 409 && !/exists/i.test(await res.text())) throw new HttpError(503, "Image uploads are unavailable right now.");
  bucketReady = true;
}

export async function uploadImage(userId: string, bytes: Uint8Array, type: ImageType): Promise<string> {
  await ensureBucket();
  const path = `${userId}/${crypto.randomUUID()}.${TYPES[type]}`;
  const res = await fetch(`${serverEnv.supabaseUrl()}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: headers({ "content-type": type, "cache-control": "31536000", "x-upsert": "false" }),
    body: Buffer.from(bytes),
  });
  if (!res.ok) {
    console.error("[rift] storage upload failed", res.status, await res.text().catch(() => ""));
    throw new HttpError(503, "Couldn't upload the image. Try again.");
  }
  return `${serverEnv.supabaseUrl()}/storage/v1/object/public/${BUCKET}/${path}`;
}
