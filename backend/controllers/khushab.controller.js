import Booking from "../models/Booking.js";
import UmrahPackageBooking from "../models/UmrahPackageBooking.js";
import {
  KHUSHAB_SOURCE,
  checkAvailability,
  getAccount,
  getBooking,
  getBookingRequest,
  getBookingStatus,
  getInventoryItem,
  getKhushabHttpStatus,
  listBookings,
  listInventory,
  toPublicKhushabError,
} from "../utils/Khushab-Travels.js";
import { reconcileKhushabBooking } from "../utils/khushabBooking.js";

const ADMIN_ROLES = ["Admin", "Super Admin"];
const ROOM_TYPES = ["sharing", "quad", "triple", "double"];
const TITLES = ["MR", "MRS", "MS", "CHD", "INF"];

const handle = (action) => async (req, res) => {
  try {
    await action(req, res);
  } catch (error) {
    res.status(getKhushabHttpStatus(error)).json({
      success: false,
      ...toPublicKhushabError(error, req.user),
    });
  }
};

// Only forward the query parameters the Partner API documents.
const pick = (query, keys) =>
  Object.fromEntries(
    keys.filter((key) => query[key]).map((key) => [key, query[key]]),
  );

const sendData = (res, data) => res.json({ success: true, data });

/* ===============================
   Raw supplier data (admin only: contains net prices)
=============================== */

export const khushabAccount = handle(async (req, res) =>
  sendData(res, await getAccount()),
);

export const khushabInventoryList = (kind) =>
  handle(async (req, res) => {
    const body = await listInventory(
      kind,
      pick(req.query, ["page", "per_page", "sector", "departure_date"]),
    );
    res.json({ success: true, data: body.data, meta: body.meta });
  });

export const khushabInventoryDetail = (kind) =>
  handle(async (req, res) =>
    sendData(res, await getInventoryItem(kind, req.params.id)),
  );

export const khushabBookings = handle(async (req, res) => {
  const body = await listBookings(
    pick(req.query, ["page", "per_page", "status"]),
  );
  res.json({ success: true, data: body.data, meta: body.meta });
});

export const khushabBooking = handle(async (req, res) =>
  sendData(res, await getBooking(req.params.id)),
);

export const khushabBookingStatus = handle(async (req, res) =>
  sendData(res, await getBookingStatus(req.params.id)),
);

export const khushabBookingRequest = handle(async (req, res) =>
  sendData(res, await getBookingRequest(req.params.id)),
);

/* ===============================
   Availability (any signed-in user)
=============================== */

export const khushabAvailability = (kind) =>
  handle(async (req, res) => {
    const titles = (req.body.passengers || []).map((passenger) =>
      String(passenger?.title || "").toUpperCase(),
    );
    const roomType = req.body.room_type;
    if (
      !titles.length ||
      titles.length > 50 ||
      !titles.every((title) => TITLES.includes(title)) ||
      (kind === "umrah" && !ROOM_TYPES.includes(roomType))
    ) {
      return res.status(400).json({
        success: false,
        message:
          kind === "umrah"
            ? "passengers (with valid titles) and room_type are required."
            : "passengers with valid titles are required.",
      });
    }

    const result = await checkAvailability(kind, req.params.id, {
      roomType,
      titles,
    });
    const available = Boolean(result?.available);
    res.json({
      success: true,
      available,
      requiredSeats: result?.seats_requested,
      // The quote total is our cost, so only admins see it.
      ...(ADMIN_ROLES.includes(req.user.role) && {
        supplierTotal: result?.total,
        currency: result?.currency,
      }),
      message: available ? "Seats are available." : "Seats are not available.",
    });
  });

/* ===============================
   Sync a local booking (:id = our booking _id)
=============================== */

export const syncKhushabBooking = (kind) =>
  handle(async (req, res) => {
    const isGroup = kind === "groups";
    const Model = isGroup ? Booking : UmrahPackageBooking;
    const booking = await Model.findById(req.params.id).catch(() => null);
    const source = isGroup ? booking?.source : booking?.packageSource;
    if (!booking || source !== KHUSHAB_SOURCE) {
      return res
        .status(404)
        .json({ success: false, message: "Booking not found" });
    }

    const owner = isGroup ? booking.userId : booking.user;
    if (
      String(owner) !== String(req.user._id) &&
      !ADMIN_ROLES.includes(req.user.role)
    ) {
      return res.status(403).json({ success: false, message: "Not allowed" });
    }

    await reconcileKhushabBooking(booking);
    sendData(res, {
      bookingId: booking._id,
      status: isGroup ? booking.status : booking.overallStatus,
      supplierStatus: booking.supplierBookingStatus,
      expiresAt: booking.expiresAt,
    });
  });
