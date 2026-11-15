// Browser side of chat uploads: turns picked files into prediction-API uploads. The checks repeat the server's,
// so people hear about a wrong type or size before sending. The widget has its own copy in public/agentstudio.js.

import { extensionOf, IMAGE_MIME_TYPES, type Upload, type UploadCapabilities } from "@/lib/agentflow/uploads";

/** A file picked in the composer, ready to send. `preview` is set for images. */
export type PendingUpload = { id: string; upload: Upload; preview?: string; size: number };

/** The `accept` attribute for the file picker. */
export function acceptAttribute(capabilities: UploadCapabilities): string {
  const types: string[] = [];
  if (capabilities.images.enabled) types.push(...capabilities.images.mimeTypes);
  if (capabilities.files.enabled) types.push(...capabilities.files.extensions.map((extension) => `.${extension}`));
  return types.join(",");
}

export function canUpload(capabilities: UploadCapabilities): boolean {
  return capabilities.images.enabled || capabilities.files.enabled;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`${file.name} could not be read`));
    reader.readAsDataURL(file);
  });
}

/**
 * Adds picked files to the ones already waiting. Returns the new list and a message for anything refused.
 * Images become `file` uploads for vision models; documents become `file:full` uploads read into the prompt.
 */
export async function addPendingUploads(files: File[], current: PendingUpload[], capabilities: UploadCapabilities): Promise<{ pending: PendingUpload[]; error: string }> {
  const pending = [...current];
  const problems: string[] = [];
  for (const file of files) {
    const isImage = (IMAGE_MIME_TYPES as readonly string[]).includes(file.type);
    const extension = extensionOf(file.name);
    const asImage = isImage && capabilities.images.enabled;
    const asFile = !asImage && capabilities.files.enabled && capabilities.files.extensions.includes(extension);
    if (!asImage && !asFile) {
      problems.push(`${file.name}: this flow doesn't accept this type of file`);
      continue;
    }
    const limit = asImage ? capabilities.images.maxBytes : capabilities.files.maxBytes;
    if (file.size > limit) {
      problems.push(`${file.name} is larger than ${Math.round(limit / 1024 / 1024)} MB`);
      continue;
    }
    const sameKind = pending.filter((item) => (item.upload.type === "file") === asImage).length;
    const max = asImage ? capabilities.images.maxFiles : capabilities.files.maxFiles;
    if (sameKind >= max) {
      problems.push(`Attach at most ${max} ${asImage ? "images" : "files"} to one message`);
      continue;
    }
    try {
      const data = await readAsDataUrl(file);
      pending.push({
        id: crypto.randomUUID(),
        upload: { type: asImage ? "file" : "file:full", name: file.name, mime: file.type, data },
        preview: asImage ? data : undefined,
        size: file.size,
      });
    } catch (error) {
      problems.push(error instanceof Error ? error.message : `${file.name} could not be read`);
    }
  }
  return { pending, error: problems.join(". ") };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
