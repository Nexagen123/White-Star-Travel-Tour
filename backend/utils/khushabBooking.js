/**
 * Booking handoff and status reconciliation between our bookings
 * (Booking = group tickets, UmrahPackageBooking = Umrah) and Khushab Travels.
 *
 * The Partner API has no cancel endpoint and no PNR field: cancellations are
 * local only, and supplier holds lapse on the supplier's side.
 */
import Booking from "../models/Booking.js";
import UmrahPackageBooking from "../models/UmrahPackageBooking.js";
import TravelNetworkMargin from "../models/TravelNetworkMargin.js";
import {
  KHUSHAB_SOURCE,
  applyUmrahMargin,
  checkAvailability,
  expireInventoryCache,
  formatKhushabPassengers,
  getBooking,
  getBookingRequest,
  getInventoryItem,
  getKhushabPackageTotals,
  normalizeKhushabPackage,
  parseSupplierDate,
  submitBooking,
} from "./Khushab-Travels.js";

export const KHUSHAB_CANCEL_NOTE =
  "Cancelled on our side only. The supplier API has no cancel option - please verify/cancel it on the Khushab Travels portal.";

const REPLAY_WINDOW = 24 * 60 * 60 * 1000;
const RECHECK_DELAY = 10 * 60 * 1000;
const RETRY_DELAY = 5 * 60 * 1000;
const DEAD_STATUSES = ["canceled", "refunded", "rejected"];
const CONFIRMED_STATUSES = ["confirmed", "partially_confirmed"];

const refuse = (status, message) => {
  const error = new Error(message);
  error.name = "KhushabApiError";
  error.status = status;
  error.publicMessage = message;
  return error;
};

/* ===============================
   Pre-booking checks (nothing is reserved here)
=============================== */

const quote = async (kind, id, passengers, roomType) => {
  const result = await checkAvailability(kind, id, {
    roomType,
    titles: passengers.map((passenger) => passenger.title),
  });
  if (!result?.available) {
    throw refuse(409, "Requested seats are no longer available.");
  }
  return result;
};

const buildHandoff = (inventoryId, passengers, result, roomType) => ({
  inventoryId,
  payload: {
    currency: result.currency,
    expected_total: String(result.total),
    ...(roomType && { room_type: roomType }),
    passengers,
  },
  quotedTotal: Number(result.total),
});

/** Validates a group booking against live supplier data. */
export const prepareGroupBooking = async ({
  groupId,
  passengers,
  expectedUnitPrice,
}) => {
  const mapped = formatKhushabPassengers(passengers);
  const group = await getInventoryItem("groups", groupId);
  const unitPrice = Number(group.unit_price) || 0;

  if (expectedUnitPrice > 0 && Math.abs(expectedUnitPrice - unitPrice) > 0.01) {
    expireInventoryCache("groups");
    throw refuse(409, "The fare has changed. Please refresh and book again.");
  }

  const result = await quote("groups", groupId, mapped);
  return { ...buildHandoff(group.id, mapped, result), unitPrice };
};

/**
 * Validates an Umrah booking against live supplier data and prices it on the
 * server (supplier rate + our margin) instead of trusting the browser.
 */
export const prepareUmrahBooking = async ({
  packageId,
  roomType,
  passengers,
  displayedTotal,
  airlines,
}) => {
  const room = roomType === "shared" ? "sharing" : roomType;
  const mapped = formatKhushabPassengers(passengers);
  const remote = await getInventoryItem("umrah", packageId);
  const netTotals = getKhushabPackageTotals(remote);
  const marginRecord = await TravelNetworkMargin.findOne({
    type: "umrah",
    source: KHUSHAB_SOURCE,
  });
  const sellTotals = applyUmrahMargin(
    netTotals,
    Number(marginRecord?.marginAmount) || 0,
  );

  const roomKey = room === "sharing" ? "shared" : room;
  const rateKeyFor = (type) =>
    type === "Child" ? "childWithoutBed" : type === "Infant" ? "infant" : roomKey;

  const totals = { Adult: 0, Child: 0, Infant: 0 };
  for (const passenger of passengers) {
    const price = sellTotals[rateKeyFor(passenger.type)];
    if (!(price > 0)) {
      throw refuse(
        422,
        `No ${passenger.type === "Adult" ? `${room} room` : passenger.type.toLowerCase()} rate is available for this package.`,
      );
    }
    totals[passenger.type] += price;
  }
  const total = totals.Adult + totals.Child + totals.Infant;

  if (displayedTotal > 0 && Math.abs(displayedTotal - total) > 1) {
    expireInventoryCache("umrah");
    throw refuse(409, "The package price has changed. Please refresh and book again.");
  }

  const result = await quote("umrah", packageId, mapped, room);

  return {
    ...buildHandoff(remote.id, mapped, result, room),
    pricing: {
      pricePerPerson: sellTotals[roomKey] || 0,
      adultTotal: totals.Adult,
      childTotal: totals.Child,
      infantTotal: totals.Infant,
      totalPrice: total,
      currency: result.currency || "PKR",
    },
    packageData: {
      ...normalizeKhushabPackage(remote, airlines),
      packageTotals: sellTotals,
      originalPackageTotals: netTotals,
    },
  };
};

/* ===============================
   Handoff
=============================== */

const isGroupBooking = (booking) => booking.constructor.modelName === "Booking";

const isActive = (booking) =>
  isGroupBooking(booking)
    ? booking.status === "on hold"
    : ["On Hold", "Pending"].includes(booking.overallStatus);

const cancelLocally = (booking, message) => {
  if (isGroupBooking(booking)) {
    booking.status = "cancelled";
    booking.cancelledAt = new Date();
  } else {
    booking.overallStatus = "Cancelled";
  }
  booking.expiresAt = null;
  booking.externalBookingMessage = message;
};

const applyRemoteBooking = (booking, remote) => {
  booking.supplierBookingId = String(remote.id);
  booking.supplierBookingStatus = remote.status;
  booking.supplierBookingData = {
    ...(booking.supplierBookingData || {}),
    booking: remote,
  };
  booking.supplierBookingCreatedAt ||=
    parseSupplierDate(remote.created_at) || new Date();
  booking.supplierPricing = {
    total: Number(remote.total),
    totalPrice: Number(remote.total),
    currency: remote.currency,
  };
  const quoted = Number(booking.supplierBookingData.request?.payload?.expected_total);
  booking.supplierPriceMismatch =
    quoted > 0 && Math.abs(quoted - Number(remote.total)) > 0.01;
  booking.supplierError = null;
  booking.markModified("supplierBookingData");

  if (!isActive(booking)) return;
  if (DEAD_STATUSES.includes(remote.status)) {
    cancelLocally(booking, `Supplier booking is ${remote.status}.`);
  } else if (CONFIRMED_STATUSES.includes(remote.status)) {
    booking.expiresAt = null; // awaiting our own confirmation, never auto-cancel
  } else {
    const expiry = parseSupplierDate(remote.expires_at);
    if (expiry && expiry > new Date()) booking.expiresAt = expiry;
  }
};

const applyOutcome = (booking, outcome) => {
  booking.supplierBookingData = {
    ...(booking.supplierBookingData || {}),
    bookingRequestId:
      outcome.requestId ||
      booking.supplierBookingData?.bookingRequestId ||
      null,
  };
  if (outcome.state === "accepted") {
    applyRemoteBooking(booking, outcome.booking);
    return;
  }
  booking.supplierBookingStatus = "supplier_pending";
  booking.supplierError = outcome.error
    ? { status: outcome.error.status, code: outcome.error.code, message: outcome.error.message }
    : null;
  booking.markModified("supplierBookingData");
};

/**
 * Sends an already saved local booking to the supplier.
 * Returns "accepted" or "uncertain"; throws if it was definitely not created
 * (the caller should then delete the local record).
 */
export const handoffBooking = async (booking, kind, handoff) => {
  // Persisted before the call so a crash can still be reconciled with this key.
  const request = {
    kind,
    inventoryId: handoff.inventoryId,
    idempotencyKey: `whitestar-${kind}-${booking._id}`,
    payload: handoff.payload,
    sentAt: new Date().toISOString(),
  };
  booking.supplierName ||= "Khushab Travels";
  booking.supplierBookingStatus = "supplier_pending";
  booking.supplierBookingData = { request };
  await booking.save();

  const outcome = await submitBooking(
    kind,
    request.inventoryId,
    request.payload,
    request.idempotencyKey,
  );
  expireInventoryCache(kind);
  applyOutcome(booking, outcome);
  await booking.save();
  return outcome.state;
};

/* ===============================
   Reconciliation
=============================== */

/** Brings one local booking up to date with the supplier and saves it. */
export const reconcileKhushabBooking = async (booking) => {
  const data = booking.supplierBookingData || {};

  if (booking.supplierBookingId) {
    applyRemoteBooking(booking, await getBooking(booking.supplierBookingId));
  } else if (data.bookingRequestId) {
    const result = await getBookingRequest(data.bookingRequestId);
    if (result.state === "accepted" && result.booking) {
      applyRemoteBooking(booking, result.booking);
    } else if (result.state === "rejected") {
      booking.supplierBookingStatus = "rejected";
      if (isActive(booking)) {
        cancelLocally(booking, `Supplier rejected the booking (${result.error_code || "no reason given"}).`);
      }
    }
  } else if (
    data.request &&
    isActive(booking) &&
    Date.now() - new Date(data.request.sentAt).getTime() < REPLAY_WINDOW
  ) {
    // The documented recovery for a lost response: same key, same payload.
    const { kind, inventoryId, payload, idempotencyKey } = data.request;
    try {
      applyOutcome(
        booking,
        await submitBooking(kind, inventoryId, payload, idempotencyKey),
      );
    } catch (error) {
      if (![404, 422].includes(error.status) && error.code !== "rejected") {
        throw error;
      }
      booking.supplierBookingStatus = "rejected";
      cancelLocally(booking, `Supplier did not accept the booking: ${error.message}`);
    }
  }

  await booking.save();
  return booking;
};

/** Guard for admin status changes. Returns an error message or null. */
export const getKhushabStatusBlocker = (booking, nextStatus) => {
  const next = String(nextStatus || "").toLowerCase();
  if (next === "cancelled") return null;
  if (DEAD_STATUSES.includes(booking.supplierBookingStatus)) {
    return `Khushab Travels booking is ${booking.supplierBookingStatus}; it cannot be reopened or confirmed.`;
  }
  if (next === "confirmed" && !booking.supplierBookingId) {
    return "Khushab Travels has not accepted this booking yet. Sync it before confirming.";
  }
  return null;
};

/**
 * Called by the expiry job. Never cancels blindly: the local booking is only
 * cancelled once the supplier reports it dead.
 */
export const handleExpiredKhushabBooking = async (booking) => {
  try {
    await reconcileKhushabBooking(booking);
    if (isActive(booking) && booking.expiresAt && booking.expiresAt <= new Date()) {
      booking.expiresAt = new Date(Date.now() + RECHECK_DELAY);
      await booking.save();
    }
  } catch (error) {
    console.error("Khushab expiry check failed", {
      bookingId: String(booking._id),
      message: error.message,
    });
    booking.expiresAt = new Date(Date.now() + RETRY_DELAY);
    await booking.save();
  }
};

/** Periodic status pull for open bookings, oldest check first (rate limited). */
export const syncOpenKhushabBookings = async () => {
  const open = [
    ...(await Booking.find({ source: KHUSHAB_SOURCE, status: "on hold" })
      .sort({ updatedAt: 1 })
      .limit(10)),
    ...(await UmrahPackageBooking.find({
      packageSource: KHUSHAB_SOURCE,
      overallStatus: { $in: ["On Hold", "Pending"] },
    })
      .sort({ updatedAt: 1 })
      .limit(10)),
  ];

  for (const booking of open) {
    try {
      await reconcileKhushabBooking(booking);
    } catch (error) {
      console.error("Khushab booking sync failed", {
        bookingId: String(booking._id),
        message: error.message,
      });
    } finally {
      // Rotate to the back of the queue even when nothing changed.
      await booking.constructor
        .updateOne({ _id: booking._id }, { $set: { updatedAt: new Date() } })
        .catch(() => {});
    }
  }
};
