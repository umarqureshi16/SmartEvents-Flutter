const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
require('dotenv').config();
const { z } = require('zod');

/**
 * Validates configuration once, at boot.
 *
 * Previously each module read process.env directly with inline fallbacks —
 * including a hardcoded default JWT secret — so a misconfigured deployment
 * started successfully and failed later in ways that looked like bugs.
 */
const cleanKey = z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().replace(/^['"]|['"]$/g, '').trim() || undefined : v),
    z.string().optional()
);

const schema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(5000),

    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
    JWT_EXPIRES_IN: z.string().default('1d'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

    ALLOWED_ORIGINS: z.string().default('http://localhost:5173,http://localhost:5174'),
    CLIENT_URL: z.string().default('http://localhost:5173'),

    // Optional integrations — the app degrades gracefully without them.
    // Keys pasted into .env / hosting dashboards often carry stray quotes or
    // whitespace, which Groq rejects as an invalid key. Normalise them here.
    GROQ_API_KEY: cleanKey,
    // Secret code that unlocks self-signup for admin / superadmin accounts.
    // Leave unset to disable elevated self-signup entirely.
    ADMIN_SIGNUP_CODE: z.string().trim().optional(),
    // Optional separate code for admin sign-in. Either environment code (this
    // or ADMIN_SIGNUP_CODE) always works, even after a code is set in the console.
    ADMIN_LOGIN_CODE: z.string().trim().optional(),
    // The Super Admin's sign-in code (no email or password). Can be replaced from
    // the console, which then takes precedence. Unset: code sign-in is off.
    SUPERADMIN_LOGIN_CODE: z.string().trim().optional(),
    // Email given to the Super Admin account if code sign-in has to create it.
    SUPERADMIN_EMAIL: z.string().trim().email().optional(),
    // Set to 'false' to skip email verification (for deployments with no SMTP).
    EMAIL_VERIFICATION_REQUIRED: z.string().trim().optional(),
    // 'lax' (default), 'strict' or 'none'; see utils/authCookies.js
    AUTH_COOKIE_SAMESITE: z.string().trim().optional(),
    OPENROUTER_API_KEY: cleanKey,
    OPENROUTER_MODEL: z.string().optional(),
    OPENROUTER_FALLBACK_MODEL: z.string().optional(),
    GROQ_MODEL: z.string().optional(),
    GROQ_FALLBACK_MODEL: z.string().optional(),
    GEMINI_API_KEY: cleanKey,
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    // Google Programmable Search (image search) for the Design Studio's AI kit.
    // Unset: the kit uses Openverse's openly licensed photos instead.
    GOOGLE_CSE_KEY: cleanKey,
    GOOGLE_CSE_ID: z.string().trim().optional(),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().optional(),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    MAIL_FROM: z.string().optional(),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
    const issues = parsed.error.issues ?? parsed.error.errors ?? [];
    console.error('\n  Invalid environment configuration:\n');
    for (const issue of issues) {
        console.error(`   - ${issue.path.join('.')}: ${issue.message}`);
    }
    console.error('\n  Copy server/.env.example to server/.env and fill in the values.\n');
    process.exit(1);
}

const env = parsed.data;

module.exports = {
    ...env,
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    emailVerificationRequired: env.EMAIL_VERIFICATION_REQUIRED !== 'false',
    allowedOrigins: env.ALLOWED_ORIGINS.split(',').map(o => o.trim()).filter(Boolean),
};
