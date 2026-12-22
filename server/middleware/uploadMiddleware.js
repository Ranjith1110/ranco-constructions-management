import multer from 'multer';
import { env } from '../config/env.js';
import { HttpError } from '../utils/httpError.js';

// Multipart parsing for project uploads. Files are held in memory only until they have been validated (type, signature,
// size) and then written by utils/fileStorage.js under a generated name; nothing the client sends decides a path.

const mb = (bytes) => `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;

function wrap(parse, limitBytes) {
    return (req, res, next) => {
        parse(req, res, (error) => {
            if (!error) return next();
            if (error.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, `A file is larger than the ${mb(limitBytes)} limit`, 'FILE_TOO_LARGE'));
            if (error.code === 'LIMIT_FILE_COUNT') return next(new HttpError(400, 'Too many files in one request', 'TOO_MANY_FILES'));
            if (error instanceof multer.MulterError) return next(new HttpError(400, 'The upload could not be read. Use the file field and try again.', 'UPLOAD_INVALID'));
            return next(error);
        });
    };
}

const memory = (limitBytes, files) => multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: limitBytes, files, fields: 20, fieldSize: 20000, parts: files + 20 },
});

/** One document in the multipart field "file". */
export const uploadDocument = wrap(memory(env.uploads.maxDocumentBytes, 1).single('file'), env.uploads.maxDocumentBytes);

/** Up to N progress photos in the multipart field "photos". */
export const uploadPhotos = wrap(memory(env.uploads.maxPhotoBytes, env.uploads.maxPhotosPerUpdate).array('photos', env.uploads.maxPhotosPerUpdate), env.uploads.maxPhotoBytes);

/** Up to six supporting files (photos or drawings) in the multipart field "files". */
export const uploadAttachments = wrap(memory(env.uploads.maxDocumentBytes, 6).array('files', 6), env.uploads.maxDocumentBytes);

/** One company logo in the multipart field "file" (2 MB; the image itself is decoded and validated by utils/logoImage.js). */
export const uploadLogo = wrap(memory(2 * 1024 * 1024, 1).single('file'), 2 * 1024 * 1024);
