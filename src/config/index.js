const dotenv = require("dotenv");

dotenv.config();

const PORT = process.env.PORT || 5000;
const AUTO_CREATE_DB = process.env.DB_AUTO_CREATE === "true";

const DB_PROVIDER = (process.env.DB_PROVIDER || "neon").toLowerCase();

if (!["neon", "supabase"].includes(DB_PROVIDER)) {
  throw new Error('DB_PROVIDER must be either "neon" or "supabase".');
}

const databaseUrl =
  DB_PROVIDER === "supabase"
    ? process.env.SUPABASE_DATABASE_URL
    : process.env.DATABASE_URL;

if (DB_PROVIDER === "supabase" && !databaseUrl) {
  throw new Error(
    "SUPABASE_DATABASE_URL must be set when DB_PROVIDER=supabase.",
  );
}

const dbConfig = databaseUrl
  ? {
      connectionString: databaseUrl,
      ssl: { rejectUnauthorized: false },
    }
  : {
      host: process.env.DB_HOST || "localhost",
      port: Number(process.env.DB_PORT || 5432),
      user: process.env.DB_USER || "postgres",
      password: process.env.DB_PASSWORD
        ? String(process.env.DB_PASSWORD)
        : "admin",
      database: process.env.DB_NAME || "attendance_db",
    };

const dbLogConfig = {
  host: dbConfig.host,
  port: dbConfig.port,
  user: dbConfig.user,
  database: dbConfig.database,
};

module.exports = {
  PORT,
  AUTO_CREATE_DB,
  DB_PROVIDER,
  dbConfig,
  dbLogConfig,
};
