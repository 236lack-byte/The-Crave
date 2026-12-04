/**
 * High-performance browser image compression utility.
 * Automatically resizes and converts images to lightweight WebP/JPEG format
 * before uploading or storing in Firestore, dramatically improving page load speeds.
 */

export interface CompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number; // 0.1 to 1.0
  mimeType?: 'image/webp' | 'image/jpeg' | 'image/png';
}

const DEFAULT_OPTIONS: CompressionOptions = {
  maxWidth: 800,
  maxHeight: 800,
  quality: 0.82,
  mimeType: 'image/webp'
};

/**
 * Compresses a File, Blob, or Data URL base64 image down to recommended size & format.
 * Returns a Promise that resolves with the optimized data URL (e.g. data:image/webp;base64,...)
 */
export async function compressImage(
  input: File | Blob | string,
  options: CompressionOptions = {}
): Promise<string> {
  const opts = { ...DEFAULT_OPTIONS, ...options };

  return new Promise((resolve, reject) => {
    // 1. Resolve source URL
    let srcUrl = '';
    let isDataUrlInput = false;

    if (typeof input === 'string') {
      srcUrl = input;
      isDataUrlInput = true;
      // If it's not a data URL (e.g. external http link), return as-is
      if (!input.startsWith('data:image/')) {
        return resolve(input);
      }
    } else if (input instanceof File || input instanceof Blob) {
      srcUrl = URL.createObjectURL(input);
    } else {
      return reject(new Error('Invalid image input provided to compressImage'));
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        if (input instanceof File || input instanceof Blob) {
          URL.revokeObjectURL(srcUrl);
        }

        let { width, height } = img;
        const targetMaxWidth = opts.maxWidth || 800;
        const targetMaxHeight = opts.maxHeight || 800;

        // Calculate aspect-ratio scaling
        if (width > targetMaxWidth || height > targetMaxHeight) {
          const ratio = Math.min(targetMaxWidth / width, targetMaxHeight / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return resolve(srcUrl); // Fallback if 2d context unavailable
        }

        // Enable crisp high quality canvas rendering
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        // Draw image onto canvas
        ctx.drawImage(img, 0, 0, width, height);

        // Try WebP first, fallback to JPEG if browser doesn't support WebP export
        let outputMime = opts.mimeType || 'image/webp';
        let compressedDataUrl = canvas.toDataURL(outputMime, opts.quality);

        // Fallback to jpeg if webp canvas export is unsupported
        if (outputMime === 'image/webp' && !compressedDataUrl.startsWith('data:image/webp')) {
          outputMime = 'image/jpeg';
          compressedDataUrl = canvas.toDataURL(outputMime, opts.quality);
        }

        // If compressed data URL is larger than original input data URL, keep original
        if (isDataUrlInput && typeof input === 'string' && input.length < compressedDataUrl.length) {
          return resolve(input);
        }

        resolve(compressedDataUrl);
      } catch (err) {
        console.warn('Image compression canvas export warning, using original:', err);
        resolve(srcUrl);
      }
    };

    img.onerror = (err) => {
      if (input instanceof File || input instanceof Blob) {
        URL.revokeObjectURL(srcUrl);
      }
      console.warn('Failed to load image for compression, returning original input:', err);
      if (typeof input === 'string') {
        resolve(input);
      } else {
        // Fallback file reader
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(err);
        reader.readAsDataURL(input);
      }
    };

    img.src = srcUrl;
  });
}

/**
 * Scans Firestore collections for existing uncompressed base64 images and compresses them in-place.
 */
import { collection, getDocs, doc, updateDoc } from 'firebase/firestore';

export async function compressExistingFirestoreImages(
  db: any,
  onProgress?: (msg: string, current: number, total: number) => void
): Promise<{ success: boolean; count: number; savedKB: number }> {
  let totalUpdated = 0;
  let totalSavedBytes = 0;

  const collectionsToCompress = [
    { name: 'food_products', fields: ['image'] },
    { name: 'restaurants', fields: ['logo', 'banner', 'image'] },
    { name: 'promotions', fields: ['image', 'banner'] },
    { name: 'business_settings', fields: ['heroBanner', 'logo'] },
    { name: 'authorized_users', fields: ['photoURL', 'idDocument'] }
  ];

  try {
    for (const target of collectionsToCompress) {
      if (onProgress) onProgress(`Scanning ${target.name}...`, totalUpdated, 0);
      const snap = await getDocs(collection(db, target.name));
      
      for (const docSnap of snap.docs) {
        const data = docSnap.data();
        const updates: Record<string, string> = {};
        let docModified = false;

        for (const field of target.fields) {
          const val = data[field];
          if (typeof val === 'string' && val.startsWith('data:image/') && !val.startsWith('data:image/webp')) {
            const originalLength = val.length;
            const compressed = await compressImage(val, { maxWidth: 800, maxHeight: 800, quality: 0.8 });
            
            if (compressed.length < originalLength) {
              updates[field] = compressed;
              docModified = true;
              totalSavedBytes += (originalLength - compressed.length);
            }
          }
        }

        if (docModified) {
          await updateDoc(doc(db, target.name, docSnap.id), updates);
          totalUpdated++;
          if (onProgress) {
            onProgress(
              `Compressed image in ${target.name} (${docSnap.id})`,
              totalUpdated,
              snap.docs.length
            );
          }
        }
      }
    }

    const savedKB = Math.round(totalSavedBytes / 1024);
    return { success: true, count: totalUpdated, savedKB };
  } catch (err) {
    console.error('Error running Firestore image compression migration:', err);
    return { success: false, count: totalUpdated, savedKB: Math.round(totalSavedBytes / 1024) };
  }
}
