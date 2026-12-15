import path from 'node:path';
import fs from 'node:fs';
import dotenv from 'dotenv';

const root = path.resolve(__dirname, '../../../');
const envPath = path.join(root, '.env');
if (!process.env.ORG_MANAGED_SETTINGS&&fs.existsSync(envPath)) dotenv.config({ path: envPath });

export const config = {
  port: Number(process.env.PORT || 3001),
  host: process.env.API_HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
  webOrigin: process.env.WEB_ORIGIN || 'http://localhost:3000',
  dataDir: path.resolve(root, process.env.DATA_DIR || '.data'),
  databaseUrl: process.env.DATABASE_URL || '',
  jwtSecret: process.env.JWT_SECRET || 'local-development-only-change-me',
  bootstrapPassword: process.env.BOOTSTRAP_ADMIN_PASSWORD || 'admin12345',
  aiKey: process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '',
  aiBaseUrl: process.env.AI_BASE_URL || '',
  aiModel: process.env.AI_MODEL || (process.env.AI_BASE_URL ? 'deepseek-flash' : 'gpt-4o-mini'),
  virusScanCommand: process.env.VIRUS_SCAN_COMMAND || '',
  s3Bucket: process.env.S3_BUCKET || '',
  s3Region: process.env.S3_REGION || 'us-east-1',
  s3Endpoint: process.env.S3_ENDPOINT || '',
  s3AccessKey: process.env.S3_ACCESS_KEY || '',
  s3SecretKey: process.env.S3_SECRET_KEY || '',
  production: process.env.NODE_ENV === 'production',
};

if (config.production &&
  (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET === 'replace-with-long-random-secret'
    || !process.env.BOOTSTRAP_ADMIN_PASSWORD || process.env.BOOTSTRAP_ADMIN_PASSWORD.length < 14
    || process.env.BOOTSTRAP_ADMIN_PASSWORD === 'change-this-before-use')) {
  throw new Error('Production requires strong JWT_SECRET and BOOTSTRAP_ADMIN_PASSWORD');
}
if (config.production && !config.virusScanCommand) throw new Error('Production requires VIRUS_SCAN_COMMAND');
if (config.production && !config.databaseUrl) throw new Error('Production requires DATABASE_URL');
if (config.production && !config.s3Bucket) throw new Error('Production requires S3_BUCKET');
