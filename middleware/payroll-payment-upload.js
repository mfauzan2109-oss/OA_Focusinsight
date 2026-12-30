const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const uploadDir = path.join(
    __dirname,
    '..',
    'private_uploads',
    'payroll-payment'
);

fs.mkdirSync(uploadDir, { recursive: true });

const allowedTypes = {
    'application/pdf': '.pdf',
    'image/jpeg': '.jpg',
    'image/png': '.png'
};

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        cb(null, crypto.randomUUID() + allowedTypes[file.mimetype]);
    }
});

const upload = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1
    },
    fileFilter: (req, file, cb) => {
        if (!Object.hasOwn(allowedTypes, file.mimetype)) {
            return cb(new Error('Invalid attachment type.'));
        }

        cb(null, true);
    }
}).single('attachment');

function payrollUpload(req, res, next) {
    upload(req, res, err => {
        if (err) {
            return res.status(400).json({
                success: false,
                message: 'Invalid attachment or file size.'
            });
        }

        if (!req.file) {
            return res.status(400).json({
                success: false,
                message: 'Supporting document is required.'
            });
        }

        next();
    });
}

async function removeAttachment(file) {
    if (!file || !file.path) return;

    const target = path.resolve(file.path);

    if (path.dirname(target) !== path.resolve(uploadDir)) {
        return;
    }

    try {
        await fs.promises.unlink(target);
    } catch (error) {
        if (error.code !== 'ENOENT') {
            console.warn('Payroll attachment cleanup failed:', error.code);
        }
    }
}

async function validateFileContent(file) {
    if (!file || !file.path) return false;

    const target = path.resolve(file.path);

    if (path.dirname(target) !== path.resolve(uploadDir)) {
        return false;
    }

    const handle = await fs.promises.open(target, 'r');

    try {
        const buffer = Buffer.alloc(8);
        const { bytesRead } = await handle.read(buffer, 0, 8, 0);

        if (file.mimetype === 'application/pdf') {
            return bytesRead >= 5 &&
                buffer.subarray(0, 5).toString() === '%PDF-';
        }

        if (file.mimetype === 'image/jpeg') {
            return bytesRead >= 3 &&
                buffer.subarray(0, 3).toString('hex') === 'ffd8ff';
        }

        if (file.mimetype === 'image/png') {
            return bytesRead >= 8 &&
                buffer.toString('hex') === '89504e470d0a1a0a';
        }

        return false;
    } finally {
        await handle.close();
    }
}

module.exports = payrollUpload;
module.exports.removeAttachment = removeAttachment;
module.exports.validateFileContent = validateFileContent;