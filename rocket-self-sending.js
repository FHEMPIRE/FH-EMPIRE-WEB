
// FH EMPIRE — ROCKET SELF SENDING MANAGEMENT

(() => {
  "use strict";

  const $ = id => document.getElementById(id);

  const state = {
    hosts: [],
    sending: [],
    withdrawals: [],
    payments: [],
    withdrawalRecord: null,
    paymentRecord: null,
    busy: false
  };

  const num = value => Number(value || 0);

  const round = value =>
    Math.round((Number(value) + Number.EPSILON) * 100) / 100;

  const fmt = value =>
    num(value).toLocaleString("en-US", {
      maximumFractionDigits: 2
    });

  const money = value =>
    num(value).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

  const pkr = value => "Rs " + money(value);
  const usd = value => "$" + money(value);

  const escape = value =>
    String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]);

  function todayPKT() {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
  }

  function weekEnd(start) {
    const date = new Date(start + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + 6);
    return date.toISOString().slice(0, 10);
  }

  function dateLabel(date) {
    if (!date) return "—";

    return new Date(
      String(date).slice(0, 10) + "T00:00:00Z"
    ).toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC"
    });
  }

  function weekLabel(start, end) {
    return dateLabel(start) + " — " + dateLabel(end);
  }

  function status(id, message, type = "") {
    const el = $(id);
    el.textContent = message;
    el.className = "muted" + (type ? " " + type : "");
  }

  function errorMessage(error) {
    const message = String(error.message || error);

    try {
      const start = message.indexOf("{");

      if (start >= 0) {
        const data = JSON.parse(message.slice(start));
        return data.message || message;
      }
    } catch (_) {}

    return message;
  }

  function hostFor(id) {
    return state.hosts.find(
      host => String(host.id) === String(id)
    );
  }

  function hostName(id) {
    return hostFor(id)?.name || id;
  }

  async function rpc(name, payload) {
    const result = await fhSendingRequest(
      "rpc/" + name,
      {
        method: "POST",
        body: JSON.stringify(payload)
      }
    );

    if (!result || result.success !== true) {
      throw new Error("Database operation was not confirmed.");
    }

    return result;
  }

  // ==========================================
  // LOAD DATABASE RECORDS
  // ==========================================

  async function loadTable(table) {
    const all = [];
    const limit = 500;

    for (let offset = 0; ; offset += limit) {
      const rows = await fhSendingRequest(
        table +
        "?select=*&order=id.asc" +
        "&limit=" + limit +
        "&offset=" + offset,
        { method: "GET" }
      );

      if (!Array.isArray(rows)) {
        throw new Error("Unable to load " + table);
      }

      all.push(...rows);

      if (rows.length < limit) break;
    }

    return all;
  }

  async function loadData() {
    const [
      hosts,
      sending,
      withdrawals,
      payments
    ] = await Promise.all([
      fhLoadRocketEsportsHosts(),
      loadTable("fh_rocket_self_sending"),
      loadTable("fh_rocket_self_withdrawals"),
      loadTable("fh_rocket_self_payments")
    ]);

    state.hosts = hosts;
    state.sending = sending;
    state.withdrawals = withdrawals;
    state.payments = payments;

    renderHosts();
    renderWeekFilters();
    renderDashboard();
    renderHistory();
    updateSendingForm();
  }

  function getDetails(record) {
    const withdrawal = state.withdrawals.find(
      row => row.self_sending_id === record.id
    );

    const payments = withdrawal
      ? state.payments.filter(
          row => row.withdrawal_id === withdrawal.id
        )
      : [];

    const payable = withdrawal
      ? num(withdrawal.final_payable)
      : 0;

    const paid = round(
      payments.reduce(
        (sum, row) => sum + num(row.amount_pkr),
        0
      )
    );

    const remaining = round(payable - paid);

    let paymentStatus = "pending";

    if (withdrawal) {
      if (num(withdrawal.recovery_shortfall_coins) > 0) {
        paymentStatus = "shortfall";
      } else if (payable === 0) {
        paymentStatus = "no_payment";
      } else if (remaining <= 0) {
        paymentStatus = "paid";
      } else if (paid > 0) {
        paymentStatus = "partial";
      } else {
        paymentStatus = "unpaid";
      }
    }

    return {
      record,
      withdrawal,
      payments,
      payable,
      paid,
      remaining,
      paymentStatus
    };
  }

  // ==========================================
  // DASHBOARD
  // ==========================================

  function renderDashboard() {
    const week = fhGetPoppoWeek();

    const current = state.sending.filter(
      row => row.week_start === week.start
    );

    const details = state.sending.map(getDetails);

    $("ssCurrentWeek").textContent =
      "Current Poppo Week: " +
      weekLabel(week.start, week.end);

    $("ssTotalHosts").textContent = fmt(current.length);

    $("ssTotalSending").textContent = fmt(
      current.reduce(
        (sum, row) => sum + num(row.sending_coins),
        0
      )
    );

    $("ssPendingWithdrawals").textContent = fmt(
      details.filter(row => !row.withdrawal).length
    );

    $("ssRecoveredCoins").textContent = fmt(
      state.withdrawals.reduce(
        (sum, row) => sum + num(row.recovered_coins),
        0
      )
    );

    $("ssTotalPayable").textContent = pkr(
      details.reduce(
        (sum, row) => sum + row.payable,
        0
      )
    );

    $("ssTotalPaid").textContent = pkr(
      details.reduce(
        (sum, row) => sum + row.paid,
        0
      )
    );

    $("ssRemainingPayments").textContent = pkr(
      details.reduce(
        (sum, row) => sum + row.remaining,
        0
      )
    );

    $("ssShortfall").textContent = fmt(
      state.withdrawals.reduce(
        (sum, row) =>
          sum + num(row.recovery_shortfall_coins),
        0
      )
    );
  }

  // ==========================================
  // HOST AND WEEK SELECTION
  // ==========================================

  function renderHosts() {
    const select = $("ssHost");
    const selected = select.value;

    select.replaceChildren(
      new Option("Select Host", "")
    );

    [...state.hosts]
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach(host => {
        const label =
          host.name + " — " + host.id +
          " (" + host.category + ")" +
          (host.isActive ? "" : " — Inactive");

        if (!host.deletedAt) select.add(new Option(label, host.id));
      });

    select.value = selected;
  }

  function renderWeekFilters() {
    const select = $("ssFilterWeek");
    const selected = select.value;

    const weeks = [
      ...new Set(
        state.sending.map(row => row.week_start)
      )
    ].sort().reverse();

    select.replaceChildren(
      new Option("All Weeks", "")
    );

    weeks.forEach(start => {
      select.add(
        new Option(
          weekLabel(start, weekEnd(start)),
          start
        )
      );
    });

    select.value = selected;
  }

  function updateSendingForm() {
    const start = $("ssWeek").value;
    const hostId = $("ssHost").value;

    const amount = num($("ssSendingAmount").value);

    $("ssExpectedReceiving").value =
      fmt(amount * 0.70);

    const date = new Date(start + "T00:00:00Z");

    const validWeek =
      start &&
      !Number.isNaN(date.getTime()) &&
      date.getUTCDay() === 1 &&
      start <= fhGetPoppoWeek().start;

    $("ssWeekInfo").textContent = validWeek
      ? weekLabel(start, weekEnd(start))
      : "Select a valid Monday (Poppo week start).";

    const existing = state.sending.find(
      row =>
        row.poppo_id === hostId &&
        row.week_start === start
    );

    const locked = existing &&
      state.withdrawals.some(
        row => row.self_sending_id === existing.id
      );

    $("ssSaveSending").disabled =
      state.busy || !validWeek || !!locked;

    $("ssSaveSending").textContent = existing
      ? "Update Self Sending"
      : "Save Self Sending";

    $("ssSendingInfo").textContent = locked
      ? "Sending is locked after withdrawal settlement."
      : existing
        ? "Existing record: " +
          fmt(existing.sending_coins) +
          " coins. Saving replaces the weekly total."
        : "Sending charges: Rs 0";
  }

  function selectSendingRecord() {
    const host = hostFor($("ssHost").value);

    const existing = state.sending.find(
      row =>
        row.poppo_id === $("ssHost").value &&
        row.week_start === $("ssWeek").value
    );

    $("ssSendingAmount").value = existing
      ? existing.sending_coins
      : host?.sendingTarget || "";

    $("ssSendingNotes").value =
      existing?.notes || "";

    updateSendingForm();
  }

  function resetSendingForm() {
    $("ssSendingForm").reset();

    $("ssWeek").value = fhGetPoppoWeek().start;

    status("ssSendingStatus", "");
    updateSendingForm();
  }

  $("ssHost").addEventListener(
    "change", selectSendingRecord
  );

  $("ssWeek").addEventListener(
    "change", selectSendingRecord
  );

  $("ssSendingAmount").addEventListener(
    "input", updateSendingForm
  );

  $("ssResetSending").addEventListener(
    "click", resetSendingForm
  );

  // ==========================================
  // SAVE SELF SENDING
  // ==========================================

  $("ssSendingForm").addEventListener(
    "submit",
    async event => {
      event.preventDefault();

      if (state.busy) return;

      const hostId = $("ssHost").value;
      const start = $("ssWeek").value;
      const amount = Number($("ssSendingAmount").value);
      const notes = $("ssSendingNotes").value.trim();

      if (
        !hostFor(hostId) ||
        !Number.isSafeInteger(amount) ||
        amount <= 0
      ) {
        status(
          "ssSendingStatus",
          "Enter a valid host and sending amount.",
          "red"
        );
        return;
      }

      const existing = state.sending.find(
        row =>
          row.poppo_id === hostId &&
          row.week_start === start
      );

      if (!confirm(
        (existing ? "Update" : "Save") +
        " Self Sending?\n\n" +
        "Host: " + hostName(hostId) + "\n" +
        "Week: " + start + "\n" +
        "Total Sending: " + fmt(amount) + "\n" +
        "Sending Charges: Rs 0"
      )) return;

      state.busy = true;
      updateSendingForm();

      status("ssSendingStatus", "Saving...", "gold");

      let saved = false;

      try {
        await rpc("fh_save_rocket_self_sending", {
          p_poppo_id: hostId,
          p_week_start: start,
          p_sending_coins: amount,
          p_notes: notes || null
        });

        saved = true;

        await loadData();
        resetSendingForm();

        status(
          "ssSendingStatus",
          "✓ Self sending saved successfully.",
          "green"
        );

      } catch (error) {
        status(
          "ssSendingStatus",
          saved
            ? "Saved, but refresh failed. Refresh records."
            : errorMessage(error),
          "red"
        );
      } finally {
        state.busy = false;
        updateSendingForm();
      }
    }
  );

  // ==========================================
  // HISTORY AND FILTERS
  // ==========================================

  const statusLabels = {
    pending: "Withdrawal Pending",
    unpaid: "Unpaid",
    partial: "Partially Paid",
    paid: "Fully Paid",
    no_payment: "No Payment Due",
    shortfall: "Recovery Shortfall"
  };

  function renderHistory() {
    const search = $("ssSearch").value
      .trim().toLowerCase();

    const week = $("ssFilterWeek").value;
    const filter = $("ssFilterStatus").value;

    const rows = state.sending
      .map(getDetails)
      .filter(data => {
        const row = data.record;

        const searchable = (
          hostName(row.poppo_id) + " " +
          row.poppo_id
        ).toLowerCase();

        return (
          (!search || searchable.includes(search)) &&
          (!week || row.week_start === week) &&
          (!filter || data.paymentStatus === filter)
        );
      })
      .sort((a, b) =>
        b.record.week_start.localeCompare(
          a.record.week_start
        )
      );

    $("ssRecordCount").textContent =
      rows.length + " record(s) found";

    if (!rows.length) {
      $("ssHistoryBody").innerHTML =
        '<tr><td colspan="10">' +
        'No self sending records found.' +
        '</td></tr>';

      return;
    }

    $("ssHistoryBody").innerHTML = rows.map(data => {
      const {
        record,
        withdrawal,
        payable,
        paid,
        remaining,
        paymentStatus
      } = data;

      const color = [
        "paid", "no_payment"
      ].includes(paymentStatus)
        ? "green"
        : ["unpaid", "shortfall"].includes(paymentStatus)
          ? "red"
          : "gold";

      const action = withdrawal
        ? `
          <button data-action="payment"
                  data-id="${escape(record.id)}">
            View Settlement
          </button>

          ${data.payments.length === 0 ? `
            <button class="secondary"
                    data-action="withdrawal"
                    data-id="${escape(record.id)}">
              Edit
            </button>
          ` : ""}
        `
        : `
          <button data-action="withdrawal"
                  data-id="${escape(record.id)}">
            Add Withdrawal
          </button>

          <button class="secondary"
                  data-action="edit"
                  data-id="${escape(record.id)}">
            Edit Sending
          </button>
        `;

      return `
        <tr>
          <td>
            <strong>${escape(hostName(record.poppo_id))}</strong>
            <br>
            <small class="muted">
              ${escape(record.poppo_id)}
            </small>
          </td>

          <td>
            ${escape(dateLabel(record.week_start))}
            <br>
            ${escape(dateLabel(record.week_end))}
          </td>

          <td>${fmt(record.sending_coins)}</td>

          <td>${withdrawal
            ? usd(withdrawal.received_usd) : "—"}</td>

          <td>${withdrawal
            ? fmt(withdrawal.recovered_coins) : "—"}</td>

          <td>${withdrawal ? pkr(payable) : "—"}</td>

          <td class="green">
            ${withdrawal ? pkr(paid) : "—"}
          </td>

          <td class="red">
            ${withdrawal ? pkr(remaining) : "—"}
          </td>

          <td class="${color}">
            ${statusLabels[paymentStatus]}
          </td>

          <td>${action}</td>
        </tr>
      `;
    }).join("");
  }

  $("ssSearch").addEventListener(
    "input", renderHistory
  );

  $("ssFilterWeek").addEventListener(
    "change", renderHistory
  );

  $("ssFilterStatus").addEventListener(
    "change", renderHistory
  );

  $("ssClearFilters").addEventListener("click", () => {
    $("ssSearch").value = "";
    $("ssFilterWeek").value = "";
    $("ssFilterStatus").value = "";

    renderHistory();
  });

  $("ssRefresh").addEventListener("click", async () => {
    if (state.busy) return;

    state.busy = true;
    $("ssRefresh").disabled = true;

    try {
      await loadData();
    } catch (error) {
      alert(errorMessage(error));
    } finally {
      state.busy = false;
      $("ssRefresh").disabled = false;
      updateSendingForm();
    }
  });

  $("ssHistoryBody").addEventListener("click", event => {
    const button = event.target.closest(
      "button[data-action]"
    );

    if (!button || state.busy) return;

    const record = state.sending.find(
      row => row.id === button.dataset.id
    );

    if (!record) return;

    if (button.dataset.action === "edit") {
      $("ssHost").value = record.poppo_id;
      $("ssWeek").value = record.week_start;

      selectSendingRecord();

      $("ssSendingForm").scrollIntoView({
        behavior: "smooth",
        block: "center"
      });
    }

    if (button.dataset.action === "withdrawal") {
      openWithdrawal(record);
    }

    if (button.dataset.action === "payment") {
      openPayment(record);
    }
  });

  // ==========================================
  // WITHDRAWAL CALCULATOR
  // ==========================================

  function calculateWithdrawal() {
    const record = state.withdrawalRecord;

    if (!record) return null;

    const sending = num(record.sending_coins);

    const received = Number($("ssReceivedUSD").value);
    const rate = Number($("ssExchangeRate").value);

    if (
      $("ssReceivedUSD").value === "" ||
      !Number.isFinite(received) ||
      received < 0 ||
      !Number.isFinite(rate) ||
      rate <= 0
    ) {
      $("ssCalculation").hidden = true;
      $("ssSaveWithdrawal").disabled = true;
      return null;
    }

    const receiving = sending * 0.70 / 10000;
    const agency = receiving * 0.20;
    const totalUSD = received + agency;
    const recovered = totalUSD * 9900;
    const extra = recovered - sending;

    const remainingUSD = Math.max(0, extra / 9900);

    const shortfall = Math.max(0, -extra);
    const payable = round(remainingUSD * rate);

    $("ssCalculation").hidden = false;

    $("ssCalcReceiving").textContent = usd(receiving);
    $("ssCalcAgency").textContent = usd(agency);
    $("ssCalcTotalUSD").textContent = usd(totalUSD);
    $("ssCalcCoins").textContent = fmt(recovered);
    $("ssCalcOriginal").textContent = fmt(sending);
    $("ssCalcExtra").textContent = fmt(Math.max(0, extra));

    $("ssCalcRemainingUSD").textContent =
      "$" + remainingUSD.toFixed(6);

    $("ssCalcShortfall").textContent = fmt(shortfall);
    $("ssCalcPayable").textContent = pkr(payable);

    $("ssSaveWithdrawal").disabled = state.busy;

    return {
      sending,
      received,
      rate,
      receiving,
      agency,
      totalUSD,
      recovered,
      extra,
      remainingUSD,
      shortfall,
      payable
    };
  }

  function openWithdrawal(record) {
    const details = getDetails(record);

    if (details.payments.length) {
      alert("Settlement is locked after payment.");
      return;
    }

    state.withdrawalRecord = record;

    const withdrawal = details.withdrawal;

    $("ssWithdrawalHostInfo").textContent =
      hostName(record.poppo_id) +
      " — " + record.poppo_id +
      " | " + weekLabel(record.week_start, record.week_end);

    $("ssWithdrawalSending").value =
      fmt(record.sending_coins);

    $("ssReceivedUSD").value =
      withdrawal?.received_usd ?? "";

    $("ssExchangeRate").value =
      withdrawal?.usd_pkr_rate ?? 295;

    $("ssWithdrawalDate").value =
      withdrawal?.withdrawal_date || todayPKT();

    $("ssWithdrawalDate").max = todayPKT();

    $("ssWithdrawalNotes").value =
      withdrawal?.notes || "";

    status("ssWithdrawalStatus", "");

    calculateWithdrawal();

    $("ssWithdrawalModal").showModal();
  }

  $("ssReceivedUSD").addEventListener(
    "input", calculateWithdrawal
  );

  $("ssExchangeRate").addEventListener(
    "input", calculateWithdrawal
  );

  $("ssCloseWithdrawal").addEventListener("click", () => {
    if (!state.busy) $("ssWithdrawalModal").close();
  });

  $("ssWithdrawalForm").addEventListener(
    "submit",
    async event => {
      event.preventDefault();

      if (state.busy) return;

      const record = state.withdrawalRecord;
      const calc = calculateWithdrawal();

      if (!record || !calc) return;

      if (!confirm(
        "Confirm Self Sending Settlement?\n\n" +
        "Host: " + hostName(record.poppo_id) + "\n" +
        "Sending: " + fmt(calc.sending) + "\n" +
        "Received: " + usd(calc.received) + "\n" +
        "Agency: " + usd(calc.agency) + "\n" +
        "Recovered Coins: " + fmt(calc.recovered) + "\n" +
        "Shortfall: " + fmt(calc.shortfall) + "\n" +
        "Host Payable: " + pkr(calc.payable)
      )) return;

      state.busy = true;
      $("ssSaveWithdrawal").disabled = true;

      status("ssWithdrawalStatus", "Saving...", "gold");

      let saved = false;

      try {
        const result = await rpc(
          "fh_save_rocket_self_withdrawal",
          {
            p_self_sending_id: record.id,
            p_received_usd: calc.received,
            p_usd_pkr_rate: calc.rate,
            p_withdrawal_date: $("ssWithdrawalDate").value,
            p_notes: $("ssWithdrawalNotes").value.trim() || null
          }
        );

        saved = true;

        await loadData();

        $("ssWithdrawalModal").close();

        alert(
          "✓ Settlement saved successfully.\n\n" +
          "Host Payable: " + pkr(result.final_payable)
        );

      } catch (error) {
        status(
          "ssWithdrawalStatus",
          saved
            ? "Saved, but refresh failed. Close and refresh records."
            : errorMessage(error),
          "red"
        );
      } finally {
        state.busy = false;
        calculateWithdrawal();
        updateSendingForm();
      }
    }
  );

  // ==========================================
  // PAYMENT MANAGEMENT
  // ==========================================

  function openPayment(record) {
    state.paymentRecord = record;

    const details = getDetails(record);

    if (!details.withdrawal) return;

    $("ssPaymentHostInfo").textContent =
      hostName(record.poppo_id) +
      " — " + record.poppo_id +
      " | " + weekLabel(record.week_start, record.week_end);

    $("ssPaymentDate").value = todayPKT();
    $("ssPaymentDate").max = todayPKT();
    $("ssPaymentNotes").value = "";

    status("ssPaymentStatus", "");

    renderPayment();

    $("ssPaymentModal").showModal();
  }

  function renderPayment() {
    const record = state.paymentRecord;

    if (!record) return;

    const details = getDetails(record);

    $("ssPaymentPayable").textContent =
      pkr(details.payable);

    $("ssPaymentPaid").textContent =
      pkr(details.paid);

    $("ssPaymentRemaining").textContent =
      pkr(details.remaining);

   const hasPendingRequest = !!localStorage.getItem(
  pendingPaymentKey(details.withdrawal.id)
);

$("ssPaymentForm").hidden =
  details.remaining <= 0 && !hasPendingRequest;

if (hasPendingRequest) {
  status(
    "ssPaymentStatus",
    "Previous payment requires verification. Use a payment button to safely retry.",
    "gold"
  );
}
    $("ssPaymentAmount").value =
      Math.max(0, details.remaining).toFixed(2);

    $("ssPaymentAmount").max =
      Math.max(0, details.remaining).toFixed(2);

    $("ssPaymentHistory").innerHTML =
      details.payments.length
        ? [...details.payments]
          .sort((a, b) =>
            a.payment_date.localeCompare(b.payment_date)
          )
          .map(row => `
            <tr>
              <td>${escape(dateLabel(row.payment_date))}</td>
              <td class="green">${pkr(row.amount_pkr)}</td>
              <td>${escape(row.notes || "—")}</td>
            </tr>
          `).join("")
        : '<tr><td colspan="3">No payments recorded.</td></tr>';
  }

  function pendingPaymentKey(withdrawalId) {
    return "fh_self_pending_payment_" + withdrawalId;
  }

 async function savePayment(fullPayment) {
  if (state.busy || !state.paymentRecord) return;

  const details = getDetails(state.paymentRecord);

  if (!details.withdrawal) return;

  const key = pendingPaymentKey(details.withdrawal.id);

  let payload;
  let confirmed = false;

  state.busy = true;

  $("ssSavePayment").disabled = true;
  $("ssMarkPaid").disabled = true;

  try {
    const pending = localStorage.getItem(key);

    if (pending) {
      payload = JSON.parse(pending);

      if (!confirm(
        "Previous payment request requires verification.\n\n" +
        "Amount: " + pkr(payload.p_amount_pkr) +
        "\n\nVerify the same request safely?"
      )) return;

    } else {
      await loadData();

      const fresh = getDetails(state.paymentRecord);

      if (!fresh.withdrawal || fresh.remaining <= 0) {
        renderPayment();
        throw new Error("No outstanding payment.");
      }

      const amount = fullPayment
        ? fresh.remaining
        : Number($("ssPaymentAmount").value);

      if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        amount !== round(amount) ||
        amount > fresh.remaining
      ) {
        renderPayment();
        throw new Error("Invalid payment amount or balance changed.");
      }

      const date = $("ssPaymentDate").value;

      if (!date || date > todayPKT()) {
        throw new Error("Invalid payment date.");
      }

      if (!confirm(
        "Confirm actual host payment?\n\n" +
        "Host: " + hostName(fresh.record.poppo_id) +
        "\nAmount: " + pkr(amount) +
        "\nDate: " + date
      )) return;

      payload = {
        p_withdrawal_id: fresh.withdrawal.id,
        p_request_id: crypto.randomUUID(),
        p_amount_pkr: amount,
        p_payment_date: date,
        p_notes: $("ssPaymentNotes").value.trim() || null
      };

      localStorage.setItem(
        key,
        JSON.stringify(payload)
      );
    }

    status(
      "ssPaymentStatus",
      "Verifying payment...",
      "gold"
    );

    const result = await rpc(
      "fh_pay_rocket_self_withdrawal",
      payload
    );

    confirmed = true;

    await loadData();

    renderPayment();

    localStorage.removeItem(key);

    status(
      "ssPaymentStatus",
      result.duplicate_request
        ? "✓ Previous payment verified. No duplicate payment created."
        : "✓ Payment saved successfully.",
      "green"
    );

  } catch (error) {
    status(
      "ssPaymentStatus",
      confirmed
        ? "Payment saved. Refresh failed. Retry to verify the same payment safely."
        : errorMessage(error),
      "red"
    );

  } finally {
    state.busy = false;

    $("ssSavePayment").disabled = false;
    $("ssMarkPaid").disabled = false;

    updateSendingForm();
  }
}
  $("ssPaymentForm").addEventListener(
    "submit",
    event => {
      event.preventDefault();
      savePayment(false);
    }
  );

  $("ssMarkPaid").addEventListener(
    "click", () => savePayment(true)
  );

  $("ssClosePayment").addEventListener("click", () => {
    if (!state.busy) $("ssPaymentModal").close();
  });

  // Prevent closing dialogs while saving

  [
    $("ssWithdrawalModal"),
    $("ssPaymentModal")
  ].forEach(dialog => {
    dialog.addEventListener("cancel", event => {
      if (state.busy) event.preventDefault();
    });
  });

  // ==========================================
  // WHATSAPP MESSAGE
  // ==========================================

  function buildMessage(details) {
    const { record, withdrawal } = details;

    return [
      "👑 *FH EMPIRE AGENCY*",
      "🚀 *SELF SENDING SETTLEMENT*",
      "━━━━━━━━━━━━━━━━━━",
      "",
      "Host: " + hostName(record.poppo_id),
      "Poppo ID: " + record.poppo_id,
      "Week: " + weekLabel(
        record.week_start,
        record.week_end
      ),
      "",
      "Self Sending: " + fmt(record.sending_coins),
      "Received Withdrawal: " + usd(withdrawal.received_usd),
      "Agency Commission: " + usd(withdrawal.agency_commission_usd),
      "Total Recovery: " + usd(withdrawal.total_recovered_usd),
      "Recovered Coins: " + fmt(withdrawal.recovered_coins),
      "Original Coins: " + fmt(record.sending_coins),
      "Extra Coins: " + fmt(Math.max(0, num(withdrawal.extra_coins))),
      "Recovery Shortfall: " + fmt(withdrawal.recovery_shortfall_coins),
      "Exchange Rate: Rs " + fmt(withdrawal.usd_pkr_rate) + "/USD",
      "Sending Charges: Rs 0",
      "",
      "*Total Payable: " + pkr(details.payable) + "*",
      "Total Paid: " + pkr(details.paid),
      "*Remaining: " + pkr(details.remaining) + "*",
      "Status: " + statusLabels[details.paymentStatus],
      "",
      "━━━━━━━━━━━━━━━━━━",
      "🌐 fhempire.com"
    ].join("\n");
  }

  $("ssCopyMessage").addEventListener("click", async () => {
    if (!state.paymentRecord || state.busy) return;

    try {
      await navigator.clipboard.writeText(
        buildMessage(getDetails(state.paymentRecord))
      );

      status(
        "ssPaymentStatus",
        "✓ WhatsApp message copied.",
        "green"
      );
    } catch (error) {
      status(
        "ssPaymentStatus",
        "Unable to copy message.",
        "red"
      );
    }
  });

  // ==========================================
  // PRINTABLE SETTLEMENT INVOICE
  // ==========================================

  $("ssPrintInvoice").addEventListener("click", () => {
    if (!state.paymentRecord || state.busy) return;

    const data = getDetails(state.paymentRecord);

    const { record, withdrawal, payments } = data;

    const popup = window.open(
      "", "_blank", "width=850,height=900"
    );

    if (!popup) {
      alert("Allow popups to view the invoice.");
      return;
    }

    const logo = new URL(
      "images/logo.png",
      window.location.href
    ).href;

    const rows = [
      ["Self Sending", fmt(record.sending_coins)],
      ["Received Withdrawal", usd(withdrawal.received_usd)],
      ["Agency Commission", usd(withdrawal.agency_commission_usd)],
      ["Total Recovered USD", usd(withdrawal.total_recovered_usd)],
      ["Recovered Coins", fmt(withdrawal.recovered_coins)],
      ["Original Coins", fmt(record.sending_coins)],
      ["Extra Coins", fmt(Math.max(0, num(withdrawal.extra_coins)))],
      ["Recovery Shortfall", fmt(withdrawal.recovery_shortfall_coins)],
      ["Exchange Rate", pkr(withdrawal.usd_pkr_rate)],
      ["Sending Charges", "Rs 0.00"]
    ];

    popup.document.write(`
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <title>FH EMPIRE — Self Sending Invoice</title>
        <style>
          *{box-sizing:border-box}
          body{
            font-family:Arial,sans-serif;
            color:#172033;
            max-width:760px;
            margin:25px auto;
            padding:20px;
          }
          header{
            border-bottom:3px solid #c6a24b;
            padding-bottom:18px;
            text-align:center;
          }
          img{width:70px;height:70px;object-fit:contain}
          h1{font-size:24px;margin:8px 0}
          h2{font-size:17px}
          p{font-size:13px;line-height:1.6}
          table{width:100%;border-collapse:collapse}
          th,td{
            padding:9px;
            border-bottom:1px solid #ddd;
            text-align:left;
            font-size:12px;
          }
          th{background:#f0f1f4}
          .summary{
            background:#f4f5f7;
            padding:16px;
            margin-top:16px;
            border-radius:8px;
          }
          .summary p{
            display:flex;
            justify-content:space-between;
            margin:8px 0;
          }
          .green{color:#16803c}
          .red{color:#b42318}
          button{
            padding:10px 20px;
            background:#c6a24b;
            border:0;
            cursor:pointer;
            font-weight:bold;
            border-radius:6px;
          }
          footer{
            text-align:center;
            font-size:11px;
            color:#777;
            margin-top:22px;
          }
          @page{size:A4;margin:12mm}
          @media print{
            body{margin:0;padding:0}
            button{display:none}
            tr{break-inside:avoid}
          }
        </style>
      </head>
      <body>
        <header>
          <img src="${escape(logo)}" alt="FH EMPIRE">
          <h1>FH EMPIRE AGENCY</h1>
          <p>SELF SENDING SETTLEMENT INVOICE</p>
        </header>

        <p>
          <strong>Host:</strong>
          ${escape(hostName(record.poppo_id))}<br>
          <strong>Poppo ID:</strong>
          ${escape(record.poppo_id)}<br>
          <strong>Week:</strong>
          ${escape(weekLabel(record.week_start, record.week_end))}<br>
          <strong>Withdrawal Date:</strong>
          ${escape(dateLabel(withdrawal.withdrawal_date))}
        </p>

        <table>
          ${rows.map(row => `
            <tr>
              <td>${escape(row[0])}</td>
              <td style="text-align:right">
                <strong>${escape(row[1])}</strong>
              </td>
            </tr>
          `).join("")}
        </table>

        <div class="summary">
          <p>
            Total Payable
            <strong>${pkr(data.payable)}</strong>
          </p>
          <p class="green">
            Total Paid
            <strong>${pkr(data.paid)}</strong>
          </p>
          <p class="red">
            Remaining Balance
            <strong>${pkr(data.remaining)}</strong>
          </p>
          <p>
            Status
            <strong>${statusLabels[data.paymentStatus]}</strong>
          </p>
        </div>

        <h2>Payment History</h2>

        <table>
          <thead>
            <tr><th>Date</th><th>Amount</th></tr>
          </thead>
          <tbody>
            ${payments.length
              ? payments.map(row => `
                <tr>
                  <td>${escape(dateLabel(row.payment_date))}</td>
                  <td>${pkr(row.amount_pkr)}</td>
                </tr>
              `).join("")
              : '<tr><td colspan="2">No payments recorded.</td></tr>'
            }
          </tbody>
        </table>

        <footer>
          FH EMPIRE AGENCY · fhempire.com
        </footer>

        <p style="text-align:center">
          <button onclick="window.print()">
            Print / Save PDF
          </button>
        </p>
      </body>
      </html>
    `);

    popup.document.close();
  });

  // ==========================================
  // ADMIN AUTHENTICATION AND INITIALIZATION
  // ==========================================

  async function init() {
    try {
      const token = getSendingAdminToken();

      if (!token) {
        window.location.replace("login.html");
        return;
      }

      const response = await fetch(
        FH_SUPABASE_URL + "/auth/v1/user",
        {
          headers: {
            apikey: FH_SUPABASE_PUBLISHABLE_KEY,
            Authorization: "Bearer " + token
          }
        }
      );

      if (!response.ok) {
        throw new Error("Admin session could not be verified.");
      }

      const user = await response.json();

      if (
        user.id !== "f02e6f84-cce7-4838-8547-5b721a29f51f"
      ) {
        throw new Error("Unauthorized access.");
      }

      $("ssWeek").value = fhGetPoppoWeek().start;
      $("ssWeek").max = fhGetPoppoWeek().start;

      await loadData();

      $("ssApplication").hidden = false;

      status(
        "ssPageStatus",
        "✓ Admin session verified.",
        "green"
      );

    } catch (error) {
      status(
        "ssPageStatus",
        errorMessage(error),
        "red"
      );
    }
  }

  init();

})();
