/**
 * KhushabTravels Partner API client.
 * Docs: https://khushabtravels.com/partner-api/docs
 *
 * Auth is email/password -> short-lived access token + one-use refresh token.
 * The API allows 60 requests/minute, so inventory (30+ pages) is cached.
 */
import axios from "axios";

export const KHUSHAB_SOURCE = "khushab";
export const KHUSHAB_SUPPLIER_NAME = "Khushab Travels";
export const getKhushabSupplierAccountName = () =>
  (
    process.env.Khushab_Travels_Supplier_Account_Name ||
    "Khushab Travels (Vendor)"
  ).trim();

const DEFAULT_BASE_URL = "https://khushabtravels.com/api/v1/partner";
const DEFAULT_TIMEOUT = 30000;
const DEFAULT_CACHE_TTL = 5 * 60 * 1000;
const MAX_STALE_AGE = 30 * 60 * 1000;
const FAILURE_COOLDOWN = 60 * 1000;
const TOKEN_EXPIRY_MARGIN = 2 * 60 * 1000;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ===============================
   Errors
=============================== */

const khushabError = (status, code, message, extra = {}) => {
  const error = new Error(message);
  error.name = "KhushabApiError";
  error.status = status;
  error.code = code;
  Object.assign(error, extra);
  return error;
};

const fromAxiosError = (error, endpoint) => {
  if (error.name === "KhushabApiError") return error;
  const response = error.response;
  const body = response?.data?.error;
  const status = response?.status || 502;
  const fields = Array.isArray(body?.fields) ? body.fields : [];
  const enhanced = khushabError(
    status,
    body?.code || (response ? `http_${status}` : "no_response"),
    [body?.message || error.message, fields.join(", ")]
      .filter(Boolean)
      .join(" - "),
    {
      endpoint,
      fields,
      noResponse: !response,
      retryAfter: Number(response?.headers?.["retry-after"]) || null,
      requestId:
        response?.headers?.["x-request-id"] ||
        response?.data?.meta?.request_id ||
        null,
    },
  );
  console.error("Khushab Travels API error", {
    endpoint,
    status: enhanced.status,
    code: enhanced.code,
    message: enhanced.message,
    requestId: enhanced.requestId,
  });
  return enhanced;
};

const isAdminUser = (user) =>
  ["Admin", "Super Admin"].includes(user?.role) ||
  user?.userRole === "Super Admin";

const PUBLIC_MESSAGES = {
  404: "This fare is no longer available. Please refresh and try again.",
  409: "The price or seat availability has changed. Please refresh and try again.",
  422: "Unable to complete this booking. Please check the passenger details.",
  429: "We are receiving too many requests. Please try again shortly.",
  default: "Unable to complete this booking right now. Please try again.",
};

export const getKhushabHttpStatus = (error) => {
  if ([400, 404, 409, 422, 429].includes(error?.status)) return error.status;
  if (!error?.status) return 500;
  return 502;
};

// Supplier identity and raw supplier messages are only shown to admins.
export const toPublicKhushabError = (error, user) => {
  if (error?.publicMessage) return { message: error.publicMessage };
  if (isAdminUser(user)) {
    return {
      message: `${KHUSHAB_SUPPLIER_NAME}: ${error?.message}`,
      code: error?.code,
      fields: error?.fields?.length ? error.fields : undefined,
    };
  }
  const message =
    PUBLIC_MESSAGES[getKhushabHttpStatus(error)] || PUBLIC_MESSAGES.default;
  // Field names tell the agent what to fix and reveal nothing about the supplier.
  return {
    message: error?.fields?.length
      ? `${message} (${error.fields.join(", ")})`
      : message,
  };
};

/* ===============================
   HTTP + authentication
=============================== */

const getConfig = () => {
  const email = process.env.Khushab_Travels_Email;
  const password = process.env.Khushab_Travels_Password;
  if (!email || !password) {
    throw khushabError(
      503,
      "not_configured",
      "Khushab Travels API is not configured",
      { preflight: true },
    );
  }
  return {
    email,
    password,
    baseURL: (process.env.Khushab_Travels_URI || DEFAULT_BASE_URL).replace(
      /\/+$/,
      "",
    ),
  };
};

const http = (config) =>
  axios.create({
    baseURL: config.baseURL,
    timeout: Number(process.env.KHUSHAB_API_TIMEOUT) || DEFAULT_TIMEOUT,
    headers: { Accept: "application/json", "Content-Type": "application/json" },
  });

let tokens = null; // { access, refresh, expiresAt, owner }
let tokenPromise = null;

const storeTokens = (data, owner) => {
  if (!data?.access_token) {
    throw khushabError(502, "invalid_token_response", "No access token returned");
  }
  tokens = {
    owner,
    access: data.access_token,
    refresh: data.refresh_token || null,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };
  return tokens.access;
};

const authenticate = async () => {
  const config = getConfig();
  const client = http(config);
  const owner = `${config.baseURL}|${config.email}`;

  // The refresh token is single-use, so drop it before spending it.
  const refresh = tokens?.owner === owner ? tokens.refresh : null;
  if (refresh) {
    tokens = null;
    try {
      const response = await client.post("/auth/refresh", {
        refresh_token: refresh,
      });
      return storeTokens(response.data?.data, owner);
    } catch (error) {
      console.error("Khushab token refresh failed, logging in again", {
        status: error.response?.status,
      });
    }
  }

  try {
    const response = await client.post("/auth/login", {
      email: config.email,
      password: config.password,
    });
    return storeTokens(response.data?.data, owner);
  } catch (error) {
    const enhanced = fromAxiosError(error, "/auth/login");
    enhanced.preflight = true;
    throw enhanced;
  }
};

const getAccessToken = async () => {
  if (tokens && tokens.expiresAt - TOKEN_EXPIRY_MARGIN > Date.now()) {
    return tokens.access;
  }
  // Single flight: concurrent callers must never spend the same refresh token.
  tokenPromise ||= authenticate().finally(() => {
    tokenPromise = null;
  });
  return tokenPromise;
};

const request = async (method, endpoint, options = {}, retried = false) => {
  const token = await getAccessToken();
  try {
    return await http(getConfig()).request({
      method,
      url: endpoint,
      params: options.params,
      data: options.data,
      headers: { ...options.headers, Authorization: `Bearer ${token}` },
    });
  } catch (error) {
    if (error.response?.status === 401 && !retried) {
      if (tokens?.access === token) tokens.expiresAt = 0;
      return request(method, endpoint, options, true);
    }
    throw fromAxiosError(error, endpoint);
  }
};

const getData = async (endpoint, params) =>
  (await request("get", endpoint, { params })).data?.data;

const assertId = (id) => {
  if (!UUID_PATTERN.test(String(id || ""))) {
    throw khushabError(404, "not_found", "Invalid Khushab Travels identifier");
  }
  return String(id);
};

export const isKhushabId = (id) => UUID_PATTERN.test(String(id || ""));

/* ===============================
   Endpoint wrappers
=============================== */

const INVENTORY_PATHS = { groups: "/groups", umrah: "/umrah/packages" };

const inventoryPath = (kind, id) =>
  `${INVENTORY_PATHS[kind]}/${assertId(id)}`;

export const getAccount = () => getData("/account");

export const listInventory = async (kind, params) =>
  (await request("get", INVENTORY_PATHS[kind], { params })).data;

export const getInventoryItem = (kind, id) => getData(inventoryPath(kind, id));

export const checkAvailability = async (kind, id, { roomType, titles }) => {
  const response = await request(
    "post",
    `${inventoryPath(kind, id)}/availability`,
    {
      data: {
        ...(kind === "umrah" && { room_type: roomType }),
        passengers: titles.map((title) => ({ title })),
      },
    },
  );
  return response.data?.data;
};

export const listBookings = async (params) =>
  (await request("get", "/bookings", { params })).data;

export const getBooking = (id) => getData(`/bookings/${assertId(id)}`);

export const getBookingStatus = (id) =>
  getData(`/bookings/${assertId(id)}/status`);

export const getBookingRequest = (id) =>
  getData(`/booking-requests/${assertId(id)}`);

// A failure after which the supplier may still have created the booking.
const isUncertainFailure = (error) =>
  !error.preflight && (error.noResponse || error.status >= 500);

/**
 * Creates a booking. Resolves with
 *   { state: "accepted", requestId, booking }  or
 *   { state: "uncertain", requestId, error }   (do NOT book again with a new key)
 * and throws when the supplier definitely did not create it.
 */
export const submitBooking = async (kind, id, payload, idempotencyKey) => {
  const endpoint = `${inventoryPath(kind, id)}/bookings`;
  let uncertainError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await request("post", endpoint, {
        data: payload,
        headers: { "Idempotency-Key": idempotencyKey },
      });
      const result = response.data?.data || {};
      if (result.state === "rejected") {
        throw khushabError(
          409,
          result.error_code || "rejected",
          `Booking was rejected (${result.error_code || "no reason given"})`,
        );
      }
      const accepted = result.state === "accepted" && result.booking?.id;
      return {
        state: accepted ? "accepted" : "uncertain",
        requestId: result.booking_request_id || null,
        booking: result.booking || null,
        error: null,
      };
    } catch (error) {
      if (uncertainError) {
        // After a lost first attempt, only an explicit rejection is conclusive.
        if (error.status === 422 || error.code === "rejected") throw error;
        break;
      }
      if (!isUncertainFailure(error)) throw error;
      uncertainError = error;
      await sleep(Math.min(error.retryAfter || 2, 10) * 1000);
    }
  }

  return {
    state: "uncertain",
    requestId: null,
    booking: null,
    error: uncertainError,
  };
};

/** Supplier timestamps such as "2026-11-26 11:38:23" are Pakistan time. */
export const parseSupplierDate = (value) => {
  if (!value) return null;
  let text = String(value).trim().replace(" ", "T");
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(text)) text += "+05:00";
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
};

/* ===============================
   Passengers
=============================== */

const toIsoDate = (value) => {
  if (!value) return null;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value.slice(0, 10);
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};

const passengerError = (message) =>
  khushabError(422, "passenger_validation", message, {
    publicMessage: message,
    preflight: true,
  });

const resolveTitleAndGender = (passenger) => {
  const type = String(passenger.type || "Adult").toLowerCase();
  const title = String(passenger.title || "")
    .toUpperCase()
    .replace(/\./g, "");
  const given = ["Male", "Female"].includes(passenger.gender)
    ? passenger.gender
    : null;
  const implied = { MR: "Male", MASTER: "Male", MSTR: "Male" }[title] ||
    ({ MRS: "Female", MS: "Female", MISS: "Female" }[title] ?? null);

  if (type === "child") return { title: "CHD", gender: given || implied };
  if (type === "infant") return { title: "INF", gender: given || implied };
  if (title === "MR") return { title: "MR", gender: "Male" };
  if (title === "MRS") return { title: "MRS", gender: "Female" };
  if (title === "MS" || title === "MISS") {
    return { title: "MS", gender: "Female" };
  }
  return { title: given === "Female" ? "MS" : "MR", gender: given };
};

/** Maps our passenger records to the Partner API schema (all fields required). */
export const formatKhushabPassengers = (passengers) => {
  if (!Array.isArray(passengers) || passengers.length === 0) {
    throw passengerError("At least one passenger is required");
  }
  if (passengers.length > 50) {
    throw passengerError("A booking can have at most 50 passengers");
  }

  return passengers.map((passenger, index) => {
    const { title, gender } = resolveTitleAndGender(passenger);
    const mapped = {
      title,
      given_name: String(passenger.givenName || "").trim(),
      surname: String(passenger.surName || passenger.surname || "").trim(),
      passport_no: String(passenger.passport || "").trim().toUpperCase(),
      dob: toIsoDate(passenger.dateOfBirth || passenger.dob),
      doi: toIsoDate(passenger.passportIssue || passenger.doi),
      doe: toIsoDate(
        passenger.passportExpiry || passenger.expiry || passenger.doe,
      ),
      gender,
    };
    const labels = {
      given_name: "given name",
      surname: "surname",
      passport_no: "passport number",
      dob: "date of birth",
      doi: "passport issue date",
      doe: "passport expiry date",
      gender: "gender",
    };
    const missing = Object.keys(labels).filter((key) => !mapped[key]);
    if (missing.length) {
      throw passengerError(
        `Passenger ${index + 1}: ${missing.map((key) => labels[key]).join(", ")} required`,
      );
    }
    return mapped;
  });
};

/* ===============================
   Cached inventory
=============================== */

const caches = {
  groups: { items: null, fetchedAt: 0, failedAt: 0, promise: null },
  umrah: { items: null, fetchedAt: 0, failedAt: 0, promise: null },
};

const fetchAllPages = async (kind) => {
  const items = [];
  let page = 1;
  let lastPage = 1;
  let rateLimitRetries = 0;

  while (page <= lastPage && page <= 100) {
    try {
      const body = await listInventory(kind, { page, per_page: 100 });
      items.push(...(body?.data || []));
      lastPage = body?.meta?.pagination?.last_page || 1;
      page += 1;
    } catch (error) {
      if (error.status !== 429 || rateLimitRetries >= 2) throw error;
      rateLimitRetries += 1;
      await sleep(Math.min(error.retryAfter || 20, 60) * 1000);
    }
  }
  // Inventory can shift between pages; keep one copy of each id.
  return [...new Map(items.map((item) => [item.id, item])).values()];
};

const refreshInventory = (kind) => {
  const cache = caches[kind];
  cache.promise ||= fetchAllPages(kind)
    .then((items) => {
      cache.items = items;
      cache.fetchedAt = Date.now();
      return items;
    })
    .catch((error) => {
      cache.failedAt = Date.now();
      throw error;
    })
    .finally(() => {
      cache.promise = null;
    });
  return cache.promise;
};

/**
 * All inventory of one kind ("groups" | "umrah"). Serves the cache and
 * refreshes in the background; waits only when there is nothing recent enough.
 * Returns [] if the supplier is unreachable and nothing is cached.
 */
export const getCachedInventory = async (kind) => {
  const cache = caches[kind];
  const age = Date.now() - cache.fetchedAt;
  const ttl = Number(process.env.KHUSHAB_CACHE_TTL_MS) || DEFAULT_CACHE_TTL;
  if (cache.items && age < ttl) return cache.items;

  const usable = cache.items && age < MAX_STALE_AGE;
  const coolingDown = Date.now() - cache.failedAt < FAILURE_COOLDOWN;
  if (coolingDown) return usable ? cache.items : [];

  const refresh = refreshInventory(kind);
  if (usable) {
    refresh.catch(() => {}); // already logged
    return cache.items;
  }
  try {
    return await refresh;
  } catch (error) {
    console.error(`Khushab ${kind} inventory fetch failed:`, error.message);
    return [];
  }
};

/** Drops cached inventory so the next listing shows current seat counts. */
export const expireInventoryCache = (kind) => {
  caches[kind].fetchedAt = Math.min(
    caches[kind].fetchedAt,
    Date.now() - DEFAULT_CACHE_TTL,
  );
};

/* ===============================
   Normalisation
=============================== */

const AIRLINE_NAMES = {
  "9P": "Fly Jinnah",
  F3: "Flyadeal",
  FZ: "FlyDubai",
  J9: "Jazeera Airways",
  OV: "SalamAir",
  PA: "AirBlue",
  PF: "AirSial",
  PK: "PIA",
  QR: "Qatar Airways",
  RX: "Riyadh Air",
  SV: "Saudi Airlines",
  XY: "Flynas",
};

/** Resolves a supplier airline code against our Airline collection. */
export const resolveKhushabAirline = (code, airlines = []) => {
  const shortCode = String(code || "").trim().toUpperCase();
  const match = airlines.find(
    (airline) => airline.shortCode?.trim().toUpperCase() === shortCode,
  );
  return {
    id: match?._id ? String(match._id) : null,
    airline_name:
      match?.airlineName || AIRLINE_NAMES[shortCode] || shortCode,
    short_name: shortCode,
    logo_url: match?.logo || null,
  };
};

const addDay = (isoDate) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

const shortTime = (time) => String(time || "").slice(0, 5);

const normalizeFlights = (item, airlineCode) =>
  (item.flights || []).map((flight) => {
    const depDate = toIsoDate(flight.flight_date);
    const depTime = shortTime(flight.dept_time);
    const arrTime = shortTime(flight.arv_time);
    const rawNo = String(flight.flight_no || "").trim();
    return {
      // "472" -> "PA 472"; numbers that already carry the code are kept.
      flightNo: /^\d+$/.test(rawNo) ? `${airlineCode} ${rawNo}` : rawNo,
      depDate,
      depTime,
      arrDate:
        depDate && depTime && arrTime && arrTime < depTime
          ? addDay(depDate)
          : depDate,
      arrTime,
      from: flight.origin || "",
      to: flight.destination || "",
    };
  });

/* ===============================
   Category (the site's "Type" filter)
   The supplier sends no category, so it is derived from the route.
=============================== */

const PAKISTAN_AIRPORTS = new Set(["ISB", "LHE", "KHI", "PEW", "MUX", "SKT", "LYP", "UET"]);
const UMRAH_AIRPORTS = new Set(["JED", "MED"]);
const DESTINATION_CATEGORIES = [
  ["UAE ONE WAY GROUP", ["DXB", "AUH", "SHJ", "RKT", "DWC", "FJR"]],
  ["KSA ONE WAY GROUP", ["JED", "MED", "RUH", "DMM", "AHB", "ELQ", "HAS", "TIF", "YNB", "TUU", "GIZ", "AJF"]],
  ["OMAN ONE WAY GROUP", ["MCT", "SLL", "SOH"]],
  ["BAHRAIN ONE WAY GROUP", ["BAH"]],
  ["QATAR ONE WAY GROUP", ["DOH"]],
  ["UK GROUPS", ["LHR", "MAN", "BHX", "LGW", "STN", "LTN", "EDI", "GLA", "LBA", "NCL"]],
  ["BAKU GROUP", ["GYD"]],
];

const getRouteCategory = (legs) => {
  const airports = legs.flatMap((leg) => [leg.from, leg.to]).filter(Boolean);

  // Pakistan -> Jeddah/Madina that comes back to Pakistan = Umrah group.
  const returnsToPakistan = legs.some(
    (leg, index) => index > 0 && PAKISTAN_AIRPORTS.has(leg.to),
  );
  if (
    returnsToPakistan &&
    PAKISTAN_AIRPORTS.has(airports[0]) &&
    airports.some((code) => UMRAH_AIRPORTS.has(code))
  ) {
    return "UMRAH GROUP";
  }

  // Otherwise categorise by the final destination (e.g. LHE-MCT-JED -> KSA).
  const finalDestination = legs.at(-1)?.to;
  const match = DESTINATION_CATEGORIES.find(([, codes]) =>
    codes.includes(finalDestination),
  );
  return match ? match[0] : null;
};

export const normalizeKhushabGroup = (group, airlines = []) => {
  const airline = resolveKhushabAirline(group.airline, airlines);
  const flights = normalizeFlights(group, airline.short_name);
  const price = Number(group.unit_price) || 0;
  const meal = /^yes$/i.test(group.meal || "") ? "Yes" : "No";
  const seats = Number(group.available_seats) || 0;

  return {
    id: group.id,
    externalId: group.id,
    source: KHUSHAB_SOURCE,
    isOwnGroup: false,
    supplier: { name: KHUSHAB_SUPPLIER_NAME },
    supplierName: KHUSHAB_SUPPLIER_NAME,
    sector: group.sector,
    sectorKey: group.sector,
    type:
      getRouteCategory(flights) ||
      (group.return_date ? "Round Trip" : "One Way"),
    available_no_of_pax: seats,
    showSeat: true,
    _totalOriginalSeats: seats,
    _onHoldSeats: 0,
    _activeBookings: 0,
    // The supplier charges the same fare for every passenger, infants included.
    price,
    childPrice: price,
    infantPrice: price,
    currency: group.currency || "PKR",
    pnr: "",
    dept_date: group.departure_date,
    arv_date: flights.at(-1)?.arrDate || group.return_date,
    details: flights.map((flight, index) => ({
      sr: index + 1,
      flight_no: flight.flightNo,
      dep_date: flight.depDate,
      flight_date: flight.depDate,
      dept_time: flight.depTime,
      origin: flight.from,
      destination: flight.to,
      arv_date: flight.arrDate,
      arv_time: flight.arrTime,
      baggage: group.baggage || "",
      meal,
      bookedSeats: 0,
    })),
    airline,
    user: null,
    bookedSeats: 0,
  };
};

const UMRAH_RATE_KEYS = {
  sharing: "shared",
  quad: "quad",
  triple: "triple",
  double: "double",
  child_without_bed: "childWithoutBed",
  infant: "infant",
};

export const getKhushabPackageTotals = (pkg) => {
  const totals = {
    double: 0,
    triple: 0,
    quad: 0,
    shared: 0,
    childWithoutBed: 0,
    infant: 0,
    incentive: 0,
  };
  for (const rate of pkg.rates || []) {
    const key = UMRAH_RATE_KEYS[rate.type];
    if (key) totals[key] = Number(rate.amount) || 0;
  }
  return totals;
};

/** Customer prices: our flat margin on every rate the supplier actually offers. */
export const applyUmrahMargin = (totals, margin) =>
  Object.fromEntries(
    Object.entries(totals).map(([key, value]) => [
      key,
      key !== "incentive" && value > 0 ? Math.max(0, value + margin) : value,
    ]),
  );

export const normalizeKhushabPackage = (pkg, airlines = []) => {
  const airline = resolveKhushabAirline(pkg.airline, airlines);
  const info = pkg.hotels || {};
  const meal = /^yes$/i.test(pkg.meal || "") ? "Yes" : "No";
  const nights =
    (Number(info.makkah_nights) || 0) + (Number(info.madinah_nights) || 0);
  const days =
    nights ||
    Math.max(
      0,
      Math.round(
        (new Date(pkg.return_date) - new Date(pkg.departure_date)) / 86400000,
      ) || 0,
    );

  const hotels = [
    ["Makkah", info.makkah_hotel, info.makkah_distance, info.makkah_nights],
    ["Madinah", info.madinah_hotel, info.madinah_distance, info.madinah_nights],
  ]
    .filter(([, name]) => name)
    .map(([city, name, distance, stay]) => ({
      name,
      location: { city, distance: distance || "" },
      nights: Number(stay) || 0,
    }));

  return {
    id: pkg.id,
    _id: pkg.id,
    externalId: pkg.id,
    source: KHUSHAB_SOURCE,
    packageSource: KHUSHAB_SOURCE,
    packageName: `${airline.airline_name} ${days} Nights Umrah Package`,
    logo: "",
    flightLogo: airline.logo_url || "",
    airlineName: airline.airline_name,
    airline,
    days,
    availableRooms: Number(pkg.available_seats) || 0,
    internalStatus: "Public",
    flights: normalizeFlights(pkg, airline.short_name).map((flight) => ({
      airline: airline.short_name,
      airlineName: airline.airline_name,
      airlineCode: airline.short_name,
      flightNo: flight.flightNo,
      depDate: flight.depDate,
      depTime: flight.depTime,
      arrDate: flight.arrDate,
      arrTime: flight.arrTime,
      sectorFrom: flight.from,
      sectorTo: flight.to,
      baggage: pkg.baggage || "",
      meal,
    })),
    hotels,
    packageTotals: getKhushabPackageTotals(pkg),
    visibility: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
};
