"use client";

import { useState, useCallback, useEffect } from "react";
import { Banner, Button, Checkbox, Input, Select } from "@cloudflare/kumo";
import { ArrowsClockwise, CaretLeft, CaretRight, Eye, EyeSlash, FileArrowDown } from "@phosphor-icons/react";
import { AdminDialog } from "@/components/admin/page-kit";
import { registerTenantAction, checkEmailExists } from "@/app/actions/tenant";
import { getAvailableSlots } from "@/app/actions/space-slot";
import { useDraft } from "@/lib/drafts/use-draft";
import { DraftNote } from "@/components/drafts/draft-note";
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
  "Sports Equipment",
  "Books & Hobbies",
  "Other",
];

/** Filled in for a new account. Never given to an account someone already uses. */
const STARTER_PASSWORD = "WelcomeSR2026";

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
  /** Opened for this customer. Give the window a new `key` when it changes. */
  customerEmail?: string;
}

const STEPS = { 1: "Account", 2: "Shop details", 3: "Unit and rent" } as const;

export function RegisterTenantModal({ isOpen, onClose, onSuccess, customerEmail = "" }: Props) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [isLoading, setIsLoading] = useState(false);
  const [isCheckingEmail, setIsCheckingEmail] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPass, setShowPass] = useState(false);
  const [availableSlots, setAvailableSlots] = useState<AvailableSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);

  const [email, setEmail] = useState(customerEmail);
  const [confirmEmail, setConfirm] = useState(customerEmail);
  const [tempPass, setTempPass] = useState(STARTER_PASSWORD);
  /** An existing customer account gets the password above, so the voucher can show it. */
  const [replacePassword, setReplacePassword] = useState(true);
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
    scope: customerEmail ? [customerEmail] : [],
    enabled: isOpen && !successMsg,
    value: { email, confirmEmail, shopName, category, phone, slotId, rentCost, startDate, endDate },
    initial: {
      email: customerEmail,
      confirmEmail: customerEmail,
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

  const reset = useCallback(() => {
    setStep(1);
    setEmail("");
    setConfirm("");
    setTempPass(STARTER_PASSWORD);
    setReplacePassword(true);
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
          replacePassword: !!reusing && replacePassword,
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
          tempPass: res.data?.passwordSet ? tempPass : "Their current password",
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

  const missing = [!slotId && "Unit", !rentCost && "Monthly rent", !startDate && "Lease start", !endDate && "Lease end"].filter(Boolean);
  const busy = isLoading || isCheckingEmail || !!successMsg;

  const close = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const checkEmail = async () => {
    setIsCheckingEmail(true);
    setErrorMsg(null);
    const result = await draft.send(() => checkEmailExists(email));
    setIsCheckingEmail(false);
    if (!result) return;
    const refused = result.success ? result.problem : result.error;
    if (refused) return setErrorMsg(refused);
    const held = result.success ? result.unit : null;
    setReuse(
      result.success && result.customer ? { email: email.trim().toLowerCase(), name: result.customer.name, unit: held } : null,
    );
    if (result.success && result.customer && tempPass === STARTER_PASSWORD) setTempPass(generatePassword());
    if (held) {
      setSlotId(held.unit_id);
      setRentCost(held.base_rent);
    } else if (!availableSlots.some((s) => s.unit_id === slotId)) {
      setSlotId("");
    }
    setStep(2);
  };

  return (
    <AdminDialog
      open={isOpen}
      onClose={close}
      title="Register new tenant"
      description={`Step ${step} of 3: ${STEPS[step]}`}
      footer={
        <>
          {step > 1 && (
            <Button variant="secondary" icon={<CaretLeft />} disabled={busy} onClick={() => setStep(step === 3 ? 2 : 1)} className="sm:mr-auto">
              Back
            </Button>
          )}
          {step === 1 && (
            <Button variant="primary" loading={isCheckingEmail} disabled={!canStep1} onClick={checkEmail}>
              Next: Shop details <CaretRight />
            </Button>
          )}
          {step === 2 && (
            <Button variant="primary" disabled={!canStep2} onClick={() => setStep(3)}>
              Next: Unit and rent <CaretRight />
            </Button>
          )}
          {step === 3 && (
            <Button variant="primary" icon={<FileArrowDown />} loading={isLoading} disabled={!canStep3 || busy} onClick={handleRegister}>
              Register and download
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <DraftNote draft={draft} />

        {step > 1 && reusing && (
          <div className="space-y-3 rounded-lg border border-kumo-line bg-kumo-recessed p-3 text-sm text-kumo-default">
            <p>
              {reusing.name} already has a customer account with this email. It becomes the tenant account and keeps its history.
            </p>
            <Checkbox
              label="Give them a new password"
              checked={replacePassword}
              onCheckedChange={(v) => setReplacePassword(v === true)}
            />
            <p className="text-kumo-subtle">
              {replacePassword ? (
                <>
                  New password: <span className="font-mono font-semibold text-kumo-default">{tempPass}</span>. It is shown on the
                  voucher, and their old password stops working.
                </>
              ) : (
                "They keep their old password. The voucher can't show it."
              )}
            </p>
          </div>
        )}

        {step === 1 && (
          <>
            <Input
              label="Gmail address"
              required
              type="email"
              placeholder="tenant@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full"
            />
            <Input
              label="Confirm Gmail"
              required
              type="email"
              placeholder="Type the email again"
              value={confirmEmail}
              onChange={(e) => setConfirm(e.target.value)}
              error={confirmEmail && !emailsMatch ? "The emails don't match." : undefined}
              className="w-full"
            />
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  label="Temporary password"
                  required
                  type={showPass ? "text" : "password"}
                  autoComplete="new-password"
                  value={tempPass}
                  onChange={(e) => setTempPass(e.target.value)}
                  className="w-full"
                />
              </div>
              <Button
                variant="secondary"
                shape="square"
                icon={showPass ? <EyeSlash /> : <Eye />}
                aria-label={showPass ? "Hide password" : "Show password"}
                title={showPass ? "Hide password" : "Show password"}
                onClick={() => setShowPass(!showPass)}
              />
              <Button
                variant="secondary"
                shape="square"
                icon={<ArrowsClockwise />}
                aria-label="Make a new password"
                title="Make a new password"
                onClick={generatePass}
              />
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <Input
              label="Shop name"
              required
              placeholder="Aradilla Tech"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className="w-full"
            />
            <EditableSelect
              label="Category"
              placeholder="Choose or type a category"
              options={CATEGORIES}
              value={category}
              onChange={setCategory}
            />
            <Input
              label="Phone (optional)"
              type="tel"
              placeholder="+63..."
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full"
            />
          </>
        )}

        {step === 3 && (
          <>
            <div className="space-y-2">
              <Select
                label="Unit"
                value={slotId || null}
                items={Object.fromEntries(slotChoices.map((s) => [s.unit_id, `${s.unit_id}, ₱${s.base_rent.toLocaleString()}`]))}
                placeholder={slotsLoading ? "Loading units..." : "Choose a unit"}
                onValueChange={(v) => handleSlotChange((v as string) || "")}
                className="w-full"
              >
                {slotChoices.map((s) => (
                  <Select.Option key={s.id} value={s.unit_id}>
                    {s.unit_id}, ₱{s.base_rent.toLocaleString()}
                  </Select.Option>
                ))}
              </Select>
              {approvedUnit && (
                <p className="text-sm text-kumo-subtle">
                  Unit {approvedUnit.unit_id} is held for this customer by their approved reservation. After you add the account,
                  record the first payment on Rent Requests to start the lease.
                </p>
              )}
              {slotChoices.length === 0 && !slotsLoading && (
                <p className="text-sm text-kumo-warning">No units are available. Add or free one in Floor Spaces and Map first.</p>
              )}
            </div>
            <Input
              label="Monthly rent (₱)"
              required
              type="number"
              min={0}
              value={rentCost}
              onChange={(e) => setRentCost(e.target.value === "" ? "" : Number(e.target.value))}
              className="w-full"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Lease start" required type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="w-full" />
              <Input label="Lease end" required type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="w-full" />
            </div>
            {missing.length > 0 && <p className="text-sm text-kumo-subtle">Still needed: {missing.join(", ")}</p>}
            {successMsg && (
              <p role="status" className="text-sm font-medium text-kumo-success">
                {successMsg}
              </p>
            )}
          </>
        )}

        {errorMsg && <Banner variant="error" description={errorMsg} />}
      </div>
    </AdminDialog>
  );
}
