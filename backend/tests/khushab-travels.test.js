import assert from "node:assert/strict";
import test from "node:test";
import axios from "axios";

process.env.Khushab_Travels_Email = "agent@example.com";
process.env.Khushab_Travels_Password = "test-password";

// Fake supplier: every request goes through this handler.
const calls = [];
let handler = () => ({});
axios.create = () => {
  const send = async (config) => {
    calls.push(config);
    return { data: await handler(config) };
  };
  return {
    request: send,
    post: (url, data) => send({ method: "post", url, data }),
  };
};

const {
  applyUmrahMargin,
  formatKhushabPassengers,
  getKhushabPackageTotals,
  normalizeKhushabGroup,
  normalizeKhushabPackage,
  parseSupplierDate,
  submitBooking,
  toPublicKhushabError,
} = await import("../utils/Khushab-Travels.js");

const ID = "2ae761d0-c37b-4d1a-bf09-edf488819312";

const flights = [
  { flight_no: "472", flight_date: "2027-02-15", origin: "LHE", destination: "JED", dept_time: "23:00:00", arv_time: "03:15:00" },
  { flight_no: "471", flight_date: "2027-03-01", origin: "JED", destination: "LHE", dept_time: "04:30:00", arv_time: "11:35:00" },
];

const passenger = {
  type: "Adult",
  title: "Mrs",
  givenName: "Sara",
  surName: "Khan",
  passport: "ab1234567",
  dateOfBirth: "1990-01-15",
  passportIssue: "2024-01-01",
  passportExpiry: new Date("2034-01-01"),
};

const httpError = (status, code) =>
  Object.assign(new Error(code), {
    response: { status, headers: {}, data: { error: { code, message: code, fields: [] } } },
  });

const tokenResponse = { data: { access_token: "token", refresh_token: "refresh", expires_in: 3600 } };
const accepted = { data: { state: "accepted", booking_request_id: ID, booking: { id: ID, status: "held" } } };

const supplier = (bookingResponses) => {
  calls.length = 0;
  handler = ({ url }) => {
    if (url.startsWith("/auth/")) return tokenResponse;
    const next = bookingResponses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
};

const bookingCalls = () => calls.filter((call) => call.url.endsWith("/bookings"));

test("maps passengers to the Partner API schema", () => {
  assert.deepEqual(formatKhushabPassengers([passenger]), [
    { title: "MRS", given_name: "Sara", surname: "Khan", passport_no: "AB1234567", dob: "1990-01-15", doi: "2024-01-01", doe: "2034-01-01", gender: "Female" },
  ]);
  const [child] = formatKhushabPassengers([{ ...passenger, type: "Child", title: "CHLD", gender: "Male" }]);
  assert.equal(child.title, "CHD");
  assert.equal(child.gender, "Male");
});

test("names the passenger fields that are missing", () => {
  assert.throws(
    () => formatKhushabPassengers([{ ...passenger, type: "Infant", title: "INF", passportIssue: "" }]),
    (error) => error.status === 422 && /Passenger 1: passport issue date, gender required/.test(error.publicMessage),
  );
});

test("normalizes group inventory", () => {
  const group = normalizeKhushabGroup(
    { id: ID, sector: "LHE-JED-LHE", departure_date: "2027-02-15", return_date: "2027-03-01", airline: "PA", baggage: null, meal: "YES", available_seats: 4, currency: "PKR", flights, unit_price: "179500" },
    [{ _id: "a1", airlineName: "AirBlue", shortCode: "PA", logo: "logo.png" }],
  );
  assert.equal(group.source, "khushab");
  assert.equal(group.type, "UMRAH GROUP");
  assert.deepEqual([group.price, group.childPrice, group.infantPrice], [179500, 179500, 179500]);
  assert.equal(group.details[0].flight_no, "PA 472");
  assert.equal(group.details[0].arv_date, "2027-02-16");
  assert.equal(group.airline.logo_url, "logo.png");
});

test("normalizes Umrah packages and applies margin only to offered rates", () => {
  const raw = {
    id: ID, sector: "LHE-JED-LHE", departure_date: "2027-02-15", return_date: "2027-03-01", airline: "SV", baggage: "23 KG", meal: "No", available_seats: 8, flights,
    hotels: { makkah_hotel: "M", makkah_distance: "500m", makkah_nights: 7, madinah_hotel: "D", madinah_distance: "400m", madinah_nights: 7 },
    rates: [{ type: "quad", amount: "285499" }, { type: "infant", amount: "78000" }],
  };
  const pkg = normalizeKhushabPackage(raw);
  assert.equal(pkg.days, 14);
  assert.equal(pkg.availableRooms, 8);
  assert.deepEqual(pkg.hotels.map((hotel) => hotel.location.city), ["Makkah", "Madinah"]);
  const totals = applyUmrahMargin(getKhushabPackageTotals(raw), 5000);
  assert.equal(totals.quad, 290499);
  assert.equal(totals.infant, 83000);
  assert.equal(totals.shared, 0);
});

test("reads supplier timestamps as Pakistan time", () => {
  assert.equal(parseSupplierDate("2026-11-26 11:38:23").toISOString(), "2026-11-26T06:38:23.000Z");
});

test("accepted booking sends the idempotency key", async () => {
  supplier([accepted]);
  const result = await submitBooking("umrah", ID, {}, "whitestar-umrah-1234567890");
  assert.equal(result.state, "accepted");
  assert.equal(bookingCalls()[0].headers["Idempotency-Key"], "whitestar-umrah-1234567890");
});

test("a server error is retried once with the same key", async () => {
  supplier([httpError(503, "unavailable"), accepted]);
  const result = await submitBooking("groups", ID, {}, "whitestar-groups-1234567890");
  assert.equal(result.state, "accepted");
  assert.deepEqual(
    bookingCalls().map((call) => call.headers["Idempotency-Key"]),
    ["whitestar-groups-1234567890", "whitestar-groups-1234567890"],
  );
});

test("an unresolved outcome stays uncertain, even if the retry conflicts", async () => {
  supplier([httpError(503, "unavailable"), httpError(409, "in_progress")]);
  const result = await submitBooking("groups", ID, {}, "whitestar-groups-1234567890");
  assert.equal(result.state, "uncertain");
});

test("a definite rejection throws without retrying, and hides the supplier", async () => {
  supplier([httpError(409, "price_changed")]);
  await assert.rejects(
    submitBooking("groups", ID, {}, "whitestar-groups-1234567890"),
    (error) => {
      assert.equal(error.status, 409);
      assert.doesNotMatch(toPublicKhushabError(error, { role: "Agent" }).message, /khushab/i);
      return true;
    },
  );
  assert.equal(bookingCalls().length, 1);
});
