export interface UploadBatchResult {
  /** How many files finished uploading in this run. */
  uploaded: number;
  /** The files still to upload: the one that failed and everything after it. */
  remaining: File[];
  /** A readable reason when the run stopped early. */
  error: string | null;
}

/**
 * Uploads files one at a time and stops at the first failure, so a retry
 * continues from the file that failed instead of repeating finished ones.
 * `onProgress` receives how many files have finished and the total.
 */
export async function uploadBatch(
  files: readonly File[],
  upload: (file: File) => Promise<unknown>,
  onProgress?: (done: number, total: number) => void,
): Promise<UploadBatchResult> {
  let uploaded = 0;
  onProgress?.(0, files.length);
  for (const [index, file] of files.entries()) {
    try {
      await upload(file);
    } catch (error) {
      return {
        uploaded,
        remaining: files.slice(index),
        error:
          error instanceof Error && error.message
            ? error.message
            : "The file could not be uploaded.",
      };
    }
    uploaded += 1;
    onProgress?.(uploaded, files.length);
  }
  return { uploaded, remaining: [], error: null };
}
