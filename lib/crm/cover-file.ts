import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
export async function toCoverJpeg(bytes: Buffer) {
  const sharp = (await import("sharp")).default;
  return sharp(bytes, { failOn: "none" }).rotate().jpeg({ quality: 90 }).toBuffer();
}

export async function toCoverWebp(bytes: Buffer) {
  const sharp = (await import("sharp")).default;
  return sharp(bytes, { failOn: "none" })
    .rotate()
    .resize({ width: 1600, height: 900, fit: "cover", position: "attention" })
    .webp({ quality: 82 })
    .toBuffer();
}

export function coverSourceId(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 32);
}

export function publicCoverPath(photoId: string) {
  return path.join(process.cwd(), "public", "covers", `${photoId}.webp`);
}

/** Sur Vercel, `public/` est en lecture seule. Le fichier part dans le cache Storage, et en secours dans /tmp. */
export function coverWriteDir() {
  if (process.env.VERCEL) return path.join(tmpdir(), "travelba-covers");
  return path.join(process.cwd(), "public", "covers");
}

export async function readPublicCover(photoId: string) {
  const candidates = [path.join(coverWriteDir(), `${photoId}.webp`), publicCoverPath(photoId)];
  for (const file of candidates) {
    try {
      return await readFile(file);
    } catch {
      /* l’autre emplacement */
    }
  }
  return null;
}

export async function writePublicCover(photoId: string, bytes: Buffer) {
  try {
    const file = path.join(coverWriteDir(), `${photoId}.webp`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
    return true;
  } catch (err) {
    const code = err && typeof err === "object" && "code" in err ? String((err as { code?: string }).code) : "";
    if (code !== "EROFS" && code !== "EPERM" && code !== "EACCES") {
      console.error("[cover] public write", err instanceof Error ? err.name : "error");
    }
    return false;
  }
}
