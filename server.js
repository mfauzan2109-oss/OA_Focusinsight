const os = require('os');
require('dotenv').config();

const session = require('express-session');
const express = require('express');
const cors = require('cors');
const path = require('path');

const routes = require('./routes');

const app = express();
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
// Global middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
const SESSION_TIMEOUT_MS = 1000 * 60 * 10; // 10 minutes for testing

app.use(session({
    secret: process.env.SESSION_SECRET || 'focusinsight-secret-key',
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
        httpOnly: true,
        secure: false,
        sameSite: 'lax',
        maxAge: SESSION_TIMEOUT_MS
    }
}));

// Block direct HTTP access to backend internals and legacy files before
// falling through to the whole-project static server below. `express.static
// (__dirname)` otherwise serves anything under the project root as a
// downloadable file — including route/middleware source, DB config, and the
// legacy PHP scripts that still contain a hardcoded database password.
const BLOCKED_PREFIXES = [
    '/node_modules',
    '/routes',
    '/middleware',
    '/config',
    '/utils',
    '/private_uploads'
];
const BLOCKED_FILES = [
    '/server.js',
    '/package.json',
    '/package-lock.json',
    '/README_REFACTOR.md',
    '/db_connect.php',
    '/submit_leave.php'
];

app.use((req, res, next) => {
    let urlPath;

    try {
        urlPath = path.posix.normalize(
            '/' + decodeURIComponent(req.path)
                .replace(/\\/g, '/')
        ).toLowerCase();
    } catch {
        return res.sendStatus(400);
    }

    if (urlPath.endsWith('.php')) {
        return res.status(404).end();
    }
    if (BLOCKED_FILES.includes(urlPath)) {
        return res.status(404).end();
    }
    if (BLOCKED_PREFIXES.some(prefix => urlPath === prefix || urlPath.startsWith(`${prefix}/`))) {
        return res.status(404).end();
    }

    next();
});

// Transfer and hiring documents require the same permission check as their request.
app.use(async (req, res, next) => {
    let file;
    try {
        file = path.posix.normalize('/' + decodeURIComponent(req.path).replace(/\\/g, '/'));
    } catch {
        return res.sendStatus(400);
    }
    if (!/^\/uploads\//i.test(file)) return next();
    try {
        const [[protectedFile]] = await require('./config/database').promise().query(
            `SELECT id FROM job_transfer_requests
     WHERE supporting_document = ?

     UNION ALL

     SELECT id FROM hiring_approvals
     WHERE TRIM(LEADING '/' FROM REPLACE(supporting_document, CHAR(92), '/')) = ?

     UNION ALL

     SELECT id FROM contract_renewals
     WHERE TRIM(LEADING '/' FROM REPLACE(supporting_document, CHAR(92), '/')) = ?

     UNION ALL

     SELECT id FROM loans
     WHERE TRIM(LEADING '/' FROM REPLACE(supporting_document, CHAR(92), '/')) = ?

     LIMIT 1`,
            Array(4).fill('uploads/' + path.posix.basename(file)));
        if (protectedFile) return res.sendStatus(404);
        next();
    } catch {
        res.sendStatus(503);
    }
});

// Protect HTML pages before serving static files.
app.use((req, res, next) => {
    const page = req.path.toLowerCase();

    const publicPages = new Set([
        '/',
        '/index.html',
        '/forgot-password.html'
    ]);

    if (!page.endsWith('.html')) {
        return next();
    }

    if (publicPages.has(page)) {
        return next();
    }

    res.set('Cache-Control', 'no-store');

    if (!req.session?.user?.user_id) {
        return res.redirect('/index.html');
    }

    next();
});

// Static files
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(__dirname));

// API and application routes
app.use(routes);

// Centralized error handler — e.g. multer file-type/size rejections —
// so API callers always get JSON back instead of Express's HTML error page.
app.use((err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }
    console.error('Unhandled error:', err);
    const status = err.status || 400;
    res.status(status).json({
        success: false,
        message: err.message || 'An unexpected error occurred.'
    });
});

// Start server
app.listen(PORT, HOST, () => {
    console.log(`Node Server running locally: http://localhost:${PORT}`);

    require('./utils/contract-expiry-scheduler')
        .startContractExpiryScheduler();

    const networks = os.networkInterfaces();

    Object.values(networks).forEach((interfaces) => {
        (interfaces || []).forEach((network) => {
            if (
                network.family === 'IPv4' &&
                !network.internal
            ) {
                console.log(
                    `LAN access: http://${network.address}:${PORT}`
                );
            }
        });
    });
});
