"use strict";

window.fhGenerateHostInvoice = function (data) {

  const safe = value => String(value ?? "").replace(
    /[&<>"']/g,
    char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[char])
  );

  const rs = value =>
    "Rs " + (
      Math.round(Number(value || 0) * 100) / 100
    ).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

  const logoUrl = new URL(
    data.logo || "images/logo.png",
    window.location.href
  ).href;

  const status = data.status || "UNPAID";

  const statusColor =
    status === "FULLY PAID" ? "#15803d" :
    status === "UNPAID" ? "#b91c1c" :
    "#a16207";

  const issued = new Date().toLocaleDateString(
    "en-GB",
    { timeZone: "Asia/Karachi" }
  );

  const paymentRows = (data.payments || [])
    .map((p, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${safe(String(p.payment_date || "").slice(0, 10))}</td>
        <td class="num">${rs(p.amount_pkr)}</td>
      </tr>
    `).join("");

  const popup = window.open("", "_blank");

  if (!popup) {
    alert("Please allow pop-ups.");
    return;
  }

  popup.document.open();

  popup.document.write(`
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">

<title>FH EMPIRE - ${safe(data.poppoId)} - ${safe(data.month)}</title>

<style>
* {
  box-sizing:border-box;
}

body {
  margin:0;
  padding:24px;
  font-family:Arial,sans-serif;
  background:#eef1f5;
  color:#17243b;
}

.paper {
  max-width:780px;
  margin:auto;
  padding:34px;
  background:#fff;
  border-top:7px solid #c6a34c;
  box-shadow:0 5px 25px #00000015;
}

.header {
  display:flex;
  align-items:center;
  gap:15px;
  padding-bottom:18px;
  border-bottom:2px solid #c6a34c;
}

.header img {
  width:70px;
  height:70px;
  object-fit:contain;
}

.header h1 {
  margin:0;
  font-size:27px;
  color:#10254b;
}

.header p {
  margin:6px 0 0;
  color:#64748b;
  font-size:12px;
  letter-spacing:1px;
}

.invoice-title {
  margin:24px 0 16px;
  font-size:21px;
  color:#10254b;
}

.info {
  display:grid;
  grid-template-columns:1fr 1fr;
  gap:12px;
  padding:16px;
  background:#f4f6fa;
  border:1px solid #e2e8f0;
  border-radius:7px;
  font-size:13px;
  overflow-wrap:anywhere;
}

.info span {
  display:block;
  color:#64748b;
  font-size:11px;
  margin-bottom:5px;
}

.status {
  margin:20px 0;
  border:2px solid ${statusColor};
  color:${statusColor};
  padding:12px;
  text-align:center;
  font-weight:800;
  letter-spacing:1px;
  border-radius:7px;
}

h2 {
  font-size:15px;
  color:#10254b;
  margin:22px 0 10px;
}

table {
  width:100%;
  border-collapse:collapse;
  font-size:13px;
}

th {
  padding:11px;
  background:#10254b;
  color:white;
  text-align:left;
}

td {
  padding:12px 10px;
  border-bottom:1px solid #e2e8f0;
}

.num {
  text-align:right;
  white-space:nowrap;
}

.total {
  background:#f8f1dd;
  font-weight:800;
}

.paid {
  color:#15803d;
  font-weight:700;
}

.remaining {
  font-weight:800;
  color:${statusColor};
}

.footer {
  margin-top:30px;
  padding-top:15px;
  border-top:1px solid #c6a34c;
  text-align:center;
  color:#64748b;
  font-size:11px;
  line-height:1.7;
}

.actions {
  text-align:center;
  margin-bottom:20px;
}

.actions button {
  padding:12px 20px;
  border:0;
  border-radius:7px;
  background:#10254b;
  color:#fff;
  cursor:pointer;
  font-weight:700;
}

@media(max-width:600px) {
  body {
    padding:10px;
  }

  .paper {
    padding:18px;
  }

  .header h1 {
    font-size:22px;
  }

  .header img {
    width:50px;
    height:50px;
  }

  .info {
    grid-template-columns:1fr;
  }

  table {
    font-size:12px;
  }

  td,th {
    padding:10px 6px;
  }
}

@page {
  size:A4;
  margin:12mm;
}

@media print {
  body {
    background:#fff;
    padding:0;
  }

  .paper {
    max-width:none;
    box-shadow:none;
    padding:18px;
  }

  .actions {
    display:none;
  }

  tr {
    break-inside:avoid;
  }

  * {
    -webkit-print-color-adjust:exact;
    print-color-adjust:exact;
  }
}
</style>
</head>

<body>

<div class="actions">
  <button onclick="window.print()">
    Print / Save PDF
  </button>
</div>

<div class="paper">

  <div class="header">
    <img src="${safe(logoUrl)}" alt="FH EMPIRE">
    <div>
      <h1>FH EMPIRE</h1>
      <p>HOST MANAGEMENT & SETTLEMENT</p>
    </div>
  </div>

  <h2 class="invoice-title">
    Monthly Settlement Invoice
  </h2>

  <div class="info">

    <div>
      <span>HOST NAME</span>
      <strong>${safe(data.hostName)}</strong>
    </div>

    <div>
      <span>POPPO ID</span>
      <strong>${safe(data.poppoId)}</strong>
    </div>

    <div>
      <span>SETTLEMENT MONTH</span>
      <strong>${safe(data.monthLabel || data.month)}</strong>
    </div>

    <div>
      <span>HOST TYPE</span>
      <strong>${safe(data.hostType)}</strong>
    </div>

    <div>
      <span>ISSUE DATE</span>
      <strong>${safe(issued)}</strong>
    </div>

  </div>

  <div class="status">
    ${safe(status)}
  </div>

  <h2>Monthly Settlement Summary</h2>

  <table>
    <thead>
      <tr>
        <th>Description</th>
        <th class="num">Amount (PKR)</th>
      </tr>
    </thead>

    <tbody>

      <tr>
        <td>Gross Settlement</td>
        <td class="num">${rs(data.grossPayable)}</td>
      </tr>

      <tr>
        <td>Host Deduction</td>
        <td class="num">${rs(-Number(data.hostDeduction || 0))}</td>
      </tr>

      <tr class="total">
        <td>Total Payable</td>
        <td class="num">${rs(data.totalPayable)}</td>
      </tr>

      <tr class="paid">
        <td>Amount Paid</td>
        <td class="num">${rs(data.totalPaid)}</td>
      </tr>

      <tr class="remaining">
        <td>
          ${data.remaining < 0 ? "Overpaid Amount" : "Remaining Balance"}
        </td>
        <td class="num">${rs(Math.abs(data.remaining || 0))}</td>
      </tr>

    </tbody>
  </table>

  <h2>Payment Details</h2>

  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Actual Payment Date</th>
        <th class="num">Amount (PKR)</th>
      </tr>
    </thead>

    <tbody>
      ${paymentRows || `
        <tr>
          <td colspan="3">No payments recorded.</td>
        </tr>
      `}
    </tbody>
  </table>

  <div class="footer">
    <strong>FH EMPIRE AGENCY</strong><br>
    Thank you for working with us.<br>
    fhempire.com
  </div>

</div>
</body>
</html>
  `);

  popup.document.close();
};