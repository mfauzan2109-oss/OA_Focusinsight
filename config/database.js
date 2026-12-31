const mysql = require('mysql2');

const connectionOptions = {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'mysql',
    database: process.env.DB_NAME || 'portal_oa',
    dateStrings: ['DATE']   // DATE columns come back as '2028-01-17' instead of a shifted UTC timestamp
};

const db = mysql.createConnection(connectionOptions);

db.createDedicatedConnection = function () {
    return require('mysql2/promise').createConnection(
        { ...connectionOptions }
    );
};

db.connect((err) => {
    if (err) {
        console.error('Database connection failed:', err.stack);
        return;
    }

    console.log('Successfully connected to MySQL database.');
});

module.exports = db;