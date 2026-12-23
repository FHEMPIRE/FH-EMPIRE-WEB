
const FH_SUPABASE_URL = "https://vmllowldjzwmzsvxccui.supabase.co";
const FH_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_4_cDtsB6pZJHW-2dQW8NHQ_LQhpCn1Q";
// Supabase REST API connection
const FH_SENDING_API = `${FH_SUPABASE_URL}/rest/v1`;

function getSendingAdminToken() {
  return localStorage.getItem("fh_admin_access_token");
}
async function fhSendingRequest(table, options = {}) {
  const token = getSendingAdminToken();

  function redirectToAdmin() {
    window.location.replace("admin.html");
  }

  if (!token) {
    redirectToAdmin();
    throw new Error("Admin session expired. Redirecting...");
  }

  const response = await fetch(`${FH_SENDING_API}/${table}`, {
    ...options,
    headers: {
      apikey: FH_SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(options.headers || {})
    }
  });

  if (response.status === 401) {
    redirectToAdmin();
    throw new Error("Admin session expired. Redirecting...");
  }

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Supabase error: ${error}`);
  }

  if (response.status === 204) return null;

  const body = await response.text();
  return body ? JSON.parse(body) : null;
}
async function fhSaveRocketEsportsHost(host) {

  const existing = await fhLoadRocketEsportsHosts();

  const duplicate = existing.find(
    h => String(h.id) === String(host.id)
  );

  if (duplicate) {
    throw new Error(
      duplicate.deletedAt
        ? "Host is deleted. Restore from Deleted Hosts."
        : "This Poppo ID is already registered."
    );
  }

  return fhSendingRequest(
    "fh_sidol_hosts",
    {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        poppo_id: host.id,
        host_name: host.name,
        host_category: "sidol",
        receiving_target: host.receivingTarget,
        sending_target: host.sendingTarget,
        charge_rate: host.chargeRate,
        whatsapp_number: host.whatsappNumber || null,
        is_active: host.isActive
      })
    }
  );
}
async function fhLoadRocketEsportsHosts() {
  const rows = await fhSendingRequest(
   "fh_sidol_hosts?select=poppo_id,host_name,host_category,receiving_target,sending_target,charge_rate,whatsapp_number,is_active,deleted_at&order=created_at.asc",
    { method: "GET" }
  );

  return rows.map(row => ({
    id: row.poppo_id,
    name: row.host_name,
    category: row.host_category,
    receivingTarget: Number(row.receiving_target),
    sendingTarget: Number(row.sending_target),
    chargeRate: Number(row.charge_rate),
    whatsappNumber: row.whatsapp_number || "",
    deletedAt: row.deleted_at || null,
    isActive: row.is_active !== false && !row.deleted_at
  }));
}

async function fhUpdateRocketEsportsHost(poppoId, changes) {
  const allowedFields = [
    "host_name",
    "host_category",
    "receiving_target",
    "sending_target",
    "charge_rate",
    "whatsapp_number",
    "is_active"
  ];

  const updates = {};

  for (const field of allowedFields) {
    if (Object.prototype.hasOwnProperty.call(changes, field)) {
      updates[field] = changes[field];
    }
  }

  if (!Object.keys(updates).length) {
    throw new Error("No valid changes provided.");
  }

  updates.updated_at = new Date().toISOString();

  const rows = await fhSendingRequest(
    "fh_sidol_hosts?poppo_id=eq." +
      encodeURIComponent(poppoId) +
      "&select=poppo_id",
    {
      method: "PATCH",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify(updates)
    }
  );

  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Host update failed or host not found.");
  }

  return rows[0];
}

/* ==========================================
   FH EMPIRE — S-IDOL MONTHLY RECORDS
   ========================================== */

// Poppo month begins on the 1st at 00:00 UTC+8 (Pakistan: 9 PM on the previous date)

function fhGetPoppoMonth(date = new Date()) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const year = shifted.getUTCFullYear(), month = shifted.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month, 1)).toISOString().slice(0,10),
    end: new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0,10)
  };
}

// Get existing monthly record
async function fhLoadRocketWeeklyRecord(poppoId, weekStart) {
  const rows = await fhSendingRequest(
    "fh_sidol_monthly_records" +
      "?poppo_id=eq." + encodeURIComponent(poppoId) +
      "&week_start=eq." + encodeURIComponent(weekStart) +
      "&select=*",
    { method: "GET" }
  );

  return rows[0] || null;
}

// Create monthly snapshot only if missing
async function fhGetOrCreateRocketWeeklyRecord(
  host,
  selectedWeek = null
) {
  const month = selectedWeek || fhGetPoppoMonth();

  if (!/^\d{4}-\d{2}-01$/.test(month.start || "")) {
    throw new Error("Invalid selected month.");
  }
  const date = new Date(month.start + "T00:00:00Z");
  if (Number.isNaN(date.getTime()) || fhGetPoppoMonth(date).start !== month.start ||
      fhGetPoppoMonth(date).end !== month.end || month.start > fhGetPoppoMonth().start) {
    throw new Error("Invalid selected month.");
  }
  const existing = await fhLoadRocketWeeklyRecord(
    host.id,
    month.start
  );

  if (existing) return existing;

  const rows = await fhSendingRequest(
    "fh_sidol_monthly_records?on_conflict=poppo_id,week_start",
    {
      method: "POST",
      headers: {
        Prefer: "resolution=ignore-duplicates,return=representation"
      },
      body: JSON.stringify({
        poppo_id: host.id,
        week_start: month.start,
        week_end: month.end,
        receiving_target: host.receivingTarget,
        sending_target: host.sendingTarget,
        charge_rate: host.chargeRate
      })
    }
  );

  if (Array.isArray(rows) && rows.length) {
    return rows[0];
  }

  const saved = await fhLoadRocketWeeklyRecord(
    host.id,
    month.start
  );

  if (!saved) {
    throw new Error("Monthly record could not be created.");
  }

  return saved;
}

/* ==========================================
   FH EMPIRE — S-IDOL TRANSACTIONS
   ========================================== */

// Save confirmed sending OR random receiving
async function fhAddRocketTransaction(
  weeklyRecordId,
  type,
  amount,
  notes = "",
  requestId = null,
  customChargeRate = null
) {
  if (!["sending", "random_receiving"].includes(type)) {
    throw new Error("Invalid transaction type.");
  }

  const value = Number(amount);

  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error("Enter a valid positive whole number.");
  }

  if (type === "sending" && value % 10000 !== 0) {
    throw new Error("Sending must be in multiples of 10,000 coins.");
  }

  const sendingCoins = type === "sending" ? value : 0;
  const receivingPoints = type === "sending" ? value * 0.70 : value;

  // Load saved monthly charge rate (not current host rate)
  const weeklyRows = await fhSendingRequest(
    "fh_sidol_monthly_records?id=eq." +
      encodeURIComponent(weeklyRecordId) +
      "&select=id,charge_rate",
    { method: "GET" }
  );

  if (!weeklyRows.length) {
    throw new Error("Monthly record not found.");
  }

 const chargeRate = customChargeRate === null
  ? Number(weeklyRows[0].charge_rate)
  : Number(customChargeRate);

if (!Number.isFinite(chargeRate) || chargeRate < 0) {
  throw new Error("Invalid sending charge rate.");
}

const sendingCharge = type === "sending"
  ? Math.round((sendingCoins / 100000) * chargeRate * 100) / 100
  : 0;

  const rows = await fhSendingRequest(
    "fh_sidol_transactions",
    {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        weekly_record_id: weeklyRecordId,
        transaction_type: type,
        sending_coins: sendingCoins,
        receiving_points: receivingPoints,
        sending_charge: sendingCharge,
        notes: notes,
request_id: requestId
      })
    }
  );

  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Transaction could not be saved.");
  }

  return rows[0];
}
async function fhUpdateRocketSending(
  transactionId,
  newCoins,
  customChargeRate = null
) {
  const coins = Number(newCoins);

  if (
    !Number.isSafeInteger(coins) ||
    coins <= 0 ||
    coins % 10000 !== 0
  ) {
    throw new Error(
      "Sending must be a positive multiple of 10,000 coins."
    );
  }

  if (!transactionId) {
    throw new Error("Transaction ID is required.");
  }

  const existing = await fhSendingRequest(
    "fh_sidol_transactions?id=eq." +
      encodeURIComponent(transactionId) +
      "&select=id,weekly_record_id,transaction_type,sending_coins,sending_charge",
    { method: "GET" }
  );

  if (
    existing.length !== 1 ||
    existing[0].transaction_type !== "sending"
  ) {
    throw new Error("Sending transaction not found.");
  }

  const transaction = existing[0];

  // Protect already adjusted months.
  const adjustedWeeks = await fhSendingRequest(
    "fh_sidol_payment_months?weekly_record_id=eq." +
      encodeURIComponent(transaction.weekly_record_id) +
      "&select=weekly_record_id&limit=1",
    { method: "GET" }
  );

  if (adjustedWeeks.length > 0) {
    throw new Error(
      "This month has already been adjusted in a withdrawal. Sending cannot be edited directly."
    );
  }

  // Preserve original transaction charge rate.
  const originalCoins = Number(transaction.sending_coins);
  const originalCharge = Number(transaction.sending_charge);

  if (
    !Number.isFinite(originalCoins) ||
    originalCoins <= 0 ||
    transaction.sending_charge == null ||
    !Number.isFinite(originalCharge) ||
    originalCharge < 0
  ) {
    throw new Error("Invalid original sending record.");
  }

  const originalChargeRate =
    (originalCharge / originalCoins) * 100000;

  if (
    customChargeRate !== null &&
    String(customChargeRate).trim() === ""
  ) {
    throw new Error("Sending charge rate is required.");
  }

  const chargeRate = customChargeRate === null
    ? originalChargeRate
    : Number(customChargeRate);

  if (!Number.isFinite(chargeRate) || chargeRate < 0) {
    throw new Error("Invalid sending charge rate.");
  }

  const sendingCharge =
    Math.round((coins / 100000) * chargeRate * 100) / 100;

  const updated = await fhSendingRequest(
    "fh_sidol_transactions?id=eq." +
      encodeURIComponent(transactionId) +
      "&transaction_type=eq.sending" +
      "&sending_coins=eq." +
      encodeURIComponent(transaction.sending_coins) +
      "&sending_charge=eq." +
      encodeURIComponent(transaction.sending_charge),
    {
      method: "PATCH",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        sending_coins: coins,
        receiving_points: coins * 0.70,
        sending_charge: sendingCharge
      })
    }
  );

  if (!Array.isArray(updated) || updated.length !== 1) {
    throw new Error(
      "Update could not be verified. Refresh records before retrying."
    );
  }

  return updated[0];
}

// Load all transactions for one host/month
async function fhLoadRocketTransactions(weeklyRecordId) {
  const all = [];
  for (let offset = 0;;offset += 500) {
    const rows = await fhSendingRequest(
      "fh_sidol_transactions?weekly_record_id=eq." + encodeURIComponent(weeklyRecordId) +
      "&select=*&order=transaction_date.asc,id.asc&limit=500&offset="+offset,
      {method:"GET"}
    );
    if (!Array.isArray(rows)) throw new Error("Invalid transaction records.");
    all.push(...rows);
    if (rows.length < 500) return all;
  }
}

// Calculate monthly totals
function fhCalculateRocketWeeklyTotals(weeklyRecord, transactions) {
  const sendingTransactions = transactions.filter(
    t => t.transaction_type === "sending"
  );

  const sendingCoins = sendingTransactions.reduce(
    (sum, t) => sum + Number(t.sending_coins || 0), 0
  );

  const sendingPoints = sendingTransactions.reduce(
    (sum, t) => sum + Number(t.receiving_points || 0), 0
  );

  const randomPoints = transactions
    .filter(t => t.transaction_type === "random_receiving")
    .reduce((sum, t) => sum + Number(t.receiving_points || 0), 0);

  const sendingCharges = sendingTransactions.reduce(
    (sum, t) => sum + Number(t.sending_charge || 0), 0
  );

  const totalReceivingPoints = sendingPoints + randomPoints;
  const receivingTargetPoints =
    Number(weeklyRecord.receiving_target) * 10000;

  const remainingPoints = Math.max(
    0,
    receivingTargetPoints - totalReceivingPoints
  );

  const remainingSendingCoins = remainingPoints === 0
    ? 0
    : Math.ceil(remainingPoints / 7000) * 10000;

  return {
    sendingCoins,
    sendingPoints,
    randomPoints,
    totalReceivingPoints,
    receivingUSD: totalReceivingPoints / 10000,
    sendingUSD: sendingPoints / 10000,
    sendingCharges,
    remainingPoints,
    remainingSendingCoins,
    status: totalReceivingPoints >= receivingTargetPoints
      ? "target_completed"
      : totalReceivingPoints > 0
        ? "in_progress"
        : "not_started"
  };
}

/* ==========================================
   FH EMPIRE — S-IDOL WITHDRAWAL CALCULATOR
   ========================================== */

// Calculate withdrawal using confirmed sending only.
// Does not save or change any database records.
function fhCalculateRocketWithdrawal(
  withdrawalUSD,
  pkrRate,
  transactions
) {
  const withdrawal = Number(withdrawalUSD);
  const rate = Number(pkrRate);

  if (!Number.isFinite(withdrawal) || withdrawal < 0) {
    throw new Error("Invalid withdrawal USD.");
  }

  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error("Invalid PKR rate.");
  }

  if (!Array.isArray(transactions)) {
    throw new Error("Transactions must be an array.");
  }

  const sendingTransactions = transactions.filter(
    t => t.transaction_type === "sending"
  );

  const sendingCoins = sendingTransactions.reduce(
    (sum, t) => sum + Number(t.sending_coins || 0),
    0
  );

  const sendingPoints = sendingTransactions.reduce(
    (sum, t) => sum + Number(t.receiving_points || 0),
    0
  );

  const sendingCharges = sendingTransactions.reduce(
    (sum, t) => sum + Number(t.sending_charge || 0),
    0
  );

  const sendingUSD = sendingPoints / 10000;
  const remainingUSD = withdrawal - sendingUSD;
  const grossPKR = remainingUSD * rate;
  const finalPayable = grossPKR - sendingCharges;

  return {
    withdrawalUSD: withdrawal,
    sendingCoins,
    sendingPoints,
    sendingUSD,
    remainingUSD,
    pkrRate: rate,
    grossPKR,
    sendingCharges,
    finalPayable
  };
}

// Save a withdrawal settlement after admin confirmation.
async function fhSaveRocketSettlement(
  weeklyRecordId,
  calculation
) {
  if (!weeklyRecordId || !calculation) {
    throw new Error("Missing settlement information.");
  }

  const rows = await fhSendingRequest(
    "fh_sidol_settlements",
    {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        weekly_record_id: weeklyRecordId,
        withdrawal_usd: calculation.withdrawalUSD,
        usd_pkr_rate: calculation.pkrRate,
        sending_usd: calculation.sendingUSD,
        sending_charges: calculation.sendingCharges,
        final_payable: calculation.finalPayable,
        payment_status: "calculation_ready"
      })
    }
  );

  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Settlement could not be saved.");
  }

  return rows[0];
}

// Load settlement history for a host/month.
async function fhLoadRocketSettlements(weeklyRecordId) {
  return fhSendingRequest(
    "fh_sidol_settlements" +
      "?weekly_record_id=eq." +
      encodeURIComponent(weeklyRecordId) +
      "&select=*" +
      "&order=withdrawal_date.desc",
    { method: "GET" }
  );
}
async function fhSetRocketHostDeleted(poppoId, deleted) {

  const rows = await fhSendingRequest(
    "fh_sidol_hosts?poppo_id=eq." +
      encodeURIComponent(poppoId) +
      (deleted
        ? "&deleted_at=is.null"
        : "&deleted_at=not.is.null") +
      "&select=poppo_id,deleted_at,is_active",
    {
      method: "PATCH",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        deleted_at: deleted
          ? new Date().toISOString()
          : null,
        is_active: !deleted,
        updated_at: new Date().toISOString()
      })
    }
  );

  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error(
      "Host status changed or host not found. Refresh and retry."
    );
  }

  return rows[0];
}
