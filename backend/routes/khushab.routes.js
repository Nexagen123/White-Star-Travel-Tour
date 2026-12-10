import express from "express";
import {
  khushabAccount,
  khushabAvailability,
  khushabBooking,
  khushabBookingRequest,
  khushabBookings,
  khushabBookingStatus,
  khushabInventoryDetail,
  khushabInventoryList,
  syncKhushabBooking,
} from "../controllers/khushab.controller.js";
import { adminOnly, protect } from "../middleware/auth.middleware.js";

const router = express.Router();

router.use(protect);

router.get("/account", adminOnly, khushabAccount);

router.get("/groups", adminOnly, khushabInventoryList("groups"));
router.get("/groups/:id", adminOnly, khushabInventoryDetail("groups"));
router.post("/groups/:id/availability", khushabAvailability("groups"));

router.get("/umrah/packages", adminOnly, khushabInventoryList("umrah"));
router.get("/umrah/packages/:id", adminOnly, khushabInventoryDetail("umrah"));
router.post("/umrah/packages/:id/availability", khushabAvailability("umrah"));

// Bookings are created through /api/bookings and /api/umrah-bookings so that
// a local record, pricing and idempotency always go together.
router.get("/bookings", adminOnly, khushabBookings);
router.get("/bookings/:id", adminOnly, khushabBooking);
router.get("/bookings/:id/status", adminOnly, khushabBookingStatus);
router.get("/booking-requests/:id", adminOnly, khushabBookingRequest);

router.post("/local-bookings/:id/sync", syncKhushabBooking("groups"));
router.post("/local-umrah-bookings/:id/sync", syncKhushabBooking("umrah"));

export default router;
