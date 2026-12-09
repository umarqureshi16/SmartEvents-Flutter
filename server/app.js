const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { isAllowedOrigin } = require('./config/origins');
const { ForbiddenError } = require('./utils/AppError');
const { clientIp, clientIpInfo, accountOrIpKey } = require('./utils/clientIp');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const path = require('path');

const env = require('./config/env');
const { errorHandler } = require('./middleware/errors');
const sanitize = require('./middleware/sanitize');

/**
 * Builds the Express application.
 *
 * Kept separate from index.js so tests can mount the app with supertest
 * without opening a port or connecting to a real database.
 */
function createApp() {
    const app = express();

    // Behind a proxy (Render, Railway, Heroku) req.ip is the proxy unless we
    // trust the forwarding header — which would otherwise make every client
    // share one rate-limit bucket.
    app.set('trust proxy', 1);

    app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
    if (!env.isTest) app.use(morgan(env.isProduction ? 'combined' : 'dev'));

    app.use(cors({
        origin: (origin, callback) => {
            // Allow same-origin/non-browser callers (curl, health probes).
            if (!origin) return callback(null, true);
            if (isAllowedOrigin(origin)) return callback(null, true);
            // 403 rather than the 500 a bare Error produces.
            return callback(new ForbiddenError(`CORS: origin ${origin} is not allowed`), false);
        },
        credentials: true,
    }));
    app.use(cookieParser());
    // API answers hold account data: browsers and the CDN must not keep a copy
    // that could be shown again after signing out. Public images and the locale
    // list set their own caching on top of this.
    app.use('/api/', (req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

    // Design Lab boards carry a canvas and its exported picture (checked again in the service).
    app.use('/api/v1/designs/boards', express.json({ limit: '9mb' }));
    app.use(express.json({ limit: '1mb' }));
    app.use(express.urlencoded({ extended: true, limit: '1mb' }));
    app.use(sanitize);

    app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));

    // --- Rate limiting -----------------------------------------------------
    // Tests would otherwise trip these while running many requests in a row.
    if (!env.isTest) {
        // Credential endpoints get a tight bucket: 100 attempts per 15 minutes
        // was wide enough to make credential stuffing practical.
        const strictAuthLimiter = rateLimit({
            windowMs: 15 * 60 * 1000,
            max: 10,
            skipSuccessfulRequests: true,
            message: { success: false, message: 'Too many attempts. Please try again in 15 minutes.' },
            standardHeaders: true,
            legacyHeaders: false,
            keyGenerator: accountOrIpKey,
        });
        app.use('/api/v1/auth/login', strictAuthLimiter);
        // One code guards the whole platform: 5 wrong tries per IP per 15 minutes,
        // and 30 per hour across all IPs, so guessing it is not practical.
        const codeTries = (max, windowMs, keyGenerator) => rateLimit({
            windowMs, max, skipSuccessfulRequests: true, keyGenerator,
            message: { success: false, message: 'Too many attempts. Please try again later.' },
            standardHeaders: true, legacyHeaders: false,
        });
        app.use('/api/v1/auth/super-admin', codeTries(5, 15 * 60 * 1000, clientIp), codeTries(30, 60 * 60 * 1000, () => 'all'));
        app.use('/api/v1/auth/forgot-password', strictAuthLimiter);
        app.use('/api/v1/auth/reset-password', strictAuthLimiter);
        app.use('/api/v1/auth/resend-verification', strictAuthLimiter);
        app.use('/api/v1/auth/google', strictAuthLimiter);

        app.use('/api/v1/auth/register', rateLimit({
            windowMs: 60 * 60 * 1000,
            max: 20,
            message: { success: false, message: 'Too many accounts created from this address.' },
            standardHeaders: true,
            legacyHeaders: false,
            keyGenerator: clientIp,
        }));

        // AI endpoints cost money per call.
        app.use('/api/v1/ai', rateLimit({
            windowMs: 60 * 1000,
            max: 20,
            message: { success: false, message: 'You are sending requests too quickly. Please slow down.' },
            standardHeaders: true,
            legacyHeaders: false,
            keyGenerator: clientIp,
        }));

        app.use('/api/', rateLimit({
            windowMs: 15 * 60 * 1000,
            // Generous on purpose: a classroom or demo behind one public IP shares this bucket.
            max: 3000,
            message: { success: false, message: 'Too many requests, please try again later.' },
            standardHeaders: true,
            legacyHeaders: false,
            keyGenerator: clientIp,
        }));
    }

    // Root health / landing page – provides a simple message or redirects to the front‑end
app.get('/', (req, res) => {
  // If CLIENT_URL is set (front‑end URL), redirect there; otherwise return a friendly JSON message.
  if (env.CLIENT_URL) {
    return res.redirect(env.CLIENT_URL);
  }
  res.json({ success: true, message: 'SmartEvents backend is running.' });
});

// Existing middleware and routes follow…
    app.get('/api/v1/health', (req, res) => {
        const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
        const mem = process.memoryUsage();
        res.json({
            success: true,
            data: {
                status: mongoose.connection.readyState === 1 ? 'healthy' : 'degraded',
                // Which proxy header identified the caller (diagnostic; shows only the caller's own source).
                ipSource: clientIpInfo(req).source,
                uptimeSeconds: Math.round(process.uptime()),
                database: states[mongoose.connection.readyState] || 'unknown',
                memory: {
                    heapUsedMb: +(mem.heapUsed / 1024 / 1024).toFixed(1),
                    heapTotalMb: +(mem.heapTotal / 1024 / 1024).toFixed(1),
                    rssMb: +(mem.rss / 1024 / 1024).toFixed(1),
                },
                nodeVersion: process.version,
                environment: env.NODE_ENV,
                timestamp: new Date().toISOString(),
            },
        });
    });

    // --- Interactive API documentation --------------------------------------
    // Skipped under test to keep the suite fast.
    if (!env.isTest) {
        const swaggerUi = require('swagger-ui-express');
        const swaggerSpec = require('./config/swagger');
        app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
            customSiteTitle: 'SmartEvents API',
            swaggerOptions: { persistAuthorization: true, docExpansion: 'none' },
        }));
        app.get('/api-docs.json', (req, res) => res.json(swaggerSpec));
    }

    // --- Routes ------------------------------------------------------------
    app.use('/api/v1/auth', require('./routes/authRoutes'));
    app.use('/api/v1/events', require('./routes/eventRoutes'));
    app.use('/api/v1/chatbot', require('./routes/chatbotRoutes'));
    app.use('/api/v1/vendor', require('./routes/vendorRoutes'));
    app.use('/api/v1/locale', require('./routes/localeRoutes'));
    app.use('/api/v1/services', require('./routes/serviceRoutes'));
    app.use('/api/v1/requests', require('./routes/requestRoutes'));
    app.use('/api/v1/live-requests', require('./routes/liveRequestRoutes'));
    app.use('/api/v1/admin', require('./routes/adminRoutes'));
    app.use('/api/v1/ai', require('./routes/aiRoutes'));
    app.use('/api/v1/bookings', require('./routes/bookingRoutes'));
    app.use('/api/v1/super-admin', require('./routes/superAdmin'));
    app.use('/api/v1/notifications', require('./routes/notificationRoutes'));
    app.use('/api/v1/reviews', require('./routes/reviewRoutes'));
    app.use('/api/v1/plans', require('./routes/planRoutes'));
    app.use('/api/v1/organizers', require('./routes/organizerRoutes'));
    app.use('/api/v1/designs', require('./routes/designRoutes'));
    app.use('/api/v1/tickets', require('./routes/ticketRoutes'));

    // Unmatched API routes return a clear 404 rather than falling through.
    app.use('/api', (req, res) => {
        res.status(404).json({
            success: false,
            message: `Route not found: ${req.method} ${req.originalUrl}`,
        });
    });

    app.use(errorHandler);

    return app;
}

module.exports = createApp;
