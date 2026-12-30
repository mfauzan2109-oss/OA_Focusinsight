const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const uploadDir = path.join(
    __dirname,
    '..',
    'private_uploads',
    'contract-renewal'
);

const allowedTypes = {
    'application/pdf': '.pdf',
    'image/jpeg': '.jpg',
    'image/png': '.png'
};

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        fs.mkdir(uploadDir, { recursive: true }, error => {
            cb(error, uploadDir);
        });
    },

    filename: (req, file, cb) => {
        const filename =
            crypto.randomUUID() + allowedTypes[file.mimetype];

        cb(null, filename);
    }
});

module.exports = multer({
    storage,

    limits: {
        fileSize: 5 * 1024 * 1024
    },

    fileFilter: (req, file, cb) => {
        if (!allowedTypes[file.mimetype]) {
            return cb(new Error(
                'Only PDF, JPG or PNG files are allowed.'
            ));
        }

        cb(null, true);
    }
});