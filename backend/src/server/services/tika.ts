// Apache Tika server URL. Defaults to the standard local Tika port.
// When this env var is not set, the /capabilities endpoint reports fileUpload
// as unavailable and the frontend hides the file upload option.
const TIKA_URL = process.env.TIKA_URL ?? 'http://localhost:9998';

/**
 * Strips potentially dangerous characters from a filename before passing it
 * to Apache Tika via the Content-Disposition header. Keeps only alphanumeric
 * characters, dots, hyphens, and underscores.
 */
function sanitizeFilename(name: string): string {
    return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * Extract plain text from a file buffer using Apache Tika's /tika endpoint.
 * Returns the extracted text, or throws on failure.
 */
export async function extractText(
  buffer: Buffer,
  filename: string,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(`${TIKA_URL}/tika`, {
      method: 'PUT',
      headers: {
        'Content-Disposition': `attachment; filename="${sanitizeFilename(filename)}"`,
        Accept: 'text/plain',
      },
      body: buffer,
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(
        `Tika extraction failed for "${filename}": ${res.status} ${await res.text()}`,
      );
    }

    return (await res.text()).trim();
  } finally {
    clearTimeout(timeout);
  }
}
