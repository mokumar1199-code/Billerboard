/** Billerboard MVP uses embedded SQLite. This runs schema init/migrations. */
require('./db');
console.log('Database ready:', require('./db').DB_FILE);
