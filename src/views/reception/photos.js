// Recepción y Entrega · fotografías en el navegador: se comprimen a JPG (lado mayor ≤ 1600 px; calidad 0.8 → 0.5 hasta quedar
// en ~850 KB) y se envían dentro del POST del registro (tarjeta 1: recepción; tarjeta 2: formato de entrega). El servidor las
// guarda en su almacenamiento privado (no en la carpeta pública) y solo las muestra a una sesión autorizada.
import { fitSize, photoError, PHOTO_MAX, PHOTO_TARGET } from './receptionForm.mjs';

const dataSize = data => Math.round(((data.length - 23) * 3) / 4);

export function compressPhoto(file, en = false) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (img.naturalWidth < 16 || img.naturalHeight < 16) { reject(new Error(en ? `${file.name}: the image is too small (minimum 16 px per side).` : `${file.name}: la imagen es demasiado pequeña (mínimo 16 px por lado).`)); return; }
      const { w, h } = fitSize(img.naturalWidth, img.naturalHeight); const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      let data = '';
      for (const q of [0.8, 0.7, 0.6, 0.5]) { data = c.toDataURL('image/jpeg', q); if (dataSize(data) <= PHOTO_TARGET) break; }
      resolve({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: file.name, original: file.size, size: dataSize(data), w, h, data });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(en ? `${file.name}: the image could not be read.` : `${file.name}: no se pudo leer la imagen.`)); };
    img.src = url;
  });
}

/** Validates and compresses the chosen files keeping at most PHOTO_MAX in total. → { photos, errors } */
export async function compressPhotos(files, current = 0, en = false) {
  const errs = []; const ok = [];
  for (const file of [...(files || [])]) { const err = photoError(file, en); if (err) errs.push(err); else ok.push(file); }
  const room = Math.max(0, PHOTO_MAX - current);
  if (ok.length > room) errs.push(en ? `Maximum ${PHOTO_MAX} photos: ${ok.length - room} were skipped.` : `Máximo ${PHOTO_MAX} fotografías: se omitieron ${ok.length - room}.`);
  const photos = [];
  for (const file of ok.slice(0, room)) { try { photos.push(await compressPhoto(file, en)); } catch (e) { errs.push(e.message); } }
  return { photos, errors: errs };
}

/** data:image/...;base64 → URL blob (los navegadores bloquean abrir una URL data: en una pestaña nueva). */
export function dataUrlToBlobUrl(data) {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(data || ''));
  if (!m) return '';
  const bin = atob(m[2]); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: m[1] }));
}

/** Abre la imagen en una pestaña nueva (síncrono: dentro del clic del usuario). */
export function openImage(data) {
  const href = dataUrlToBlobUrl(data); if (!href) return false;
  const a = document.createElement('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
  return true;
}

export function openPhoto(p) { return openImage(p?.data); }
