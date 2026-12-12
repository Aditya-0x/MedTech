const multer = require('multer');

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/**
 * Inspect the leading magic bytes of an image buffer to confirm its true format.
 * Returns canonical MIME type ('image/jpeg' | 'image/png' | 'image/webp' | 'image/gif') or null.
 */
function detectImageMimeType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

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

  // GIF: GIF87a or GIF89a
  if (buffer.length >= 6) {
    const header6 = buffer.subarray(0, 6).toString('ascii');
    if (header6 === 'GIF87a' || header6 === 'GIF89a') {
      return 'image/gif';
    }
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Create a reusable Multer single-image upload middleware with MIME and magic-byte validation.
 */
function createImageUploadMiddleware(unsupportedMessage) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const mime = (file.mimetype || '').toLowerCase();
      if (ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
        cb(null, true);
      } else {
        cb(new Error(unsupportedMessage), false);
      }
    },
  });

  const uploadSingle = upload.single('image');

  return (req, res, next) => {
    uploadSingle(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            success: false,
            error: 'Image exceeds size limit. Please upload an image smaller than 10MB.',
            code: 'FILE_TOO_LARGE',
          });
        }
        return res.status(400).json({
          success: false,
          error: err.message,
          code: 'INVALID_FILE_FORMAT',
        });
      }

      if (req.file) {
        const detectedMime = detectImageMimeType(req.file.buffer);
        const declaredMime = req.file.mimetype === 'image/jpg' ? 'image/jpeg' : req.file.mimetype;
        if (!detectedMime || detectedMime !== declaredMime) {
          return res.status(400).json({
            success: false,
            error: 'Invalid or corrupted image file. File signature does not match a valid JPG, PNG, WEBP, or GIF image.',
            code: 'INVALID_FILE_FORMAT',
          });
        }
        req.file.mimetype = detectedMime;
      }

      next();
    });
  };
}

module.exports = {
  createImageUploadMiddleware,
  detectImageMimeType,
};
