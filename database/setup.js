const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

const root = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(root, '.env'), quiet: true });

// Both entry points use the same ordered manifest. Fail on unknown directives
// before creating a database, so a new migration cannot silently be skipped.
function sources() {
    const files = [];
    for (const line of fs.readFileSync(path.join(__dirname, 'install.sql'), 'utf8').split(/\r?\n/)) {
        if (!line.trim() || line.trim().startsWith('--')) continue;
        const match = /^\s*SOURCE\s+((?:database|sql)\/[\w-]+\.sql);\s*$/i.exec(line);
        if (!match || files.includes(match[1])) throw new Error('Invalid or duplicate installer entry: ' + line);
        files.push(match[1]);
    }
    if (!files.length) throw new Error('Empty installation manifest.');
    return files;
}

const demo = [
    'database/demo_seed.sql',
    'sql/demo_leave_balances.sql',
    'database/demo_cc_seed.sql',
];

function readScript(file) {
    const sql = fs.readFileSync(path.join(root, file), 'utf8');
    if (/(?:^|;)\s*(?:USE\s|(?:CREATE|DROP|ALTER)\s+(?:DATABASE|SCHEMA)\s)|`?portal_oa`?\s*\./im.test(sql)) {
        throw new Error('Unexpected database selection in ' + file);
    }
    return { file, sql };
}

async function setup(args) {
    const [name, flag] = args;
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name || '') ||
        args.length > 2 || (flag !== undefined && flag !== '--demo')) {
        throw new Error('Usage: node database/setup.js NEW_DATABASE [--demo]');
    }

    if (name.toLowerCase() === 'portal_oa') throw new Error('Choose a new, isolated database name.');
    const schema = sources();
    const scripts = (flag ? schema.concat(demo) : schema).map(readScript);
    const db = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        multipleStatements: true
    });
    try {
        // No IF NOT EXISTS. A second attempt must fail before any imports.
        await db.query('CREATE DATABASE ?? CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci', [name]);
        await db.query('USE ??', [name]);
        for (const { file, sql } of scripts) {
            try {
                await db.query(sql);
            } catch (err) {
                throw new Error(file + ' failed (' + err.code + '). ' + name +
                    ' may be incomplete. Check the error and retry with a new name.');
            }
        }
        const [tables] = await db.query('SHOW TABLES');
        console.log('Created ' + name + ' with ' + tables.length + ' tables.' +
            (flag ? ' Demo data included.' : ''));
    } finally {
        await db.end();
    }
}

setup(process.argv.slice(2)).catch(err => {
    console.error(err.code === 'ER_DB_CREATE_EXISTS'
        ? 'That database already exists. No changes made.'
        : err.message);
    process.exitCode = 1;
});
