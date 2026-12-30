"use strict";

(() => {

const $ = id => document.getElementById(id);

const demo =
  new URLSearchParams(location.search).get("demo") === "1";

const n = v => Number(v || 0);
const round = v => Math.round((v + Number.EPSILON) * 100) / 100;

const fmt = v => n(v).toLocaleString("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const whole = v => n(v).toLocaleString("en-US");
const rs = v => "Rs. " + fmt(v);
const usd = v => "$" + fmt(v);

const datePk = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());

const datePoppo = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(Date.now() + 10800000));

const idValue = () => $("pid").value.trim();

const labels = {
  agency: "FH EMPIRE Sending",
  host_arranged: "Host Arranged Sending",
  topup_gift: "Withdrawal Top-up Gift",
  host: "Agency Host",
  customer: "Customer",
  agent: "Under Agent"
};

let profile = null;
let pending = [];
let selected = new Set();
let directory = [];
let history = [];
let scope = null;
let packages = new Map([[50000, 1500]]);
let busy = false;
let ready = false;
let lookupVersion = 0;
let payTarget = null;
let invoice = null;
let invoiceURL = null;
let requestKeys = new Map();

const el = (tag, text, cls) => {
  const x = document.createElement(tag);
  if (text != null) x.textContent = text;
  if (cls) x.className = cls;
  return x;
};

const msg = (text, error = false) => {
  $("message").textContent = text;
  $("message").className = error ? "error" : "ok";
};

function validNum(id, digits = 2, optional = false) {

  const raw = $(id).value.trim();

  if (!raw && optional) return null;

  const v = Number(raw);

  if (
    !/^\d+(\.\d+)?$/.test(raw) ||
    !Number.isFinite(v) ||
    v < 0 ||
    v > 999999999999 ||
    Math.abs(v - Math.round(v * 10 ** digits) / 10 ** digits) > 1e-8
  ) {
    throw Error(
      "Invalid value: " +
      ($(id).closest("label")?.firstChild?.textContent || id)
    );
  }

  return v;
}

function makeButton(text, fn) {
  const b = el("button", text);
  b.type = "button";
  b.onclick = fn;
  return b;
}

function row(container, label, value) {
  const div = el("div", null, "sumrow");
  div.append(el("span", label), el("b", value));
  container.append(div);
}

function toggleTab(key) {

  document.querySelectorAll(".tab").forEach(x => {
    x.hidden = x.id !== key;
  });

  document.querySelectorAll("[data-tab]").forEach(b => {
    b.setAttribute("aria-selected", String(b.dataset.tab === key));
  });

  if (key === "history") {
    loadHistory().catch(e => msg(e.message, true));
  }

  if (key === "directory") {
    loadDirectory().catch(e => msg(e.message, true));
  }
}

/* SUPABASE */

async function api(path, opts = {}) {

  if (demo) {
    throw Error("Demo mode never connects to Supabase");
  }

  return fhSendingRequest(path, opts);
}

async function rows(table, filters = {}, max = 100000) {

  const out = [];

  for (let offset = 0; offset < max; offset += 500) {

    const limit = Math.min(500, max - offset);

    const qs = new URLSearchParams({
      ...filters,
      limit: String(limit),
      offset: String(offset)
    });

    const page = await api(table + "?" + qs);

    if (!Array.isArray(page)) {
      throw Error("Invalid " + table + " response");
    }

    out.push(...page);

    if (page.length < limit) break;
  }

  return out;
}

function rpc(name, args) {
  return api("rpc/" + name, {
    method: "POST",
    body: JSON.stringify(args)
  });
}

/* PROFILE MANAGEMENT */

function currentProfile() {

  if (!profile || profile.id !== idValue()) {
    throw Error("Find the profile first");
  }

  const obj = {
    poppo_id: profile.id,
    profile_type: $("kind").value,
    display_name: $("pname").value.trim(),
    usd_pkr_rate: validNum("rate"),
    coins_per_usd: validNum("coinrate", 0),
    coins_per_pkr: validNum("pkrcoin", 4),
    whatsapp_number: $("phone").value.trim()
  };

  if (
    !obj.display_name ||
    !obj.usd_pkr_rate ||
    !obj.coins_per_usd ||
    !obj.coins_per_pkr
  ) {
    throw Error("Name and valid rates required");
  }

  return obj;
}

function able() {
  return ready && !!profile &&
    profile.id === idValue() && !busy;
}

function setBusy(v) {
  busy = v;
  $("lookup").disabled = v || !ready;
  update();
}

function keyFor(action, data) {

  const s = action + ":" + JSON.stringify(data);

  if (!requestKeys.has(s)) {
    requestKeys.set(s, crypto.randomUUID());
  }

  return [s, requestKeys.get(s)];
}

async function run(action) {

  if (busy) return;

  setBusy(true);

  try {
    await action();
  } catch (e) {
    msg(
      e.message + " — refresh and check records before retrying.",
      true
    );
  } finally {
    setBusy(false);
  }
}

function clearProfile() {

  profile = null;
  pending = [];
  selected.clear();
  scope = null;

  $("pname").value = "";
  $("kind").value = "customer";
  $("kind").disabled = false;
  $("pname").readOnly = false;

  $("rate").value = "280";
  $("coinrate").value = "9700";
  $("pkrcoin").value = "32";
  $("phone").value = "";

  $("profileState").textContent = "Find a profile to begin.";
  $("legacy").hidden = true;
  $("ack").checked = false;
  $("sendAck").checked = false;

  renderPending();
  update();
}

async function verifyName(id) {

  const response = await fetch(
    FH_SUPABASE_URL + "/functions/v1/poppo-profile",
    {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({poppoId: id}),
      signal: AbortSignal.timeout(15000)
    }
  );

  const d = await response.json();

  if (
    !response.ok ||
    !d.success ||
    String(d.id) !== id ||
    !d.nickname
  ) {
    throw Error("Poppo verification unavailable");
  }

  return String(d.nickname).trim();
}

/* SAFE DEMO RECORDS */

const demoRows = [
  {
    id: "demo-a",
    sending_date: datePoppo(),
    sending_type: "agency",
    sending_coins: 100000,
    receiving_points: 70000,
    remaining_usd: 7,
    remaining_charges: 200,
    remaining_host_payment: 0,
    remaining_gift: 0
  },
  {
    id: "demo-b",
    sending_date: datePoppo(),
    sending_type: "host_arranged",
    sending_coins: 100000,
    receiving_points: 70000,
    remaining_usd: 7,
    remaining_charges: 0,
    remaining_host_payment: 2500,
    remaining_gift: 0
  },
  {
    id: "demo-c",
    sending_date: datePoppo(),
    sending_type: "topup_gift",
    sending_coins: 20000,
    receiving_points: 14000,
    remaining_usd: 0,
    remaining_charges: 0,
    remaining_host_payment: 0,
    remaining_gift: 625
  }
];

async function findProfile() {

  const id = idValue();
  const version = ++lookupVersion;

  if (!/^\d{1,20}$/.test(id)) {
    throw Error("Enter valid Poppo ID");
  }

  clearProfile();

  let host, saved, name, verified = true;

  if (demo) {

    name = "Demo Customer";

  } else {

    const [hosts, profiles] = await Promise.all([
      rows("fh_wd_host_directory", {poppo_id: "eq." + id}, 1),
      rows("fh_wd_profiles", {poppo_id: "eq." + id}, 1)
    ]);

    host = hosts[0];
    saved = profiles[0];

    name = host?.host_name || saved?.display_name;

    if (!name) {
      try {
        name = await verifyName(id);
      } catch {
        verified = false;
        name = "";
      }
    }
  }

  if (version !== lookupVersion || id !== idValue()) return;

  profile = {
    id,
    host: !!host,
    hostType: host?.host_type,
    verified
  };

  scope = id;

  $("kind").value = host
    ? "host"
    : saved?.profile_type === "agent"
      ? "agent"
      : "customer";

  $("kind").disabled = !!host;
  $("pname").value = name || id;
  $("pname").readOnly = !!host;

  $("rate").value =
    host && saved?.profile_type !== "host"
      ? 295
      : saved?.usd_pkr_rate ?? (host ? 295 : 280);

  $("coinrate").value = saved?.coins_per_usd ?? 9700;
  $("pkrcoin").value = saved?.coins_per_pkr ?? 32;
  $("phone").value = saved?.whatsapp_number ?? "";

  $("profileState").textContent = host
    ? "Existing host: " + host.host_type +
      (host.is_active === false ? " (inactive)" : "")
    : saved
      ? "Returning " + saved.profile_type
      : verified
        ? "New verified customer — saved on first record"
        : "Name verification unavailable — check ID and enter name manually";

  if (!verified && !name) $("pname").value = "";

  $("legacy").hidden = !host;

  await loadPending(id);

  msg("Profile loaded.");
  update();
}

/* SENDING LEDGER */

const isPending = r =>
  n(r.remaining_usd) > 0 ||
  n(r.remaining_charges) > 0 ||
  n(r.remaining_host_payment) > 0 ||
  n(r.remaining_gift) > 0;

async function loadPending(id) {

  const data = demo
    ? demoRows.map(r => ({...r, poppo_id: id}))
    : await rows("fh_wd_pending", {
        poppo_id: "eq." + id,
        order: "sending_date.desc,id.asc"
      });

  if (id !== idValue() || profile?.id !== id) return;

  pending = data;

  selected = new Set(
    [...selected].filter(key =>
      pending.some(r => r.id === key && isPending(r))
    )
  );

  renderPending();
  update();
}

function renderPending() {

  const box = $("pending");

  box.replaceChildren();

  const open = pending.filter(isPending);

  if (!open.length) {
    box.append(el(
      "small",
      profile ? "No pending entries in new ledger." : "Select a profile."
    ));
  }

  for (const r of open) {

    const wrap = el("div", null, "card");
    const label = el("label", null, "check");
    const ck = el("input");

    ck.type = "checkbox";
    ck.checked = selected.has(r.id);

    ck.onchange = () => {
      ck.checked ? selected.add(r.id) : selected.delete(r.id);
      update();
    };

    label.append(
      ck,
      el("b", labels[r.sending_type] + " · " +
        whole(r.sending_coins) + " coins")
    );

    wrap.append(
      label,
      el("small", r.sending_date +
        " · Receiving " + whole(r.receiving_points) + " pts"),
      el("small",
        "Deduct " + usd(r.remaining_usd) +
        " | Charges " + rs(r.remaining_charges) +
        " | Host pay " + rs(r.remaining_host_payment) +
        " | Gift " + rs(r.remaining_gift)
      )
    );

    box.append(wrap);
  }

  const ledger = $("sendingLedger");
  ledger.replaceChildren();

  if (!pending.length) {
    ledger.append(el("small", "No entries."));
    return;
  }

  const table = el("table");
  const head = el("tr");

  ["Date", "Type", "Sending", "Receiving", "Status"]
    .forEach(x => head.append(el("th", x)));

  table.append(head);

  for (const r of pending) {

    const tr = el("tr");

    [
      r.sending_date,
      labels[r.sending_type],
      whole(r.sending_coins),
      whole(r.receiving_points),
      isPending(r) ? "Pending" : "Allocated"
    ].forEach(x => tr.append(el("td", x)));

    table.append(tr);
  }

  ledger.append(table);
}

/* WITHDRAWAL CALCULATION */

function calculate() {

  const p = currentProfile();

  const received = validNum("received");
  const gross = validNum("gross", 0, true);
  const mode = $("mode").value;
  const wrDate = $("wdate").value;

  if (!received || !wrDate) {
    throw Error("Enter withdrawal date and actual received USD");
  }

  if (
    gross !== null &&
    (!gross || received > gross / 10000 + .005)
  ) {
    throw Error("Actual received exceeds gross withdrawal");
  }

  const selectedRows =
    pending.filter(r => selected.has(r.id));

  if (selectedRows.some(r =>
    !isPending(r) || r.sending_date > wrDate
  )) {
    throw Error("Selected sending date is after withdrawal date");
  }

  const sum = k =>
    round(selectedRows.reduce((a, r) => a + n(r[k]), 0));

  const deduct = sum("remaining_usd");
  const charges = sum("remaining_charges");
  const hostPay = sum("remaining_host_payment");
  const gift = sum("remaining_gift");

  let coinUsd = 0;
  let coinPrice = 0;
  let coins = 0;

  if (mode === "usd") {

    coinUsd = validNum("coinusd");

    if (!coinUsd) throw Error("Enter USD for coins");

    coins = Math.floor(
      Math.round(coinUsd * 100) * p.coins_per_usd / 100
    );
  }

  if (mode === "package") {

    coins = validNum("packagecoins", 0);

    if (!coins) throw Error("Enter requested coins");

    coinPrice =
      validNum("packageprice", 2, true) ??
      packages.get(coins) ??
      round(coins / p.coins_per_pkr);

    if (!coinPrice) {
      throw Error("Coins package price must be positive");
    }
  }

  const cashBase = Math.round(
    (
      Math.round(received * 100) -
      Math.round(deduct * 100) -
      Math.round(coinUsd * 100)
    ) * Math.round(p.usd_pkr_rate * 100) / 100
  ) / 100;

  const cash = round(
    cashBase + hostPay - charges - gift - coinPrice
  );

  if (round(deduct + coinUsd) > received || cash < 0) {
    throw Error(
      "Withdrawal does not cover selected sending, charges or coins. Adjust selection."
    );
  }

  return {
    p, received, gross, mode, wrDate, deduct,
    charges, hostPay, gift, coinUsd, coinPrice,
    coins, cash, selectedRows
  };
}

/* PAID SENDING — POINTS OR COINS */

function sendingCalc() {

  const p = currentProfile();
  const kind = $("stype").value;

  const mode = kind === "topup_gift"
    ? "coins"
    : $("smode").value;

  const date = $("sdate").value;

  let coins;
  let points;
  let enteredPoints = null;
  let retained = 0;

  if (mode === "points") {

    enteredPoints = validNum("spoints", 0);

    // 50K coins = 35K receiving points.
    // Count complete gift blocks only.

    coins = Math.floor(enteredPoints / 35000) * 50000;
    points = coins * 7 / 10;
    retained = enteredPoints - points;

    if (!coins) {
      throw Error(
        "No complete 50K gift block. Minimum receiving is 35,000 points."
      );
    }

  } else {

    coins = validNum("scoins", 0);
    points = Math.round(coins * 7 / 10);

  }

  if (!date || !coins) {
    throw Error("Enter valid date and sending");
  }

  const purchase = kind === "host_arranged"
    ? validNum("purchase")
    : 0;

  const charge = kind === "topup_gift"
    ? 0
    : validNum("charges", 2, true) ?? 0;

  const gift = kind === "topup_gift"
    ? (
        validNum("giftprice", 2, true) ??
        packages.get(coins) ??
        round(coins / p.coins_per_pkr)
      )
    : 0;

  if (kind === "host_arranged" && !purchase) {
    throw Error("Enter host purchase rate");
  }

  const notes = [
    enteredPoints === null
      ? ""
      : "Points input: " + enteredPoints +
        "; paid sending receiving: " + points +
        "; host retained points: " + retained,
    $("snotes").value.trim()
  ].filter(Boolean).join(" | ");

  return {
    p, kind, mode, coins, points, enteredPoints,
    retained, date, purchase, charge, gift,
    agency: validNum("agencycost", 2, true),
    notes
  };
}

/* LIVE PREVIEW */

function update() {

  const enabled = able();

  $("saveProfile").disabled = !enabled || demo;

  const mode = $("mode").value;

  $("usdWrap").hidden = mode !== "usd";
  $("packageWrap").hidden = mode !== "package";
  $("priceWrap").hidden = mode !== "package";

  const kind = $("stype").value;

  $("purchaseWrap").hidden = kind !== "host_arranged";
  $("giftWrap").hidden = kind !== "topup_gift";
  $("chargeWrap").hidden = kind === "topup_gift";
  $("smodeWrap").hidden = kind === "topup_gift";

  const byPoints =
    kind !== "topup_gift" &&
    $("smode").value === "points";

  $("scoinsWrap").hidden = byPoints;
  $("spointsWrap").hidden = !byPoints;

  const sp = $("sendPreview");

  sp.replaceChildren();

  let sendGood = false;

  try {

    const s = sendingCalc();

    row(sp, "Sending", whole(s.coins) + " coins");

    if (s.enteredPoints !== null) {
      row(sp, "Entered total receiving",
        whole(s.enteredPoints) + " pts");
    }

    row(sp, "Paid sending receiving", whole(s.points) + " pts");

    if (s.enteredPoints !== null) {
      row(sp, "Host retained receiving", whole(s.retained) + " pts");
    }

    row(sp, "USD recovery (deduct once)",
      usd(s.kind === "topup_gift" ? 0 : round(s.points / 10000)));

    row(sp, "Sending payout", rs(round(s.coins * s.purchase / 100000)));
    row(sp, "Charges", rs(round(s.coins * s.charge / 100000)));
    row(sp, "Gift cost", rs(s.gift));

    sendGood = true;

  } catch (e) {
    sp.append(el("small", e.message));
  }

  $("saveSending").disabled =
    !enabled || demo || !sendGood || !$("sendAck").checked;

  $("preview").replaceChildren();

  let good = false;

  try {

    const a = calculate();
    const box = $("preview");

    if (a.gross !== null) {

      row(box, "Gross withdrawal", usd(a.gross / 10000));

      row(box, "Fee / difference",
        usd(Math.max(0, a.gross / 10000 - a.received)));
    }

    row(box, "Net USD actually received (after fee)", usd(a.received));
    row(box, "Receiving recovery", "-" + usd(a.deduct));
    row(box, "Rate", rs(a.p.usd_pkr_rate) + "/USD");
    row(box, "Host sending payment", "+" + rs(a.hostPay));
    row(box, "Sending charges", "-" + rs(a.charges));
    row(box, "Top-up gift", "-" + rs(a.gift));

    if (a.mode === "usd") {
      row(box, "USD allocated to coins", usd(a.coinUsd));
    }

    if (a.mode === "package") {
      row(box, "Coins package", "-" + rs(a.coinPrice));
    }

    $("cashTotal").textContent = rs(a.cash);
    $("coinsTotal").textContent = whole(a.coins);
    $("previewError").textContent = "";

    good = true;

  } catch (e) {

    $("cashTotal").textContent = "—";
    $("coinsTotal").textContent = "—";
    $("previewError").textContent = e.message;

  }

  $("saveWithdrawal").disabled =
    !enabled || demo || !good || !$("ack").checked;

  $("demoInvoice").disabled = !good;
}

/* SAVE RECORDS */

async function saveProfile() {

  const p = currentProfile();

  await rpc("fh_wd_save_profile", {p});

  msg("Profile and rates saved.");

  await findProfile();
}

async function saveSending() {

  const s = sendingCalc();

  const payload = {
    profile: s.p,
    sending_type: s.kind,
    sending_date: s.date,
    sending_coins: s.coins,
    receiving_points: s.points,
    purchase_rate: s.purchase,
    charge_rate: s.charge,
    gift_cost_pkr: s.gift,
    agency_cost_pkr: s.agency,
    notes: s.notes
  };

  if (!confirm(
    "Record new " + labels[s.kind] +
    " of " + whole(s.coins) + " coins?"
  )) return;

  const [key, id] = keyFor("sending", payload);

  await rpc("fh_wd_save_sending", {
    p: {...payload, id}
  });

  requestKeys.delete(key);

  $("scoins").value = "";
  $("spoints").value = "";
  $("giftprice").value = "";
  $("agencycost").value = "";
  $("snotes").value = "";
  $("sendAck").checked = false;

  await loadPending(s.p.poppo_id);

  msg("Sending record saved.");
}

async function saveSettlement() {

  const a = calculate();

  const ids = a.selectedRows.map(r => r.id).sort();

  const p = {
    profile: a.p,
    withdrawal_date: a.wrDate,
    gross_points: a.gross,
    received_usd: a.received,
    coins_mode: a.mode,
    coins_allocated_usd: a.coinUsd,
    payable_coins: a.coins,
    coins_package_pkr: a.coinPrice,
    platform_reference: $("reference").value.trim()
  };

  const expected = {
    receiving_deduction_usd: a.deduct,
    sending_charges_pkr: a.charges,
    host_sending_payable_pkr: a.hostPay,
    gift_deduction_pkr: a.gift,
    payable_pkr: a.cash,
    payable_coins: a.coins
  };

  if (!confirm(
    "Save settlement?\nCash payable: " + rs(a.cash) +
    "\nCoins payable: " + whole(a.coins) +
    "\nThis does NOT record actual payment."
  )) return;

  const [key, req] = keyFor("withdrawal", {
    p, ids, expected
  });

  await rpc("fh_wd_confirm_settlement", {
    p: {...p, request_id: req},
    p_ids: ids,
    p_expected: expected
  });

  requestKeys.delete(key);
  selected.clear();

  $("received").value = "";
  $("gross").value = "";
  $("coinusd").value = "";
  $("packagecoins").value = "";
  $("packageprice").value = "";
  $("reference").value = "";

  $("ack").checked = false;

  await loadPending(a.p.poppo_id);

  scope = a.p.poppo_id;

  toggleTab("history");

  msg("Withdrawal saved. Record actual payments in history.");
}

/* WITHDRAWAL HISTORY */

async function loadHistory() {

  const thisScope = scope;

  const data = demo
    ? []
    : await rows("fh_wd_history", {
        ...(thisScope ? {poppo_id: "eq." + thisScope} : {}),
        order: "withdrawal_date.desc,invoice_no.desc"
      });

  if (thisScope !== scope) return;

  history = data;

  renderHistory();
}

function renderHistory() {

  const box = $("historyList");

  box.replaceChildren();

  $("historyScope").textContent = scope
    ? "Profile " + scope + " • New ledger only"
    : "All profiles • New ledger only";

  const ov = $("overview");

  ov.replaceChildren();

  const stats = [
    ["Withdrawals", whole(history.length)],
    ["Received USD", usd(history.reduce((s,x) =>
      s + n(x.received_usd), 0))],
    ["Cash remaining", rs(history.reduce((s,x) =>
      s + n(x.remaining_pkr), 0))],
    ["Coins remaining", whole(history.reduce((s,x) =>
      s + n(x.remaining_coins), 0))]
  ];

  for (const [k,v] of stats) {

    const c = el("div", null, "card");

    c.append(el("small", k), el("span", v, "big"));

    ov.append(c);
  }

  if (!history.length) {
    box.append(el("small", "No saved withdrawals."));
    return;
  }

  const table = el("table");
  const head = el("tr");

  [
    "Invoice / Date",
    "Customer",
    "Received",
    "Cash / Coins remaining",
    "Status",
    "Actions"
  ].forEach(x => head.append(el("th", x)));

  table.append(head);

  for (const r of history) {

    const tr = el("tr");

    tr.append(
      el("td", invoiceNo(r) + " · " + r.withdrawal_date),
      el("td", r.customer_name + " · " + r.poppo_id),
      el("td", usd(r.received_usd)),
      el("td", rs(r.remaining_pkr) + " / " + whole(r.remaining_coins)),
      el("td", r.payment_status,
        r.payment_status === "FULLY PAID" ? "status paid" : "status")
    );

    const actions = el("td");

    const b = makeButton("Add Payment", () => openPayment(r));

    b.disabled = r.payment_status === "FULLY PAID";

    actions.append(
      b,
      makeButton("Invoice", () =>
        openSavedInvoice(r.id).catch(e => msg(e.message, true)))
    );

    tr.append(actions);
    table.append(tr);
  }

  box.append(table);
}

/* UNIFIED DIRECTORY */

async function loadDirectory() {

  if (demo) {

    directory = [{
      poppo_id: "10000001",
      host_name: "Demo Customer",
      profile_type: "customer",
      rate: 280
    }];

  } else {

    const [hosts, profiles] = await Promise.all([
      rows("fh_wd_host_directory", {order: "poppo_id.asc"}),
      rows("fh_wd_profiles", {order: "poppo_id.asc"})
    ]);

    const m = new Map(profiles.map(p => [
      p.poppo_id,
      {
        poppo_id: p.poppo_id,
        host_name: p.display_name || p.poppo_id,
        profile_type: p.profile_type,
        rate: p.usd_pkr_rate
      }
    ]));

    for (const h of hosts) {

      const old = m.get(h.poppo_id);

      m.set(h.poppo_id, {
        ...h,
        profile_type: "host",
        rate: old?.profile_type === "host" ? old.rate : 295
      });
    }

    directory = [...m.values()];
  }

  renderDirectory();
}

function renderDirectory() {

  const box = $("directoryList");

  const q = $("search").value.toLowerCase().trim();
  const filter = $("dirFilter").value;

  box.replaceChildren();

  const list = directory.filter(x =>
    (filter === "all" || x.profile_type === filter) &&
    String(x.host_name + " " + x.poppo_id)
      .toLowerCase().includes(q)
  );

  for (const p of list) {

    const c = el("div", null, "card");

    c.append(
      el("h3", p.host_name || p.poppo_id),
      el("small", p.poppo_id + " · " +
        (p.host_type || labels[p.profile_type])),
      el("b", rs(p.rate) + "/USD"),
      makeButton("Open Profile", () => {
        lookupVersion++;
        $("pid").value = p.poppo_id;
        clearProfile();
        toggleTab("settle");
        run(findProfile);
      })
    );

    box.append(c);
  }

  if (!box.children.length) {
    box.append(el("small", "No matches."));
  }
}

/* ACTUAL PAYMENTS */

function openPayment(r) {

  payTarget = r;

  $("payDate").value = datePk();
  $("payCash").value = n(r.remaining_pkr);
  $("payCoins").value = n(r.remaining_coins);

  $("payMethod").value = "";
  $("payRef").value = "";
  $("payError").textContent = "";

  $("payInfo").textContent =
    r.customer_name + " · " +
    rs(r.remaining_pkr) + " cash / " +
    whole(r.remaining_coins) + " coins pending";

  $("payDialog").showModal();
}

async function recordPayment() {

  if (!payTarget || busy) return;

  try {

    const r = payTarget;

    const p = {
      settlement_id: r.id,
      payment_date: $("payDate").value,
      amount_pkr: validNum("payCash", 2, true) ?? 0,
      amount_coins: validNum("payCoins", 0, true) ?? 0,
      payment_method: $("payMethod").value.trim(),
      payment_reference: $("payRef").value.trim()
    };

    if (
      !p.payment_date ||
      (!p.amount_pkr && !p.amount_coins) ||
      p.amount_pkr > n(r.remaining_pkr) ||
      p.amount_coins > n(r.remaining_coins)
    ) {
      throw Error("Invalid payment amount");
    }

    if (!confirm("Confirm these amounts were actually delivered?")) {
      return;
    }

    setBusy(true);

    $("confirmPayment").disabled = true;

    const [key, id] = keyFor("payment", p);

    await rpc("fh_wd_add_payment", {
      p: {...p, request_id: id}
    });

    requestKeys.delete(key);

    $("payDialog").close();

    await loadHistory();

    msg("Actual payment saved.");

  } catch (e) {

    $("payError").textContent =
      e.message + " — check history before retrying.";

  } finally {

    setBusy(false);
    $("confirmPayment").disabled = false;

  }
}

/* INVOICE DATA */

function invoiceNo(r) {

  return r.invoice_no
    ? "FH-WD-" + String(r.invoice_no).padStart(5, "0")
    : "DEMO";
}

function invoiceRows(r) {

  const a = [];

  if (r.gross_points != null) {

    a.push([
      "Gross withdrawal",
      usd(n(r.gross_points) / 10000)
    ]);

    a.push([
      "Platform fee / difference",
      usd(Math.max(
        0,
        n(r.gross_points) / 10000 - n(r.received_usd)
      ))
    ]);
  }

  a.push(
    ["Net USD received (after fee)", usd(r.received_usd)],
    ["Exchange rate", rs(r.usd_pkr_rate) + " / USD"]
  );

  if (n(r.receiving_deduction_usd)) {
    a.push([
      "Sending receiving deduction",
      "- " + usd(r.receiving_deduction_usd)
    ]);
  }

  if (n(r.host_sending_payable_pkr)) {
    a.push([
      "Host arranged sending payment",
      "+ " + rs(r.host_sending_payable_pkr)
    ]);
  }

  if (n(r.sending_charges_pkr)) {
    a.push([
      "Sending charges",
      "- " + rs(r.sending_charges_pkr)
    ]);
  }

  if (n(r.gift_deduction_pkr)) {
    a.push([
      "Withdrawal top-up gift",
      "- " + rs(r.gift_deduction_pkr)
    ]);
  }

  if (n(r.coins_allocated_usd)) {
    a.push([
      "USD allocated to coins",
      "- " + usd(r.coins_allocated_usd)
    ]);
  }

  if (n(r.coins_package_pkr)) {
    a.push([
      "Requested coins package",
      "- " + rs(r.coins_package_pkr)
    ]);
  }

  return a;
}

/* PROFESSIONAL INVOICE DESIGN */

function canvasInvoice(r, logo) {

  const details = invoiceRows(r);

  const showCoins =
    n(r.payable_coins) !== 0 ||
    n(r.paid_coins) !== 0 ||
    n(r.remaining_coins) !== 0;

  const showCash =
    n(r.payable_pkr) !== 0 ||
    n(r.paid_pkr) !== 0 ||
    n(r.remaining_pkr) !== 0 ||
    !showCoins;

  const tableY = 440; const rowHeight = Math.min(165, Math.floor(560 / Math.max(1,details.length)));
  const totalY = Math.max(960, tableY + details.length * rowHeight + 26);
  const paymentY = totalY + 190;
  const statusY = 1418;
  const footerY = 1532;

  const c = document.createElement("canvas");

  c.width = 1200;
  c.height = 1697;

  const x = c.getContext("2d");

  const navy = "#14243d";
  const gold = "#c5a052";
  const muted = "#64748b";
  const green = "#15803d";
  const lineColor = "#e3e8ef";

  function txt(
    s,a,b,size=27,color=navy,
    bold=false,align="left",max=1072
  ) {

    x.font = (bold ? "bold " : "") +
      size + "px Arial, sans-serif";

    x.fillStyle = color;
    x.textAlign = align;

    x.fillText(String(s ?? ""),a,b,max);
  }

  function box(a,b,w,h,fill,stroke) {

    x.fillStyle = fill;
    x.fillRect(a,b,w,h);

    if (stroke) {

      x.strokeStyle = stroke;
      x.lineWidth = 2;
      x.strokeRect(a,b,w,h);

    }
  }

  function line(y,color=lineColor) {
    box(64,y,1072,2,color);
  }

  // White paper and golden border

  box(0,0,c.width,c.height,"#ffffff");

  box(
    28,28,1144,c.height-56,
    "#ffffff",lineColor
  );

  box(28,28,1144,10,gold);

  // Original FH EMPIRE logo

  const logoScale = Math.min(
    132 / logo.naturalWidth,
    132 / logo.naturalHeight
  );

  const logoW = logo.naturalWidth * logoScale;
  const logoH = logo.naturalHeight * logoScale;

  x.drawImage(logo,
    64+(132-logoW)/2,
    55+(132-logoH)/2,
    logoW,
    logoH
  );

  txt("FH EMPIRE",222,108,52,navy,true);

  txt(
    "WITHDRAWAL & SENDING SETTLEMENT",
    224,150,23,muted,false,"left",906
  );

  line(207,gold);

  // Invoice information

  txt(invoiceNo(r),64,247,30,navy,true);

  txt(
    r.withdrawal_date,
    1136,247,25,muted,false,"right"
  );

  box(64,268,1072,134,"#f4f7fb",lineColor);

  txt("CUSTOMER / HOST",84,301,21,muted,true);

  txt(
    r.customer_name,
    84,343,36,navy,true,"left",1030
  );

  txt(
    "Poppo ID: "+r.poppo_id+
    "   |   "+(labels[r.profile_type]||"Profile"),
    84,380,25,muted,false,"left",1030
  );

  // Dynamic settlement details

  let y = tableY;

  for (const [k,v] of details) {

    txt(k,70,y+Math.round(rowHeight/2),27,muted,false,"left",650);

    txt(v,1130,y+Math.round(rowHeight/2),28,navy,true,"right",410);

    line(y+rowHeight-12);

    y += rowHeight;
  }

  // Payable amounts

  box(
    64,totalY,1072,160,
    "#f8f3e5","#e1c98b"
  );

  if (showCash) {

    txt(
      "CASH PAYABLE",
      86,totalY+38,22,navy,true
    );

    txt(
      rs(r.payable_pkr),
      86,totalY+108,42,green,true,
      "left",showCoins?500:1028
    );
  }

  if (showCoins) {

    const side = showCash ? "right" : "left";
    const a = showCash ? 1114 : 86;

    txt(
      "COINS PAYABLE",
      a,totalY+38,22,navy,true,side
    );

    txt(
      whole(r.payable_coins),
      a,totalY+108,42,green,true,
      side,showCash?500:1028
    );
  }

  if (showCash && showCoins) {
    box(599,totalY+18,2,124,"#e1c98b");
  }

  // Actual payments

  if (showCash) {

    txt(
      "Cash paid: "+rs(r.paid_pkr),
      70,paymentY+27,25,muted,false,
      "left",showCoins?510:1050
    );

    txt(
      "Cash remaining: "+rs(r.remaining_pkr),
      70,paymentY+70,27,navy,true,
      "left",showCoins?510:1050
    );
  }

  if (showCoins) {

    const side = showCash ? "right" : "left";

    const a = showCash ? 1130 : 70;

    txt(
      "Coins paid: "+whole(r.paid_coins),
      a,paymentY+27,25,muted,false,
      side,showCash?510:1050
    );

    txt(
      "Coins remaining: "+whole(r.remaining_coins),
      a,paymentY+70,27,navy,true,
      side,showCash?510:1050
    );
  }

  // Payment status

  const status = r.payment_status || "UNKNOWN";

  const colors =
    status === "FULLY PAID"
      ? ["#eaf7ee","#15803d"]
      : status === "PARTIALLY PAID"
        ? ["#fff5db","#966611"]
        : status === "UNPAID"
          ? ["#fef0f0","#b91c1c"]
          : ["#f1f5f9",navy];

  box(64,statusY,1072,57,colors[0]);

  txt(
    status,
    600,statusY+38,27,
    colors[1],true,"center"
  );

  // Footer

  line(footerY,gold);

  txt(
    "Thank you for trusting FH EMPIRE",
    600,footerY+35,26,navy,true,"center"
  );

  txt(
    "fhempire.com",
    600,footerY+66,21,muted,false,"center"
  );

  return c;
}

/* AUTO-FIT A4 PDF */

function makePdf(jpeg,c) {

  const enc = new TextEncoder();

  const parts = [];
  const off = [0];

  let len = 0;

  const add = v => {

    const b = typeof v === "string"
      ? enc.encode(v)
      : v;

    parts.push(b);
    len += b.length;

  };

  const obj = (i,body) => {

    off[i] = len;

    add(
      i+" 0 obj\n"+
      body+"\nendobj\n"
    );

  };

  add("%PDF-1.4\n%FH\n");

  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");

  obj(2,
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"
  );

  obj(3,
    "<< /Type /Page /Parent 2 0 R "+
    "/MediaBox [0 0 595.28 841.89] "+
    "/Resources << /XObject << /Im0 5 0 R >> >> "+
    "/Contents 4 0 R >>"
  );

  const pageW = 595.28;
  const pageH = 841.89;
  const margin = 18;

  const scale = Math.min(
    (pageW-2*margin)/c.width,
    (pageH-2*margin)/c.height
  );

  const w = c.width*scale;
  const h = c.height*scale;

  const left = (pageW-w)/2;
  const bottom = pageH-margin-h;

  const draw =
    "q\n"+
    w.toFixed(4)+" 0 0 "+
    h.toFixed(4)+" "+
    left.toFixed(4)+" "+
    bottom.toFixed(4)+
    " cm\n/Im0 Do\nQ\n";

  obj(
    4,
    "<< /Length "+
    enc.encode(draw).length+
    " >>\nstream\n"+
    draw+"endstream"
  );

  off[5] = len;

  add(
    "5 0 obj\n"+
    "<< /Type /XObject /Subtype /Image "+
    "/Width "+c.width+
    " /Height "+c.height+
    " /ColorSpace /DeviceRGB "+
    "/BitsPerComponent 8 "+
    "/Filter /DCTDecode "+
    "/Length "+jpeg.length+
    " >>\nstream\n"
  );

  add(jpeg);

  add("\nendstream\nendobj\n");

  const start = len;

  add("xref\n0 6\n0000000000 65535 f \n");

  for (let i=1;i<=5;i++) {

    add(
      String(off[i]).padStart(10,"0")+
      " 00000 n \n"
    );

  }

  add(
    "trailer\n"+
    "<< /Size 6 /Root 1 0 R >>\n"+
    "startxref\n"+start+"\n%%EOF"
  );

  return new Blob(parts,{
    type:"application/pdf"
  });
}

/* JPG / PDF / SHARE */

async function toInvoice(r) {

  const logo = await new Promise((resolve, reject) => {

    const img = new Image();

    img.onload = () => resolve(img);

    img.onerror = () => reject(
      Error("FH EMPIRE logo could not be loaded.")
    );

    img.src = new URL(
      "images/logo.png",
      document.baseURI
    ).href;

  });

  const c = canvasInvoice(r, logo);

  const url = c.toDataURL("image/jpeg", .94);

  const data = Uint8Array.from(
    atob(url.split(",")[1]),
    a => a.charCodeAt(0)
  );

  const base =
    "FH_" +
    String(r.customer_name)
      .replace(/[\\/:*?"<>|\s\x00-\x1f]+/g,"_")
      .slice(0,70) +
    "_" + r.poppo_id +
    "_" + r.withdrawal_date +
    "_" + invoiceNo(r);

  return {
    r,
    jpg: new File([data],base+".jpg",{type:"image/jpeg"}),
    pdf: new File([makePdf(data,c)],base+".pdf",
      {type:"application/pdf"})
  };
}

async function openInvoice(r) {

  invoice = await toInvoice(r);

  if (invoiceURL) URL.revokeObjectURL(invoiceURL);

  invoiceURL = URL.createObjectURL(invoice.jpg);

  $("invoiceImage").src = invoiceURL;
  $("invoiceStatus").textContent = "";

  $("invoiceDialog").showModal();
}

async function openSavedInvoice(id) {

  const data = await rows(
    "fh_wd_history",
    {id:"eq."+id},
    1
  );

  if (!data[0]) throw Error("Withdrawal not found");

  await openInvoice(data[0]);
}

function download(which) {

  if (!invoice) return;

  const f = invoice[which];

  const url = URL.createObjectURL(f);

  const a = el("a");

  a.href = url;
  a.download = f.name;
  a.click();

  setTimeout(() => URL.revokeObjectURL(url),2000);
}

async function share(which) {

  if (!invoice) return;

  const f = invoice[which];

  try {

    if (
      !navigator.canShare ||
      !navigator.canShare({files:[f]})
    ) {
      throw Error(
        "Direct file sharing is unavailable in this browser. Use Download."
      );
    }

    await navigator.share({
      files:[f],
      title:invoiceNo(invoice.r)
    });

  } catch (e) {

    if (e.name !== "AbortError") {
      $("invoiceStatus").textContent = e.message;
    }

  }
}

function messageFor(r) {

  const dateParts = String(r.withdrawal_date).split("-");

  const months = [
    "Jan","Feb","Mar","Apr","May","Jun",
    "Jul","Aug","Sep","Oct","Nov","Dec"
  ];

  const date = dateParts.length === 3
    ? dateParts[2] + " " +
      months[Number(dateParts[1]) - 1] + " " +
      dateParts[0]
    : r.withdrawal_date;

  const status = r.payment_status || "UNKNOWN";

  const statusIcon =
    status === "FULLY PAID" ? "🟢" :
    status === "PARTIALLY PAID" ? "🟠" : "🔴";

  const lines = [

    "👑 *FH EMPIRE | WITHDRAWAL STATEMENT*",
    "━━━━━━━━━━━━━━━━━━",

    "*Invoice:* " + invoiceNo(r),
    "*Name:* " + r.customer_name,
    "*Poppo ID:* " + r.poppo_id,
    "*Date:* " + date,

    "",

    "💵 Withdrawal Received: *" +
      usd(r.received_usd) + "*",

    "💱 Exchange Rate: " +
      rs(r.usd_pkr_rate) + "/USD"

  ];

  if (r.gross_points != null) {

    const gross = n(r.gross_points) / 10000;
    const fee = round(gross - n(r.received_usd));

    lines.push("Gross Withdrawal: " + usd(gross));

    if (fee > 0) {
      lines.push("Withdrawal Fee / Difference: " + usd(fee));
    }

  }

  if (n(r.receiving_deduction_usd)) {
    lines.push(
      "Paid Sending Recovery: -" +
      usd(r.receiving_deduction_usd)
    );
  }

  if (n(r.host_sending_payable_pkr)) {
    lines.push(
      "Sending Payment: +" +
      rs(r.host_sending_payable_pkr)
    );
  }

  if (n(r.sending_charges_pkr)) {
    lines.push(
      "Sending Charges: -" +
      rs(r.sending_charges_pkr)
    );
  }

  if (n(r.gift_deduction_pkr)) {
    lines.push(
      "Gift Charges: -" +
      rs(r.gift_deduction_pkr)
    );
  }

  if (n(r.coins_allocated_usd)) {
    lines.push(
      "USD Converted to Coins: " +
      usd(r.coins_allocated_usd)
    );
  }

  if (n(r.coins_package_pkr)) {
    lines.push(
      "Coins Package: -" +
      rs(r.coins_package_pkr)
    );
  }

  lines.push("");

  if (n(r.payable_pkr) || !n(r.payable_coins)) {

    lines.push(
      "*Total Cash Payable: " +
      rs(r.payable_pkr) + "*"
    );

    lines.push(
      "Amount Paid: " +
      rs(r.paid_pkr)
    );

    lines.push(
      "*Remaining Cash: " +
      rs(r.remaining_pkr) + "*"
    );

  }

  if (n(r.payable_coins)) {

    lines.push("");

    lines.push(
      "🪙 *Total Coins: " +
      whole(r.payable_coins) + "*"
    );

    lines.push(
      "Coins Delivered: " +
      whole(r.paid_coins)
    );

    lines.push(
      "*Remaining Coins: " +
      whole(r.remaining_coins) + "*"
    );

  }

  lines.push(
    "",
    statusIcon + " *Payment Status: " + status + "*",
    "━━━━━━━━━━━━━━━━━━",
    "Thank you for trusting FH EMPIRE.",
    "🌐 fhempire.com"
  );

  return lines.join("\n");
}

/* EVENT HANDLERS */

$("lookup").onclick = () => run(findProfile);

$("pid").oninput = () => {

  lookupVersion++;
  clearProfile();

};

$("pid").onkeydown = e => {

  if (e.key === "Enter") {

    e.preventDefault();
    run(findProfile);

  }
};

$("kind").onchange = () => {

  if (!profile?.host) $("rate").value = "280";

  update();

};

$("saveProfile").onclick = () => run(saveProfile);
$("saveSending").onclick = () => run(saveSending);
$("saveWithdrawal").onclick = () => run(saveSettlement);

$("selectAll").onclick = () => {

  selected = new Set(
    pending.filter(isPending).map(r => r.id)
  );

  renderPending();
  update();

};

$("clearAll").onclick = () => {

  selected.clear();
  renderPending();
  update();

};

document.querySelectorAll("input,select").forEach(x => {
  x.addEventListener("input",update);
});

document.querySelectorAll("[data-tab]").forEach(b => {
  b.onclick = () => toggleTab(b.dataset.tab);
});

document.querySelectorAll("[data-close]").forEach(b => {
  b.onclick = () => $(b.dataset.close).close();
});

$("allHistory").onclick = () => {

  scope = null;

  loadHistory().catch(e => msg(e.message,true));

};

$("reloadHistory").onclick = () =>
  loadHistory().catch(e => msg(e.message,true));

$("reloadDirectory").onclick = () =>
  loadDirectory().catch(e => msg(e.message,true));

$("search").oninput = renderDirectory;
$("dirFilter").onchange = renderDirectory;

$("confirmPayment").onclick = recordPayment;

$("jpg").onclick = () => download("jpg");
$("pdf").onclick = () => download("pdf");

$("shareJpg").onclick = () => share("jpg");
$("sharePdf").onclick = () => share("pdf");

$("copyMessage").onclick = async () => {

  try {

    await navigator.clipboard.writeText(messageFor(invoice.r));

    $("invoiceStatus").textContent = "Message copied.";

  } catch {

    $("invoiceStatus").textContent =
      "Clipboard unavailable. Use JPG or PDF.";

  }
};

$("demoInvoice").onclick = async () => {

  try {

    const a = calculate();

    await openInvoice({
      customer_name:a.p.display_name,
      poppo_id:a.p.poppo_id,
      profile_type:a.p.profile_type,
      withdrawal_date:a.wrDate,
      gross_points:a.gross,
      received_usd:a.received,
      usd_pkr_rate:a.p.usd_pkr_rate,
      receiving_deduction_usd:a.deduct,
      sending_charges_pkr:a.charges,
      host_sending_payable_pkr:a.hostPay,
      gift_deduction_pkr:a.gift,
      coins_allocated_usd:a.coinUsd,
      coins_package_pkr:a.coinPrice,
      payable_pkr:a.cash,
      payable_coins:a.coins,
      paid_pkr:0,
      paid_coins:0,
      remaining_pkr:a.cash,
      remaining_coins:a.coins,
      payment_status:"DEMO — NOT A PAYMENT"
    });

  } catch (e) {

    msg(e.message,true);

  }
};

/* INITIALIZATION */

async function init() {

  $("wdate").value = datePk();
  $("sdate").value = datePoppo();

  $("demoNotice").hidden = !demo;
  $("demoInvoice").hidden = !demo;

  if (demo) {

    ready = true;

    $("pid").value = "10000001";

    await findProfile();

    $("received").value = "50";

    msg("Demo ready — no database connection.");

  } else {

    const token = getSendingAdminToken();

    if (!token) {

      location.replace("admin.html");
      return;

    }

    const response = await fetch(
      FH_SUPABASE_URL + "/auth/v1/user",
      {
        headers:{
          apikey:FH_SUPABASE_PUBLISHABLE_KEY,
          Authorization:"Bearer " + token
        }
      }
    );

    if (!response.ok) {
      throw Error("Admin session expired — log in again");
    }

    const user = await response.json();

    if (user.id !== "f02e6f84-cce7-4838-8547-5b721a29f51f") {
      throw Error("Admin access required");
    }

    const data = await rows("fh_wd_coin_packages", {
      is_active:"eq.true",
      order:"coins.asc"
    });

    packages = new Map(
      data.map(p => [n(p.coins),n(p.price_pkr)])
    );

    ready = true;

    msg("Ready. Find a profile to begin.");

  }

  setBusy(false);
}

$("lookup").disabled = true;

init().catch(e => {

  msg(e.message,true);

  ready = false;

  setBusy(false);

});

})();