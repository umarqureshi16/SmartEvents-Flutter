const express = require('express');
const svc = require('../services/liveRequestService');
const { verifyToken, authorize } = require('../middleware/authMiddleware');
const { validate, liveRequestSchema, liveOfferSchema, vendorLocationSchema } = require('../utils/validation');

// Live requests: organizers ask nearby vendors for a price (like inDrive).
const router = express.Router();
const send = (fn, status = 200) => async (req, res, next) => {
    try { res.status(status).json({ success: true, data: await fn(req) }); } catch (e) { next(e); }
};

router.use(verifyToken);
router.get('/places', send(() => svc.places()));

// Organizer
router.post('/', authorize('customer'), validate(liveRequestSchema), send((req) => svc.create(req.user.id, req.body), 201));
router.get('/mine', authorize('customer'), send((req) => svc.mine(req.user.id)));
router.post('/:id/cancel', authorize('customer'), send((req) => svc.cancel(req.user.id, req.params.id)));
router.post('/:id/accept/:offerId', authorize('customer'), send((req) => svc.accept(req.user.id, req.params.id, req.params.offerId)));

// Vendor
router.get('/location', authorize('provider'), send((req) => svc.myLocation(req.user.id)));
router.put('/location', authorize('provider'), validate(vendorLocationSchema), send((req) => svc.setLocation(req.user.id, req.body)));
router.get('/nearby', authorize('provider'), send((req) => svc.nearby(req.user.id)));
router.put('/:id/offer', authorize('provider'), validate(liveOfferSchema), send((req) => svc.offer(req.user.id, req.params.id, req.body)));
router.delete('/:id/offer', authorize('provider'), send((req) => svc.withdraw(req.user.id, req.params.id)));

module.exports = router;
