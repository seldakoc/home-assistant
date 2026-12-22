// Upload limits shared by the browser (pre-check) and the server (enforcement).

export const ACCEPTED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const ACCEPTED_EXTENSIONS = ".jpg,.jpeg,.png,.webp";

/** Maximum number of photos in one analysis. More photos make a small local model slow and less accurate. */
export const MAX_IMAGES = 6;

/** Largest original file the browser accepts before resizing. */
export const MAX_SOURCE_FILE_BYTES = 25 * 1024 * 1024;

/**
 * Photos are downscaled in the browser so the longest side is at most this many pixels.
 * 1600 px keeps small print (care labels, package instructions) readable while
 * keeping the number of image tokens manageable for a 4 GB GPU.
 */
export const MAX_IMAGE_SIDE = 1600;

/** Largest image (after resizing) the server accepts. */
export const MAX_UPLOAD_IMAGE_BYTES = 8 * 1024 * 1024;

export const MAX_TEXT_LENGTH = 500;
export const MAX_ANSWERS = 12;
export const MAX_CORRECTIONS = 10;
