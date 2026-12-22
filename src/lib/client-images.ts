// Browser-side photo handling: type/size checks and downscaling that keeps small print readable.
import { ACCEPTED_MIME_TYPES, MAX_IMAGE_SIDE, MAX_SOURCE_FILE_BYTES } from "./limits";
import type { UploadedImage } from "./types";

export interface PreparedPhoto extends UploadedImage {
  id: string;
  previewUrl: string;
  width: number;
  height: number;
}

export class PhotoError extends Error {}

function isAccepted(type: string): type is UploadedImage["mimeType"] {
  return (ACCEPTED_MIME_TYPES as readonly string[]).includes(type);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new PhotoError("The photo could not be read."));
    reader.readAsDataURL(blob);
  });
}

/** Files already small enough are sent unchanged, so no detail is lost. */
const KEEP_ORIGINAL_BELOW_BYTES = 3 * 1024 * 1024;

export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const name = file.name || "photo";
  if (!isAccepted(file.type)) {
    throw new PhotoError(`“${name}” is not supported. Please use JPEG, PNG or WebP photos.`);
  }
  if (file.size > MAX_SOURCE_FILE_BYTES) {
    throw new PhotoError(`“${name}” is too large (over ${Math.round(MAX_SOURCE_FILE_BYTES / 1024 / 1024)} MB).`);
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new PhotoError(`“${name}” could not be opened. The file may be damaged or not a real image.`);
  }

  const { width, height } = bitmap;
  const longest = Math.max(width, height);
  let blob: Blob = file;
  let mimeType: UploadedImage["mimeType"] = file.type;
  let outW = width;
  let outH = height;

  if (longest > MAX_IMAGE_SIDE || file.size > KEEP_ORIGINAL_BELOW_BYTES) {
    const scale = Math.min(1, MAX_IMAGE_SIDE / longest);
    outW = Math.round(width * scale);
    outH = Math.round(height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PhotoError("Your browser could not process the photo.");
    ctx.fillStyle = "#ffffff"; // transparent PNG areas become white, not black
    ctx.fillRect(0, 0, outW, outH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    // High JPEG quality keeps the edges of small label text sharp.
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new PhotoError("The photo could not be resized."))), "image/jpeg", 0.92),
    );
    mimeType = "image/jpeg";
  }
  bitmap.close();

  return {
    id: crypto.randomUUID(),
    name,
    mimeType,
    data: await blobToBase64(blob),
    previewUrl: URL.createObjectURL(blob),
    width: outW,
    height: outH,
  };
}
