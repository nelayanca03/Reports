export const MAX_PROFILE_PHOTO_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_PROFILE_PHOTO_DATA_URL_LENGTH = 30_000;

export function isValidProfilePhotoDataUrl(url: string): boolean {
  if (!url) return true;
  if (url.length > 35_000) return false;
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(url);
}

export function getProfileInitials(name: string, email?: string): string {
  const source = (name || email || 'U').trim();
  if (!source) return 'U';
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export async function compressProfilePhotoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File foto profil harus berupa gambar (PNG, JPG, WEBP, atau GIF).');
  }
  if (file.size > MAX_PROFILE_PHOTO_FILE_BYTES) {
    throw new Error('Ukuran file gambar terlalu besar (maksimal 5 MB).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      el.src = objectUrl;
    });

    const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
    const sx = Math.max(0, Math.floor(((img.naturalWidth || img.width) - side) / 2));
    const sy = Math.max(0, Math.floor(((img.naturalHeight || img.height) - side) / 2));

    const sizes = [160, 128, 96, 80];
    const qualities = [0.82, 0.72, 0.6, 0.48];
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar.');
    }

    for (const targetSize of sizes) {
      canvas.width = targetSize;
      canvas.height = targetSize;
      ctx.clearRect(0, 0, targetSize, targetSize);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize);

      for (const quality of qualities) {
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (dataUrl.length <= MAX_PROFILE_PHOTO_DATA_URL_LENGTH) {
          return dataUrl;
        }
      }
    }

    throw new Error('Gagal mengompresi foto profil agar sesuai batas penyimpanan.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
