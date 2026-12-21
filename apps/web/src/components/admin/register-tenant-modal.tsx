"use client";

import React, { useState, useCallback, useEffect } from "react";
import {
  X,
  ChevronRight,
  ChevronLeft,
  Lock,
  Store,
  MapPin,
  CheckCircle,
  AlertTriangle,
  Mail,
  Phone,
  RefreshCw,
  Eye,
  EyeOff,
  Building2,
  Copy,
  FileDown,
} from "lucide-react";
import { registerTenantAction, checkEmailExists } from "@/app/actions/tenant";
import { getAvailableSlots } from "@/app/actions/space-slot";
import { useDraft } from "@/lib/drafts/use-draft";
import { DraftNote } from "@/components/drafts/draft-note";
import clsx from "clsx";
import { EditableSelect } from "@/components/editable-select";

// ── PDF Voucher Generator (browser-native, zero-dependency) ──────────────────
// Registration Voucher PDF utility is now managed in @/utils/report-generator.ts

// ── Mock available slots ────────────────────────────────────────
const AVAILABLE_SLOTS = [
  { id: "GF-A01", label: "Ground Floor A-01", basePrice: 12000 },
  { id: "GF-A02", label: "Ground Floor A-02", basePrice: 14500 },
  { id: "L1-105", label: "Level 1 – Unit 105", basePrice: 15000 },
  { id: "L1-108", label: "Level 1 – Unit 108", basePrice: 18500 },
  { id: "L2-210", label: "Level 2 – Unit 210", basePrice: 11000 },
  { id: "L3-308", label: "Level 3 – Unit 308", basePrice: 9500 },
  { id: "EVT-C1", label: "Event Center C-1", basePrice: 45000 },
];

interface AvailableSlot {
  id: string;
  unit_id: string;
  status: string;
  sqm_size: number;
  base_rent: number;
}

const CATEGORIES = [
  "Food & Beverage",
  "Fashion & Apparel",
  "Electronics & Tech",
  "Health & Wellness",
  "Beauty & Cosmetics",
  "Services",
  "Books & Hobbies",
  "Other",
];

function generatePassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const all = upper + lower + digits;
  const rand = (s: string) => s[Math.floor(Math.random() * s.length)];
  const base = [rand(upper), rand(lower), rand(digits)];
  for (let i = 0; i < 5; i++) base.push(rand(all));
  return base.sort(() => Math.random() - 0.5).join("");
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (tenantName: string, slotId: string) => void;
}

const STEPS = [
  { key: 1, label: "Credentials", sub: "Login Access", icon: Lock },
  { key: 2, label: "Store Info", sub: "Business Profile", icon: Store },
  { key: 3, label: "Slot & Rent", sub: "Revenue Link", icon: MapPin },
] as const;

export function RegisterTenantModal({ isOpen, onClose, onSuccess }: Props) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [isLoading, setIsLoading] = useState(false);
  const [isCheckingEmail, setIsCheckingEmail] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [availableSlots, setAvailableSlots] = useState<AvailableSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);

  const [email, setEmail] = useState("");
  const [confirmEmail, setConfirm] = useState("");
  const [tempPass, setTempPass] = useState("WelcomeSR2026");
  /** The customer account that becomes the tenant account, for the checked email. */
  const [reuse, setReuse] = useState<{ email: string; name: string; unit: AvailableSlot | null } | null>(null);
  const reusing = reuse?.email === email.trim().toLowerCase() ? reuse : null;
  /** The unit from their approved reservation is the only one they can get. */
  const approvedUnit = reusing?.unit ?? null;

  const [shopName, setShopName] = useState("");
  const [category, setCategory] = useState("");
  const [phone, setPhone] = useState("");

  const [slotId, setSlotId] = useState("");
  const [rentCost, setRentCost] = useState<number | "">("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  // The temporary password is never kept on this device.
  const draft = useDraft({
    form: "admin.register-tenant",
    enabled: isOpen && !successMsg,
    value: { email, confirmEmail, shopName, category, phone, slotId, rentCost, startDate, endDate },
    initial: {
      email: "",
      confirmEmail: "",
      shopName: "",
      category: "",
      phone: "",
      slotId: "",
      rentCost: "" as number | "",
      startDate: "",
      endDate: "",
    },
    onRestore: (saved) => {
      setEmail(saved.email);
      setConfirm(saved.confirmEmail);
      setShopName(saved.shopName);
      setCategory(saved.category);
      setPhone(saved.phone);
      setSlotId(saved.slotId);
      setRentCost(saved.rentCost);
      setStartDate(saved.startDate);
      setEndDate(saved.endDate);
      if (!saved.email) setStep(1);
    },
  });

  // Fetch available slots when modal opens
  useEffect(() => {
    if (isOpen) {
      loadAvailableSlots();
    }
  }, [isOpen]);

  const loadAvailableSlots = async () => {
    setSlotsLoading(true);
    const result = await getAvailableSlots();
    if (result.success && result.data) {
      setAvailableSlots(result.data);
    } else {
      // Fallback to mock slots if API fails
      setAvailableSlots(
        AVAILABLE_SLOTS.map((s) => ({
          id: s.id,
          unit_id: s.id,
          status: "AVAILABLE",
          sqm_size: 50,
          base_rent: s.basePrice,
        })),
      );
    }
    setSlotsLoading(false);
  };

  const slotChoices = approvedUnit ? [approvedUnit] : availableSlots;
  const selectedSlot = slotChoices.find((s) => s.unit_id === slotId);

  const handleSlotChange = (id: string) => {
    setSlotId(id);
    const s = slotChoices.find((x) => x.unit_id === id);
    if (s) setRentCost(s.base_rent);
  };

  const generatePass = () => {
    const p = generatePassword();
    setTempPass(p);
    setShowPass(true);
  };

  const copyPass = () => {
    navigator.clipboard.writeText(tempPass).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const reset = useCallback(() => {
    setStep(1);
    setEmail("");
    setConfirm("");
    setTempPass("WelcomeSR2026");
    setReuse(null);
    setShopName("");
    setCategory("");
    setPhone("");
    setSlotId("");
    setRentCost("");
    setStartDate("");
    setEndDate("");
    setSuccessMsg(null);
    setErrorMsg(null);
    setShowPass(false);
    setIsLoading(false);
  }, []);

  const handleRegister = async () => {
    setIsLoading(true);
    setErrorMsg(null);

    try {
      const res = await draft.send(() =>
        registerTenantAction({
          email,
          password: tempPass,
          shopName,
          category,
          unitId: slotId,
          rentCost: Number(rentCost),
        }),
      );
      if (!res) {
        setIsLoading(false);
        return;
      }

      if (!res.success) {
        setErrorMsg(res.error || "Couldn't add the tenant. Try again.");
        setIsLoading(false);
        return;
      }

      draft.clear();

      // PDF Generation with better error handling
      try {
        const { generateVoucherPDF } = await import("@/utils/report-generator");
        await generateVoucherPDF({
          shopName,
          category,
          email,
          tempPass: res.data?.reusedAccount ? "Their current password" : tempPass,
          slotId,
          rentCost: Number(rentCost),
          startDate,
          endDate,
        });
      } catch (e) {
        console.warn("PDF generation failed", e);
        setErrorMsg(
          "The tenant was added, but the voucher PDF couldn't be created.",
        );
      }

      setIsLoading(false);
      setSuccessMsg(`Success! ${shopName} registered. Voucher downloaded.`);

      setTimeout(() => {
        onSuccess(shopName, slotId);
        reset();
        onClose();
      }, 2500);
    } catch (err) {
      console.error("Unexpected error in handleRegister:", err);
      setErrorMsg("An unexpected error occurred. Check console for details.");
      setIsLoading(false);
    }
  };

  // New tenant accounts must use a Gmail address.
  const emailValid = /^[^\s@]+@gmail\.com$/i.test(email.trim());
  const emailsMatch = email === confirmEmail;
  const canStep1 = emailValid && emailsMatch && tempPass.length >= 6;
  const canStep2 = shopName.trim() !== "" && category !== "";
  const canStep3 =
    slotId !== "" &&
    rentCost !== "" &&
    rentCost !== null &&
    rentCost !== undefined &&
    startDate !== "" &&
    endDate !== "";

  if (!isOpen) return null;

  return (
    <div
      className={clsx(
        "fixed",
        "inset-0",
        "z-200",
        "flex",
        "items-center",
        "justify-center",
        "p-4",
        "overflow-auto",
      )}
    >
      <div
        className={clsx(
          "absolute",
          "inset-0",
          "bg-black/60",
          "backdrop-blur-xs",
          "animate-fade-in",
          "pointer-events-none",
        )}
      />

      <div
        className={clsx(
          "relative",
          "z-10",
          "w-full",
          "max-w-lg",
          "bg-zinc-900",
          "rounded-2xl",
          "shadow-2xl",
          "border",
          "border-white/5",
          "overflow-hidden",
          "animate-fade-in-up",
          "my-auto",
          "pointer-events-auto",
        )}
      >
        <div
          className={clsx(
            "relative",
            "bg-primary",
            "h-32",
            "flex",
            "flex-col",
            "items-center",
            "justify-center",
            "px-8",
          )}
        >
          <div
            className={clsx(
              "w-11",
              "h-11",
              "bg-white",
              "rounded-2xl",
              "flex",
              "items-center",
              "justify-center",
              "shadow-xl",
              "mb-2",
            )}
          >
            <Building2 size={20} className="text-primary" />
          </div>
          <h2
            className={clsx(
              "text-white",
              "font-semibold",
              "text-sm",
            )}
          >
            Register New Tenant
          </h2>
          <button
            onClick={() => {
              reset();
              onClose();
            }}
            className={clsx(
              "absolute",
              "top-4",
              "right-5",
              "p-2",
              "text-white/60",
              "hover:text-white",
              "transition-colors",
            )}
          >
            <X size={20} />
          </button>
        </div>

        <div className={clsx("flex", "items-center", "px-8", "pt-5", "pb-3")}>
          {STEPS.map((s, i) => (
            <React.Fragment key={s.key}>
              <div
                className={clsx("flex", "flex-col", "items-center", "shrink-0")}
              >
                <div
                  className={`w-9 h-9 rounded-full flex items-center justify-center border-2 ${step === s.key ? "bg-primary border-primary text-white shadow-lg shadow-primary/30" : step > s.key ? "bg-green-500 border-green-500 text-white" : "bg-zinc-800 border-white/5 text-zinc-500"}`}
                >
                  {step > s.key ? (
                    <CheckCircle size={16} />
                  ) : (
                    <s.icon size={15} />
                  )}
                </div>
                <span
                  className={`text-xs font-black uppercase tracking-widest mt-1.5 ${step === s.key ? "text-primary" : "text-zinc-500"}`}
                >
                  {s.label}
                </span>
              </div>
              {i < STEPS.length - 1 && (
                <div
                  className={`flex-1 h-0.5 mb-5 mx-2 rounded-full ${step > s.key ? "bg-green-400" : "bg-zinc-800"}`}
                />
              )}
            </React.Fragment>
          ))}
        </div>

        <div className={clsx("px-8", "pb-8", "pt-2")}>
          <div className="dark" data-mode="dark">
            <DraftNote draft={draft} className="mb-3" />
          </div>
          {step === 1 && (
            <div className={clsx("space-y-5", "animate-fade-in")}>
              <div>
                <label
                  className={clsx(
                    "text-xs",
                    "font-bold",
                    "text-zinc-500",
                    "mb-1.5",
                    "flex",
                    "items-center",
                    "gap-1.5",
                  )}
                >
                  <Mail size={11} /> Gmail Address *
                </label>
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  type="email"
                  placeholder="tenant@gmail.com"
                  className={clsx(
                    "w-full",
                    "px-4",
                    "py-3",
                    "bg-zinc-800",
                    "border",
                    "border-white/5",
                    "rounded-xl",
                    "focus:border-primary",
                    "focus:outline-hidden",
                    "text-sm",
                    "font-medium",
                  )}
                />
              </div>
              <div>
                <label
                  className={clsx(
                    "text-xs",
                    "font-bold",
                    "text-zinc-500",
                    "block",
                    "mb-1.5",
                  )}
                >
                  Confirm Gmail *
                </label>
                <input
                  value={confirmEmail}
                  onChange={(e) => setConfirm(e.target.value)}
                  type="email"
                  placeholder="Confirm email"
                  className={clsx(
                    "w-full",
                    "px-4",
                    "py-3",
                    "bg-zinc-800",
                    "border",
                    "border-white/5",
                    "rounded-xl",
                    "focus:border-primary",
                    "focus:outline-hidden",
                    "text-sm",
                    "font-medium",
                  )}
                />
              </div>
              <div>
                <label
                  className={clsx(
                    "text-xs",
                    "font-bold",
                    "text-zinc-500",
                    "block",
                    "mb-1.5",
                  )}
                >
                  Temporary Password *
                </label>
                <div className={clsx("flex", "items-center", "gap-2")}>
                  <div className={clsx("relative", "flex-1")}>
                    <input
                      value={tempPass}
                      onChange={(e) => setTempPass(e.target.value)}
                      type={showPass ? "text" : "password"}
                      className={clsx(
                        "w-full",
                        "pr-10",
                        "px-4",
                        "py-3",
                        "bg-zinc-800",
                        "border",
                        "border-white/5",
                        "rounded-xl",
                        "focus:border-primary",
                        "focus:outline-hidden",
                        "text-sm",
                        "font-mono",
                        "font-bold",
                        "text-white",
                      )}
                    />
                    <button
                      onClick={() => setShowPass(!showPass)}
                      className={clsx(
                        "absolute",
                        "right-3",
                        "top-1/2",
                        "-translate-y-1/2",
                        "text-zinc-500",
                        "hover:text-primary",
                      )}
                    >
                      <Eye size={16} />
                    </button>
                  </div>
                  <button
                    onClick={generatePass}
                    className={clsx(
                      "px-3",
                      "py-3",
                      "bg-zinc-800",
                      "border",
                      "border-white/5",
                      "text-zinc-300",
                      "rounded-xl",
                      "hover:bg-zinc-700",
                      "font-bold",
                      "text-xs",
                    )}
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>
              {errorMsg && (
                <div
                  className={clsx(
                    "p-3",
                    "bg-red-900/20",
                    "border",
                    "border-red-900/50",
                    "text-primary",
                    "rounded-xl",
                    "text-xs",
                    "font-bold",
                    "flex",
                    "items-center",
                    "gap-2",
                  )}
                >
                  <AlertTriangle size={14} /> {errorMsg}
                </div>
              )}
              <button
                disabled={!canStep1 || isCheckingEmail}
                onClick={async () => {
                  setIsCheckingEmail(true);
                  setErrorMsg(null);
                  const result = await draft.send(() => checkEmailExists(email));
                  if (!result) {
                    setIsCheckingEmail(false);
                    return;
                  }
                  const refused = result.success ? result.problem : result.error;
                  if (refused) {
                    setErrorMsg(refused);
                    setIsCheckingEmail(false);
                    return;
                  }
                  setReuse(
                    result.success && result.customer
                      ? { email: email.trim().toLowerCase(), name: result.customer.name, unit: result.unit }
                      : null,
                  );
                  const held = result.success ? result.unit : null;
                  if (held) {
                    setSlotId(held.unit_id);
                    setRentCost(held.base_rent);
                  } else if (!availableSlots.some((s) => s.unit_id === slotId)) {
                    setSlotId("");
                  }
                  setIsCheckingEmail(false);
                  setStep(2);
                }}
                className={clsx(
                  "w-full",
                  "py-3.5",
                  "mt-2",
                  "bg-primary",
                  "text-white",
                  "font-bold",
                  "text-xs",
                  "rounded-xl",
                  "shadow-lg",
                  "shadow-primary/20",
                  "flex",
                  "items-center",
                  "justify-center",
                  "gap-2",
                  "disabled:opacity-40",
                )}
              >
                {isCheckingEmail ? (
                  <>
                    <RefreshCw size={16} className="animate-spin" /> Checking...
                  </>
                ) : (
                  <>
                    Next: Store Info <ChevronRight size={16} />
                  </>
                )}
              </button>
            </div>
          )}

          {step > 1 && reusing && (
            <p className="mb-4 rounded-xl border border-white/10 bg-zinc-800 p-3 text-xs text-zinc-300">
              {reusing.name} already has a customer account with this email. It becomes the tenant account and keeps its
              own password and history. The temporary password is not used.
            </p>
          )}

          {step === 2 && (
            <div className={clsx("space-y-5", "animate-fade-in")}>
              <div>
                <label
                  className={clsx(
                    "text-xs",
                    "font-bold",
                    "text-zinc-500",
                    "block",
                    "mb-1.5",
                  )}
                >
                  Shop Name *
                </label>
                <input
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  type="text"
                  placeholder="e.g. Aradilla Tech"
                  className={clsx(
                    "w-full",
                    "px-4",
                    "py-3",
                    "bg-zinc-800",
                    "border",
                    "border-white/5",
                    "rounded-xl",
                    "focus:border-primary",
                    "focus:outline-hidden",
                    "text-sm",
                    "font-medium",
                  )}
                />
              </div>
              <div>
                <label
                  className={clsx(
                    "text-xs",
                    "font-bold",
                    "text-zinc-500",
                    "block",
                    "mb-1.5",
                  )}
                >
                  Category *
                </label>
                <EditableSelect
                  ariaLabel="Category"
                  placeholder="Choose or type a category"
                  options={CATEGORIES}
                  value={category}
                  onChange={setCategory}
                  inputClassName="h-auto w-full rounded-xl border border-white/5 bg-zinc-800 py-3 pl-4 pr-9 text-sm font-medium text-white ring-0 focus:border-primary"
                />
              </div>
              <div>
                <label
                  className={clsx(
                    "text-xs",
                    "font-bold",
                    "text-zinc-500",
                    "block",
                    "mb-1.5",
                  )}
                >
                  Phone (Optional)
                </label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  type="tel"
                  placeholder="+63..."
                  className={clsx(
                    "w-full",
                    "px-4",
                    "py-3",
                    "bg-zinc-800",
                    "border",
                    "border-white/5",
                    "rounded-xl",
                    "focus:border-primary",
                    "focus:outline-hidden",
                    "text-sm",
                    "font-medium",
                  )}
                />
              </div>
              <div className={clsx("flex", "gap-3", "mt-4")}>
                <button
                  onClick={() => setStep(1)}
                  className={clsx(
                    "px-5",
                    "py-3.5",
                    "bg-zinc-800",
                    "text-zinc-300",
                    "font-bold",
                    "text-xs",
                    "rounded-xl",
                  )}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  disabled={!canStep2}
                  onClick={() => setStep(3)}
                  className={clsx(
                    "flex-1",
                    "py-3.5",
                    "bg-primary",
                    "text-white",
                    "font-bold",
                    "text-xs",
                    "rounded-xl",
                    "shadow-lg",
                    "shadow-primary/20",
                    "flex",
                    "items-center",
                    "justify-center",
                    "gap-2",
                    "disabled:opacity-40",
                  )}
                >
                  Next: Slot <ChevronRight size={16} />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className={clsx("space-y-5", "animate-fade-in")}>
              <div>
                <label className="text-xs font-bold text-zinc-500 block mb-1.5">
                  Select Slot *
                </label>
                <select
                  value={slotId}
                  onChange={(e) => handleSlotChange(e.target.value)}
                  className="w-full px-4 py-3 bg-zinc-800 border border-white/5 rounded-xl focus:border-primary focus:outline-hidden text-sm font-medium text-white"
                >
                  <option value="">
                    {slotsLoading ? "Loading slots..." : "Choose unit..."}
                  </option>
                  {slotChoices.map((s) => (
                    <option key={s.id} value={s.unit_id}>
                      {s.unit_id}, ₱{s.base_rent.toLocaleString()}
                    </option>
                  ))}
                </select>
                {approvedUnit && (
                  <p className="mt-2 text-xs text-zinc-300">
                    Unit {approvedUnit.unit_id} is held for this customer by their approved reservation. After you add the
                    account, record the first payment on Rent Requests to start the lease.
                  </p>
                )}
                {slotChoices.length === 0 && !slotsLoading && (
                  <p className="text-xs text-amber-500 mt-2">
                    No available slots. Create slots in Space Manager first.
                  </p>
                )}
              </div>
              <div className={clsx("grid", "grid-cols-2", "gap-4")}>
                <div>
                  <label
                    className={clsx(
                      "text-xs",
                      "font-bold",
                      "text-zinc-500",
                      "block",
                      "mb-1.5",
                    )}
                  >
                    Monthly Rent (₱) *
                  </label>
                  <input
                    value={rentCost}
                    onChange={(e) =>
                      setRentCost(
                        e.target.value === "" ? "" : Number(e.target.value),
                      )
                    }
                    type="number"
                    className={clsx(
                      "w-full",
                      "px-4",
                      "py-3",
                      "bg-zinc-800",
                      "border",
                      "border-white/5",
                      "rounded-xl",
                      "text-sm",
                      "font-semibold",
                      "text-green-500",
                      "focus:border-primary",
                      "focus:outline-hidden",
                    )}
                  />
                </div>
                <div>
                  <label
                    className={clsx(
                      "text-xs",
                      "font-bold",
                      "text-zinc-500",
                      "mb-1.5",
                      "flex",
                      "items-center",
                      "gap-1.5",
                    )}
                  >
                    Lease Start *
                  </label>
                  <input
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    type="date"
                    className={clsx(
                      "w-full",
                      "px-4",
                      "py-3",
                      "bg-zinc-800",
                      "border",
                      "border-white/5",
                      "rounded-xl",
                      "text-sm",
                      "text-zinc-400",
                    )}
                  />
                </div>
              </div>

              <div>
                <label
                  className={clsx(
                    "text-xs",
                    "font-bold",
                    "text-zinc-500",
                    "block",
                    "mb-1.5",
                  )}
                >
                  Lease End *
                </label>
                <input
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  type="date"
                  className={clsx(
                    "w-full",
                    "px-4",
                    "py-3",
                    "bg-zinc-800",
                    "border",
                    "border-white/5",
                    "rounded-xl",
                    "text-sm",
                    "text-zinc-400",
                  )}
                />
              </div>
              {successMsg && (
                <div
                  className={clsx(
                    "p-3",
                    "bg-green-900/20",
                    "border",
                    "border-green-900/50",
                    "text-green-500",
                    "rounded-xl",
                    "text-xs",
                    "font-bold",
                    "flex",
                    "items-center",
                    "gap-2",
                  )}
                >
                  <CheckCircle size={14} /> {successMsg}
                </div>
              )}

              {/* Debug: Show what's missing */}
              {!canStep3 && !isLoading && (
                <div
                  className={clsx(
                    "p-3",
                    "bg-amber-900/20",
                    "border",
                    "border-amber-900/50",
                    "text-amber-500",
                    "rounded-xl",
                    "text-xs",
                    "font-bold",
                  )}
                >
                  Please fill in:{" "}
                  {[
                    !slotId && "Slot",
                    (rentCost === "" || rentCost === 0) && "Monthly Rent",
                    !startDate && "Lease Start",
                    !endDate && "Lease End",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  gap: "12px",
                  marginTop: "16px",
                  position: "relative",
                  zIndex: 100,
                }}
              >
                <button
                  disabled={isLoading}
                  onClick={() => setStep(2)}
                  style={{
                    padding: "14px 20px",
                    background: "#27272a",
                    color: "#d4d4d8",
                    border: "none",
                    borderRadius: "12px",
                    fontWeight: "bold",
                    fontSize: "12px",
                    cursor: isLoading ? "not-allowed" : "pointer",
                  }}
                >
                  <ChevronLeft size={16} />
                </button>
                <div
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (isLoading) return;
                    if (!canStep3) {
                      const missing = [
                        !slotId && "Slot",
                        (rentCost === "" || rentCost === 0) && "Monthly Rent",
                        !startDate && "Lease Start",
                        !endDate && "Lease End",
                      ].filter(Boolean);
                      setErrorMsg(`Please fill in: ${missing.join(", ")}`);
                      return;
                    }
                    handleRegister();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      if (isLoading) return;
                      if (!canStep3) {
                        const missing = [
                          !slotId && "Slot",
                          (rentCost === "" || rentCost === 0) && "Monthly Rent",
                          !startDate && "Lease Start",
                          !endDate && "Lease End",
                        ].filter(Boolean);
                        setErrorMsg(`Please fill in: ${missing.join(", ")}`);
                        return;
                      }
                      handleRegister();
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: "14px 20px",
                    background: isLoading ? "#52525b" : "#BE1E2D",
                    color: "white",
                    border: "none",
                    borderRadius: "12px",
                    fontWeight: "bold",
                    fontSize: "12px",
                    cursor: isLoading ? "not-allowed" : "pointer",
                    boxShadow: "0 10px 15px -3px rgba(190, 30, 45, 0.3)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "8px",
                    opacity: isLoading ? 0.5 : 1,
                    userSelect: "none",
                  }}
                >
                  {isLoading ? (
                    <RefreshCw size={16} className="animate-spin" />
                  ) : (
                    <>
                      <FileDown size={16} /> Register & Download
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
