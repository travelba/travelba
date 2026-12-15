/**
 * Pièce d’identité ou document : le scanner de l’iPhone (VisionKit) quand le binaire l’a,
 * cadrage et redressement automatiques. Sinon la photo classique. Null si la personne annule.
 */
export async function captureDocumentPhoto(): Promise<File | null> {
  const scanned = await scanWithVisionKit();
  if (scanned !== undefined) return scanned;
  return capturePhoto(false);
}

/** undefined : scanner absent ou en échec, la photo classique prend le relais. */
async function scanWithVisionKit(): Promise<File | null | undefined> {
  try {
    const { hasNativeFeature, portalPlugin } = await import("@/lib/native/portal");
    if (!(await hasNativeFeature("documentScan"))) return undefined;
    const plugin = await portalPlugin();
    const result = await plugin.scanDocument();
    if (result.cancelled) return null;
    const page = result.pages?.[0];
    if (!page?.base64) return undefined;
    const binary = atob(page.base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new File([bytes], "document.jpg", { type: "image/jpeg" });
  } catch {
    return undefined;
  }
}

/** Photo pour un message : appareil ou pellicule. Null si la personne annule. */
export async function pickMessagePhoto(): Promise<File | null> {
  return capturePhoto(true);
}

async function capturePhoto(library: boolean): Promise<File | null> {
  const { Camera, CameraResultType, CameraSource } = await import("@capacitor/camera");
  try {
    const photo = await Camera.getPhoto({
      quality: library ? 85 : 90,
      allowEditing: false,
      correctOrientation: true,
      resultType: CameraResultType.Base64,
      source: library ? CameraSource.Prompt : CameraSource.Camera,
      width: 2000,
      promptLabelHeader: library ? "Photo" : "Document",
      promptLabelPhoto: "Choisir une photo",
      promptLabelPicture: "Prendre une photo",
      promptLabelCancel: "Annuler",
    });
    if (!photo.base64String) return null;
    const binary = atob(photo.base64String);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const png = photo.format === "png";
    const name = library ? (png ? "message.png" : "message.jpg") : png ? "document.png" : "document.jpg";
    return new File([bytes], name, { type: png ? "image/png" : "image/jpeg" });
  } catch {
    return null;
  }
}
