import type { Editor } from '@tiptap/core';

/** Result of uploading one asset; `url` is what the image node references. */
export interface UploadedAsset {
  id: string;
  url: string;
}

/**
 * Upload pasted image files one at a time and insert each as an image node.
 *
 * A rejected upload (for example an SVG or an oversized file) is skipped so the
 * remaining images still land; the server remains the authority on what is
 * allowed.
 */
export async function insertPastedImages(
  editor: Editor,
  files: File[],
  upload: (file: File) => Promise<UploadedAsset>,
): Promise<void> {
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    try {
      const { url } = await upload(file);
      editor.chain().focus().setImage({ src: url, alt: file.name }).run();
    } catch {
      // Skip this file and continue with the rest.
    }
  }
}
