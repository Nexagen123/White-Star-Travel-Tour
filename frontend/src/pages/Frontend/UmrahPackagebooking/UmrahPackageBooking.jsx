import React, { useState, useEffect, useMemo } from "react";
import { getMyBookings, submitPayment } from "../../../api/umrahBookingApi";
import axiosInstance from "../../../api/axios";
import { printGDSBooking } from "../../../utils/bookingPDFService";
import {
  Search,
  RefreshCw,
  Filter,
  X,
  Plus,
  Upload,
  Clock,
  XCircle,
  CheckCircle,
  CreditCard,
  FileCheck,
  Building,
  Printer,
  Eye,
  CalendarDays,
  Users,
  Plane,
} from "lucide-react";
import { toast } from "react-toastify";
import useAccountsList from "../../../context/useAccountsList";

export default function UmrahBooking() {
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [paymentFilter, setPaymentFilter] = useState("All");
  const [visaFilter, setVisaFilter] = useState("All");
  const [hotelFilter, setHotelFilter] = useState("All");
  const [sortConfig, setSortConfig] = useState({ key: null, direction: "asc" });
  const [timers, setTimers] = useState({});
  const [printingTicketId, setPrintingTicketId] = useState(null);
  const [detailsPackageData, setDetailsPackageData] = useState(null);
  const [detailsGroupTicket, setDetailsGroupTicket] = useState(null);
  const [loadingDetailsData, setLoadingDetailsData] = useState(false);

  const { data3, subheadAccounts } = useAccountsList();
  // console.log(subheadAccounts);
  // console.log(data3);

  // Payment modal states
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    method: "",
    receiptNumber: "",
    notes: "",
    selectedBankId: "",
  });
  const [receiptFile, setReceiptFile] = useState(null);
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Bank accounts filter - data3 se sirf bank wale accounts
  const bankAccounts = useMemo(() => {
    // Pehle subheadAccounts mein "Bank" dhundo
    const bankSubhead = subheadAccounts?.find(
      (s) => s.subhead2_name === "Bank",
    );

    if (!bankSubhead) return [];

    // Ab data3 mein se woh accounts filter karo jinka subhead_id bankSubhead._id se match kare
    return (
      data3?.filter((account) => account.subhead_id === bankSubhead._id) || []
    );
  }, [data3, subheadAccounts]);

  const isOnHoldBooking = (booking) =>
    ["On Hold", "Pending"].includes(booking.overallStatus);

  const calculateRemainingTime = (expiresAt) => {
    if (!expiresAt) return { hours: 0, minutes: 0, seconds: 0, expired: true };

    const diff = new Date(expiresAt).getTime() - Date.now();

    if (diff <= 0) {
      return { hours: 0, minutes: 0, seconds: 0, expired: true };
    }

    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);

    return { hours, minutes, seconds, expired: false };
  };

  const formatDateTime = (dateStr) => {
    if (!dateStr) return "N/A";
    return new Date(dateStr).toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const formatDate = (dateStr) => {
    if (!dateStr) return "N/A";
    return new Date(dateStr).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  const formatMoney = (amount, currency = "PKR") =>
    `${currency} ${(Number(amount) || 0).toLocaleString()}`;

  const getPackageDetails = (booking) =>
    detailsPackageData ||
    (booking?.packageId && typeof booking.packageId === "object"
      ? booking.packageId
      : booking?.packageData || {});

  const getPackageSourceInfo = (source) => {
    if (source === "travel-network") {
      return {
        label: "Travel Network",
        className: "border-sky-200 bg-sky-50 text-sky-700",
      };
    }
    if (source === "khushab") {
      return {
        label: "Direct Inventory",
        className: "border-indigo-200 bg-indigo-50 text-indigo-700",
      };
    }
    if (source === "abid-air") {
      return {
        label: "Abid Air International",
        className: "border-cyan-200 bg-cyan-50 text-cyan-700",
      };
    }
    return {
      label: "Local Package",
      className: "border-emerald-200 bg-emerald-50 text-emerald-700",
    };
  };

  const hasTravelDetails = (packageData) =>
    Boolean(
      packageData?.flights?.length ||
      packageData?.hotels?.length ||
      packageData?.days ||
      packageData?.selectedGroupTicketId ||
      packageData?.groupTicket?._id ||
      packageData?.groupTicket?.id,
    );

  const getStatusBadgeClass = (status, type = "general") => {
    if (["Approved", "Confirmed", "Completed", "Received"].includes(status)) {
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    }
    if (
      ["On Hold", "Pending", "Applied", "In Process", "Booked"].includes(status)
    ) {
      return type === "visa"
        ? "bg-blue-50 text-blue-700 border-blue-200"
        : "bg-amber-50 text-amber-700 border-amber-200";
    }
    if (["Rejected", "Cancelled", "Expired"].includes(status)) {
      return "bg-red-50 text-red-700 border-red-200";
    }
    return "bg-slate-50 text-slate-600 border-slate-200";
  };

  const getDiscountTotal = (booking) =>
    booking?.passengers?.reduce((sum, passenger) => {
      return sum + (Number(passenger.discount) || 0);
    }, 0) || 0;

  const getPayableTotal = (booking) =>
    Math.max(
      0,
      (booking?.pricing?.totalPrice || 0) - getDiscountTotal(booking),
    );

  const getPayableRemainingAmount = (booking) =>
    Math.max(
      0,
      getPayableTotal(booking) -
        (Number(booking?.paymentStatus?.paidAmount) || 0),
    );

  const getId = (value) => {
    if (!value) return "";
    if (typeof value === "string") return value;
    if (value._id) return value._id;
    if (value.id) return value.id;
    return "";
  };

  const normalizePrintFlight = (flight = {}) => ({
    ...flight,
    airlineName: flight.airlineName || flight.airline || "",
    flightNo: flight.flightNo || flight.flightNumber || "",
    departureDate: flight.departureDate || flight.depDate || flight.flightDate,
    arrivalDate: flight.arrivalDate || flight.arrDate || flight.depDate,
    depTime: flight.depTime || flight.departureTime || "",
    arrTime: flight.arrTime || flight.arrivalTime || "",
    origin: flight.origin || flight.originCity || flight.sectorFrom || "",
    destination:
      flight.destination || flight.destinationCity || flight.sectorTo || "",
    originCode: flight.originCode || flight.sectorFrom || "",
    destinationCode: flight.destinationCode || flight.sectorTo || "",
  });

  const buildUmrahTicketPrintBooking = (booking, packageData, groupTicket) => {
    const source = groupTicket || packageData || {};
    const rawFlights = source.flights || packageData?.flights || [];
    const flights = rawFlights.map(normalizePrintFlight);
    const firstFlight = flights[0] || {};
    const lastFlight = flights[flights.length - 1] || firstFlight;
    // Abid Air (and some others) send airline as an object, not a string
    const airlineValue = source.airline;
    const airlineName =
      (typeof airlineValue === "string"
        ? airlineValue
        : airlineValue?.airline_name || airlineValue?.name) ||
      firstFlight.airlineName ||
      packageData?.airlineName ||
      "AIRLINE";

    const sector =
      source.sector ||
      (flights.length
        ? [
            firstFlight.sectorFrom || firstFlight.originCode,
            ...flights.map(
              (flight) => flight.sectorTo || flight.destinationCode,
            ),
          ]
            .filter(Boolean)
            .join("-")
        : "");

    return {
      ...source,
      _id: booking._id,
      bookingReference:
        booking.bookingNumber ||
        source.groupBookingId ||
        source.voucher_id ||
        source._id,
      bookingId: booking.bookingNumber,
      pnr: source.pnr || booking.pnr || booking.bookingNumber,
      status: booking.overallStatus === "Confirmed" ? "confirmed" : "on hold",
      bookingStatus: booking.overallStatus,
      passengers: booking.passengers || [],
      totalPassengers:
        booking.passengerCount?.total || booking.passengers?.length || 0,
      adultsCount: booking.passengerCount?.adults || 0,
      childrenCount: booking.passengerCount?.children || 0,
      infantsCount: booking.passengerCount?.infants || 0,
      airline: {
        name: airlineName,
        logoUrl:
          source.flightLogo ||
          source.airlineLogo ||
          packageData?.flightLogo ||
          "",
      },
      sector,
      flights,
      departureDate:
        firstFlight.departureDate || booking.flightDetails?.departure?.date,
      arrivalDate:
        lastFlight.arrivalDate ||
        booking.flightDetails?.return?.date ||
        booking.flightDetails?.departure?.date,
      pricing: {
        ...booking.pricing,
        grandTotal: getPayableTotal(booking),
      },
      userId: booking.user,
      agencyName: booking.user?.companyName,
      contactPersonName: booking.user?.name,
      phone: booking.user?.phone,
    };
  };

  const normalizeTNTFlights = (tntBookingData) => {
    const details =
      tntBookingData?.group?.details ||
      tntBookingData?.data?.group?.details ||
      [];
    const airlineName =
      tntBookingData?.group?.airline?.short_name ||
      tntBookingData?.data?.group?.airline?.short_name ||
      "";
    return details.map((d) => ({
      airline: airlineName,
      flightNo: d.flight_no || "",
      depDate: d.flight_date,
      depTime: d.dept_time || "",
      arrDate: d.flight_date,
      arrTime: d.arv_time || "",
      sectorFrom: d.origin || "",
      sectorTo: d.destination || "",
      baggage: d.baggage || "",
    }));
  };

  const handlePrintTicket = async (booking) => {
    try {
      setPrintingTicketId(booking._id);

      let packageData =
        typeof booking.packageId === "object"
          ? booking.packageId
          : booking.packageData || null;

      // Travel Network booking: TNT API se live data fetch karo
      if (booking.packageSource === "travel-network") {
        const tntBookingId =
          booking.travelNetworkBookingId ||
          booking.travelNetworkBookingData?.data?.id;
        let tntFlights = normalizeTNTFlights(
          booking.travelNetworkBookingData?.data ||
            booking.travelNetworkBookingData,
        );

        // Note: fallback to packageData.flights if stored tnt data has no group.details

        if (!tntFlights.length && packageData?.flights?.length) {
          tntFlights = packageData.flights;
        }

        const tntSource = {
          ...(packageData || {}),
          flights: tntFlights,
          sector: packageData?.sector || "",
          airline:
            packageData?.airlineName ||
            packageData?.airline?.airline_name ||
            "",
          airlineLogo:
            packageData?.airline?.logo_url || packageData?.logo || "",
          pnr: booking.travelNetworkBookingData?.data?.group?.pnr || "",
        };

        const printBooking = buildUmrahTicketPrintBooking(
          booking,
          tntSource,
          null,
        );

        if (!printBooking.flights?.length) {
          toast.error("No flight data found for this Travel Network booking");
          return;
        }

        printGDSBooking(printBooking);
        return;
      }

      // External suppliers (e.g. Abid Air) are not stored in our DB; their
      // package snapshot lives on the booking itself.
      if (
        !packageData &&
        booking.packageId &&
        (booking.packageSource || "local-db") === "local-db"
      ) {
        const packageRes = await axiosInstance.get(
          `/umrahpackages/${booking.packageId}`,
        );
        packageData = packageRes.data?.package || packageRes.data?.data;
      }

      const groupTicketId = getId(
        packageData?.selectedGroupTicketId ||
          packageData?.groupTicket?._id ||
          packageData?.groupTicket?.id,
      );

      let groupTicket = packageData?.groupTicket || null;
      if (!groupTicket && groupTicketId) {
        try {
          const groupRes = await axiosInstance.get(
            `/group-ticketing/${groupTicketId}`,
          );
          groupTicket = groupRes.data?.data || null;
        } catch (error) {
          console.warn(
            "Group ticket fetch failed, using package flights",
            error,
          );
        }
      }

      const printBooking = buildUmrahTicketPrintBooking(
        booking,
        packageData,
        groupTicket,
      );

      if (!printBooking.flights?.length) {
        toast.error("No group ticket flight data found for this Umrah booking");
        return;
      }

      printGDSBooking(printBooking);
    } catch (error) {
      console.error("Error printing Umrah ticket:", error);
      toast.error(error.response?.data?.message || "Failed to print ticket");
    } finally {
      setPrintingTicketId(null);
    }
  };

  const fetchBookings = async () => {
    try {
      setLoading(true);
      const response = await getMyBookings();
      setBookings(response.data || []);
    } catch (error) {
      console.error("Error fetching bookings:", error);
      toast.error("Failed to fetch bookings");
    } finally {
      setLoading(false);
    }
  };

  const handleOpenDetailsModal = async (booking) => {
    setSelectedBooking(booking);
    setShowDetailsModal(true);
    setDetailsPackageData(null);
    setDetailsGroupTicket(null);

    try {
      setLoadingDetailsData(true);
      let packageData =
        typeof booking.packageId === "object"
          ? booking.packageId
          : booking.packageData || null;

      const packageId = getId(booking.packageId);
      if (
        !["travel-network", "abid-air"].includes(booking.packageSource) &&
        (!packageData || !hasTravelDetails(packageData)) &&
        packageId
      ) {
        const packageRes = await axiosInstance.get(
          `/umrahpackages/${packageId}`,
        );
        packageData =
          packageRes.data?.package || packageRes.data?.data || packageData;
      }

      setDetailsPackageData(packageData || null);

      const groupTicketId = getId(
        packageData?.selectedGroupTicketId ||
          packageData?.groupTicket?._id ||
          packageData?.groupTicket?.id,
      );

      if (groupTicketId) {
        try {
          const groupRes = await axiosInstance.get(
            `/group-ticketing/${groupTicketId}`,
          );
          setDetailsGroupTicket(groupRes.data?.data || null);
        } catch (error) {
          console.warn("Group ticket details fetch failed", error);
        }
      } else if (packageData?.groupTicket) {
        setDetailsGroupTicket(packageData.groupTicket);
      }
    } catch (error) {
      console.error("Error loading package details:", error);
      if (booking.packageSource === "travel-network") {
        toast.info(
          "This is a Travel Network booking. Showing stored package details.",
        );
      } else if (booking.packageSource === "abid-air") {
        toast.info(
          "This is an Abid Air booking. Showing stored supplier package details.",
        );
      } else {
        toast.info("Package travel details could not be loaded.");
      }
    } finally {
      setLoadingDetailsData(false);
    }
  };

  const handleCloseDetailsModal = () => {
    setShowDetailsModal(false);
    setSelectedBooking(null);
    setDetailsPackageData(null);
    setDetailsGroupTicket(null);
    setLoadingDetailsData(false);
  };

  const handleOpenPaymentModal = (booking) => {
    const timer = calculateRemainingTime(booking.expiresAt);
    if (isOnHoldBooking(booking) && timer.expired) {
      toast.error("This booking hold has expired");
      return;
    }

    if (booking.overallStatus === "Cancelled") {
      toast.error("This booking is cancelled and cannot accept payments");
      return;
    }

    // Allow multiple payments - only check if there's a pending payment
    const hasPendingPayment = booking.paymentStatus?.paymentHistory?.some(
      (payment) => payment.paymentStatus === "Pending",
    );

    if (hasPendingPayment) {
      toast.info(
        "Please wait for current payment to be reviewed before submitting another",
      );
      return;
    }

    setSelectedBooking(booking);
    setShowPaymentModal(true);
    // Auto-fill amount with remaining amount (partial payments allowed)
    const remainingAmount = getPayableRemainingAmount(booking);
    setPaymentForm({
      amount: remainingAmount.toString(),
      method: "",
      receiptNumber: "",
      notes: "",
      selectedBankId: "",
    });
    setReceiptFile(null);
  };

  const handleClosePaymentModal = () => {
    setShowPaymentModal(false);
    setSelectedBooking(null);
    setPaymentForm({
      amount: "",
      method: "",
      receiptNumber: "",
      notes: "",
      selectedBankId: "",
    });
    setReceiptFile(null);
  };

  const handleSubmitPayment = async (e) => {
    e.preventDefault();
    if (!receiptFile) {
      toast.error("Please upload a receipt");
      return;
    }

    // Get remaining amount
    const remainingAmount = getPayableRemainingAmount(selectedBooking);
    const submittingAmount = parseFloat(paymentForm.amount);

    // Validate: Amount must not exceed remaining amount
    if (submittingAmount > remainingAmount) {
      toast.error(
        `Payment cannot exceed remaining amount of PKR ${remainingAmount.toLocaleString()}`,
      );
      return;
    }

    // Validate: Amount must be at least 1
    if (submittingAmount < 1) {
      toast.error("Amount must be at least PKR 1");
      return;
    }

    try {
      setSubmittingPayment(true);
      const formData = new FormData();

      formData.append("amount", paymentForm.amount);
      formData.append("method", paymentForm.method);
      formData.append("receiptNumber", paymentForm.receiptNumber);
      formData.append("notes", paymentForm.notes);
      formData.append("receiptFile", receiptFile);
      formData.append("bankAccountId", paymentForm.selectedBankId);

      await submitPayment(selectedBooking._id, formData);
      toast.success(
        "Payment submitted successfully! Waiting for admin review.",
      );
      handleClosePaymentModal();
      fetchBookings();
    } catch (error) {
      console.error("Error submitting payment:", error);
      toast.error(error.response?.data?.message || "Failed to submit payment");
    } finally {
      setSubmittingPayment(false);
    }
  };

  useEffect(() => {
    fetchBookings();
  }, []);

  useEffect(() => {
    const onHoldBookings = bookings.filter(
      (booking) => isOnHoldBooking(booking) && booking.expiresAt,
    );

    if (onHoldBookings.length === 0) {
      setTimers({});
      return;
    }

    const updateTimers = () => {
      const nextTimers = {};
      onHoldBookings.forEach((booking) => {
        nextTimers[booking._id] = calculateRemainingTime(booking.expiresAt);
      });
      setTimers(nextTimers);
    };

    updateTimers();
    const interval = setInterval(updateTimers, 1000);

    return () => clearInterval(interval);
  }, [bookings]);

  // Filter and Search Logic
  const filteredAndSortedBookings = useMemo(() => {
    let result = [...bookings];

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      result = result.filter((booking) => {
        const passengerName = `${booking.passengers?.[0]?.givenName || ""} ${
          booking.passengers?.[0]?.surName || ""
        }`.toLowerCase();

        return (
          booking.bookingNumber?.toLowerCase().includes(term) ||
          booking.packageName?.toLowerCase().includes(term) ||
          passengerName.includes(term)
        );
      });
    }

    if (statusFilter !== "All") {
      result = result.filter((b) => b.overallStatus === statusFilter);
    }
    if (paymentFilter !== "All") {
      result = result.filter((b) => b.paymentStatus?.status === paymentFilter);
    }
    if (visaFilter !== "All") {
      result = result.filter((b) => b.visaStatus?.status === visaFilter);
    }
    if (hotelFilter !== "All") {
      result = result.filter((b) => b.hotelStatus?.status === hotelFilter);
    }

    if (sortConfig.key) {
      result.sort((a, b) => {
        let valA, valB;

        switch (sortConfig.key) {
          case "bookingNumber":
            valA = a.bookingNumber || "";
            valB = b.bookingNumber || "";
            break;
          case "packageName":
            valA = a.packageName || "";
            valB = b.packageName || "";
            break;
          case "totalPrice":
            valA = a.pricing?.totalPrice || 0;
            valB = b.pricing?.totalPrice || 0;
            break;
          case "createdAt":
            valA = new Date(a.createdAt || 0).getTime();
            valB = new Date(b.createdAt || 0).getTime();
            break;
          case "overallStatus":
            valA = a.overallStatus || "";
            valB = b.overallStatus || "";
            break;
          default:
            return 0;
        }

        if (valA < valB) return sortConfig.direction === "asc" ? -1 : 1;
        if (valA > valB) return sortConfig.direction === "asc" ? 1 : -1;
        return 0;
      });
    }

    return result;
  }, [
    bookings,
    searchTerm,
    statusFilter,
    paymentFilter,
    visaFilter,
    hotelFilter,
    sortConfig,
  ]);

  const handleSort = (key) => {
    if (sortConfig.key === key) {
      setSortConfig({
        key,
        direction: sortConfig.direction === "asc" ? "desc" : "asc",
      });
    } else {
      setSortConfig({ key, direction: "asc" });
    }
  };

  const resetFilters = () => {
    setSearchTerm("");
    setStatusFilter("All");
    setPaymentFilter("All");
    setVisaFilter("All");
    setHotelFilter("All");
    setSortConfig({ key: null, direction: "asc" });
  };

  const statusOptions = [
    "All",
    ...new Set(bookings.map((b) => b.overallStatus).filter(Boolean)),
  ];
  const paymentOptions = [
    "All",
    ...new Set(bookings.map((b) => b.paymentStatus?.status).filter(Boolean)),
  ];
  const visaOptions = [
    "All",
    ...new Set(bookings.map((b) => b.visaStatus?.status).filter(Boolean)),
  ];
  const hotelOptions = [
    "All",
    ...new Set(bookings.map((b) => b.hotelStatus?.status).filter(Boolean)),
  ];

  const totalBookings = bookings.length;
  // const totalSpent = bookings
  //   .filter((b) => b.overallStatus !== "Cancelled")
  //   .reduce((sum, b) => sum + (b.pricing?.totalPrice || 0), 0);
  const totalSpent = bookings
    .filter((b) => b.overallStatus !== "Cancelled")
    .reduce((sum, b) => {
      return sum + getPayableTotal(b);
    }, 0);
  const selectedBookingDiscountTotal = getDiscountTotal(selectedBooking);
  const selectedBookingAfterDiscountTotal = getPayableTotal(selectedBooking);
  const selectedPackageDetails = getPackageDetails(selectedBooking);
  const selectedPackageFlights =
    detailsGroupTicket?.flights || selectedPackageDetails?.flights || [];
  const selectedPackageHotels = selectedPackageDetails?.hotels || [];
  const selectedPackageTransports = selectedPackageDetails?.transports || [];
  const selectedPackageVisa = selectedPackageDetails?.visa || null;
  const selectedPackageSource = getPackageSourceInfo(
    selectedBooking?.packageSource,
  );
  const selectedTravelNetworkBookingId =
    selectedBooking?.travelNetworkBookingId ||
    selectedBooking?.travelNetworkBookingData?.data?.id ||
    selectedBooking?.zipBookingId ||
    selectedBooking?.zipBookingData?.data?.id;
  const selectedPaymentHistory =
    selectedBooking?.paymentStatus?.paymentHistory || [];

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin w-12 h-12 border-4 border-emerald-600 border-t-transparent rounded-full mx-auto mb-4"></div>
          <p className="text-lg font-semibold text-gray-700">
            Loading your Umrah bookings...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-5 font-sans sm:px-6">
      <div className="mx-auto max-w-[1600px]">
        {/* Header */}
        <div className="mb-6 flex flex-col gap-4 rounded-xl border border-slate-200 bg-white px-5 py-5 shadow-sm md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950">
              My Umrah Bookings
            </h1>
            <p className="mt-1 text-sm font-medium text-slate-500">
              Track bookings, payments, passengers, travel details, and
              documents.
            </p>
          </div>
          <button
            onClick={fetchBookings}
            className="inline-flex w-fit items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-700 transition-all hover:bg-slate-100"
          >
            <RefreshCw className="w-4 h-4 text-emerald-600" />
            Refresh
          </button>
        </div>

        {/* Stats Cards */}
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Total Bookings
            </p>
            <p className="mt-1 text-3xl font-bold text-slate-950">
              {totalBookings}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Total Spent
            </p>
            <p className="mt-1 text-3xl font-bold text-emerald-600">
              PKR {totalSpent.toLocaleString()}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Active Bookings
            </p>
            <p className="mt-1 text-3xl font-bold text-amber-600">
              {
                bookings.filter(
                  (b) =>
                    b.overallStatus === "Confirmed" ||
                    b.overallStatus === "On Hold" ||
                    b.overallStatus === "Pending",
                ).length
              }
            </p>
          </div>
        </div>

        {/* Filters & Search */}
        <div className="mb-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-col lg:flex-row gap-4 items-end">
            {/* Search */}
            <div className="flex-1 relative w-full">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 w-5 h-5" />
              <input
                type="text"
                placeholder="Search by Booking ID, Package or Passenger..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-11 w-full rounded-lg border border-slate-200 bg-slate-50 pl-11 pr-4 text-sm font-medium transition-all focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>

            {/* Filters */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 w-full lg:w-auto">
              {[
                {
                  label: "Booking Status",
                  val: statusFilter,
                  set: setStatusFilter,
                  opts: statusOptions,
                },
                {
                  label: "Payment Status",
                  val: paymentFilter,
                  set: setPaymentFilter,
                  opts: paymentOptions,
                },
                {
                  label: "Visa Status",
                  val: visaFilter,
                  set: setVisaFilter,
                  opts: visaOptions,
                },
                {
                  label: "Hotel Status",
                  val: hotelFilter,
                  set: setHotelFilter,
                  opts: hotelOptions,
                },
              ].map((filter, idx) => (
                <div key={idx} className="flex flex-col">
                  <label className="text-xs font-semibold text-gray-600 ml-1 mb-1">
                    {filter.label}
                  </label>
                  <select
                    value={filter.val}
                    onChange={(e) => filter.set(e.target.value)}
                    className="h-11 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-700 focus:border-emerald-500 focus:outline-none"
                  >
                    {filter.opts.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              {/* Clear Button */}
              <button
                onClick={resetFilters}
                className="mt-5.5 flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-slate-500 transition-all hover:border-red-100 hover:bg-red-50 hover:text-red-600"
              >
                <X className="w-4 h-4" />
                Clear
              </button>
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-295 text-sm">
              {/* HEADER */}
              <thead className="border-b border-slate-200 bg-slate-50">
                <tr className="whitespace-nowrap">
                  <th
                    onClick={() => handleSort("bookingNumber")}
                    className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500 cursor-pointer hover:text-emerald-600"
                  >
                    Booking #{" "}
                    {sortConfig.key === "bookingNumber" &&
                      (sortConfig.direction === "asc" ? "↑" : "↓")}
                  </th>

                  <th
                    onClick={() => handleSort("packageName")}
                    className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500 cursor-pointer hover:text-emerald-600"
                  >
                    Package{" "}
                    {sortConfig.key === "packageName" &&
                      (sortConfig.direction === "asc" ? "↑" : "↓")}
                  </th>

                  <th
                    onClick={() => handleSort("createdAt")}
                    className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500 cursor-pointer hover:text-emerald-600"
                  >
                    Booked On{" "}
                    {sortConfig.key === "createdAt" &&
                      (sortConfig.direction === "asc" ? "Asc" : "Desc")}
                  </th>

                  <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                    Passenger
                  </th>

                  <th
                    onClick={() => handleSort("totalPrice")}
                    className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500 cursor-pointer hover:text-emerald-600"
                  >
                    Price{" "}
                    {sortConfig.key === "totalPrice" &&
                      (sortConfig.direction === "asc" ? "↑" : "↓")}
                  </th>

                  <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                    Booking
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                    Payment
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                    Visa
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500">
                    Hotel
                  </th>

                  <th className="px-4 py-3 text-center text-xs font-bold uppercase tracking-wide text-slate-500">
                    Action
                  </th>
                </tr>
              </thead>

              {/* BODY */}
              <tbody className="divide-y divide-slate-100">
                {filteredAndSortedBookings.length > 0 ? (
                  filteredAndSortedBookings.map((booking) => (
                    <tr
                      key={booking._id}
                      className="hover:bg-gray-50/80 transition-colors"
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-gray-900">
                          {booking.bookingNumber}
                        </div>
                        <div className="text-[11px] text-gray-500 capitalize">
                          {booking.roomType || "Room N/A"}
                        </div>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-gray-900 truncate max-w-35">
                            {booking.packageName}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2 text-xs! font-medium text-gray-900">
                          <CalendarDays className="h-4 w-4 text-emerald-600" />
                          {formatDate(booking.createdAt)}
                        </div>
                      </td>

                      <td className="flex items-center gap-2 px-4 py-3 whitespace-nowrap">
                        <div className="font-medium text-gray-900">
                          {booking.passengers?.[0]?.givenName}{" "}
                          {booking.passengers?.[0]?.surName}
                        </div>
                        <div className="text-[10px] text-gray-600">
                          ({booking.passengerCount?.total} passengers)
                        </div>
                      </td>

                      <td className="px-4 py-3 font-semibold text-gray-900 whitespace-nowrap">
                        <div>
                          {booking.pricing?.currency}{" "}
                          {booking.pricing?.totalPrice?.toLocaleString()}
                        </div>
                        {booking.passengers?.reduce(
                          (sum, p) => sum + (p.discount || 0),
                          0,
                        ) > 0 && (
                          <div className="text-[11px] text-gray-500">
                            After discount: {booking.pricing?.currency}{" "}
                            {Math.max(
                              0,
                              (booking.pricing?.totalPrice || 0) -
                                booking.passengers.reduce(
                                  (sum, p) => sum + (p.discount || 0),
                                  0,
                                ),
                            ).toLocaleString()}
                          </div>
                        )}
                      </td>

                      {/* Booking Status */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex flex-col gap-1.5">
                          <span
                            className={`w-fit px-2 py-0.5 rounded-full text-xs font-medium ${
                              booking.overallStatus === "Confirmed" ||
                              booking.overallStatus === "Completed"
                                ? "bg-emerald-50 text-emerald-700"
                                : booking.overallStatus === "On Hold" ||
                                    booking.overallStatus === "Pending"
                                  ? "bg-amber-50 text-amber-700"
                                  : booking.overallStatus === "In Progress"
                                    ? "bg-blue-50 text-blue-700"
                                    : "bg-red-50 text-red-700"
                            }`}
                          >
                            {booking.overallStatus}
                          </span>
                          {isOnHoldBooking(booking) && (
                            <div className="w-fit rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">
                              {timers[booking._id]?.expired ? (
                                <span className="text-red-600">EXPIRED</span>
                              ) : (
                                <span>
                                  {String(
                                    timers[booking._id]?.hours || 0,
                                  ).padStart(2, "0")}
                                  :
                                  {String(
                                    timers[booking._id]?.minutes || 0,
                                  ).padStart(2, "0")}
                                  :
                                  {String(
                                    timers[booking._id]?.seconds || 0,
                                  ).padStart(2, "0")}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Payment Status */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="w-fit flex flex-col gap-1">
                          <span
                            className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                              booking.paymentStatus?.status === "Approved"
                                ? "bg-emerald-50 text-emerald-700"
                                : booking.paymentStatus?.status === "Pending" &&
                                    booking.paymentStatus?.paymentHistory
                                      ?.length > 0
                                  ? "bg-blue-50 text-blue-700"
                                  : booking.paymentStatus?.status === "Pending"
                                    ? "bg-amber-50 text-amber-700"
                                    : "bg-red-50 text-red-700"
                            }`}
                          >
                            {booking.paymentStatus?.status === "Pending" &&
                            booking.paymentStatus?.paymentHistory?.length > 0
                              ? "Review"
                              : booking.paymentStatus?.status || "N/A"}
                          </span>
                          {booking.paymentStatus?.paymentHistory?.some(
                            (p) => p.paymentStatus === "Rejected",
                          ) && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-700 border border-red-300">
                              {
                                booking.paymentStatus.paymentHistory.filter(
                                  (p) => p.paymentStatus === "Rejected",
                                ).length
                              }{" "}
                              Rejected
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Visa */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`w-fit px-2 py-0.5 rounded-full text-xs font-medium ${
                            booking.visaStatus?.status === "Approved"
                              ? "bg-blue-50 text-blue-700"
                              : booking.visaStatus?.status === "Pending"
                                ? "bg-amber-50 text-amber-700"
                                : booking.visaStatus?.status === "Rejected"
                                  ? "bg-red-50 text-red-700"
                                  : "bg-gray-50 text-gray-600"
                          }`}
                        >
                          {booking.visaStatus?.status || "N/A"}
                        </span>
                      </td>

                      {/* Hotel */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`w-fit px-2 py-0.5 rounded-full text-xs font-medium ${
                            booking.hotelStatus?.status === "Confirmed"
                              ? "bg-purple-50 text-purple-700"
                              : booking.hotelStatus?.status === "Pending"
                                ? "bg-amber-50 text-amber-700"
                                : booking.hotelStatus?.status === "Cancelled"
                                  ? "bg-red-50 text-red-700"
                                  : "bg-gray-50 text-gray-600"
                          }`}
                        >
                          {booking.hotelStatus?.status || "N/A"}
                        </span>
                      </td>

                      {/* Action */}
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleOpenDetailsModal(booking)}
                            className="inline-flex items-center gap-1 px-2! py-1! bg-blue-50 text-blue-700 border border-blue-100 rounded-md hover:bg-blue-100 text-xs! font-medium whitespace-nowrap"
                            title="View Details"
                          >
                            <Eye className="w-3 h-3" />
                            Details
                          </button>

                          {booking.overallStatus !== "Cancelled" && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handlePrintTicket(booking);
                              }}
                              disabled={printingTicketId === booking._id}
                              className="inline-flex items-center gap-1 px-2! py-1! bg-slate-100 text-slate-700 border border-gray-200 rounded-md hover:bg-slate-200 text-xs! font-medium whitespace-nowrap disabled:opacity-60"
                              title="Print Ticket"
                            >
                              <Printer className="w-3 h-3" />
                              {printingTicketId === booking._id
                                ? "Printing..."
                                : "Print Ticket"}
                            </button>
                          )}

                          {isOnHoldBooking(booking) &&
                          timers[booking._id]?.expired ? (
                            <button
                              disabled
                              className="inline-flex items-center gap-1 px-2! py-1! bg-red-100 text-red-700 rounded-md text-xs! font-medium whitespace-nowrap"
                            >
                              <XCircle className="w-3 h-3" />
                              Expired
                            </button>
                          ) : booking.overallStatus === "Cancelled" ? (
                            <button
                              disabled
                              className="inline-flex items-center gap-1 px-2! py-1! bg-red-100 text-red-700 rounded-md text-xs! font-medium whitespace-nowrap"
                            >
                              <XCircle className="w-3 h-3" />
                              Cancelled
                            </button>
                          ) : booking.paymentStatus?.paymentHistory?.some(
                              (p) => p.paymentStatus === "Pending",
                            ) ? (
                            <button
                              disabled
                              className="inline-flex items-center gap-1 px-2! py-1! bg-yellow-100 text-yellow-700 rounded-md text-xs! font-medium whitespace-nowrap"
                            >
                              <Clock className="w-3 h-3" />
                              Pending Review
                            </button>
                          ) : getPayableRemainingAmount(booking) === 0 ? (
                            <button
                              disabled
                              className="inline-flex items-center gap-1 px-2! py-1! bg-emerald-100 text-emerald-700 rounded-md text-xs! font-medium whitespace-nowrap"
                            >
                              <CheckCircle className="w-3 h-3" />
                              Fully Paid
                            </button>
                          ) : (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenPaymentModal(booking);
                              }}
                              className="inline-flex items-center gap-1 px-2! py-1! bg-emerald-600 text-white rounded-md hover:bg-emerald-700 text-xs! font-medium whitespace-nowrap"
                            >
                              <Plus className="w-3 h-3" />
                              {booking.paymentStatus?.paidAmount > 0
                                ? "Add Payment"
                                : "Pay"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="10" className="px-6 py-16 text-center">
                      <Filter className="w-10 h-10 text-gray-200 mx-auto mb-3" />
                      <p className="text-sm font-semibold text-gray-900">
                        No bookings
                      </p>
                      <p className="text-xs text-gray-500">Adjust filters</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* FIXED MODAL UI */}
      {showPaymentModal && selectedBooking && (
        <div className="fixed inset-0 z-100 flex items-center justify-center p-4">
          {/* Subtle blurred overlay */}
          <div
            className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm transition-opacity"
            onClick={handleClosePaymentModal}
          ></div>

          <div className="relative bg-white rounded-3xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-hidden flex flex-col animate-in fade-in zoom-in duration-200">
            {/* Modal Header - Clean & Modern */}
            <div className="px-8 pt-8 pb-4 flex items-start justify-between">
              <div>
                <h2 className="text-2xl font-bold text-gray-900">
                  Submit Payment
                </h2>
                <p className="text-gray-500 text-sm mt-1">
                  Ref:{" "}
                  <span className="font-mono font-medium text-emerald-600">
                    {selectedBooking.bookingNumber}
                  </span>
                </p>
              </div>
              <button
                onClick={handleClosePaymentModal}
                className="p-2 bg-gray-50 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-full transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-8 py-4">
              {/* Amount Display */}
              <div className="bg-emerald-50 rounded-2xl p-6 mb-6">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-center">
                  <div>
                    <p className="text-emerald-600 text-xs font-bold uppercase tracking-wider mb-1">
                      Original Total
                    </p>
                    <p className="text-2xl font-black text-emerald-900">
                      PKR{" "}
                      {selectedBooking.pricing?.totalPrice?.toLocaleString()}
                    </p>
                  </div>
                  <div>
                    <p className="text-amber-600 text-xs font-bold uppercase tracking-wider mb-1">
                      Discount
                    </p>
                    <p className="text-2xl font-black text-amber-900">
                      PKR {selectedBookingDiscountTotal.toLocaleString()}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-600 text-xs font-bold uppercase tracking-wider mb-1">
                      After Discount
                    </p>
                    <p className="text-2xl font-black text-slate-900">
                      PKR {selectedBookingAfterDiscountTotal.toLocaleString()}
                    </p>
                  </div>
                </div>
              </div>

              {/* Payment History - Compact */}
              {selectedBooking.paymentStatus?.paymentHistory?.length > 0 && (
                <div className="mb-6">
                  <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">
                    Previous History
                  </h3>
                  <div className="space-y-2">
                    {selectedBooking.paymentStatus.paymentHistory.map(
                      (payment, idx) => (
                        <div
                          key={idx}
                          className="rounded-xl border border-gray-100 bg-gray-50/50 overflow-hidden"
                        >
                          <div className="flex items-center justify-between p-3">
                            <div className="text-sm flex-1">
                              <p className="font-bold text-gray-800">
                                PKR {payment.amount?.toLocaleString()}
                              </p>
                              <p className="text-[10px] text-gray-500">
                                {new Date(
                                  payment.paymentDate,
                                ).toLocaleDateString()}{" "}
                                • {payment.method}
                              </p>
                            </div>
                            <span
                              className={`text-[10px] font-bold px-2 py-1 rounded-md ${
                                payment.paymentStatus === "Approved" ||
                                payment.paymentStatus === "Received"
                                  ? "bg-emerald-100 text-emerald-700"
                                  : payment.paymentStatus === "Pending"
                                    ? "bg-blue-100 text-blue-700"
                                    : payment.paymentStatus === "Rejected"
                                      ? "bg-red-100 text-red-700"
                                      : "bg-amber-100 text-amber-700"
                              }`}
                            >
                              {payment.paymentStatus === "Pending"
                                ? "Pending Review"
                                : payment.paymentStatus === "Received"
                                  ? "Approved"
                                  : payment.paymentStatus || "Pending"}
                            </span>
                          </div>
                          {payment.paymentStatus === "Rejected" &&
                            payment.rejectionReason && (
                              <div className="px-3 pb-3 pt-1">
                                <div className="bg-red-50 border border-red-200 rounded-lg p-2">
                                  <p className="text-[10px] font-semibold text-red-700 uppercase tracking-wider mb-1">
                                    Rejection Reason:
                                  </p>
                                  <p className="text-xs text-red-800">
                                    {payment.rejectionReason}
                                  </p>
                                </div>
                              </div>
                            )}
                          {(payment.paymentStatus === "Approved" ||
                            payment.paymentStatus === "Received") &&
                            payment.approvalProofFile && (
                              <div className="px-3 pb-3 pt-1">
                                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2">
                                  <p className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wider mb-1">
                                    Approval Proof:
                                  </p>
                                  <a
                                    href={payment.approvalProofFile}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex items-center gap-2 text-xs text-emerald-600 hover:text-emerald-800 font-medium"
                                  >
                                    <svg
                                      className="w-4 h-4"
                                      fill="none"
                                      stroke="currentColor"
                                      viewBox="0 0 24 24"
                                    >
                                      <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                                      />
                                      <path
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth={2}
                                        d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                                      />
                                    </svg>
                                    View Proof Document
                                  </a>
                                </div>
                              </div>
                            )}
                        </div>
                      ),
                    )}
                  </div>
                </div>
              )}

              {/* Visa Status Details */}
              {selectedBooking.visaStatus?.status &&
                selectedBooking.visaStatus.status !== "Not Applied" && (
                  <div className="mb-6">
                    <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">
                      Visa Status
                    </h3>
                    <div className="rounded-xl border border-gray-100 bg-gray-50/50 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-gray-600 font-medium">
                          Status:
                        </span>
                        <span
                          className={`px-2 py-1 rounded-full text-xs font-bold ${
                            selectedBooking.visaStatus.status === "Approved"
                              ? "bg-blue-50 text-blue-700"
                              : selectedBooking.visaStatus.status === "Rejected"
                                ? "bg-red-50 text-red-700"
                                : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          {selectedBooking.visaStatus.status}
                        </span>
                      </div>
                      {selectedBooking.visaStatus.applicationNumber && (
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-600 font-medium">
                            Application No:
                          </span>
                          <span className="text-xs text-gray-800 font-semibold">
                            {selectedBooking.visaStatus.applicationNumber}
                          </span>
                        </div>
                      )}
                      {selectedBooking.visaStatus.approvalDate && (
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-600 font-medium">
                            Approval Date:
                          </span>
                          <span className="text-xs text-gray-800 font-semibold">
                            {new Date(
                              selectedBooking.visaStatus.approvalDate,
                            ).toLocaleDateString()}
                          </span>
                        </div>
                      )}
                      {selectedBooking.visaStatus.notes && (
                        <div className="pt-2 border-t border-gray-200">
                          <p className="text-[10px] font-semibold text-gray-600 uppercase tracking-wider mb-1">
                            Notes:
                          </p>
                          <p className="text-xs text-gray-700">
                            {selectedBooking.visaStatus.notes}
                          </p>
                        </div>
                      )}
                      {selectedBooking.visaStatus.approvalDocument && (
                        <div className="pt-2">
                          <a
                            href={selectedBooking.visaStatus.approvalDocument}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-2 text-xs text-blue-600 hover:text-blue-800 font-medium"
                          >
                            <svg
                              className="w-4 h-4"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                              />
                            </svg>
                            View Visa Document
                          </a>
                        </div>
                      )}
                    </div>
                  </div>
                )}

              {/* Hotel Status Details */}
              {selectedBooking.hotelStatus?.status &&
                selectedBooking.hotelStatus.status !== "Not Booked" && (
                  <div className="mb-6">
                    <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-3">
                      Hotel Status
                    </h3>
                    <div className="rounded-xl border border-gray-100 bg-gray-50/50 p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-gray-600 font-medium">
                          Status:
                        </span>
                        <span
                          className={`px-2 py-1 rounded-full text-xs font-bold ${
                            selectedBooking.hotelStatus.status === "Confirmed"
                              ? "bg-purple-50 text-purple-700"
                              : selectedBooking.hotelStatus.status ===
                                  "Cancelled"
                                ? "bg-red-50 text-red-700"
                                : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          {selectedBooking.hotelStatus.status}
                        </span>
                      </div>
                      {selectedBooking.hotelStatus.confirmationNumber && (
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-600 font-medium">
                            Confirmation No:
                          </span>
                          <span className="text-xs text-gray-800 font-semibold">
                            {selectedBooking.hotelStatus.confirmationNumber}
                          </span>
                        </div>
                      )}
                      {selectedBooking.hotelStatus.bookingDate && (
                        <div className="flex items-center justify-between">
                          <span className="text-xs text-gray-600 font-medium">
                            Booking Date:
                          </span>
                          <span className="text-xs text-gray-800 font-semibold">
                            {new Date(
                              selectedBooking.hotelStatus.bookingDate,
                            ).toLocaleDateString()}
                          </span>
                        </div>
                      )}
                      {selectedBooking.hotelStatus.notes && (
                        <div className="pt-2 border-t border-gray-200">
                          <p className="text-[10px] font-semibold text-gray-600 uppercase tracking-wider mb-1">
                            Notes:
                          </p>
                          <p className="text-xs text-gray-700">
                            {selectedBooking.hotelStatus.notes}
                          </p>
                        </div>
                      )}
                      {selectedBooking.hotelStatus.confirmationDocument && (
                        <div className="pt-2">
                          <a
                            href={
                              selectedBooking.hotelStatus.confirmationDocument
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-2 text-xs text-purple-600 hover:text-purple-800 font-medium"
                          >
                            <svg
                              className="w-4 h-4"
                              fill="none"
                              stroke="currentColor"
                              viewBox="0 0 24 24"
                            >
                              <path
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeWidth={2}
                                d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"
                              />
                            </svg>
                            View Hotel Confirmation
                          </a>
                        </div>
                      )}
                    </div>
                  </div>
                )}

              {/* Form Controls */}
              <form onSubmit={handleSubmitPayment} className="space-y-5">
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-gray-700 ml-1">
                      Amount *
                    </label>
                    <input
                      type="number"
                      required
                      readOnly
                      value={paymentForm.amount}
                      className="w-full px-4 py-3 bg-gray-100 border border-gray-300 rounded-xl text-sm font-bold text-gray-900 cursor-not-allowed"
                      placeholder="0.00"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-gray-700 ml-1">
                      Method *
                    </label>
                    <select
                      required
                      value={paymentForm.method}
                      onChange={(e) =>
                        setPaymentForm({
                          ...paymentForm,
                          method: e.target.value,
                        })
                      }
                      className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all outline-none text-sm"
                    >
                      <option value="">Select</option>
                      {/* <option value="Cash">Cash</option> */}
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Online">Online</option>
                      <option value="Credit Card">Credit Card</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 ml-1">
                    Receipt Number
                  </label>
                  <input
                    type="text"
                    value={paymentForm.receiptNumber}
                    onChange={(e) =>
                      setPaymentForm({
                        ...paymentForm,
                        receiptNumber: e.target.value,
                      })
                    }
                    className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all outline-none text-sm"
                    placeholder="TRX-123456"
                  />
                </div>

                {/* Bank Dropdown */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 ml-1">
                    Select Bank *
                  </label>
                  <select
                    required
                    value={paymentForm.selectedBankId}
                    onChange={(e) =>
                      setPaymentForm({
                        ...paymentForm,
                        selectedBankId: e.target.value,
                      })
                    }
                    className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all outline-none text-sm"
                  >
                    <option value="">Select Bank</option>
                    {bankAccounts.map((bank) => (
                      <option key={bank._id} value={bank._id}>
                        {bank.account_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-gray-700 ml-1">
                    Upload Proof *
                  </label>
                  <label
                    htmlFor="receipt-upload"
                    className="group flex flex-col items-center justify-center p-6 border-2 border-dashed border-gray-200 rounded-2xl hover:border-emerald-500 hover:bg-emerald-50/30 transition-all cursor-pointer"
                  >
                    <Upload className="w-8 h-8 text-gray-300 group-hover:text-emerald-500 mb-2" />
                    <span className="text-sm font-medium text-gray-600 group-hover:text-emerald-700">
                      {receiptFile ? receiptFile.name : "Choose receipt file"}
                    </span>
                    <input
                      type="file"
                      required
                      accept="image/*,application/pdf"
                      onChange={(e) =>
                        setReceiptFile(e.target.files?.[0] || null)
                      }
                      className="hidden"
                      id="receipt-upload"
                    />
                  </label>
                </div>

                <div className="flex gap-3 pt-4 pb-8">
                  <button
                    type="button"
                    onClick={handleClosePaymentModal}
                    className="flex-1 px-6 py-3.5 text-gray-600 font-bold text-sm hover:bg-gray-100 rounded-xl transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingPayment}
                    className="flex-2 px-6 py-3.5 bg-emerald-600 text-white font-bold text-sm rounded-xl hover:bg-emerald-700 shadow-lg shadow-emerald-200 transition-all disabled:opacity-50"
                  >
                    {submittingPayment ? "Processing..." : "Confirm Payment"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* BOOKING DETAILS MODAL */}
      {showDetailsModal && selectedBooking && (
        <div className="fixed inset-0 z-100 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-gray-900/40 backdrop-blur-sm transition-opacity"
            onClick={handleCloseDetailsModal}
          ></div>

          <div className="relative bg-white rounded-3xl shadow-2xl max-w-5xl w-full max-h-[90vh] overflow-hidden flex flex-col">
            {/* Header */}
            <div className="px-8 py-6 flex items-start justify-between bg-linear-to-r from-slate-900 via-slate-800 to-emerald-800">
              <div>
                <h2 className="text-2xl font-bold text-white">
                  {selectedBooking.bookingNumber}
                </h2>
                <p className="text-slate-200 text-sm mt-1">
                  {selectedBooking.packageName} | Booked on{" "}
                  {formatDate(selectedBooking.createdAt)}
                </p>
              </div>
              <button
                onClick={handleCloseDetailsModal}
                className="p-2 bg-white/10 text-white hover:bg-white/20 rounded-full transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-8 py-6 space-y-6">
              {/* Package Info */}
              <div className="bg-gray-50 rounded-2xl p-4 border border-gray-100">
                <h3 className="text-lg font-bold text-gray-900 mb-3 flex items-center gap-2">
                  <CalendarDays className="h-5 w-5 text-emerald-600" />
                  Package Information
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                  <div>
                    <p className="text-gray-500 text-xs font-semibold uppercase">
                      Package
                    </p>
                    <p className="font-semibold text-gray-900">
                      {selectedBooking.packageName}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-500 text-xs font-semibold uppercase">
                      Booked On
                    </p>
                    <p className="font-semibold text-gray-900">
                      {formatDateTime(selectedBooking.createdAt)}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-500 text-xs font-semibold uppercase">
                      Passengers
                    </p>
                    <p className="font-semibold text-gray-900">
                      {selectedBooking.passengerCount?.total ||
                        selectedBooking.passengers?.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-500 text-xs font-semibold uppercase">
                      Booking Status
                    </p>
                    <span
                      className={`inline-block px-2 py-1 rounded-full border text-xs font-medium ${getStatusBadgeClass(
                        selectedBooking.overallStatus,
                      )}`}
                    >
                      {selectedBooking.overallStatus}
                    </span>
                  </div>
                  {/* <div>
                    <p className="text-gray-500 text-xs font-semibold uppercase">
                      Original Total
                    </p>
                    <p className="font-bold text-gray-900">
                      {formatMoney(
                        selectedBooking.pricing?.totalPrice,
                        selectedBooking.pricing?.currency,
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-500 text-xs font-semibold uppercase">
                      Discount
                    </p>
                    <p className="font-bold text-amber-700">
                      {formatMoney(
                        selectedBookingDiscountTotal,
                        selectedBooking.pricing?.currency,
                      )}
                    </p>
                  </div> */}
                  <div>
                    <p className="text-gray-500 text-xs font-semibold uppercase">
                      Payable
                    </p>
                    <p className="font-bold text-emerald-700">
                      {formatMoney(
                        selectedBookingAfterDiscountTotal,
                        selectedBooking.pricing?.currency,
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-500 text-xs font-semibold uppercase">
                      Remaining
                    </p>
                    <p className="font-bold text-red-700">
                      {formatMoney(
                        getPayableRemainingAmount(selectedBooking),
                        selectedBooking.pricing?.currency,
                      )}
                    </p>
                  </div>
                </div>
              </div>

              {isOnHoldBooking(selectedBooking) && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                  <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
                    <div>
                      <h3 className="text-lg font-bold text-amber-900 flex items-center gap-2">
                        <Clock className="w-5 h-5" />
                        Booking Expiry Time
                      </h3>
                      {timers[selectedBooking._id]?.expired ? (
                        <p className="mt-2 text-sm font-bold text-red-600">
                          EXPIRED
                        </p>
                      ) : (
                        <div className="mt-3 flex items-center gap-2">
                          {[
                            {
                              label: "HOURS",
                              value: timers[selectedBooking._id]?.hours || 0,
                            },
                            {
                              label: "MINS",
                              value: timers[selectedBooking._id]?.minutes || 0,
                            },
                            {
                              label: "SECS",
                              value: timers[selectedBooking._id]?.seconds || 0,
                            },
                          ].map((item) => (
                            <div
                              key={item.label}
                              className="min-w-14 rounded-lg bg-white px-3 py-2 text-center shadow-sm"
                            >
                              <div className="text-xl font-black leading-none text-gray-900">
                                {String(item.value).padStart(2, "0")}
                              </div>
                              <div className="mt-1 text-[10px] font-bold text-amber-700">
                                {item.label}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      <p className="mt-2 text-xs font-medium text-amber-800">
                        Expires at: {formatDateTime(selectedBooking.expiresAt)}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <h3 className="text-lg font-bold text-gray-900 mb-3 flex items-center gap-2">
                  <Users className="w-5 h-5 text-blue-600" />
                  Passengers ({selectedBooking.passengers?.length || 0})
                  <span className="text-xs font-semibold text-gray-500">
                    A:{selectedBooking.passengerCount?.adults || 0} C:
                    {selectedBooking.passengerCount?.children || 0} I:
                    {selectedBooking.passengerCount?.infants || 0}
                  </span>
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(selectedBooking.passengers || []).map((passenger, idx) => (
                    <div
                      key={`${passenger.passport || passenger.givenName}-${idx}`}
                      className="rounded-xl border border-gray-100 bg-gray-50 p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-bold text-gray-900">
                            {[
                              passenger.title,
                              passenger.givenName,
                              passenger.surName,
                            ]
                              .filter(Boolean)
                              .join(" ") || "Passenger"}
                          </p>
                          <p className="text-xs text-gray-500 mt-0.5">
                            {[passenger.type, passenger.nationality]
                              .filter(Boolean)
                              .join(" | ")}
                          </p>
                        </div>
                        <span className="rounded-full border border-blue-100 bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700">
                          {passenger.type || "N/A"}
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <p className="font-semibold uppercase text-gray-400">
                            Passport
                          </p>
                          <p className="font-semibold text-gray-800">
                            {passenger.passport || "N/A"}
                          </p>
                        </div>
                        <div>
                          <p className="font-semibold uppercase text-gray-400">
                            DOB
                          </p>
                          <p className="font-semibold text-gray-800">
                            {formatDate(passenger.dateOfBirth)}
                          </p>
                        </div>
                        <div>
                          <p className="font-semibold uppercase text-gray-400">
                            Discount
                          </p>
                          <p className="font-semibold text-emerald-700">
                            {formatMoney(
                              passenger.discount,
                              selectedBooking.pricing?.currency,
                            )}
                          </p>
                        </div>
                        {passenger.documentUrl && (
                          <a
                            href={passenger.documentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-blue-600 hover:text-blue-800"
                          >
                            View Document
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment Status & History */}
              <div className="rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4">
                <h3 className="text-lg font-bold text-gray-900 mb-3 flex items-center gap-2">
                  <CreditCard className="w-5 h-5 text-emerald-600" />
                  Payment Status
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-4">
                  <div className="rounded-xl bg-white p-3 border border-emerald-100">
                    <p className="text-xs font-bold uppercase text-gray-400">
                      Status
                    </p>
                    <span
                      className={`mt-1 inline-block rounded-full border px-2 py-1 text-xs font-bold ${getStatusBadgeClass(
                        selectedBooking.paymentStatus?.status,
                      )}`}
                    >
                      {selectedBooking.paymentStatus?.status || "N/A"}
                    </span>
                  </div>
                  <div className="rounded-xl bg-white p-3 border border-emerald-100">
                    <p className="text-xs font-bold uppercase text-gray-400">
                      Paid
                    </p>
                    <p className="mt-1 font-bold text-emerald-700">
                      {formatMoney(
                        selectedBooking.paymentStatus?.paidAmount,
                        selectedBooking.pricing?.currency,
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white p-3 border border-emerald-100">
                    <p className="text-xs font-bold uppercase text-gray-400">
                      Total
                    </p>
                    <p className="mt-1 font-bold text-gray-900">
                      {formatMoney(
                        selectedBookingAfterDiscountTotal,
                        selectedBooking.pricing?.currency,
                      )}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white p-3 border border-emerald-100">
                    <p className="text-xs font-bold uppercase text-gray-400">
                      Remaining
                    </p>
                    <p className="mt-1 font-bold text-red-700">
                      {formatMoney(
                        getPayableRemainingAmount(selectedBooking),
                        selectedBooking.pricing?.currency,
                      )}
                    </p>
                  </div>
                </div>
                {selectedPaymentHistory.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-gray-500">
                      Payment History
                    </p>
                    {selectedPaymentHistory.map((payment, idx) => (
                      <div
                        key={`${payment.receiptNumber || "payment"}-${idx}`}
                        className="rounded-xl border border-gray-100 bg-white p-3"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                          <div>
                            <p className="font-bold text-gray-900">
                              {formatMoney(
                                payment.amount,
                                selectedBooking.pricing?.currency,
                              )}
                            </p>
                            <p className="text-xs text-gray-500">
                              {[payment.method, payment.receiptNumber]
                                .filter(Boolean)
                                .join(" | ") || "Payment details N/A"}
                            </p>
                            <p className="text-xs text-gray-500">
                              {formatDateTime(
                                payment.paymentDate || payment.createdAt,
                              )}
                            </p>
                          </div>
                          <span
                            className={`w-fit rounded-full border px-2 py-1 text-xs font-bold ${getStatusBadgeClass(
                              payment.paymentStatus,
                            )}`}
                          >
                            {payment.paymentStatus === "Received"
                              ? "Approved"
                              : payment.paymentStatus || "Pending"}
                          </span>
                        </div>
                        {payment.rejectionReason && (
                          <p className="mt-2 rounded-lg bg-red-50 p-2 text-xs font-medium text-red-700">
                            Rejection: {payment.rejectionReason}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap gap-3 text-xs font-semibold">
                          {payment.receiptFile && (
                            <a
                              href={payment.receiptFile}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 hover:text-blue-800"
                            >
                              View Receipt
                            </a>
                          )}
                          {payment.approvalProofFile && (
                            <a
                              href={payment.approvalProofFile}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-emerald-600 hover:text-emerald-800"
                            >
                              View Approval Proof
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-xl bg-white p-3 text-sm font-medium text-gray-500 border border-emerald-100">
                    No payment history submitted yet.
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-blue-100 bg-blue-50/50 p-4">
                {/* <h3 className="text-lg font-bold text-gray-900 mb-3 flex items-center gap-2">
                  <Plane className="w-5 h-5 text-blue-600" />
                  Package Travel Details
                </h3>
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex w-fit rounded-full border px-3 py-1 text-xs font-bold ${selectedPackageSource.className}`}
                  >
                    {selectedPackageSource.label}
                  </span>
                  {selectedBooking.packageSource === "travel-network" && (
                    <span className="inline-flex w-fit rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-bold text-slate-600">
                      TNT Booking: {selectedTravelNetworkBookingId || "Pending / N/A"}
                    </span>
                  )}
                </div> */}
                {loadingDetailsData && (
                  <div className="mb-4 rounded-xl border border-blue-100 bg-white p-3 text-sm font-semibold text-blue-700">
                    Loading package flights and hotels...
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                  <div className="rounded-xl bg-white p-3 border border-blue-100">
                    <p className="text-xs font-bold uppercase text-gray-400">
                      Room Type
                    </p>
                    <p className="mt-1 font-bold text-gray-900 capitalize">
                      {selectedBooking.roomType || "N/A"}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white p-3 border border-blue-100">
                    <p className="text-xs font-bold uppercase text-gray-400">
                      Duration
                    </p>
                    <p className="mt-1 font-bold text-gray-900">
                      {selectedPackageDetails?.days
                        ? `${selectedPackageDetails.days} days`
                        : "N/A"}
                    </p>
                  </div>
                </div>

                {selectedPackageFlights.length > 0 && (
                  <div className="mb-4">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-blue-700">
                      Flights
                    </p>
                    <div className="space-y-2">
                      {selectedPackageFlights.map((flight, idx) => (
                        <div
                          key={`${flight.flightNo || "flight"}-${idx}`}
                          className="rounded-xl border border-blue-100 bg-white p-3"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                            <p className="font-bold text-gray-900">
                              {flight.flightNo ||
                                flight.flightNumber ||
                                "Flight N/A"}
                              {flight.airline || flight.airlineName
                                ? ` | ${flight.airline || flight.airlineName}`
                                : ""}
                            </p>
                            <span className="w-fit rounded-full bg-blue-50 px-2 py-1 text-xs font-bold text-blue-700">
                              {flight.sectorFrom ||
                                flight.originCode ||
                                flight.origin ||
                                "N/A"}{" "}
                              to{" "}
                              {flight.sectorTo ||
                                flight.destinationCode ||
                                flight.destination ||
                                "N/A"}
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-gray-600">
                            <span>
                              Dep:{" "}
                              {formatDate(
                                flight.depDate ||
                                  flight.departureDate ||
                                  flight.flightDate,
                              )}{" "}
                              {flight.depTime || flight.departureTime || ""}
                            </span>
                            <span>
                              Arr:{" "}
                              {formatDate(flight.arrDate || flight.arrivalDate)}{" "}
                              {flight.arrTime || flight.arrivalTime || ""}
                            </span>
                            {flight.baggage && (
                              <span>Bag: {flight.baggage}</span>
                            )}
                            {flight.meal && <span>Meal: {flight.meal}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!loadingDetailsData && selectedPackageFlights.length === 0 && (
                  <div className="mb-4 rounded-xl border border-blue-100 bg-white p-3 text-sm font-medium text-slate-500">
                    {selectedBooking.packageSource === "travel-network"
                      ? "Flight details are not available in the stored Travel Network package."
                      : "Flight details are not available for this package."}
                  </div>
                )}

                {selectedPackageHotels.length > 0 && (
                  <div className="mb-4">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-blue-700">
                      Hotels
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {selectedPackageHotels.map((hotel, idx) => (
                        <div
                          key={`${hotel.name || "hotel"}-${idx}`}
                          className="rounded-xl border border-blue-100 bg-white p-3"
                        >
                          <p className="font-bold text-gray-900">
                            {hotel.name || "Hotel N/A"}
                          </p>
                          <p className="text-xs font-medium text-gray-500">
                            {[
                              hotel.location?.city,
                              hotel.location?.distance
                                ? `${hotel.location.distance}`
                                : "",
                              `${hotel.nightCount || hotel.nights || 0} nights`,
                            ]
                              .filter(Boolean)
                              .join(" | ")}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!loadingDetailsData && selectedPackageHotels.length === 0 && (
                  <div className="mb-4 rounded-xl border border-blue-100 bg-white p-3 text-sm font-medium text-slate-500">
                    {selectedBooking.packageSource === "travel-network"
                      ? "Hotel details are not available in the stored Travel Network package."
                      : "Hotel details are not available for this package."}
                  </div>
                )}

                {selectedPackageTransports.length > 0 && (
                  <div className="mb-4">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wide text-blue-700">
                      Transport
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {selectedPackageTransports.map((transport, idx) => (
                        <div
                          key={`${transport.route || "transport"}-${idx}`}
                          className="rounded-xl border border-blue-100 bg-white p-3"
                        >
                          <p className="font-bold text-gray-900">
                            {transport.route || "Route N/A"}
                          </p>
                          <p className="text-xs font-medium text-gray-500">
                            {transport.transportType ||
                              transport.type ||
                              "Transport details N/A"}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedPackageVisa && (
                  <div className="rounded-xl border border-blue-100 bg-white p-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-blue-700">
                      Package Visa
                    </p>
                    <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                      <div>
                        <p className="text-xs font-bold uppercase text-gray-400">
                          Type
                        </p>
                        <p className="font-bold text-gray-900">
                          {selectedPackageVisa.visaType || "N/A"}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs font-bold uppercase text-gray-400">
                          Price
                        </p>
                        <p className="font-bold text-gray-900">
                          {formatMoney(selectedPackageVisa.sellingPrice)}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Visa Status */}
              {selectedBooking.visaStatus?.status &&
                selectedBooking.visaStatus.status !== "Not Applied" && (
                  <div>
                    <h3 className="text-lg font-bold text-gray-900 mb-3 flex items-center gap-2">
                      <FileCheck className="w-5 h-5 text-blue-600" />
                      Visa Status
                    </h3>
                    <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-gray-700">
                          Status:
                        </span>
                        <span
                          className={`px-3 py-1 rounded-full text-sm font-bold ${
                            selectedBooking.visaStatus.status === "Approved"
                              ? "bg-blue-600 text-white"
                              : selectedBooking.visaStatus.status === "Rejected"
                                ? "bg-red-600 text-white"
                                : "bg-amber-600 text-white"
                          }`}
                        >
                          {selectedBooking.visaStatus.status}
                        </span>
                      </div>
                      {selectedBooking.visaStatus.applicationNumber && (
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-gray-700">
                            Application Number:
                          </span>
                          <span className="text-sm font-bold text-gray-900">
                            {selectedBooking.visaStatus.applicationNumber}
                          </span>
                        </div>
                      )}
                      {selectedBooking.visaStatus.approvalDate && (
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-gray-700">
                            Approval Date:
                          </span>
                          <span className="text-sm font-bold text-gray-900">
                            {new Date(
                              selectedBooking.visaStatus.approvalDate,
                            ).toLocaleDateString()}
                          </span>
                        </div>
                      )}
                      {selectedBooking.visaStatus.notes && (
                        <div className="pt-3 border-t border-blue-300">
                          <p className="text-xs font-semibold text-blue-900 uppercase mb-1">
                            Notes:
                          </p>
                          <p className="text-sm text-gray-800">
                            {selectedBooking.visaStatus.notes}
                          </p>
                        </div>
                      )}
                      {selectedBooking.visaStatus.approvalDocument && (
                        <a
                          href={selectedBooking.visaStatus.approvalDocument}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 text-sm text-blue-700 hover:text-blue-900 font-medium pt-2"
                        >
                          <FileCheck className="w-4 h-4" />
                          View Visa Document
                        </a>
                      )}
                    </div>
                  </div>
                )}

              {/* Hotel Status */}
              {selectedBooking.hotelStatus?.status &&
                selectedBooking.hotelStatus.status !== "Not Booked" && (
                  <div>
                    <h3 className="text-lg font-bold text-gray-900 mb-3 flex items-center gap-2">
                      <Building className="w-5 h-5 text-purple-600" />
                      Hotel Status
                    </h3>
                    <div className="rounded-xl border border-purple-200 bg-purple-50 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-gray-700">
                          Status:
                        </span>
                        <span
                          className={`px-3 py-1 rounded-full text-sm font-bold ${
                            selectedBooking.hotelStatus.status === "Confirmed"
                              ? "bg-purple-600 text-white"
                              : selectedBooking.hotelStatus.status ===
                                  "Cancelled"
                                ? "bg-red-600 text-white"
                                : "bg-amber-600 text-white"
                          }`}
                        >
                          {selectedBooking.hotelStatus.status}
                        </span>
                      </div>
                      {selectedBooking.hotelStatus.confirmationNumber && (
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-gray-700">
                            Confirmation Number:
                          </span>
                          <span className="text-sm font-bold text-gray-900">
                            {selectedBooking.hotelStatus.confirmationNumber}
                          </span>
                        </div>
                      )}
                      {selectedBooking.hotelStatus.bookingDate && (
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-gray-700">
                            Booking Date:
                          </span>
                          <span className="text-sm font-bold text-gray-900">
                            {new Date(
                              selectedBooking.hotelStatus.bookingDate,
                            ).toLocaleDateString()}
                          </span>
                        </div>
                      )}
                      {selectedBooking.hotelStatus.notes && (
                        <div className="pt-3 border-t border-purple-300">
                          <p className="text-xs font-semibold text-purple-900 uppercase mb-1">
                            Notes:
                          </p>
                          <p className="text-sm text-gray-800">
                            {selectedBooking.hotelStatus.notes}
                          </p>
                        </div>
                      )}
                      {selectedBooking.hotelStatus.confirmationDocument && (
                        <a
                          href={
                            selectedBooking.hotelStatus.confirmationDocument
                          }
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 text-sm text-purple-700 hover:text-purple-900 font-medium pt-2"
                        >
                          <Building className="w-4 h-4" />
                          View Hotel Confirmation
                        </a>
                      )}
                    </div>
                  </div>
                )}
            </div>

            {/* Footer */}
            <div className="px-8 py-4 border-t border-gray-200 bg-gray-50 flex justify-end gap-3">
              {/* <button
                onClick={() => handlePrintTicket(selectedBooking)}
                disabled={printingTicketId === selectedBooking._id}
                className="px-6 py-2.5 bg-slate-100 text-slate-700 rounded-xl font-semibold hover:bg-slate-200 transition-all flex items-center gap-2 disabled:opacity-60"
              >
                <Printer className="w-4 h-4" />
                {printingTicketId === selectedBooking._id
                  ? "Printing..."
                  : "Print Ticket"}
              </button> */}
              <button
                onClick={handleCloseDetailsModal}
                className="px-6 py-2.5 bg-gray-200 text-gray-700 rounded-xl font-semibold hover:bg-gray-300 transition-all"
              >
                Close
              </button>
              {selectedBooking.paymentStatus?.status !== "Approved" &&
                !(
                  selectedBooking.paymentStatus?.status === "Pending" &&
                  selectedBooking.paymentStatus?.amount > 0
                ) && (
                  <button
                    onClick={() => {
                      handleCloseDetailsModal();
                      handleOpenPaymentModal(selectedBooking);
                    }}
                    className="px-6 py-2.5 bg-emerald-600 text-white rounded-xl font-semibold hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-200 flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    {selectedBooking.paymentStatus?.status === "Rejected"
                      ? "Retry Payment"
                      : "Submit Payment"}
                  </button>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
