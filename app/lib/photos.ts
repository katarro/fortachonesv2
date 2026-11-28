import { supabase } from './supabase';

export const PHOTO_BUCKET = 'photos';
const MAX_DIMENSION = 1280;
const QUALITY = 0.7;

async function loadSource(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, release: () => bmp.close() };
    } catch {
      // cae al método con <img>
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  try {
    await img.decode();
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => URL.revokeObjectURL(url) };
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(resolve, type, QUALITY));
}

/** Reduce la imagen a ~1280px y la codifica en WebP (o JPEG si el navegador no soporta WebP). */
export async function compressImage(file: File): Promise<Blob> {
  const { source, width, height, release } = await loadSource(file);
  try {
    const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas no disponible');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const webp = await toBlob(canvas, 'image/webp');
    if (webp && webp.type === 'image/webp') return webp;
    const jpeg = await toBlob(canvas, 'image/jpeg');
    if (!jpeg) throw new Error('no se pudo codificar la imagen');
    return jpeg;
  } finally {
    release();
  }
}

/** Error de subida con mensaje listo para mostrar al usuario. */
export class PhotoUploadError extends Error {}

/** Mensaje para un toast ante cualquier error al resolver/subir la foto. */
export function photoErrorMessage(err: unknown): string {
  return err instanceof PhotoUploadError ? err.message : 'No se pudo guardar. Intenta de nuevo.';
}

/**
 * Sube la foto al bucket de Storage y devuelve su URL pública.
 * Si el bucket no existe o la subida falla, lanza PhotoUploadError (no se guarda nada).
 */
export async function uploadPhoto(blob: Blob): Promise<string> {
  const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(path, blob, { contentType: blob.type, cacheControl: '31536000', upsert: false });
  if (error) {
    console.error('[photos] Falló la subida:', error.message);
    throw new PhotoUploadError(
      /bucket not found/i.test(error.message)
        ? `No se pudo subir la foto: el bucket "${PHOTO_BUCKET}" no existe en Supabase.`
        : 'No se pudo subir la foto. Intenta de nuevo.',
    );
  }
  return supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}
