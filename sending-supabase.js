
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
async function fhLoadHosts() {
  const rows = await fhSendingRequest(
    "fh_sending_hosts?select=poppo_id,host_name,host_type,joining_date,is_active&order=created_at.asc",
    { method: "GET" }
  );

  return rows.map(row => ({
    id: row.poppo_id,
    name: row.host_name,
    type: row.host_type,
    joining_date: row.joining_date || "",
    isActive: row.is_active !== false
  }));
}


async function fhSaveHost(host) {
  return fhSendingRequest("fh_sending_hosts?on_conflict=poppo_id", {
    method: "POST",
    headers: {
      Prefer: "resolution=merge-duplicates,return=representation"
    },
    body: JSON.stringify({
      poppo_id: host.id,
      host_name: host.name,
      host_type: host.type,
      joining_date: host.joining_date || null,
is_active: host.isActive !== false
    })
  });
}

async function fhDeleteHost(poppoId) {
  return fhSendingRequest(
    `fh_sending_hosts?poppo_id=eq.${encodeURIComponent(poppoId)}`,
    {
      method: "DELETE",
      headers: {
        Prefer: "return=representation"
      }
    }
  );
}

async function fhSaveSendingRecord(record, host) {
  if (!host) {
    throw new Error("Host details are missing.");
  }

  return fhSendingRequest(
    "fh_sending_records?on_conflict=local_record_id",
    {
      method: "POST",
      headers: {
        Prefer: "resolution=merge-duplicates,return=representation"
      },
      body: JSON.stringify({
        local_record_id: record.id,
        host_poppo_id: host.id,
        host_name: host.name,
        host_type: host.type,
        sending_date: record.date,
        sending: record.sending,
        purchase_rate: record.purchaseRate,
        purchase_cost: record.purchaseCost,
        selling_rate: record.sellingRate,
        sale_status: record.saleStatus,
        coins_sold: record.coinsSold,
        sale_amount: record.saleAmount
      })
    }
  );
}

// FH EMPIRE — Bulk Sending Records

async function fhSaveBulkSendingRecords(entries) {
  if (!Array.isArray(entries) || !entries.length) {
    throw new Error("No sending records to save.");
  }

  const payload = entries.map(({ record, host }) => {
    if (!host || !record.id) {
      throw new Error("Invalid host or record details.");
    }

    return {
      local_record_id: record.id,
      host_poppo_id: host.id,
      host_name: host.name,
      host_type: host.type,
      sending_date: record.date,
      sending: record.sending,
      purchase_rate: record.purchaseRate,
      purchase_cost: record.purchaseCost,
      selling_rate: 0,
      sale_status: "unsold",
      coins_sold: 0,
      sale_amount: 0
    };
  });

  return fhSendingRequest(
    "fh_sending_records?on_conflict=local_record_id",
    {
      method: "POST",
      headers: {
        Prefer: "resolution=ignore-duplicates,return=representation"
      },
      body: JSON.stringify(payload)
    }
  );
}

// FH EMPIRE — Verify Saved Bulk Sending Records

async function fhVerifyBulkSendingRecords(entries) {

  if (!Array.isArray(entries) || !entries.length) {
    throw new Error("No records available for verification.");
  }

  const ids = entries.map(
    entry => entry.record.id
  );

  const cloudRecords = await fhLoadSendingRecords();

  const recordMap = new Map(
    cloudRecords.map(record => [
      String(record.id),
      record
    ])
  );

  const verified = entries.every(({ record }) => {

    const saved = recordMap.get(
      String(record.id)
    );

    if (!saved) return false;

    return (
      String(saved.hostId) === String(record.hostId) &&
      String(saved.date).slice(0, 10) === record.date &&
      Number(saved.sending) === Number(record.sending) &&
      Number(saved.purchaseRate) === Number(record.purchaseRate) &&
      Math.abs(
        Number(saved.purchaseCost) -
        Number(record.purchaseCost)
      ) < 0.01 &&
      saved.saleStatus === "unsold" &&
      Number(saved.coinsSold) === 0 &&
      Number(saved.saleAmount) === 0
    );
  });

  if (!verified) {

    throw new Error(
      "Database verification failed. " +
      "Some sending records are missing or do not match."
    );
  }

  return {
    verified: true,
    count: ids.length,
    records: cloudRecords
  };
}

async function fhLoadSendingRecords() {
  const rows = await fhSendingRequest(
    "fh_sending_records?select=*&order=created_at.asc",
    { method: "GET" }
  );

  return rows.map(row => ({
    id: row.local_record_id,
    hostId: row.host_poppo_id,
    hostName: row.host_name,
    hostType: row.host_type,
    date: row.sending_date,
    sending: Number(row.sending),
    purchaseRate: Number(row.purchase_rate || 0),
    purchaseCost: Number(row.purchase_cost || 0),
    saleStatus: row.sale_status,
    coinsSold: Number(row.coins_sold || 0),
    sellingRate: Number(row.selling_rate || 0),
    saleAmount: Number(row.sale_amount || 0)
  }));
}

async function fhDeleteSendingRecord(recordId) {
  if (!recordId) {
    throw new Error("Sending record ID is missing.");
  }

  const result = await fhSendingRequest(
    `fh_sending_records?local_record_id=eq.${encodeURIComponent(recordId)}`,
    {
      method: "DELETE",
      headers: {
        Prefer: "return=representation"
      }
    }
  );

  if (!Array.isArray(result) || result.length !== 1) {
    throw new Error("Sending record was not found or could not be deleted.");
  }

  return result;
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
    "fh_rocket_esports_hosts",
    {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        poppo_id: host.id,
        host_name: host.name,
        host_category: host.category,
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
   "fh_rocket_esports_hosts?select=poppo_id,host_name,host_category,receiving_target,sending_target,charge_rate,whatsapp_number,is_active,deleted_at&order=created_at.asc",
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
    "fh_rocket_esports_hosts?poppo_id=eq." +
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
   FH EMPIRE — ROCKET WEEKLY RECORDS
   ========================================== */

// Poppo week starts Monday 00:00 UTC+8
// Pakistan: Sunday 09:00 PM

function fhGetPoppoWeek(date = new Date()) {
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const POPPO_OFFSET = 8 * 60 * 60 * 1000;

  const shifted = new Date(date.getTime() + POPPO_OFFSET);

  const day = shifted.getUTCDay();
  const daysSinceMonday = (day + 6) % 7;

  const startMs =
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate()
    ) -
    daysSinceMonday * DAY_MS;

  const start = new Date(startMs);
  const end = new Date(startMs + WEEK_MS - DAY_MS);

  const formatDate = d => d.toISOString().slice(0, 10);

  return {
    start: formatDate(start),
    end: formatDate(end)
  };
}

// Get existing weekly record
async function fhLoadRocketWeeklyRecord(poppoId, weekStart) {
  const rows = await fhSendingRequest(
    "fh_rocket_weekly_records" +
      "?poppo_id=eq." + encodeURIComponent(poppoId) +
      "&week_start=eq." + encodeURIComponent(weekStart) +
      "&select=*",
    { method: "GET" }
  );

  return rows[0] || null;
}

// Create weekly snapshot only if missing
async function fhGetOrCreateRocketWeeklyRecord(
  host,
  selectedWeek = null
) {
  const week = selectedWeek || fhGetPoppoWeek();

  if (!week.start || !week.end) {
    throw new Error("Invalid selected week.");
  }
  const existing = await fhLoadRocketWeeklyRecord(
    host.id,
    week.start
  );

  if (existing) return existing;

  const rows = await fhSendingRequest(
    "fh_rocket_weekly_records?on_conflict=poppo_id,week_start",
    {
      method: "POST",
      headers: {
        Prefer: "resolution=ignore-duplicates,return=representation"
      },
      body: JSON.stringify({
        poppo_id: host.id,
        week_start: week.start,
        week_end: week.end,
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
    week.start
  );

  if (!saved) {
    throw new Error("Weekly record could not be created.");
  }

  return saved;
}

/* ==========================================
   FH EMPIRE — ROCKET TRANSACTIONS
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

  // Load saved weekly charge rate (not current host rate)
  const weeklyRows = await fhSendingRequest(
    "fh_rocket_weekly_records?id=eq." +
      encodeURIComponent(weeklyRecordId) +
      "&select=id,charge_rate",
    { method: "GET" }
  );

  if (!weeklyRows.length) {
    throw new Error("Weekly record not found.");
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
    "fh_rocket_transactions",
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
    "fh_rocket_transactions?id=eq." +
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

  // Protect already adjusted weeks.
  const adjustedWeeks = await fhSendingRequest(
    "fh_host_payment_weeks?weekly_record_id=eq." +
      encodeURIComponent(transaction.weekly_record_id) +
      "&select=weekly_record_id&limit=1",
    { method: "GET" }
  );

  if (adjustedWeeks.length > 0) {
    throw new Error(
      "This week has already been adjusted in a withdrawal. Sending cannot be edited directly."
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
    "fh_rocket_transactions?id=eq." +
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

// Load all transactions for one host/week
async function fhLoadRocketTransactions(weeklyRecordId) {
  return fhSendingRequest(
    "fh_rocket_transactions" +
      "?weekly_record_id=eq." +
      encodeURIComponent(weeklyRecordId) +
      "&select=*" +
      "&order=transaction_date.asc",
    { method: "GET" }
  );
}

// Calculate weekly totals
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
   FH EMPIRE — ROCKET WITHDRAWAL CALCULATOR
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
    "fh_rocket_settlements",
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

// Load settlement history for a host/week.
async function fhLoadRocketSettlements(weeklyRecordId) {
  return fhSendingRequest(
    "fh_rocket_settlements" +
      "?weekly_record_id=eq." +
      encodeURIComponent(weeklyRecordId) +
      "&select=*" +
      "&order=withdrawal_date.desc",
    { method: "GET" }
  );
}
// ==========================================
// FH EMPIRE — REWARD ADJUSTMENTS SUPABASE
// ==========================================


async function fhLoadRewardAdjustments() {
  const rows = await fhSendingRequest(
    "fh_reward_adjustments?select=*&order=reward_date.asc",
    { method: "GET" }
  );

  return rows.map(row => ({
    id: row.id,
    hostId: row.host_poppo_id,
    hostName: row.host_name,
    date: row.reward_date,
    rolling: Number(row.rolling || 0),
    level: row.level,
    expected: Number(row.expected || 0),
    tasks: Number(row.tasks || 0),
    received: Number(row.received || 0),
    minus: Number(row.minus || 0),
    reason: row.reason || "",
    deductionReason: row.deduction_reason || "none",
deductionApproved: row.deduction_approved === true,
deductionAmount: Number(row.deduction_amount || 0),

    // Advanced Hourly Reward
    rewardMode: row.reward_mode || "normal",
    hourlyRewards: row.hourly_rewards ?? null,

// Salary Deduction Details
  }));
}


async function fhSaveRewardAdjustment(record) {
  return fhSendingRequest(
    "fh_reward_adjustments?on_conflict=host_poppo_id,reward_date",
    {
      method: "POST",
      headers: {
        Prefer: "resolution=merge-duplicates,return=representation"
      },
      body: JSON.stringify({
       
        host_poppo_id: record.hostId,
        host_name: record.hostName,
        reward_date: record.date,
        rolling: record.rolling,
        level: record.level,
        expected: record.expected,
        tasks: record.tasks,
        
received: record.received,
minus: record.minus,
reason: record.reason,
reward_mode: record.rewardMode || "normal",
hourly_rewards: record.hourlyRewards ?? null,
deduction_reason: record.deductionReason || "none",
deduction_approved: record.deductionApproved === true,
deduction_amount: Number(record.deductionAmount || 0)

      })
    }
  );
}
// ==========================================
// FH EMPIRE — DELETE REWARD ADJUSTMENT
// ==========================================

async function fhDeleteRewardAdjustment(hostId, date) {
  const params = new URLSearchParams({
    host_poppo_id: `eq.${hostId}`,
    reward_date: `eq.${date}`
  });

  return fhSendingRequest(
    `fh_reward_adjustments?${params.toString()}`,
    {
      method: "DELETE",
      headers: {
        Prefer: "return=representation"
      }
    }
  );
}
// ==========================================
// FH EMPIRE — HOST SETTLEMENT DATA (READ ONLY)
// ==========================================

async function fhLoadHostSettlementData() {
  const tables = [
    "fh_salary_half_settlements",
    "fh_salary_half_payments",
    "fh_salary_half_adjustments"
  ];

  const [settlements, payments, adjustments] =
    await Promise.all(
      tables.map(async table => {
        const response = await fhSendingRequest(
          `${table}?select=*&order=created_at.desc`,
          { method: "GET" }
        );

        return response;
      })
    );

  return {
    settlements,
    payments,
    adjustments
  };
}


async function fhSaveHostSettlementPayment(payment) {
  const settlementId = String(payment.settlement_id || "").trim();
  const amount = Number(payment.amount_pkr);
  const paymentDate = String(payment.payment_date || "");

  if (
    !/^[0-9a-f-]{36}$/i.test(settlementId) ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)
  ) {
    throw new Error("Invalid settlement payment details.");
  }

  const response = await fhSendingRequest(
    "fh_salary_half_payments",
    {
      method: "POST",
      headers: {
        "Prefer": "return=representation"
      },
      body: JSON.stringify({
        settlement_id: settlementId,
        amount_pkr: amount,
        payment_date: paymentDate,
        notes: String(payment.notes || "").trim() || null
      })
    }
  );

  if (!Array.isArray(response) || response.length !== 1) {
    throw new Error("Payment save was not confirmed.");
  }

  return response[0];
}
// FH EMPIRE — Atomic Monthly Settlement Payment

async function fhPayHostMonth(payment) {
  const hostId = String(payment.host_poppo_id || "").trim();
  const month = String(payment.month || "");
  const date = String(payment.payment_date || "");

  const amount = payment.amount_pkr === null
    ? null
    : Number(payment.amount_pkr);

  if (
    !/^\d+$/.test(hostId) ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    (
      amount !== null &&
      (!Number.isFinite(amount) || amount <= 0)
    )
  ) {
    throw new Error("Invalid monthly payment details.");
  }

  const response = await fhSendingRequest(
    "rpc/fh_pay_host_month",
    {
      method: "POST",
      body: JSON.stringify({
        p_host_poppo_id: hostId,
        p_month: month + "-01",
        p_amount_pkr: amount,
        p_payment_date: date,
        p_notes: String(payment.notes || "").trim() || null
      })
    }
  );

  if (!response || response.success !== true) {
    throw new Error("Monthly payment could not be verified.");
  }

  return response;
}

// ==========================================
// FH EMPIRE — EXTERNAL GIFTS (READ ONLY)
// ==========================================

async function fhLoadExternalGifts() {
  return await fhSendingRequest(
    "fh_external_gifts?select=*&order=created_at.desc",
    { method: "GET" }
  );
}

// ==========================================
// FH EMPIRE — EXTERNAL GIFT PAYMENTS
// READ ONLY
// ==========================================

async function fhLoadExternalGiftPayments() {
  return await fhSendingRequest(
    "fh_external_gift_payments?select=*&order=created_at.desc",
    { method: "GET" }
  );
}

// ==========================================
// FH EMPIRE — SAVE EXTERNAL GIFT RECORD
// ==========================================

async function fhSaveExternalGift(giftData) {
  const allowedFields = [
    "host_poppo_id",
    "gift_date",
    "received_points",
    "gross_usd",
    "withdrawal_fee_usd",
    "net_usd",
    "usd_pkr_rate",
    "payable_pkr",
    "notes"
  ];

  const payload = {};

  allowedFields.forEach(field => {
    if (Object.prototype.hasOwnProperty.call(giftData, field)) {
      payload[field] = giftData[field];
    }
  });

  return await fhSendingRequest(
    "fh_external_gifts",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Prefer": "return=representation"
      },
      body: JSON.stringify(payload)
    }
  );
}

 // ==========================================
 // FH EMPIRE — UPDATE EXTERNAL GIFT
 // ==========================================

async function fhUpdateExternalGift(giftId, giftData) {
  if (!giftId) throw new Error("Gift ID missing");

  const allowedFields = [
    "host_poppo_id",
    "gift_date",
    "received_points",
    "gross_usd",
    "withdrawal_fee_usd",
    "net_usd",
    "usd_pkr_rate",
    "payable_pkr",
    "notes"
  ];

  const payload = {};

  allowedFields.forEach(field => {
    if (Object.prototype.hasOwnProperty.call(giftData, field)) {
      payload[field] = giftData[field];
    }
  });

  if (!Object.keys(payload).length) {
    throw new Error("No changes provided");
  }

  return await fhSendingRequest(
    "fh_external_gifts?id=eq." + encodeURIComponent(giftId),
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "Prefer": "return=representation"
      },
      body: JSON.stringify(payload)
    }
  );
}

// ==========================================
// FH EMPIRE — DELETE EXTERNAL GIFT
// ==========================================

async function fhDeleteExternalGift(giftId) {
  if (!giftId) throw new Error("Gift ID missing");

  return await fhSendingRequest(
    "fh_external_gifts?id=eq." + encodeURIComponent(giftId),
    {
      method: "DELETE",
      headers: {
        "Prefer": "return=representation"
      }
    }
  );
}
// ==========================================
// FH EMPIRE — SAVE HOST SETTLEMENT
// ==========================================

async function fhSaveHostSettlement(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid settlement data.");
  }

  const result = await fhSendingRequest(
    "fh_salary_half_settlements",
    {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify(payload)
    }
  );

  if (!Array.isArray(result) || result.length !== 1) {
    throw new Error("Settlement save could not be verified.");
  }

  return result[0];
}

// ==========================================
// FH EMPIRE — SAVE COINS SALE
// ==========================================

async function fhSaveCoinsSale(payload) {
  const coinsSold = Number(payload?.coins_sold);
  const sellingRate = Number(payload?.selling_rate);
  const saleDate = payload?.sale_date;

  if (!Number.isSafeInteger(coinsSold) || coinsSold <= 0) {
    throw new Error("Invalid coins quantity.");
  }

  if (!Number.isFinite(sellingRate) || sellingRate <= 0) {
    throw new Error("Invalid selling rate.");
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate || "")) {
    throw new Error("Invalid sale date.");
  }

  const result = await fhSendingRequest(
    "fh_coin_sales",
    {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        sale_date: saleDate,
        coins_sold: coinsSold,
        selling_rate: sellingRate
      })
    }
  );

  if (!Array.isArray(result) || result.length !== 1) {
    throw new Error("Coins sale save could not be verified.");
  }

  return result[0];
}
// FH EMPIRE — Load Manual Coins Sales
async function fhLoadCoinsSales() {
  const rows = await fhSendingRequest(
    "fh_coin_sales?select=*&order=created_at.asc",
    { method: "GET" }
  );

  return Array.isArray(rows) ? rows : [];
}

// ==========================================
// FH EMPIRE — DELETE COINS SALE
// ==========================================

async function fhDeleteCoinsSale(saleId) {
  if (!saleId) {
    throw new Error("Coins sale ID is missing.");
  }

  const result = await fhSendingRequest(
    "fh_coin_sales?id=eq." + encodeURIComponent(saleId),
    {
      method: "DELETE",
      headers: {
        Prefer: "return=representation"
      }
    }
  );

  if (!Array.isArray(result) || result.length !== 1) {
    throw new Error("Coins sale deletion could not be verified.");
  }

  return result[0];
}

async function fhSetRocketHostDeleted(poppoId, deleted) {

  const rows = await fhSendingRequest(
    "fh_rocket_esports_hosts?poppo_id=eq." +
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
