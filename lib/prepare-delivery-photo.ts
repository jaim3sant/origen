// Límites compartidos con el servidor (lib/delivery-proof.ts). El total queda por
// debajo del límite de cuerpo de las funciones de Vercel (4,5 MB).
export const MAX_DELIVERY_PHOTOS = 6;
export const MAX_DELIVERY_UPLOAD_BYTES = 4 * 1024 * 1024;

// Resize on the device and re-encode to JPEG before upload; this also removes EXIF.
export async function prepareDeliveryPhoto(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/svg+xml") throw new Error("Selecciona una fotografía JPG, PNG o WebP.");
  if (file.size > 25 * 1024 * 1024) throw new Error("La foto original es demasiado grande. Selecciona otra de hasta 25 MB.");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo preparar la foto.");
    context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("No se pudo preparar la foto.")), "image/jpeg", .82));
    if (blob.size > 4 * 1024 * 1024) throw new Error("Selecciona una foto de menor tamaño.");
    return new File([blob], "comprobante-entrega.jpg", { type: "image/jpeg" });
  } catch (error) {
    throw new Error(error instanceof Error && error.message.includes("tamaño") ? error.message : "No se pudo abrir la foto. Usa una imagen JPG, PNG o WebP.");
  } finally { URL.revokeObjectURL(url); }
}
