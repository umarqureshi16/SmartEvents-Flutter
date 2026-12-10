const { z } = require('zod');
const { passwordProblems, MAX_LENGTH } = require('./passwordPolicy');

// Adds one issue per broken password rule (see utils/passwordPolicy.js).
function checkPassword(ctx, value, path, context) {
    if (value === undefined) return;
    for (const message of passwordProblems(value, context)) {
        ctx.addIssue({ code: 'custom', path: [path], message });
    }
}

const signupSchema = z.object({
    name: z.string().min(2, "Name must be at least 2 characters").max(50),
    email: z.string().email("Invalid email address"),
    password: z.string().max(MAX_LENGTH),
    // Only customer/provider can sign up; admin/superadmin are refused in
    // authService.signup (admins are created by the Super Admin).
    role: z.enum(['customer', 'provider', 'admin', 'superadmin']).default('customer'),
    adminCode: z.string().max(200).optional(),
    // Vendor category chosen at signup (FR-01); only used when role === 'provider'.
    category: z.enum(['venue', 'catering', 'decoration', 'photography', 'music', 'makeup']).optional()
}).superRefine((d, ctx) => checkPassword(ctx, d.password, 'password', { name: d.name, email: d.email }));

// The Super Admin signs in with one access code, no email or password.
const superAdminSignInSchema = z.object({
    code: z.string().trim().min(1, 'Enter the Super Admin access code.').max(100),
});

// Accounts the Super Admin creates from the console (same rules as sign-up).
const createAccountSchema = z.object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(50),
    email: z.string().email("Invalid email address"),
    password: z.string().max(MAX_LENGTH),
    role: z.enum(['customer', 'provider', 'admin'], { message: 'Role must be customer, provider or admin.' }),
    category: z.enum(['venue', 'catering', 'decoration', 'photography', 'music', 'makeup']).optional()
}).superRefine((d, ctx) => checkPassword(ctx, d.password, 'password', { name: d.name, email: d.email }));

// Live requests (organizer asks nearby vendors for a price).
const CATEGORIES = ['venue', 'catering', 'decoration', 'photography', 'music', 'makeup'];
const placeSchema = z.object({
    lat: z.coerce.number().min(-90, 'Choose a valid location').max(90, 'Choose a valid location'),
    lng: z.coerce.number().min(-180, 'Choose a valid location').max(180, 'Choose a valid location'),
    label: z.string().trim().min(2, 'Name the area, e.g. DHA Lahore').max(120),
});
// A vendor's service package (prices in USD base, like every other price).
const serviceFields = {
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(100, 'Title can be at most 100 characters'),
    category: z.enum(CATEGORIES, { message: 'Choose a valid vendor category' }).optional(),
    price: z.coerce.number().positive('Price must be more than 0').max(100000000, 'That price is too high'),
    description: z.string().trim().max(1000, 'Description can be at most 1000 characters').optional(),
    eventType: z.string().trim().min(2, 'Choose the event type').max(60),
    images: z.array(z.string().trim().url('Each image must be a web address')).max(10, 'At most 10 images').optional(),
    isAvailable: z.boolean().optional(),
};
const serviceCreateSchema = z.object(serviceFields);
const serviceUpdateSchema = z.object(serviceFields).partial();

const liveRequestSchema = z.object({
    category: z.enum(CATEGORIES, { message: 'Choose what you need' }),
    eventType: z.string().trim().min(2, 'Event type must be at least 2 characters').max(60),
    date: z.coerce.date({ message: 'Choose the event date' }),
    guests: z.coerce.number().int().min(1, 'Guests must be at least 1').max(100000).optional(),
    notes: z.string().trim().max(500, 'Notes can be at most 500 characters').optional(),
    budget: z.coerce.number().positive('Your price must be more than 0').max(100000000, 'That price is too high'),
    radiusKm: z.coerce.number().int().min(1, 'Distance must be 1 to 100 km').max(100, 'Distance must be 1 to 100 km'),
    location: placeSchema,
});
const designKitSchema = z.object({
    eventType: z.string().trim().min(2, 'Choose the event').max(40),
    theme: z.string().trim().max(60, 'Theme can be at most 60 characters').optional(),
    idea: z.string().trim().max(200, 'Your idea can be at most 200 characters').optional(),
});
const liveOfferSchema = z.object({
    price: z.coerce.number().positive('Your price must be more than 0').max(100000000, 'That price is too high'),
    message: z.string().trim().max(300, 'Message can be at most 300 characters').optional(),
});
const vendorLocationSchema = placeSchema.extend({
    serviceRadiusKm: z.coerce.number().int().min(1, 'Distance must be 1 to 100 km').max(100, 'Distance must be 1 to 100 km'),
});

const loginSchema = z.object({
    email: z.string().email("Invalid email address"),
    password: z.string().min(1, "Password is required"),
    // The role the person is signing in as; it must be the account's own role
    // (checked in authService.login). The Super Admin normally signs in with the
    // access code; a password works only before that code is set up.
    role: z.enum(['customer', 'provider', 'admin', 'superadmin'], { message: 'Choose the role you are signing in as.' }),
    // Required only for admin and superadmin accounts (checked in authService.login).
    adminCode: z.string().max(200).optional()
});

const eventSchema = z.object({
    title: z.string().min(3, "Title must be at least 3 characters").max(100),
    category: z.enum(['Wedding', 'Corporate', 'Concert', 'Birthday', 'Conference', 'Exhibition']).default('Wedding'),
    price: z.preprocess((val) => Number(val), z.number().min(0, "Price cannot be negative")),
    location: z.string().min(2, "Location is required"),
    description: z.string().min(10, "Description must be at least 10 characters"),
    // The Event model requires a date. Leaving it optional here let requests
    // through to Mongoose, which then threw a ValidationError the caller saw
    // as an opaque 500 instead of a field-level 400.
    date: z.coerce.date({ message: 'A valid event date is required' }),
    // Optional last day for multi-day events (empty = one day).
    endDate: z.preprocess((v) => (v === '' ? null : v), z.coerce.date({ message: 'The last day is not a valid date' }).nullable().optional()),
    capacity: z.preprocess((val) => Number(val), z.number().min(1).default(100)),
    status: z.enum(['upcoming', 'ongoing', 'completed', 'cancelled']).default('upcoming').optional()
}).refine((d) => !d.endDate || d.endDate >= d.date, { message: 'The last day cannot be before the first day', path: ['endDate'] })
  .refine((d) => !d.endDate || (d.endDate - d.date) / 86400000 < 30, { message: 'An event can run for at most 30 days', path: ['endDate'] });

// A booking may target an event listing OR a vendor directly. The service has
// always supported both, but this schema used to require eventId, making the
// vendor-direct path unreachable through the API.
const bookingCreateSchema = z.object({
    eventId: z.string().length(24, "Invalid Event ID").optional(),
    vendorId: z.string().length(24, "Invalid Vendor ID").optional(),
    serviceId: z.string().length(24, "Invalid Service ID").optional(),
    // The organizer's event this booking belongs to (optional).
    planId: z.string().length(24, "Invalid event ID").optional(),
    offerPrice: z.preprocess((val) => Number(val), z.number().positive("Offer price must be greater than zero")),
    message: z.string().max(500).optional(),
    note: z.string().max(500).optional(),
    eventDetails: z.object({
        eventType: z.string().min(2),
        date: z.string().or(z.date()),
        location: z.string().min(2),
        budget: z.preprocess((v) => (v === undefined || v === '' ? undefined : Number(v)), z.number().min(0).optional()),
        message: z.string().max(500).optional()
    }).optional()
}).refine(d => d.eventId || d.vendorId, {
    message: "Either eventId or vendorId is required",
    path: ["eventId"]
});

const negotiateSchema = z.object({
    price: z.preprocess((val) => Number(val), z.number().positive("Price must be greater than zero")),
    message: z.string().max(500, "Note cannot exceed 500 characters").optional()
});

const disputeSchema = z.object({
    reason: z.string().min(10, "Please describe the issue in at least 10 characters").max(1000)
});

const requestCreateSchema = z.object({
    vendorId: z.string().min(24, "Invalid Vendor ID").max(24),
    serviceId: z.string().min(24, "Invalid Service ID").max(24).optional(),
    eventType: z.string().min(2, "Event type is required"),
    date: z.string().min(1, "Date is required"),
    location: z.string().min(2, "Location is required"),
    budget: z.preprocess((val) => val ? Number(val) : undefined, z.number().min(0).optional()),
    message: z.string().optional(),
    offerPrice: z.preprocess((val) => val ? Number(val) : undefined, z.number().min(0).optional()),
    price: z.preprocess((val) => val ? Number(val) : undefined, z.number().min(0).optional())
});

const vendorProfileSchema = z.object({
    businessName: z.string().min(2, "Business name is too short"),
    category: z.enum(['venue', 'catering', 'decoration', 'photography', 'music', 'makeup']),
    location: z.string().min(2, "Location is required"),
    description: z.string().optional(),
    tagline: z.string().max(140).optional(),
    coverImage: z.string().url().or(z.literal('')).optional(),
    packages: z.array(z.object({
        title: z.string().min(2),
        price: z.number().min(0),
        description: z.string().optional(),
        includes: z.array(z.string()).optional()
    })).optional(),
    portfolioImages: z.array(z.string()).optional()
});

const reviewCreateSchema = z.object({
    eventId: z.string().min(24, "Invalid Event ID").max(24),
    rating: z.preprocess((val) => Number(val), z.number().min(1, "Rating must be at least 1").max(5, "Rating cannot exceed 5")),
    comment: z.string().min(3, "Comment is too short")
});

const validate = (schema) => (req, res, next) => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
        // Zod v4 exposes `issues`; v3 exposed `errors`. Support both so this
        // keeps working across a dependency bump.
        const issues = result.error.issues ?? result.error.errors ?? [];
        return res.status(400).json({
            success: false,
            message: "Validation Error",
            errors: issues.map(e => ({
                path: Array.isArray(e.path) ? e.path.join('.') : String(e.path ?? ''),
                message: e.message
            }))
        });
    }

    // Replace the body with the parsed output so controllers receive coerced
    // types and schema defaults rather than raw strings.
    req.body = result.data;
    next();
};

const updateProfileSchema = z.object({
    name: z.string().min(2, "Name must be at least 2 characters").max(50).optional(),
    email: z.string().email("Invalid email address").optional()
}).refine(d => d.name || d.email, { message: "Provide a name or an email to update" });

const changePasswordSchema = z.object({
    // Left out by accounts made with Google, which have no password yet.
    currentPassword: z.string().max(MAX_LENGTH).optional(),
    newPassword: z.string().max(MAX_LENGTH)
}).superRefine((d, ctx) => {
    checkPassword(ctx, d.newPassword, 'newPassword');
    if (d.newPassword && d.newPassword === d.currentPassword) {
        ctx.addIssue({ code: 'custom', path: ['newPassword'], message: 'New password must be different from the current one' });
    }
});

const contactSchema = z.object({
    name: z.string().min(2, "Name is required").max(80),
    email: z.string().email("A valid email is required"),
    subject: z.string().min(3, "Subject is required").max(150),
    message: z.string().min(10, "Please write at least 10 characters").max(2000)
});

const forgotPasswordSchema = z.object({
    email: z.string().email("Invalid email address")
});

// Accepts either field name so an older client build keeps working, then
// normalises to `password` for the controller.
const resetPasswordSchema = z.object({
    token: z.string().min(1, "Token is required"),
    password: z.string().max(MAX_LENGTH).optional(),
    newPassword: z.string().max(MAX_LENGTH).optional()
}).superRefine((d, ctx) => {
    const value = d.password || d.newPassword;
    if (!value) {
        ctx.addIssue({ code: 'custom', path: ['password'], message: 'A new password is required' });
        return;
    }
    checkPassword(ctx, value, 'password');
});

const verifyEmailSchema = z.object({
    token: z.string().min(1, "Verification token is required")
});

const resendVerificationSchema = z.object({
    email: z.string().email("A valid email address is required")
});

const googleAuthSchema = z.object({
    credential: z.string().min(1, "Google credential is required").max(4096).optional(),
    accessToken: z.string().min(1).max(4096).optional(),
    role: z.enum(['customer', 'provider', 'admin'], { message: 'Choose the role you are signing in as.' }),
    adminCode: z.string().max(200).optional(),
    category: z.enum(['venue', 'catering', 'decoration', 'photography', 'music', 'makeup']).optional()
}).refine((d) => d.credential || d.accessToken, { message: 'Google sign-in did not finish. Try again.', path: ['credential'] });

module.exports = {
    signupSchema,
    liveRequestSchema,
    serviceCreateSchema,
    serviceUpdateSchema,
    designKitSchema,
    liveOfferSchema,
    vendorLocationSchema,
    superAdminSignInSchema,
    createAccountSchema,
    loginSchema,
    verifyEmailSchema,
    resendVerificationSchema,
    googleAuthSchema,
    eventSchema,
    bookingCreateSchema,
    negotiateSchema,
    disputeSchema,
    requestCreateSchema,
    vendorProfileSchema,
    reviewCreateSchema,
    forgotPasswordSchema,
    resetPasswordSchema,
    updateProfileSchema,
    changePasswordSchema,
    contactSchema,
    validate
};
