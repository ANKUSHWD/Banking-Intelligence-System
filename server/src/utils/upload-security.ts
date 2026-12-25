import path from 'path';

export interface UploadedFileLike {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
}

const IMAGE_EXTENSION_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
};

const DANGEROUS_EXTENSIONS = new Set([
  'php', 'php3', 'php4', 'php5', 'php7', 'php8', 'phtml', 'phar', 'phps', 'pht',
  'cgi', 'pl', 'asp', 'aspx', 'jsp', 'jspx', 'cfm',
  'exe', 'dll', 'msi', 'bat', 'cmd', 'com', 'scr', 'vbs', 'vbe', 'hta', 'wsf', 'wsh',
  'ps1', 'sh', 'bash', 'elf', 'so', 'dylib',
  'svg', 'svgz', 'html', 'htm', 'xhtml',
]);

const SUSPICIOUS_BUFFER_PATTERNS: RegExp[] = [
  /<\?php\b/i,
  /<\?=/,
  /<script\b[^>]*>/i,
  /<\/script>/i,
  /\bon(?:error|load)\s*=\s*["']/i,
  /\b(?:eval|system|shell_exec|passthru|proc_open|popen|exec)\s*\(\s*\$_(?:GET|POST|REQUEST|COOKIE|SERVER)/i,
  /\bbase64_decode\s*\(\s*["'][A-Za-z0-9+/=]{12,}/i,
];

/**
 * Normalizes an uploaded filename and rejects null bytes or path traversal attempts.
 */
export function sanitizeUploadFileName(rawName: string): string {
  const input = typeof rawName === 'string' ? rawName : '';
  if (input.includes('\0') || /[\x00-\x1f\x7f]/.test(input)) {
    throw new Error('Rejected upload: filename contains invalid control characters or null bytes.');
  }
  if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(input)) {
    throw new Error('Rejected upload: invalid path traversal sequence in filename.');
  }
  const base = path.posix.basename(input.replace(/\\/g, '/')).trim();
  if (!base || base === '.' || base === '..') {
    return 'uploaded-file';
  }
  if (base.includes(';')) {
    throw new Error('Rejected upload: semicolons are not permitted in filenames.');
  }
  return base.slice(0, 180);
}

/**
 * Checks every dot-separated extension segment so double extensions like `shell.php.jpg` fail.
 */
export function assertNoDangerousExtensions(safeFileName: string): void {
  const parts = safeFileName.toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 1) return;
  for (const segment of parts.slice(1)) {
    const clean = segment.replace(/[^a-z0-9]/g, '');
    if (DANGEROUS_EXTENSIONS.has(segment) || DANGEROUS_EXTENSIONS.has(clean)) {
      throw new Error(`Rejected upload: ".${segment}" files and embedded script extensions are blocked.`);
    }
  }
}

/**
 * Detects real raster image format from binary magic bytes rather than trusting headers/extensions.
 */
export function detectImageMagicMime(buffer: Buffer): string | null {
  if (!buffer || buffer.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: GIF87a / GIF89a
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return 'image/gif';
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  // BMP: BM
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return 'image/bmp';
  }

  return null;
}

function hasExecutableBinaryHeader(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 2) return false;
  // Windows PE/DOS (MZ), Linux ELF (\x7fELF), Mach-O, Shebang (#!)
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) return true;
  if (buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) {
    return true;
  }
  if (buffer[0] === 0x23 && buffer[1] === 0x21) return true;
  return false;
}

function containsInjectedScriptPayload(buffer: Buffer): boolean {
  // Scan ASCII/latin1 view cleanly for polyglot PHP/HTML script injections hidden inside media comments/EXIF
  const sample = buffer.subarray(0, Math.min(buffer.length, 2 * 1024 * 1024)).toString('latin1');
  return SUSPICIOUS_BUFFER_PATTERNS.some((pattern) => pattern.test(sample));
}

export function validateUploadSecurity(
  file: UploadedFileLike,
  options: { mode?: 'attachment' | 'pdf' | 'audio' } = {}
): { safeFileName: string; verifiedImageMime?: string } {
  if (!file.buffer || file.buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }

  const safeFileName = sanitizeUploadFileName(file.originalname || 'uploaded-file');
  assertNoDangerousExtensions(safeFileName);

  const ext = path.posix.extname(safeFileName).toLowerCase();
  const declaredMime = (file.mimetype || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  const normalizedDeclaredMime = declaredMime === 'image/jpg' ? 'image/jpeg' : declaredMime;

  if (normalizedDeclaredMime === 'image/svg+xml' || ext === '.svg' || ext === '.svgz') {
    throw new Error('Rejected upload: SVG files are blocked due to active script risk.');
  }

  if (hasExecutableBinaryHeader(file.buffer)) {
    throw new Error('Rejected upload: executable binaries and shell scripts are not permitted.');
  }

  if (containsInjectedScriptPayload(file.buffer)) {
    throw new Error('Rejected upload: embedded PHP or executable script payload detected.');
  }

  if (options.mode === 'pdf') {
    const headerSample = file.buffer.subarray(0, Math.min(file.buffer.length, 1024)).toString('latin1');
    if (!headerSample.includes('%PDF-')) {
      throw new Error('Rejected upload: file does not have a valid %PDF- signature.');
    }
    return { safeFileName };
  }

  if (options.mode === 'audio') {
    if (!normalizedDeclaredMime.startsWith('audio/')) {
      throw new Error('Uploaded file must be an audio recording.');
    }
    return { safeFileName };
  }

  const claimsImage = normalizedDeclaredMime.startsWith('image/') || ext in IMAGE_EXTENSION_TO_MIME;
  if (claimsImage) {
    const magicMime = detectImageMagicMime(file.buffer);
    if (!magicMime) {
      throw new Error('Rejected image upload: invalid or spoofed image file signature.');
    }
    if (ext in IMAGE_EXTENSION_TO_MIME && IMAGE_EXTENSION_TO_MIME[ext] !== magicMime) {
      throw new Error('Rejected image upload: file extension does not match actual image signature.');
    }
    if (
      normalizedDeclaredMime.startsWith('image/') &&
      normalizedDeclaredMime !== magicMime
    ) {
      throw new Error('Rejected image upload: Content-Type does not match actual image signature.');
    }
    return { safeFileName, verifiedImageMime: magicMime };
  }

  return { safeFileName };
}
