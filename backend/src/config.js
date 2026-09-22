// All env reads live here so a missing value fails in one obvious place.
const env = process.env;

export const config = {
  port: Number(env.PORT || 3001),
  nodeEnv: env.NODE_ENV || 'development',
  adminHost: (env.ADMIN_HOST || 'store.brew.rip').toLowerCase(),
  mediaDir: env.MEDIA_DIR || '/media',
  db: {
    host: env.DB_HOST || 'localhost',
    port: Number(env.DB_PORT || 5432),
    database: env.DB_NAME || 'store',
    user: env.DB_USER || 'postgres',
    password: env.DB_PASSWORD || '',
  },
  secretsKey: env.SECRETS_KEY || '',
  stripe: {
    secretKey: env.STRIPE_SECRET_KEY || '',
    publishableKey: env.STRIPE_PUBLISHABLE_KEY || '',
    webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    // Pinned: the 2026-03-25 "dahlia" release renamed ui_mode values
    // (embedded → embedded_page, custom → elements). Don't let the SDK default drift.
    apiVersion: '2026-03-25.dahlia',
    automaticTax: env.STRIPE_AUTOMATIC_TAX === 'true',
  },
  brewBucket: {
    url: env.BREW_BUCKET_URL || '',
    key: env.BREW_BUCKET_KEY || '',
    mediaBucket: env.BREW_BUCKET_MEDIA_BUCKET || 'commerce-media',
    backupBucket: env.BREW_BUCKET_BACKUP_BUCKET || 'backups',
  },
  // Checkout sessions expire in 30 minutes — the shortest Stripe allows.
  checkoutTtlMinutes: 30,
  backupHour: Number(env.BACKUP_HOUR || 3),
};

export const isProd = config.nodeEnv === 'production';
