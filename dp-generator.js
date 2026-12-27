/* ==========================================
   FH EMPIRE — HOST DP GENERATOR
   ========================================== */

(() => {
  "use strict";

  const SIZE = 1080;

  const PROFILE_API =
    "https://vmllowldjzwmzsvxccui.supabase.co/functions/v1/poppo-profile";

  const TAGS = {

    salarybase: {
      gender: "female",
      badge: "fh-s-host.png",
      title: "FH S-HOST"
    },

    ordinary: {
      gender: null,
      badge: "fh-host.png",
      title: "FH HOST"
    },
    rocket: {
      gender: "male",
      badge: "rocket-host.png",
      title: "Rocket Host"
    },

    sidol: {
      gender: "female",
      badge: "sidol.png",
      title: "S-Idol"
    },

    star: {
      gender: null,
      badge: "star-host.png",
      title: "Star Host"
    }
  };

  const imageCache = new Map();

  let current = null;

function imagePath(name) {

  return new URL(
    "images/" + name + "?v=20261227-2",
    document.baseURI
  ).href;
}
  /* ==========================================
     IMAGE LOADING
     ========================================== */

  function loadImage(src, cors = false) {
    return new Promise((resolve, reject) => {

      const img = new Image();

      if (cors) {
        img.crossOrigin = "anonymous";
      }

      const timer = setTimeout(() => {
        reject(new Error("Image loading timed out"));
      }, 45000);

      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };

      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Unable to load image"));
      };

      img.src = src;
    });
  }
function loadAsset(name) {

  if (!imageCache.has(name)) {

    const request = (async () => {

      try {

        return await loadImage(imagePath(name));

      } catch {

        const retryUrl = new URL(imagePath(name));

        retryUrl.searchParams.set(
          "retry",
          Date.now().toString()
        );

        try {

          return await loadImage(retryUrl.href);

        } catch (error) {

          throw new Error(
            name + " — " + error.message
          );
        }
      }

    })().catch(error => {

      imageCache.delete(name);

      throw error;
    });

    imageCache.set(name, request);
  }

  return imageCache.get(name);
}

  function isExportable(img) {
    try {

      const canvas = document.createElement("canvas");

      canvas.width = 1;
      canvas.height = 1;

      const ctx = canvas.getContext("2d");

      ctx.drawImage(img, 0, 0, 1, 1);
      ctx.getImageData(0, 0, 1, 1);

      return true;

    } catch {
      return false;
    }
  }

  /* ==========================================
     AUTOMATIC POPPO PROFILE PHOTO
     ========================================== */

 async function getProfilePhoto(host, profile) {

  const existingImage = profile?.querySelector("img");

  const source =
    existingImage?.getAttribute("src") || "";

  let bestImage = null;

  /* ========================================
     SELECT BEST AVAILABLE PHOTO
     ======================================== */

  function selectBest(img) {

    if (!img || !isExportable(img)) return;

    if (
      !bestImage ||
      img.naturalWidth * img.naturalHeight >
      bestImage.naturalWidth * bestImage.naturalHeight
    ) {
      bestImage = img;
    }
  }

  function hasHD() {

    return (
      bestImage &&
      Math.min(
        bestImage.naturalWidth,
        bestImage.naturalHeight
      ) >= 550
    );
  }

  /* ========================================
     LOAD ORIGINAL FULL SIZE POPPO PHOTO
     ======================================== */

  async function tryOriginal(url) {

    if (!url) return;

    let parsed;

    try {
      parsed = new URL(url);
    } catch {
      return;
    }

    // Only known Poppo image domains.

    if (
      parsed.protocol !== "https:" ||
      ![
        "static.pp-static.com",
        "staticpp.pk-touch.com"
      ].includes(parsed.hostname) ||
      !parsed.pathname.startsWith("/image/")
    ) {
      return;
    }

    const original = url.replace(
      /[-_]\d+x\d+(?:\.(jpg|jpeg|png|webp))?$/i,
      ""
    );

    const mirror = original.replace(
      "static.pp-static.com",
      "staticpp.pk-touch.com"
    );

    const candidates = [...new Set([

      original,

      mirror,

      original + "-300x300",

      mirror + "-300x300",

      url

    ])];

    for (const candidate of candidates) {

      try {

        const image = await loadImage(
          candidate,
          true
        );

        selectBest(image);

        if (hasHD()) {
          return;
        }

      } catch {
        // Try next available photo source.
      }
    }
  }

  /* ========================================
     EXISTING CARD PHOTO
     ======================================== */

  if (
    existingImage?.complete &&
    existingImage.naturalWidth
  ) {
    selectBest(existingImage);
  }

  if (hasHD()) {
    return bestImage;
  }

  /* ========================================
     ORIGINAL HD PHOTO
     ======================================== */

  await tryOriginal(source);

  if (hasHD()) {
    return bestImage;
  }

  /* ========================================
     EXISTING POPPO AVATAR BACKUP
     ======================================== */

  const token = localStorage.getItem(
    "fh_admin_access_token"
  );

  if (token) {

    try {

      const response = await fetch(PROFILE_API, {

        method: "POST",

        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token
        },

        body: JSON.stringify({
          poppoId: String(host.id),
          avatarFallback: true
        }),

        signal: AbortSignal.timeout(25000)
      });

      if (response.ok) {

        const data = await response.json();

        if (
          data.success &&
          String(data.id) === String(host.id)
        ) {

          if (
            typeof data.avatar_url === "string" &&
            data.avatar_url !== source
          ) {

            await tryOriginal(data.avatar_url);
          }

          if (hasHD()) {
            return bestImage;
          }

          if (
            typeof data.avatar_data_url === "string" &&

            /^data:image\/(jpeg|png|webp|gif);base64,/.test(
              data.avatar_data_url
            ) &&

            data.avatar_data_url.length <= 700000
          ) {

            const backup = await loadImage(
              data.avatar_data_url
            );

            selectBest(backup);
          }
        }
      }

    } catch {
      // Preserve any successfully loaded photo.
    }
  }

  if (bestImage) {
    return bestImage;
  }

  throw new Error("Profile photo unavailable");
}

  /* ==========================================
     AUTOMATIC TEXT SIZE
     ========================================== */

function drawText(
  ctx,
  text,
  x,
  y,
  maxWidth,
  maxSize,
  color,
  shadow = false
) {

  ctx.save();

  // ID plate remains bold and black.

  if (!shadow) {

    let size = maxSize;

    ctx.font = `900 ${size}px Arial`;

    while (
      ctx.measureText(text).width > maxWidth &&
      size > 14
    ) {

      size--;

      ctx.font = `900 ${size}px Arial`;
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#100900";

    ctx.fillText(text, x, y);

    ctx.restore();

    return;
  }

  /* ========================================
     FH EMPIRE — CUSTOM ROYAL TYPOGRAPHY
     ======================================== */

  const originalName = String(text).trim();
// Arabic / Urdu / Persian name rendering.

if (/\p{Script=Arabic}/u.test(originalName)) {

  const urduName = originalName
    .replace(/\p{Co}/gu, "")
    .trim();

  let size = 78;

  function setUrduFont() {

    ctx.font =
      `bold ${size}px "Jameel Noori Nastaleeq",
      "Noto Nastaliq Urdu",
      "Noto Naskh Arabic",
      "Segoe UI",
      Arial, sans-serif`;
  }

  ctx.direction = "rtl";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  setUrduFont();

  let metrics = ctx.measureText(urduName);

  while (
    size > 20 &&
    (
      metrics.width > maxWidth ||
      metrics.actualBoundingBoxAscent +
      metrics.actualBoundingBoxDescent > 82
    )
  ) {

    size--;

    setUrduFont();

    metrics = ctx.measureText(urduName);
  }

  const baseline = y + (
    metrics.actualBoundingBoxAscent -
    metrics.actualBoundingBoxDescent
  ) / 2;

  const gold = ctx.createLinearGradient(
    0,
    y - 45,
    0,
    y + 45
  );

  gold.addColorStop(0, "#fff8cf");
  gold.addColorStop(0.35, "#ffe08a");
  gold.addColorStop(0.60, "#ffc846");
  gold.addColorStop(1, "#ad6b0b");

  ctx.strokeStyle = "#613000";
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";

  ctx.strokeText(
    urduName,
    x,
    baseline
  );

  ctx.fillStyle = gold;

  ctx.fillText(
    urduName,
    x,
    baseline
  );

  ctx.restore();

  return;
}
  // Detect original FH branding.

  const hasFH =
    /^(🅵🅷|FH)/iu.test(originalName);

  const hasSmile =
    /[×✕✖][͜͡]?[×✕✖]$/u.test(originalName);

  let name = originalName;

  if (hasFH) {

    name = name.replace(
      /^(🅵🅷|FH)[\s⪼»≫›>➤➥]*/iu,
      ""
    );
  }

  if (hasSmile) {

    name = name.replace(
      /[×✕✖][͜͡]?[×✕✖]$/u,
      ""
    );
  }

  // Convert decorative small capitals into
  // clean royal uppercase letters.

  const smallCaps = {
    "ᴀ": "A",
    "ʙ": "B",
    "ᴄ": "C",
    "ᴅ": "D",
    "ᴇ": "E",
    "ғ": "F",
    "ɢ": "G",
    "ʜ": "H",
    "ɪ": "I",
    "ᴊ": "J",
    "ᴋ": "K",
    "ʟ": "L",
    "ᴍ": "M",
    "ɴ": "N",
    "ᴏ": "O",
    "ᴘ": "P",
    "ǫ": "Q",
    "ʀ": "R",
    "ꜱ": "S",
    "ᴛ": "T",
    "ᴜ": "U",
    "ᴠ": "V",
    "ᴡ": "W",
    "ʏ": "Y",
    "ᴢ": "Z"
  };

  name = Array.from(name.normalize("NFKC"))

    .map(char => smallCaps[char] || char)

    .join("")

    .toUpperCase()

    .trim();

  // Premium typography measurements.

  const fontSize = 88;

  const tileSize = 66;

  const tracking = 12;

  const letterGap = 10;

  const parts = Array.from(
    new Intl.Segmenter(
      undefined,
      { granularity: "grapheme" }
    ).segment(name),
    item => item.segment
  );

  ctx.font =
    `italic bold ${fontSize}px Georgia, serif`;

  const widths = parts.map(
    char => ctx.measureText(char).width
  );

  const nameWidth = widths.reduce(
    (sum, width) => sum + width,
    0
  ) + Math.max(0, parts.length - 1) * tracking;

  const prefixWidth = hasFH
    ? tileSize * 2 + letterGap + 75
    : 0;

  const smileWidth = hasSmile ? 95 : 0;

  const totalWidth =
    prefixWidth + nameWidth + smileWidth;

  const scale = Math.min(
    maxWidth / Math.max(totalWidth, 1),
    1.12
  );

  ctx.translate(x, y);

  ctx.scale(scale, scale);

  let cursor = -totalWidth / 2;

  ctx.textBaseline = "middle";

  /* ========================================
     METALLIC GOLD MATERIAL
     ======================================== */

function goldGradient(top, bottom) {

  const gradient = ctx.createLinearGradient(
    0,
    top,
    0,
    bottom
  );

  gradient.addColorStop(0.00, "#ffffec");
  gradient.addColorStop(0.12, "#fff4b5");
  gradient.addColorStop(0.30, "#ffdf78");
  gradient.addColorStop(0.46, "#f5b83b");
  gradient.addColorStop(0.55, "#c88716");
  gradient.addColorStop(0.62, "#ffe99b");
  gradient.addColorStop(0.80, "#ffc94b");
  gradient.addColorStop(1.00, "#b8750a");

  return gradient;
}

  /* ========================================
     CUSTOM GOLDEN FH BOXES
     ======================================== */

  function drawGoldTile(letter, left) {

    const top = -tileSize / 2;

    ctx.save();

    ctx.beginPath();

    ctx.roundRect(
      left,
      top,
      tileSize,
      tileSize,
      12
    );

    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 5;

    ctx.fillStyle = goldGradient(
      top,
      top + tileSize
    );

    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Dark outer edge.

    ctx.strokeStyle = "#9a590d";
    ctx.lineWidth = 3;
    ctx.stroke();

    // Shine around golden box.

    ctx.beginPath();

    ctx.roundRect(
      left + 2,
      top + 2,
      tileSize - 4,
      tileSize - 4,
      10
    );

    ctx.strokeStyle = "#ffe9a0";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Black engraved FH letter.

    ctx.font = "900 53px Georgia";

    ctx.textAlign = "center";

    ctx.fillStyle = "#160c00";

    ctx.fillText(
      letter,
      left + tileSize / 2,
      2
    );

    ctx.restore();
  }

  /* ========================================
     PREMIUM GOLDEN LETTERS
     ======================================== */

  function royalLetter(letter, left, size) {

    ctx.save();

    ctx.font =
      `italic bold ${size}px Georgia, "Times New Roman", serif`;

    ctx.textAlign = "left";

    ctx.lineJoin = "round";

    // Dark edge and subtle 3D depth.

    ctx.strokeStyle = "#4c2400";
    ctx.lineWidth = 4;

    ctx.shadowColor = "#000000";
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 4;

    ctx.strokeText(letter, left, 2);

    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    // Metallic gold front surface.

    ctx.fillStyle = goldGradient(
      -size * 0.48,
      size * 0.48
    );

    ctx.fillText(letter, left, 0);

    // Fine golden outline.

    ctx.strokeStyle = "#e9b94e";
    ctx.lineWidth = 0.8;

    ctx.strokeText(letter, left, 0);

    ctx.restore();
  }

  /* ========================================
     DRAW FH AND DOUBLE ARROW
     ======================================== */

  if (hasFH) {

    drawGoldTile("F", cursor);

    cursor += tileSize + letterGap;

    drawGoldTile("H", cursor);

    cursor += tileSize + 10;

    royalLetter("»", cursor, 76);

    cursor += 65;
  }

  /* ========================================
     DRAW SPACED ROYAL HOST NAME
     ======================================== */

  parts.forEach((letter, index) => {

    royalLetter(
      letter,
      cursor,
      fontSize
    );

    cursor += widths[index];

    if (index < parts.length - 1) {
      cursor += tracking;
    }
  });

  /* ========================================
     CUSTOM GOLDEN SMILE SYMBOL
     ======================================== */

  if (hasSmile) {

    cursor += 12;

    royalLetter("×", cursor, 42);

    royalLetter("×", cursor + 35, 42);

    ctx.beginPath();

    ctx.moveTo(cursor + 4, 17);

    ctx.quadraticCurveTo(
      cursor + 36,
      55,
      cursor + 69,
      17
    );

    ctx.strokeStyle = "#713b00";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";

    ctx.stroke();

    ctx.strokeStyle = goldGradient(17, 38);
    ctx.lineWidth = 4;

    ctx.stroke();
  }

  ctx.restore();
}
  /* ==========================================
     DRAW FINAL DP
     ========================================== */

  function drawDP(state) {

    const ctx = state.canvas.getContext("2d");
ctx.imageSmoothingEnabled = true;
ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, SIZE, SIZE);

    const female = state.gender.value === "female";

    const centerX = SIZE * 0.50;

    const centerY =
      SIZE * (female ? 0.445 : 0.437);

    const radius = SIZE * 0.255;

    // Profile photo area.

    ctx.save();

    ctx.beginPath();

    ctx.arc(
      centerX,
      centerY,
      radius,
      0,
      Math.PI * 2
    );

    ctx.clip();

    const background = ctx.createRadialGradient(
      centerX,
      centerY,
      0,
      centerX,
      centerY,
      radius
    );

    background.addColorStop(
      0,
      female ? "#ac175e" : "#17469c"
    );

    background.addColorStop(
      1,
      female ? "#260014" : "#020d31"
    );

    ctx.fillStyle = background;

    ctx.fillRect(
      centerX - radius,
      centerY - radius,
      radius * 2,
      radius * 2
    );

    if (state.photo) {

      const photo = state.photo;

      const zoom = Number(state.zoom.value);

      const scale = Math.max(
        radius * 2 / photo.naturalWidth,
        radius * 2 / photo.naturalHeight
      ) * zoom;

      const width = photo.naturalWidth * scale;
      const height = photo.naturalHeight * scale;

      const moveX =
        Number(state.positionX.value) *
        Math.max(0, (width - radius * 2) / 2);

      const moveY =
        Number(state.positionY.value) *
        Math.max(0, (height - radius * 2) / 2);

      ctx.drawImage(
        photo,
        centerX - width / 2 + moveX,
        centerY - height / 2 + moveY,
        width,
        height
      );
    }

    ctx.restore();

    if (!state.frame || !state.badge) {
      state.download.disabled = true;
      return;
    }

    // Original approved master frame.

    ctx.drawImage(
      state.frame,
      0,
      0,
      SIZE,
      SIZE
    );

    // Host tag badge.

    const badge = state.badge;

const badgeMaxSize = SIZE * 0.145;

    const badgeScale = Math.min(
      badgeMaxSize / badge.naturalWidth,
      badgeMaxSize / badge.naturalHeight
    );

    const badgeWidth =
      badge.naturalWidth * badgeScale;

    const badgeHeight =
      badge.naturalHeight * badgeScale;

  ctx.save();

ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
ctx.shadowBlur = 12;
ctx.shadowOffsetY = 5;

ctx.drawImage(
  badge,
  SIZE * 0.497 - badgeWidth / 2,
  SIZE * 0.662 - badgeHeight / 2,
  badgeWidth,
  badgeHeight
);
ctx.restore();

    // Original name plate.

    drawText(
  ctx,
  state.name.value,
  SIZE * 0.50,
  SIZE * 0.808,
  SIZE * 0.70,
  84,
  "#ffd700",
  true
);
    // Original ID plate.

 drawText(
  ctx,
  "ID: " + state.id.value,
  SIZE * 0.50,
 SIZE * 0.907,
  SIZE * 0.33,
  44,
  "#171008",
  false
);

    state.download.disabled = !state.photo;
  }

  /* ==========================================
     AUTOMATIC GENDER THEME
     ========================================== */

  async function loadTheme(state) {

    const version = ++state.themeVersion;

    state.frame = null;
    state.badge = null;

    state.download.disabled = true;

    try {

      const [frame, badge] = await Promise.all([

        loadAsset(
          "dp-frame-" + state.gender.value + ".png"
        ),

        loadAsset(
          state.config === TAGS.ordinary
            ? "fh-host-" + state.gender.value + ".png"
            : state.config.badge
        )

      ]);

      if (
        current !== state ||
        version !== state.themeVersion
      ) {
        return;
      }

      state.frame = frame;
      state.badge = badge;

      state.themeError.textContent = "";

      drawDP(state);

   } catch (error) {

  console.error("FH DP Generator:", error);

  if (
    current === state &&
    version === state.themeVersion
  ) {

    state.download.disabled = true;

    state.themeError.textContent =
      "DP Error: " + error.message;
  }
}
  }

  /* ==========================================
     GENERATOR STYLING
     ========================================== */

  const style = document.createElement("style");

  style.textContent = `

    #fh-dp-dialog {
      box-sizing: border-box;
      width: min(960px, 96vw);
      max-height: 92vh;
      overflow: auto;
      background: #141414;
      color: #ffffff;
      border: 1px solid #80651d;
      border-radius: 16px;
      padding: 22px;
      font-family: Arial, sans-serif;
    }

    #fh-dp-dialog::backdrop {
      background: rgba(0,0,0,.80);
    }

    #fh-dp-dialog * {
      box-sizing: border-box;
    }

    #fh-dp-dialog .fh-dp-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 20px;
    }

    #fh-dp-dialog h2 {
      color: #ffd76c;
      font-size: 20px;
      margin: 0;
    }

    #fh-dp-dialog .fh-dp-grid {
      display: grid;
      grid-template-columns: 
        minmax(230px, 1fr) minmax(0, 1.25fr);
      gap: 20px;
    }

    #fh-dp-dialog .fh-dp-controls {
      display: grid;
      align-content: start;
      gap: 14px;
    }

    #fh-dp-dialog label {
      display: grid;
      gap: 6px;
      color: #cccccc;
      font-size: 12px;
      margin: 0;
    }

    #fh-dp-dialog input,
    #fh-dp-dialog select {
      width: 100%;
      padding: 11px;
      border: 1px solid #4b4538;
      border-radius: 8px;
      background: #222222;
      color: #ffffff;
      font-size: 14px;
    }

    #fh-dp-dialog input[readonly] {
      background: #1a1a1a;
      color: #e8d397;
    }

    #fh-dp-dialog input[type="range"] {
      padding: 0;
      accent-color: #d4af37;
    }

    #fh-dp-dialog canvas {
      display: block;
      width: 100%;
      height: auto;
      aspect-ratio: 1;
      background: #080808;
      border-radius: 8px;
    }

    #fh-dp-dialog button {
      padding: 11px 14px;
      border-radius: 8px;
      border: 1px solid #8e732d;
      background: #292315;
      color: #ffdc79;
      font-weight: 700;
      cursor: pointer;
    }

    #fh-dp-dialog button:disabled {
      opacity: .45;
      cursor: not-allowed;
    }

    #fh-dp-dialog .fh-dp-download {
      width: 100%;
      margin-top: 12px;
      padding: 14px;
      background: #d4af37;
      color: #111111;
      font-size: 15px;
    }

    #fh-dp-dialog .fh-dp-status {
      margin: 0;
      font-size: 12px;
      color: #bcbcbc;
      line-height: 1.5;
    }

    #fh-dp-dialog .fh-dp-error {
      color: #ff8888;
    }

    @media (max-width: 680px) {

      #fh-dp-dialog {
        padding: 14px;
      }

      #fh-dp-dialog .fh-dp-grid {
        grid-template-columns: 1fr;
      }
    }
  `;

  document.head.appendChild(style);

  /* ==========================================
     HELPER FUNCTIONS
     ========================================== */

  function create(tag, properties = {}, text) {

    const element = document.createElement(tag);

    Object.assign(element, properties);

    if (text !== undefined) {
      element.textContent = text;
    }

    return element;
  }

  function field(label, input) {

    const wrapper = create("label");

    wrapper.append(
      create("span", {}, label),
      input
    );

    return wrapper;
  }

  function slider(min, max, step, value) {

    return create("input", {
      type: "range",
      min,
      max,
      step,
      value
    });
  }

  /* ==========================================
     OPEN DP GENERATOR POPUP
     ========================================== */

  function open(host, options = {}) {

    const tag = options.tag || host.category;

    const config = TAGS[tag];

    if (!config) return;

    if (current) {
      current.dialog.close();
    }

    const dialog = create("dialog", {
      id: "fh-dp-dialog"
    });

    const state = {
      dialog,
      config,
      themeVersion: 0,
      photoVersion: 0,
      frame: null,
      badge: null,
      photo: null
    };

    current = state;

    // Automatic saved host details.

  const name = create("input", {
  value: String(host.name || ""),
  readOnly: false
});

    const id = create("input", {
      value: String(host.id || ""),
      readOnly: true
    });

    const hostTag = create("input", {
      value: config.title,
      readOnly: true
    });

    const gender = create("select");

    gender.add(new Option("Male", "male"));
    gender.add(new Option("Female", "female"));

    const savedGender =
      String(host.gender || "").toLowerCase();

    gender.value =
      config.gender ||
      (savedGender === "female" ? "female" : "male");

    gender.disabled = Boolean(config.gender);

    // Original or custom photo.

    const photoInput = create("input", {
      type: "file",
      accept: "image/*"
    });

    const zoom = slider(0.65, 3, 0.01, 1);

    const positionX = slider(-1, 1, 0.01, 0);

    const positionY = slider(-1, 1, 0.01, 0);

    const canvas = create("canvas", {
      width: SIZE,
      height: SIZE
    });

    const download = create(
      "button",
      {
        type: "button",
        className: "fh-dp-download",
        disabled: true
      },
      "⬇ Download HD PNG"
    );

    const status = create(
      "p",
      {
        className: "fh-dp-status",
        role: "status"
      },
      "Loading Poppo profile picture..."
    );

    const themeError = create("p", {
      className: "fh-dp-status fh-dp-error"
    });

    Object.assign(state, {
      name,
      id,
      gender,
      zoom,
      positionX,
      positionY,
      canvas,
      download,
      themeError
    });

    // Popup header.

    const header = create("div", {
      className: "fh-dp-header"
    });

    const title = create(
      "h2",
      {},
      "🎨 FH EMPIRE — DP Generator"
    );

    const close = create(
      "button",
      { type: "button" },
      "✕ Close"
    );

    close.onclick = () => dialog.close();

    header.append(title, close);

    // Reset photo position.

    const reset = create(
      "button",
      { type: "button" },
      "↺ Reset Photo Position"
    );

    reset.onclick = () => {

      zoom.value = 1;
      positionX.value = 0;
      positionY.value = 0;

      drawDP(state);
    };

    // Generator controls.

    const controls = create("div", {
      className: "fh-dp-controls"
    });

    controls.append(

      field("Host Name", name),

      field("Poppo ID", id),

      field("Host Tag", hostTag),

      field("Gender / Theme", gender),

      field("Upload / Change Photo", photoInput),

      status,

      field("Photo Zoom", zoom),

      field("Horizontal Position", positionX),

      field("Vertical Position", positionY),

      reset,

      themeError
    );

    // Live preview.

    const preview = create("div");

    /* ========================================
   WHATSAPP / HD PNG SHARE BUTTON
   ======================================== */

const shareButton = create("button", {

  type: "button"

}, "📲 Share DP");

shareButton.style.cssText = `
  width:100%;
  margin-top:10px;
  padding:14px;
  background:#128C7E;
  color:#ffffff;
  border:1px solid #25D366;
  border-radius:8px;
  font-size:15px;
  font-weight:700;
  cursor:pointer;
`;

shareButton.addEventListener("click", async () => {

  if (
    !state.photo ||
    !state.frame ||
    !state.badge ||
    download.disabled
  ) {

    status.textContent =
      "Please wait until the DP is ready.";

    return;
  }

  try {

    const blob = await new Promise((resolve, reject) => {

      canvas.toBlob(result => {

        if (result) {
          resolve(result);
        } else {
          reject(new Error("PNG export failed"));
        }

      }, "image/png");

    });

    const file = new File(

      [blob],

      "FH-" +
      String(host.id).replace(/\D/g, "") +
      "-" + tag + ".png",

      {
        type: "image/png"
      }

    );

    if (
      typeof navigator.share === "function" &&
      typeof navigator.canShare === "function" &&
      navigator.canShare({ files: [file] })
    ) {

      await navigator.share({
        files: [file]
      });

    } else {

      // Desktop browser fallback.

      download.click();

      status.textContent =
        "HD PNG download started. Attach the file in WhatsApp.";
    }

  } catch (error) {

    if (error.name === "AbortError") return;

    status.textContent =
      "Direct sharing unavailable. Please use Download HD PNG.";
  }

});

preview.append(
  canvas,
  download,
  shareButton
);

    const grid = create("div", {
      className: "fh-dp-grid"
    });

    grid.append(controls, preview);

    dialog.append(header, grid);

    document.body.appendChild(dialog);

    dialog.addEventListener("close", () => {

      if (current === state) {
        current = null;
      }

      dialog.remove();
    });

    /* ========================================
       LIVE PREVIEW EVENTS
       ======================================== */

    gender.onchange = () => loadTheme(state);
name.addEventListener("input", () => {
  drawDP(state);
});
    [zoom, positionX, positionY].forEach(input => {

      input.addEventListener("input", () => {
        drawDP(state);
      });
    });

    /* ========================================
       CUSTOM PHOTO UPLOAD
       ======================================== */

    photoInput.onchange = async () => {

      const file = photoInput.files?.[0];

      if (!file) return;

      const version = ++state.photoVersion;

      const url = URL.createObjectURL(file);

      status.textContent = "Loading selected photo...";

      try {

        const img = await loadImage(url);

        if (
          current === state &&
          state.photoVersion === version
        ) {

          state.photo = img;

          status.textContent =
            "✓ Custom photo selected.";

          reset.click();
        }

      } catch {

        if (
          current === state &&
          state.photoVersion === version
        ) {

          status.textContent =
            "Unable to load photo. Try JPG or PNG.";
        }

      } finally {

        URL.revokeObjectURL(url);
      }
    };

    /* ========================================
       HD PNG DOWNLOAD
       ======================================== */

    download.onclick = () => {

      if (
        !state.photo ||
        !state.frame ||
        !state.badge
      ) {
        return;
      }

      try {

        canvas.toBlob(blob => {

          if (!blob) {

            status.textContent =
              "Unable to export PNG.";

            return;
          }

          const url = URL.createObjectURL(blob);

          const link = create("a", {
            href: url,

            download:
              "FH-" +
              String(host.id).replace(/\D/g, "") +
              "-" + tag + ".png"
          });

          document.body.appendChild(link);

          link.click();

          link.remove();

          setTimeout(() => {
            URL.revokeObjectURL(url);
          }, 1000);

        }, "image/png");

      } catch {

        status.textContent =
          "Photo export blocked. Please upload a local photo.";
      }
    };

    /* ========================================
       INITIAL AUTO LOAD
       ======================================== */

    dialog.showModal();

    loadTheme(state);

    const version = ++state.photoVersion;

    getProfilePhoto(host, options.profile)

      .then(img => {

        if (
          current !== state ||
          state.photoVersion !== version
        ) {
          return;
        }

        state.photo = img;

       status.textContent =
  "✓ Profile photo loaded — " +
  img.naturalWidth + " × " +
  img.naturalHeight + " px" +
  (
    Math.min(
      img.naturalWidth,
      img.naturalHeight
    ) < 550
      ? " · Low resolution — upload HD photo for better quality."
      : " · Good resolution"
  );

        drawDP(state);
      })

      .catch(() => {

        if (
          current === state &&
          state.photoVersion === version
        ) {

          status.textContent =
            "Automatic photo unavailable. Please upload a photo.";
        }
      });
  }

  /* ==========================================
     ROCKET HOST CARD BUTTON
     ========================================== */

function addButton(
  host,
  profile,
  tag = host.category
) {

  if (!TAGS[tag]) return;

  const button = document.createElement("button");

  button.type = "button";

  button.textContent = "🎨 Generate DP";

  button.style.cssText = `
    background:#242424;
    color:#ffd700;
    border:1px solid #80651d;
    border-radius:7px;
    padding:7px 10px;
    font-size:11px;
    font-weight:700;
    width:auto;
    cursor:pointer;
  `;

  button.addEventListener("click", event => {

    event.stopPropagation();

    open(host, {
      tag: tag,
      profile: profile
    });

  });

  profile.appendChild(button);
}

  window.FHDP = Object.freeze({
    open,
    addButton
  });

})();