"use strict";

window.fhGenerateHostInvoice = async function (data) {

  if (!data || !data.settlements?.length) {
    alert("No confirmed settlement.");
    return;
  }

  if (data.missingClosingMonth) {
    alert("Payment loader must include closing_month.");
    return;
  }

  document.getElementById("fhHostInvoiceDialog")?.close();

  const dialog = document.createElement("dialog");
  dialog.id = "fhHostInvoiceDialog";

  dialog.innerHTML = `
    <style>
      #fhHostInvoiceDialog {
        border:1px solid #c6a34c;
        border-radius:14px;
        background:#0e1728;
        color:#fff;
        width:min(900px,96vw);
        max-height:94vh;
        padding:16px;
        box-sizing:border-box;
      }

      #fhHostInvoiceDialog::backdrop {
        background:#000a;
      }

      #fhHostInvoiceDialog .fhInvHead {
        display:flex;
        justify-content:space-between;
        align-items:center;
        gap:12px;
        margin-bottom:12px;
      }

      #fhHostInvoiceDialog .fhInvActions {
        display:flex;
        flex-wrap:wrap;
        gap:8px;
        padding:12px 0;
        position:sticky;
        top:0;
        background:#0e1728;
        z-index:1;
      }

      #fhHostInvoiceDialog button {
        border:1px solid #334155;
        border-radius:8px;
        background:#203653;
        color:white;
        font:600 14px Arial;
        padding:11px 14px;
        cursor:pointer;
      }

      #fhHostInvoiceDialog button[data-share] {
        background:#176343;
      }

      #fhHostInvoiceDialog button:disabled {
        opacity:.45;
        cursor:wait;
      }

      #fhHostInvoiceDialog img {
        display:block;
        width:100%;
        height:auto;
        max-width:820px;
        margin:12px auto 0;
        background:white;
        border-radius:5px;
      }

      #fhHostInvoiceDialog img[hidden] {
        display:none;
      }

      #fhHostInvoiceDialog .fhInvStatus {
        font:13px Arial;
        color:#e5c36b;
        min-height:18px;
      }
    </style>

    <div class="fhInvHead">
      <strong>FH EMPIRE | Monthly Host Invoice</strong>
      <button type="button" data-close>Close</button>
    </div>

    <div class="fhInvActions">
      <button type="button" data-download="pdf" disabled>
        Download PDF
      </button>

      <button type="button" data-download="jpg" disabled>
        Download HD JPG
      </button>

      <button type="button" data-share="pdf" disabled>
        Share PDF
      </button>

      <button type="button" data-share="jpg" disabled>
        Share JPG
      </button>
    </div>

    <div class="fhInvStatus" role="status">
      Preparing invoice...
    </div>

    <img alt="Monthly host settlement invoice" hidden>
  `;

  document.body.appendChild(dialog);

  const statusEl =
    dialog.querySelector(".fhInvStatus");

  const preview = dialog.querySelector("img");

  const actionButtons = [
    ...dialog.querySelectorAll(
      "[data-download],[data-share]"
    )
  ];

  let previewUrl = "";
  let files = null;

  dialog.querySelector("[data-close]").onclick =
    () => dialog.close();

  dialog.addEventListener("close", () => {

    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }

    dialog.remove();

  }, { once: true });

  dialog.showModal();

  // INVOICE DESIGN

  const W = 1200;
  const H = 1697;
  const M = 56;
  const S = 1.25;

  const navy = "#10254b";
  const gold = "#c6a34c";
  const muted = "#64748b";
  const green = "#15803d";
  const red = "#b91c1c";
  const amber = "#966611";

  const format = new Intl.NumberFormat("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  const n = v =>
    Number.isFinite(Number(v)) ? Number(v) : 0;

  const rs = v =>
    "Rs " + format.format(n(v) || 0);

  const date = v =>
    String(v || "").slice(0, 10);

  const isHalf =
    data.isHalfHalf ||
    /half/i.test(String(data.hostType || ""));

  const status = String(data.status || "UNPAID");

  const statusColor =
    /^(FULLY PAID|CLEAR)$/.test(status) ? green :
    status === "UNPAID" || status === "OVERPAID"
      ? red : amber;

  const month =
    String(data.monthLabel || data.month || "");

  const issued = new Date().toLocaleDateString(
    "en-GB",
    { timeZone: "Asia/Karachi" }
  );

  const logo = await new Promise(resolve => {

    const img = new Image();

    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);

    img.src = new URL(
      data.logo || "images/logo.png",
      document.baseURI
    ).href;
  });

  if (!dialog.isConnected) return;

  let c, ctx, y;

  const pages = [];

  function box(x, y, w, h, fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
  }

  function line(y, color = "#dce3ec") {
    box(M, y, W - 2 * M, 2, color);
  }

  function txt(
    v, x, y, size = 22,
    color = navy,
    bold = false,
    align = "left",
    max = 1088
  ) {

    ctx.font =
      (bold ? "700 " : "400 ") +
      size + "px Arial, sans-serif";

    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";

    ctx.fillText(
      String(v ?? ""),
      x,
      y,
      max
    );
  }

  function newPage(first = false) {

    c = document.createElement("canvas");

    c.width = Math.round(W * S);
    c.height = Math.round(H * S);

    ctx = c.getContext("2d");

    ctx.scale(c.width / W, c.height / H);

    pages.push(c);

    box(0, 0, W, H, "#fff");
    box(0, 0, W, 9, gold);

    if (logo) {

      const scale = Math.min(
        108 / logo.naturalWidth,
        108 / logo.naturalHeight
      );

      const lw = logo.naturalWidth * scale;
      const lh = logo.naturalHeight * scale;

      ctx.drawImage(
        logo,
        M + (108 - lw) / 2,
        38 + (108 - lh) / 2,
        lw,
        lh
      );

    } else {

      box(M, 38, 108, 108, navy);
      txt("FH", M + 54, 92, 44, "#fff", true, "center");
    }

    txt("FH EMPIRE", 186, 68, 46, navy, true);

    txt(
      "HOST MANAGEMENT & SETTLEMENT",
      188, 114, 23, muted
    );

    line(162, gold);

    txt(
      first
        ? "MONTHLY SETTLEMENT INVOICE"
        : "MONTHLY SETTLEMENT - CONTINUED",
      M, 197, 29, navy, true, "left", 900
    );

    txt(
      issued,
      W - M, 197, 21, muted,
      false, "right", 170
    );

    if (!first) {

      txt(
        String(data.poppoId) + "  |  " + month,
        M, 239, 23, muted, true
      );

      y = 276;
      return;
    }

    box(M, 230, W - 2 * M, 154, "#f4f7fb");

    txt("HOST NAME", M + 20, 257, 18, muted, true);

    txt(
      data.hostName || data.poppoId,
      M + 20, 297, 33, navy,
      true, "left", W - 2 * M - 40
    );

    txt(
      "Poppo ID: " + data.poppoId +
      "   |   " + (data.hostType || ""),
      M + 20, 337, 24, navy,
      false, "left", W - 2 * M - 40
    );

    txt(
      "MONTH: " + month,
      M + 20, 368, 20, muted, true
    );

    box(
      M, 397, W - 2 * M, 54,
      statusColor === green ? "#eaf7ee" :
      statusColor === red ? "#fef0f0" : "#fff5db"
    );

    txt(
      status,
      W / 2, 424, 26,
      statusColor, true, "center"
    );

    y = 473;
  }

  // AUTO-PAGINATED TABLES

  function table(title, columns, rows, height = 46) {

    const sumW = columns.reduce(
      (t, col) => t + col[1], 0
    );

    const header = () => {

      txt(title, M, y + 17, 24, navy, true);

      y += 36;

      box(M, y, sumW, 38, navy);

      let x = M;

      for (const [name, w, align] of columns) {

        txt(
          name,
          align === "right" ? x + w - 12 : x + 12,
          y + 19,
          18,
          "#fff",
          true,
          align || "left",
          w - 24
        );

        x += w;
      }

      y += 38;
    };

    if (y + 74 + height > H - 100) {
      newPage();
    }

    header();

    rows.forEach((row, i) => {

      if (y + height > H - 100) {
        newPage();
        header();
      }

      box(
        M, y, sumW, height,
        i % 2 ? "#f4f7fb" : "#fff"
      );

      let x = M;

      columns.forEach((col, k) => {

        const [, w, align] = col;
        const value = row[k];

        const a =
          typeof value === "object" && value !== null
            ? value
            : { v: value };

        const xx =
          align === "right" ? x + w - 12 : x + 12;

        txt(
          a.v,
          xx,
          y + height / 2 - (a.sub ? 9 : 0),
          21,
          a.color || navy,
          !!a.bold,
          align || "left",
          w - 24
        );

        if (a.sub) {

          txt(
            a.sub,
            xx,
            y + height / 2 + 12,
            16,
            muted,
            false,
            align || "left",
            w - 24
          );
        }

        x += w;
      });

      y += height;
      line(y - 1);
    });

    y += 22;
  }

  newPage(true);

  // MONTHLY SUMMARY

  const summary = [
    ["Gross Settlement", rs(data.grossPayable)],
    ["Host Deduction", rs(-n(data.hostDeduction))]
  ];

  if (isHalf) {

    summary.push(
      [
        "Previous Carry Forward",
        rs(data.previousPayable)
      ],
      [
        "Current Month Payable",
        rs(data.currentPayable)
      ]
    );
  }

  summary.push(

    [
      { v: "Total Payable", bold: true },
      { v: rs(data.totalPayable), bold: true }
    ],

    [
      "Amount Paid",
      {
        v: rs(data.totalPaid),
        color: green,
        bold: true
      }
    ],

    [
      n(data.remaining) < 0
        ? "Overpaid Amount"
        : "Remaining Balance",

      {
        v: rs(Math.abs(n(data.remaining))),
        color: statusColor,
        bold: true
      }
    ]
  );

  table(
    "Monthly Settlement Summary",
    [
      ["Description", 650],
      ["Amount (PKR)", 438, "right"]
    ],
    summary,
    39
  );

  // WEEKLY BREAKDOWN

  if (isHalf && data.weeklyBreakdown?.length) {

    const weekly = data.weeklyBreakdown.map(r => {

      const state =
        n(r.remaining) < 0 ? "OVERPAID" :
        n(r.payable) === 0 ? "CLEAR" :
        n(r.remaining) === 0 ? "PAID" :
        n(r.paid) > 0 ? "PARTIAL" :
        "UNPAID";

      const col =
        state === "PAID" || state === "CLEAR"
          ? green
          : state === "PARTIAL" ? amber : red;

      return [

        {
          v: date(r.period_start) +
             " - " +
             date(r.period_end),

          sub: r.carryForward || r.carry
            ? "Carry forward"
            : ""
        },

        rs(r.payable),
        rs(r.paid),
        rs(r.remaining),

        {
          v: state,
          color: col,
          bold: true
        }
      ];
    });

    table(
      "Weekly Settlement Details",
      [
        ["Period", 320],
        ["Payable", 196, "right"],
        ["Paid", 190, "right"],
        ["Remaining", 210, "right"],
        ["Status", 172]
      ],
      weekly,
      52
    );
  }

  // PAYMENT HISTORY

  const payments = (data.payments || []).map(p => {

    const s = (data.settlements || []).find(s =>
      String(s.id) === String(p.settlement_id)
    );

    return [
      date(p.payment_date),

      s
        ? date(s.period_start) +
          " - " +
          date(s.period_end)
        : "—",

      {
        v: rs(p.amount_pkr),
        color: green,
        bold: true
      }
    ];
  });

  table(
    "Payment History",
    [
      ["Payment Date", 275],
      ["Settlement Period", 505],
      ["Amount", 308, "right"]
    ],

    payments.length
      ? payments
      : [["No payments recorded", "—", "—"]],

    42
  );

  // FOOTER

  for (let i = 0; i < pages.length; i++) {

    ctx = pages[i].getContext("2d");

    line(H - 89, gold);

    txt(
      "FH EMPIRE AGENCY  |  fhempire.com",
      M, H - 52, 20, navy, true
    );

    txt(
      "Page " + (i + 1) + " / " + pages.length,
      W - M, H - 52, 18, muted, false, "right"
    );
  }

  // HD JPG GENERATION

  const jpeg = canvas =>
    new Promise((resolve, reject) => {

      canvas.toBlob(

        b => b
          ? resolve(b)
          : reject(Error("JPG generation failed.")),

        "image/jpeg",
        0.95
      );

    });

  // MULTI-PAGE A4 PDF GENERATOR

  function makePDF(images) {

    const encoder = new TextEncoder();
    const chunks = [];
    const offsets = [0];

    let length = 0;

    const add = value => {

      const b =
        typeof value === "string"
          ? encoder.encode(value)
          : value;

      chunks.push(b);
      length += b.length;
    };

    const obj = (id, body) => {

      offsets[id] = length;

      add(
        id + " 0 obj\n" +
        body + "\nendobj\n"
      );
    };

    add("%PDF-1.4\n%FH\n");

    obj(
      1,
      "<< /Type /Catalog /Pages 2 0 R >>"
    );

    const kids = images.map(
      (_, i) => (3 + i * 3) + " 0 R"
    ).join(" ");

    obj(
      2,
      "<< /Type /Pages /Kids [" +
      kids +
      "] /Count " +
      images.length +
      " >>"
    );

    images.forEach((im, i) => {

      const page = 3 + i * 3;
      const content = page + 1;
      const image = page + 2;

      obj(
        page,

        "<< /Type /Page /Parent 2 0 R " +
        "/MediaBox [0 0 595.28 841.89] " +
        "/Resources << /XObject << /Im0 " +
        image +
        " 0 R >> >> /Contents " +
        content +
        " 0 R >>"
      );

      const scale = Math.min(
        (595.28 - 24) / im.w,
        (841.89 - 24) / im.h
      );

      const w = im.w * scale;
      const h = im.h * scale;

      const draw =
        "q\n" +
        w.toFixed(4) + " 0 0 " +
        h.toFixed(4) + " " +
        ((595.28 - w) / 2).toFixed(4) + " " +
        ((841.89 - h) / 2).toFixed(4) +
        " cm\n/Im0 Do\nQ\n";

      obj(
        content,

        "<< /Length " +
        encoder.encode(draw).length +
        " >>\nstream\n" +
        draw +
        "endstream"
      );

      offsets[image] = length;

      add(
        image + " 0 obj\n" +
        "<< /Type /XObject /Subtype /Image " +
        "/Width " + im.w +
        " /Height " + im.h +
        " /ColorSpace /DeviceRGB " +
        "/BitsPerComponent 8 " +
        "/Filter /DCTDecode " +
        "/Length " + im.bytes.length +
        " >>\nstream\n"
      );

      add(im.bytes);
      add("\nendstream\nendobj\n");

    });

    const start = length;
    const count = 3 + 3 * images.length;

    add(
      "xref\n0 " + count +
      "\n0000000000 65535 f \n"
    );

    for (let i = 1; i < count; i++) {

      add(
        String(offsets[i]).padStart(10, "0") +
        " 00000 n \n"
      );
    }

    add(
      "trailer\n<< /Size " + count +
      " /Root 1 0 R >>\nstartxref\n" +
      start +
      "\n%%EOF"
    );

    return new Blob(chunks, {
      type: "application/pdf"
    });
  }

  // CREATE DOWNLOADABLE FILES

  try {

    const blobs = await Promise.all(
      pages.map(jpeg)
    );

    const images = await Promise.all(

      blobs.map(async (b, i) => ({

        bytes: new Uint8Array(
          await b.arrayBuffer()
        ),

        w: pages[i].width,
        h: pages[i].height

      }))
    );

    let jpg = blobs[0];

    if (pages.length > 1) {

      const stack =
        document.createElement("canvas");

      const scale = Math.min(
        1,
        16000 / (pages[0].height * pages.length)
      );

      stack.width = Math.round(
        pages[0].width * scale
      );

      stack.height = Math.round(
        pages[0].height * scale * pages.length
      );

      const g = stack.getContext("2d");

      g.fillStyle = "#fff";

      g.fillRect(
        0, 0, stack.width, stack.height
      );

      pages.forEach((page, i) => {

        const top = Math.round(
          i * page.height * scale
        );

        const bottom = Math.round(
          (i + 1) * page.height * scale
        );

        g.drawImage(
          page,
          0,
          top,
          stack.width,
          bottom - top
        );
      });

      jpg = await jpeg(stack);
    }

    if (!dialog.isConnected) return;

    const clean = v =>
      String(v || "").replace(
        /[^a-zA-Z0-9_-]+/g,
        "_"
      );

    const base =
      "FH_Monthly_" +
      clean(data.poppoId) +
      "_" +
      clean(data.month);

    files = {

      jpg: new File(
        [jpg],
        base + ".jpg",
        { type: "image/jpeg" }
      ),

      pdf: new File(
        [makePDF(images)],
        base + ".pdf",
        { type: "application/pdf" }
      )
    };

    previewUrl = URL.createObjectURL(files.jpg);

    preview.src = previewUrl;
    preview.hidden = false;

    statusEl.textContent =
      "Invoice ready - " +
      pages.length +
      " PDF page(s).";

    actionButtons.forEach(
      b => b.disabled = false
    );

  } catch (e) {

    statusEl.textContent =
      e.message || "Could not generate invoice.";
  }

  // DOWNLOAD FUNCTION

  function download(which) {

    const f = files?.[which];

    if (!f) return;

    const url = URL.createObjectURL(f);

    const a = document.createElement("a");

    a.href = url;
    a.download = f.name;

    document.body.appendChild(a);

    a.click();
    a.remove();

    setTimeout(
      () => URL.revokeObjectURL(url),
      2000
    );
  }

  // DIRECT FILE SHARING

  async function share(which) {

    const f = files?.[which];

    if (!f) return;

    try {

      if (
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [f] })
      ) {

        await navigator.share({

          files: [f],

          title: "FH EMPIRE Monthly Settlement"
        });

        statusEl.textContent =
          "Share dialog completed. Verify the attachment in WhatsApp.";

      } else {

        download(which);

        statusEl.textContent =
          "Direct sharing unavailable. File downloaded; attach it in WhatsApp.";
      }

    } catch (e) {

      if (e.name !== "AbortError") {

        statusEl.textContent =
          "Sharing unavailable. Use Download and attach the file.";
      }
    }
  }

  dialog.querySelectorAll("[data-download]")
    .forEach(b =>
      b.onclick = () => download(b.dataset.download)
    );

  dialog.querySelectorAll("[data-share]")
    .forEach(b =>
      b.onclick = () => share(b.dataset.share)
    );

};