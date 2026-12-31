(() => {
  "use strict";

  const ADMIN_ID = "f02e6f84-cce7-4838-8547-5b721a29f51f";

  const BUCKET = "fh-live-house-videos";
  const HOSTS = "fh_live_house_hosts";
  const ELIGIBILITY = "fh_live_house_eligibility";
  const SCHEDULES = "fh_live_house_schedules";
  const PROGRAMS = ["Normal", "Talent", "Esports", "Influencer", "Event"];

  const PROFILE_API =
    "https://vmllowldjzwmzsvxccui.supabase.co/functions/v1/poppo-profile";

  const $ = id => document.getElementById(id);

  const state = {
    hosts: [],
    eligibility: [],
    schedules: [],
    selectedSchedule: null,
    selectedHost: null,
    selectedApplication: null,
    profile: null,
    videoBlob: null,
    videoUrl: null,
    videoSignedUrl: null,
    busy: false
  };

  // ==========================================
  // BASIC HELPERS
  // ==========================================

  function message(id, text, error = false) {
    $(id).textContent = text;
    $(id).style.color = error ? "#f87171" : "#d4af37";
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);

    if (text !== undefined) {
      node.textContent = text;
    }

    if (className) {
      node.className = className;
    }

    return node;
  }

  function button(text, action, className = "secondary") {
    const btn = element("button", text, className);

    btn.type = "button";

    btn.addEventListener("click", async () => {
      if (state.busy) return;

      try {
        await action();
      } catch (error) {
        alert(error.message || "Operation failed.");
      }
    });

    return btn;
  }

  function findHost(id) {
    return state.hosts.find(
      host => String(host.poppo_id) === String(id)
    );
  }

  async function request(path, options = {}) {
    return await fhSendingRequest(path, options);
  }

  async function loadTable(table) {
    const rows = [];
    let offset = 0;

    while (true) {
      const result = await request(
        `${table}?select=*&order=created_at.desc,${table === HOSTS ? "poppo_id" : "id"}.desc&limit=500&offset=${offset}`
      );

      if (!Array.isArray(result)) {
        throw new Error("Invalid database response.");
      }

      rows.push(...result);

      if (result.length < 500) break;

      offset += 500;
    }

    return rows;
  }

  async function insertRow(table, data) {
    const result = await request(table, {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify(data)
    });
    if (!Array.isArray(result) || result.length !== 1) {
      throw new Error("Record save could not be confirmed. Refresh before retrying.");
    }
    return result;
  }

  async function updateRow(table, filter, data) {
    const result = await request(
      `${table}?${filter}`,
      {
        method: "PATCH",
        headers: {
          Prefer: "return=representation"
        },
        body: JSON.stringify(data)
      }
    );

    if (!Array.isArray(result) || result.length !== 1) {
      throw new Error("Record update could not be confirmed. Refresh data.");
    }

    return result;
  }

  async function runBusy(buttonId, statusId, action) {
    if (state.busy) return;

    state.busy = true;

    const btn = $(buttonId);
    const oldText = btn.textContent;

    btn.disabled = true;
    btn.textContent = "Please wait...";

    message(statusId, "Processing...");

    try {
      await action();
    } catch (error) {
      message(
        statusId,
        error.message || "Operation failed.",
        true
      );
    } finally {
      state.busy = false;
      btn.disabled = false;
      btn.textContent = oldText;
    }
  }

  // ==========================================
  // DATE & POPPO WEEK
  // ==========================================

  function pakistanDate(value = new Date()) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Karachi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date(value));

    const get = type =>
      parts.find(part => part.type === type).value;

    return `${get("year")}-${get("month")}-${get("day")}`;
  }

  function pakistanTime(value) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Karachi",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(new Date(value));

    const get = type =>
      parts.find(part => part.type === type).value;

    return `${get("hour")}:${get("minute")}`;
  }

  function displayDate(value) {
    if (!value) return "-";

    return new Date(
      value.slice(0, 10) + "T12:00:00Z"
    ).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC"
    });
  }

  function displayTime(value) {
    if (!value) return "-";

    const [hour, minute] = value.split(":").map(Number);

    return (
      String(hour % 12 || 12).padStart(2, "0") +
      ":" +
      String(minute).padStart(2, "0") +
      (hour >= 12 ? " PM" : " AM")
    );
  }

  // Host and application time preferences use the same PKT fields.
  const TIME_MODES = [
    "any_time", "preferred_time", "preferred_or_any", "time_range"
  ];

  function timeInputValue(value) {
    const text = String(value ?? "").slice(0, 5);
    return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : "";
  }

  function readTimePreference(prefix) {
    const mode = $(prefix + "TimePreference").value;

    if (!TIME_MODES.includes(mode)) {
      throw new Error("Select a valid time preference.");
    }

    const time = mode === "any_time"
      ? null
      : timeInputValue($(prefix + "PreferredTime").value);

    const end = mode === "time_range"
      ? timeInputValue($(prefix + "PreferredTimeEnd").value)
      : null;

    if (mode !== "any_time" && !time) {
      throw new Error("Select preferred time.");
    }

    if (mode === "time_range" && (!end || end <= time)) {
      throw new Error("End time must be later than start time (same day).");
    }

    return {
      time_preference: mode,
      preferred_time: time,
      preferred_time_end: end
    };
  }

  function updateTimeFields(prefix) {
    const mode = $(prefix + "TimePreference").value;
    const needsTime = mode !== "any_time";
    const isRange = mode === "time_range";

    $(prefix + "PreferredTimeField").hidden = !needsTime;
    $(prefix + "PreferredTime").disabled = !needsTime;
    $(prefix + "PreferredTime").required = needsTime;

    $(prefix + "PreferredTimeLabel").textContent =
      isRange ? "From" : "Preferred Time";

    $(prefix + "PreferredTimeEndField").hidden = !isRange;
    $(prefix + "PreferredTimeEnd").disabled = !isRange;
    $(prefix + "PreferredTimeEnd").required = isRange;
  }

  function setTimePreference(prefix, prefs = {}) {
    const mode = TIME_MODES.includes(prefs.time_preference)
      ? prefs.time_preference
      : "preferred_time";

    $(prefix + "TimePreference").value = mode;
    $(prefix + "PreferredTime").value =
      timeInputValue(prefs.preferred_time) ||
      (mode === "time_range" ? "" : "21:00");
    $(prefix + "PreferredTimeEnd").value =
      timeInputValue(prefs.preferred_time_end) ||
      (mode === "time_range" ? "" : "23:00");

    updateTimeFields(prefix);
  }

  function formatTimePreference(prefs = {}) {
    const mode = TIME_MODES.includes(prefs.time_preference)
      ? prefs.time_preference
      : "preferred_time";

    if (mode === "any_time") return "Any available time";

    const time = timeInputValue(prefs.preferred_time) ||
      (mode === "time_range" ? "" : "21:00");

    if (mode === "time_range") {
      const end = timeInputValue(prefs.preferred_time_end);
      if (!time || !end || end <= time) return "Time range not set";

      return "Any available time between " +
        displayTime(time) + " and " + displayTime(end);
    }

    return displayTime(time) +
      (mode === "preferred_or_any" ? " or any available time" : "");
  }

  ["lhRegister", "lhEdit"].forEach(prefix => {
    $(prefix + "TimePreference").addEventListener("change", () => {
      updateTimeFields(prefix);
    });
    setTimePreference(prefix, {time_preference: "any_time"});
  });

  $("lhRegisterForm").addEventListener("reset", () => {
    setTimeout(() => setTimePreference("lhRegister", {time_preference: "any_time"}), 0);
  });

  function displaySchedule(value) {
    if (!value) return "-";

    return (
      displayDate(pakistanDate(value)) +
      " — " +
      displayTime(pakistanTime(value)) +
      " PKT"
    );
  }

  function poppoWeek(value = new Date()) {
    const date = new Date(
      new Date(value).getTime() + 8 * 3600000
    );

    const day = (date.getUTCDay() + 6) % 7;

    date.setUTCDate(date.getUTCDate() - day);
    date.setUTCHours(0, 0, 0, 0);

    return date.toISOString().slice(0, 10);
  }

  function addDays(value, days) {
    const date = new Date(value + "T00:00:00Z");

    date.setUTCDate(date.getUTCDate() + days);

    return date.toISOString().slice(0, 10);
  }

  function scheduleISO(date, time) {
    if (!date || !time) {
      throw new Error("Select a valid date and time.");
    }

    const value = new Date(`${date}T${time}:00+05:00`);

    if (Number.isNaN(value.getTime())) {
      throw new Error("Invalid schedule.");
    }

    return value.toISOString();
  }

  // ==========================================
  // PRIVATE VIDEO STORAGE
  // ==========================================

  function storagePath(path) {
    return path.split("/").map(encodeURIComponent).join("/");
  }

  async function storageRequest(path, options = {}) {
    const token = getSendingAdminToken();

    if (!token) {
      throw new Error("Admin session expired. Please login again.");
    }

    const response = await fetch(
      `${FH_SUPABASE_URL}/storage/v1/${path}`,
      {
        ...options,
        headers: {
          apikey: FH_SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${token}`,
          ...(options.headers || {})
        }
      }
    );

    if (!response.ok) {
      const text = await response.text();

      throw new Error(
        `Video storage error (${response.status}): ${text}`
      );
    }

    return response;
  }

  function validateVideo(file) {
    if (!file || !file.size) {
      throw new Error("Please select a video.");
    }

    if (file.size > 50 * 1024 * 1024) {
      throw new Error("Maximum video size is 50 MB.");
    }

    const types = [
      "video/mp4",
      "video/quicktime",
      "video/webm",
      "video/x-m4v"
    ];

    if (!types.includes(file.type)) {
      throw new Error("Please use MP4, MOV, WebM or M4V video.");
    }
  }

  const FH_LH_VIDEO_CACHE = "fh-live-house-private-v1";
  const FH_LH_CACHE_LIMIT = 300 * 1024 * 1024;

  function fhVideoCacheKey(path) {
    return new Request(
      new URL(
        "./__fh_video_cache__/" + encodeURIComponent(path),
        location.href
      ).href
    );
  }

  async function fhGetCachedVideo(path) {
    try {
      const cache = await caches.open(FH_LH_VIDEO_CACHE);
      const saved = await cache.match(fhVideoCacheKey(path));

      if (!saved) return null;

      const blob = await saved.blob();

      return blob.size ? blob : null;

    } catch {
      return null;
    }
  }

  async function fhCacheVideo(path, blob) {
    try {

      if (!blob || !blob.size ||
          blob.size > FH_LH_CACHE_LIMIT) return;

      const cache = await caches.open(FH_LH_VIDEO_CACHE);

      await cache.put(
        fhVideoCacheKey(path),
        new Response(blob, {
          headers: {
            "Content-Type": blob.type || "video/mp4",
            "X-FH-Video-Size": String(blob.size),
            "X-FH-Saved-At": String(Date.now())
          }
        })
      );

      const entries = [];

      for (const key of await cache.keys()) {

        const response = await cache.match(key);

        if (!response) continue;

        entries.push({
          key,
          size: Number(
            response.headers.get("X-FH-Video-Size") || 0
          ),
          time: Number(
            response.headers.get("X-FH-Saved-At") || 0
          )
        });
      }

      entries.sort((a, b) => a.time - b.time);

      let total = entries.reduce(
        (sum, item) => sum + item.size, 0
      );

      for (const item of entries) {

        if (total <= FH_LH_CACHE_LIMIT) break;

        await cache.delete(item.key);
        total -= item.size;
      }

    } catch (error) {
      console.warn("Local video cache unavailable.");
    }
  }

  async function uploadVideo(id, file) {
    validateVideo(file);

    const extensions = {
      "video/mp4": "mp4",
      "video/quicktime": "mov",
      "video/webm": "webm",
      "video/x-m4v": "m4v"
    };

    const extension = extensions[file.type];

    const path =
      `${id}/${crypto.randomUUID()}.${extension}`;

    await storageRequest(
      `object/${BUCKET}/${storagePath(path)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": file.type,
          "x-upsert": "false"
        },
        body: file
      }
    );

    await fhCacheVideo(path, file);

    return path;
  }

  async function downloadBlob(path) {
    if (!path) {
      throw new Error("No saved video found.");
    }

    const response = await storageRequest(
      `object/authenticated/${BUCKET}/${storagePath(path)}`
    );

    return response.blob();
  }

  let applyVideoController = null;

  function releaseVideo() {
    applyVideoController?.abort();
    applyVideoController = null;
    state.videoSignedUrl = null;
    $("lhApplyVideo").pause();
    $("lhApplyVideo").removeAttribute("src");
    $("lhApplyVideo").load();

    if (state.videoUrl) {
      URL.revokeObjectURL(state.videoUrl);
    }

    state.videoUrl = null;
    state.videoBlob = null;
  }

  // ==========================================
  // POPPO PROFILE LOOKUP
  // ==========================================

  async function fetchProfile(id) {
    if (!/^\d+$/.test(id)) {
      throw new Error("Enter a valid Poppo ID.");
    }

    const response = await fetch(PROFILE_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        poppoId: id
      }),
      signal: AbortSignal.timeout(15000)
    });

    const data = await response.json();

    if (
      !response.ok ||
      !data.success ||
      String(data.id) !== id
    ) {
      throw new Error("Poppo profile not found.");
    }

    return data;
  }

  $("lhLookup").addEventListener("click", () => {
    runBusy("lhLookup", "lhRegisterStatus", async () => {
      const id = $("lhPoppoId").value.trim();

      const data = await fetchProfile(id);

      if ($("lhPoppoId").value.trim() !== id) {
        throw new Error("Poppo ID changed. Fetch profile again.");
      }

      state.profile = data;

      $("lhHostName").value = data.nickname || "";

      message("lhRegisterStatus", "Profile fetched successfully.");
    });
  });

  let profileTimer = null;
  let lookupVersion = 0;

  $("lhPoppoId").addEventListener("input", () => {

    clearTimeout(profileTimer);

    const version = ++lookupVersion;
    const id = $("lhPoppoId").value.trim();

    state.profile = null;
    $("lhHostName").value = "";

    message("lhRegisterStatus", "");

    if (!/^\d{5,}$/.test(id)) return;

    profileTimer = setTimeout(async () => {

      message(
        "lhRegisterStatus",
        "Fetching Poppo profile..."
      );

      try {

        const data = await fetchProfile(id);

        if (
          version !== lookupVersion ||
          $("lhPoppoId").value.trim() !== id
        ) return;

        state.profile = data;

        $("lhHostName").value = data.nickname || "";

        message(
          "lhRegisterStatus",
          "Poppo profile verified successfully."
        );

      } catch (error) {

        if (version !== lookupVersion) return;

        message(
          "lhRegisterStatus",
          "Automatic lookup failed. Try Fetch Poppo Profile.",
          true
        );

      }

    }, 600);

  });

  // ==========================================
  // REGISTER HOST
  // ==========================================

  $("lhRegisterForm").addEventListener("submit", event => {
    event.preventDefault();

    runBusy("lhSaveHost", "lhRegisterStatus", async () => {
      const id = $("lhPoppoId").value.trim();
      const name = $("lhHostName").value.trim();
      const type = $("lhHostType").value.trim();
      const file = $("lhVideoFile").files[0];

      if (!/^\d+$/.test(id) || !name || !type) {
        throw new Error("Complete all host details.");
      }

      if (findHost(id)) {
        throw new Error("Host already registered. Use Edit Host.");
      }

      const preferences = {};
      validateVideo(file);

      message("lhRegisterStatus", "Uploading private video...");

      const path = await uploadVideo(id, file);

      try {
        await insertRow(HOSTS, {
          poppo_id: id,
          host_name: name,
          avatar_url:
            state.profile &&
            String(state.profile.id) === id
              ? state.profile.avatar_url || null
              : null,
          video_path: path,
          video_name: file.name,
          application_type: type,
          preferences,
          is_active: true
        });
      } catch (error) {
        throw new Error(
          "Host save could not be confirmed. " +
          "Refresh before retrying. Uploaded video may remain in storage. " +
          error.message
        );
      }

      $("lhRegisterForm").reset();
      $("lhHostType").value = "Normal";
      state.profile = null;

      await loadData();

      message(
        "lhRegisterStatus",
        "Host and video saved successfully!"
      );
    });
  });

  // ==========================================
  // HOST CARD
  // ==========================================

  function hostIdentity(host) {

    // FH_LIVE_HOUSE_SHARED_PROFILE_V1
    if (typeof window.fhCreatePoppoProfile === "function") {
      try {
        const profile = window.fhCreatePoppoProfile({
          ...host,
          id: String(host.poppo_id),
          name: host.host_name,
          nickname: host.host_name,
          avatar: host.avatar_url,
          avatar_url: host.avatar_url
        });

        if (profile instanceof HTMLElement) {
          const box = element("div", undefined, "identity");

          box.style.cssText =
            "flex-direction:column;align-items:flex-start;gap:4px;";

          const title = element("div");

          title.append(
            element("strong", host.host_name, "host-name"),
            element("div", "Poppo ID: " + host.poppo_id, "muted"),
            element("div", host.video_path ? "Video Saved" : "No Video", "muted")
          );

          box.append(title, profile);

          return box;
        }
      } catch (error) {
        console.warn("Shared profile unavailable:", error);
      }
    }

    const wrapper = element("div", undefined, "identity");

    const link = element("a");

    link.href =
      "https://www.poppo.com/@" +
      encodeURIComponent(host.poppo_id);

    link.target = "_blank";
    link.rel = "noopener noreferrer";

    const avatar = element("img", undefined, "avatar");

    avatar.alt = "Host profile";
    avatar.referrerPolicy = "no-referrer";

    avatar.src =
      typeof host.avatar_url === "string" &&
      host.avatar_url.startsWith(
        "https://static.pp-static.com/image/"
      )
        ? host.avatar_url
        : "images/logo.png";

    avatar.onerror = () => {
      avatar.onerror = null;
      avatar.src = "images/logo.png";
    };

    link.append(avatar);

    const details = element("div");

    details.append(
      element("strong", host.host_name, "host-name"),
      element("div", "Poppo ID: " + host.poppo_id, "muted"),
      element(
        "div",
        host.video_path ? "Video Saved" : "No Video",
        "muted"
      )
    );

    wrapper.append(link, details);

    return wrapper;
  }


  async function refreshLiveHouseProfile(host) {
    if (state.busy) return;

    state.busy = true;

    try {
      message("lhStatus", "Refreshing Poppo profile...");

      const id = String(host.poppo_id);
      const profile = await fetchProfile(id);
      const name = String(profile.nickname || "").trim();

      if (!name) {
        throw new Error("Poppo name unavailable; old profile kept.");
      }

      const data = { host_name: name };

      if (
        typeof profile.avatar_url === "string" &&
        profile.avatar_url.startsWith(
          "https://static.pp-static.com/image/"
        )
      ) {
        data.avatar_url = profile.avatar_url;
      }

      if (
        name !== host.host_name ||
        (data.avatar_url && data.avatar_url !== host.avatar_url)
      ) {
        data.updated_at = new Date().toISOString();

        await updateRow(
          HOSTS,
          "poppo_id=eq." + encodeURIComponent(id),
          data
        );

        Object.assign(host, data);
      }

      renderHosts();
      renderApplications();
      renderEligibility();

      message("lhStatus", "Profile refreshed successfully: " + name);

    } catch (error) {
      message(
        "lhStatus",
        error.message || "Profile refresh failed.",
        true
      );
    } finally {
      state.busy = false;
    }
  }

  // Eligibility and schedule records: local monitoring, not Poppo API actions.
  const HOUR = 3600000;
  const DAY = 24 * HOUR;
  const normalizeProgram = p => PROGRAMS.find(x => x.toLowerCase() === String(p || "").toLowerCase()) || "Normal";
  const prettyStatus = status => String(status || "").replaceAll("_", " ").toUpperCase();
  const recordsFor = (rows, id) => rows.filter(row => row.poppo_id === id);
  const approvedEligibility = id => state.eligibility.find(e => e.poppo_id === id && e.status === "approved");
  const pendingEligibility = id => state.eligibility.find(e => e.poppo_id === id && e.status === "pending");
  const latestEligibility = id => approvedEligibility(id) || pendingEligibility(id) || state.eligibility.find(e => e.poppo_id === id);
  const eligibilityStatus = id => latestEligibility(id)?.status || "not_applied";
  const canApply = host => host.is_active && host.video_path && !approvedEligibility(host.poppo_id) && !pendingEligibility(host.poppo_id);
  function matchesHost(id, search) {
    return String(id).includes(search) || (findHost(id)?.host_name || "").toLowerCase().includes(search);
  }
  function currentWeekCount(id, week = poppoWeek()) {
    return recordsFor(state.schedules, id).filter(s => s.quota_used && poppoWeek(s.scheduled_start) === week).length;
  }
  function noShowEvents(id, exclude = null) {
    return recordsFor(state.schedules, id).filter(s => s.no_show && s.no_show_at && s.id !== exclude)
      .map(s => Date.parse(s.no_show_at)).filter(Number.isFinite).sort((a,b) => a-b);
  }
  function restrictionInfo(id, now = Date.now()) {
    const events = noShowEvents(id).filter(t => t <= now);
    let until = 0;
    for (const event of events) {
      const count = events.filter(t => t <= event && t >= event - 30*DAY).length;
      until = Math.max(until, event + (count >= 2 ? 30 : 7)*DAY);
    }
    return {until, restricted: until > now, count: events.filter(t => t >= now - 30*DAY).length};
  }
  function statusBadge(status) {
    return element("span", prettyStatus(status), "badge " + status);
  }

  // ==========================================
  // HOST ANNOUNCEMENT GENERATOR (local drafts only)
  // ==========================================
  const ANN_GUIDE_URL = "https://fhempire.com/live-house-guide.html";
  const ANN_STATUS = [
    {key:"approved", title:"✅ *ELIGIBLE — APPROVED*", instruction:"Aap Livehouse ke liye eligible hain. Apna slot Poppo App mein khud book karein."},
    {key:"pending", title:"⏳ *ELIGIBILITY PENDING*", instruction:"Aapki application review mein hai. Official approval ka intezar karein."},
    {key:"not_applied", title:"📝 *ELIGIBILITY NOT APPLIED*", instruction:"Pehle required details aur clear streaming video agency ko provide karein."},
    {key:"rejected", title:"❗ *NOT ELIGIBLE — APPLICATION REJECTED*", instruction:"Apni eligibility application ki requirements improve karein aur agency se guidance lein."},
    {key:"revoked", title:"❗ *ELIGIBILITY REVOKED*", instruction:"Dobara booking se pehle agency se current eligibility confirm karein."}
  ];
  const ANN_REASONS = [
    ["Background", "Live background clean aur attractive rakhein."],
    ["Dressing / Outfit", "Proper aur professional dressing par focus karein."],
    ["Makeup / Presentation", "Apni presentation, grooming aur appearance improve karein."],
    ["Lighting / Camera", "Lighting achhi rakhein aur face/camera clear rakhein."],
    ["Audio Quality", "Live audio clear rakhein; bina audio ki video accept nahi hogi."],
    ["Active Hosting", "Live mein active reh kar viewers se baat karein; silent hosting se parhez karein."],
    ["Content / Atmosphere", "Engaging content aur positive live atmosphere improve karein."],
    ["Streaming Video Quality", "Clear, proper quality ki Poppo streaming video provide karein."],
    ["Fresh Application Video", "New Poppo Live streaming video audio ke sath record karke agency ko send karein."]
  ];
  const annDraft = {selected:new Set(), reasons:new Map()};
  let annVisible = [];

  function annHostStatus(id) {
    const status = eligibilityStatus(id);
    return ANN_STATUS.some(row=>row.key===status)?status:"not_applied";
  }
  function annSelectedHosts() {
    return state.hosts.filter(h=>h.is_active && annDraft.selected.has(String(h.poppo_id)));
  }
  function annReasonSet(id) {
    id=String(id);
    if (!annDraft.reasons.has(id)) annDraft.reasons.set(id,new Set());
    return annDraft.reasons.get(id);
  }
  function annAddReason(id, reason) {
    const cleaned=String(reason || "").replace(/\s+/g," ").trim().slice(0,120);
    if (cleaned) annReasonSet(id).add(cleaned);
  }
  function annFilteredHosts() {
    const search=$("lhAnnSearch").value.trim().toLowerCase();
    const filter=$("lhAnnFilter").value;
    return state.hosts.filter(host=>{
      if(!host.is_active) return false;
      const id=String(host.poppo_id);
      if(!id.includes(search) && !String(host.host_name||"").toLowerCase().includes(search)) return false;
      const status=annHostStatus(host.poppo_id);
      return filter==="all" || (filter==="not_eligible" && status!=="approved") ||
        (filter==="selected" && annDraft.selected.has(id)) || (filter==="assigned" && annDraft.reasons.get(id)?.size>0) || status===filter;
    });
  }
  function annCleanText(value) {
    // Keep host names on one line; prevent names accidentally breaking WhatsApp formatting.
    return String(value||"").replace(/[\r\n\t]+/g," ").replace(/[*_~`]/g,"").trim();
  }
  function annGenerate(hosts, mode, includeNames, includeGuide, note) {
    if (!hosts.length) return "";
    const lines=["📢 *FH EMPIRE AGENCY — LIVEHOUSE ANNOUNCEMENT*", "━━━━━━━━━━━━━━━━━━", ""];
    const label=h=>includeNames && annCleanText(h.host_name)? "• "+annCleanText(h.host_name)+" — "+h.poppo_id:"• "+h.poppo_id;
    const addGroup=(title,group,instruction)=>{
      if(!group.length)return;
      lines.push(title,...group.map(label));
      if(instruction)lines.push(instruction);
      lines.push("");
    };

    if (mode==="combined" || mode==="status") {
      for (const info of ANN_STATUS) addGroup(info.title,hosts.filter(h=>annHostStatus(h.poppo_id)===info.key),info.instruction);
    }
    if (mode==="combined" || mode==="improvement") {
      const assigned=hosts.filter(h=>annDraft.reasons.get(String(h.poppo_id))?.size);
      if(assigned.length || mode==="improvement") {
        lines.push("🎯 *LIVE QUALITY — IMPROVEMENT REQUIRED*","Kindly neeche mentioned requirements par focus karein:", "");
        const reasons = new Set(assigned.flatMap(h=>Array.from(annDraft.reasons.get(String(h.poppo_id)))));
        const order = ANN_REASONS.map(([key])=>key);
        for(const reason of Array.from(reasons).sort((a,b)=>{
          const ai=order.indexOf(a), bi=order.indexOf(b);
          return (ai<0?999:ai)-(bi<0?999:bi) || a.localeCompare(b);
        })) {
          const help=ANN_REASONS.find(([key])=>key===reason)?.[1];
          addGroup("*"+annCleanText(reason)+"*",assigned.filter(h=>annDraft.reasons.get(String(h.poppo_id)).has(reason)),help);
        }
        if(mode==="improvement") addGroup("*General Live Quality Improvement*",hosts.filter(h=>!annDraft.reasons.get(String(h.poppo_id))?.size),
          "Background, presentation, audio aur active hosting ko behtar banayein.");
      }
    }
    if(mode==="custom") addGroup("*Selected Hosts*",hosts,"");
    if(note.trim())lines.push("*Additional Instructions:*",note.trim(),"");
    if(includeGuide)lines.push("📖 *Livehouse Guide & Rules:*",ANN_GUIDE_URL,"");
    lines.push("Thank you for your cooperation!","*FH EMPIRE AGENCY*");
    return lines.join("\n");
  }
  function annUpdatePreview() {
    const hosts=annSelectedHosts();
    const mode=$("lhAnnMode").value;
    $("lhAnnImprovementPanel").hidden=!(mode==="combined"||mode==="improvement");
    $("lhAnnCount").textContent=hosts.length+" selected · "+annVisible.length+" shown";
    $("lhAnnAssignedCount").textContent=hosts.filter(h=>annDraft.reasons.get(String(h.poppo_id))?.size).length+" selected hosts have assigned improvements.";
    $("lhAnnPreview").value=annGenerate(hosts,mode,$("lhAnnNames").checked,$("lhAnnGuide").checked,$("lhAnnExtra").value);
    $("lhAnnCopy").disabled=!hosts.length;
    $("lhAnnCopyIds").disabled=!hosts.length;
    $("lhAnnShare").disabled=!hosts.length;
    $("lhAnnAddReasons").disabled=!hosts.length;
    $("lhAnnRemoveReasons").disabled=!hosts.length;
    $("lhAnnSelectAll").disabled=!annVisible.length;
    $("lhAnnDeselectShown").disabled=!annVisible.some(h=>annDraft.selected.has(String(h.poppo_id)));
  }
  function annRenderHosts() {
    annVisible=annFilteredHosts();
    const container=$("lhAnnHosts");
    const scrollTop=container.scrollTop;
    container.replaceChildren();
    const mode=$("lhAnnMode").value;
    const canEdit=mode==="combined"||mode==="improvement";
    for(const host of annVisible) {
      const id=String(host.poppo_id);
      const selected=annDraft.selected.has(id);
      const row=element("div",undefined,"lh-ann-host"+(selected?" selected":""));
      const label=element("label",undefined,"lh-ann-person");
      const check=element("input");
      check.type="checkbox"; check.checked=selected;
      check.setAttribute("aria-label","Select "+String(host.host_name||id)+" "+id);
      const text=element("span",undefined,"lh-ann-identity");
      text.append(element("strong",host.host_name||"Host"), element("small","Poppo ID: "+id),statusBadge(annHostStatus(host.poppo_id)));
      label.append(check,text);row.append(label);
      check.addEventListener("change",()=>{
        if(check.checked)annDraft.selected.add(id);else annDraft.selected.delete(id);
        annRenderHosts();
        // Preserve keyboard focus when list is re-rendered.
        const next=Array.from(container.querySelectorAll('input[type="checkbox"]')).find(x=>x.getAttribute("aria-label")===check.getAttribute("aria-label"));
        next?.focus({preventScroll:true});
      });
      if(selected&&canEdit) {
        const tools=element("div",undefined,"lh-ann-individual");
        const select=element("select");
        select.setAttribute("aria-label","Assign improvement to "+id);
        const initial=element("option","Individual improvement…");initial.value="";select.append(initial);
        for(const [reason] of ANN_REASONS) {
          const option=element("option",reason);option.value=reason;select.append(option);
        }
        const add=button("Add",()=>{
          if(select.value) {annAddReason(id,select.value);annRenderHosts();}
        });
        tools.append(select,add);
        row.append(tools);
        const tags=element("div",undefined,"lh-ann-tags");
        for(const reason of annDraft.reasons.get(id)||[]) {
          const tag=button(reason+" ×",()=>{
            annReasonSet(id).delete(reason);
            annRenderHosts();
          });
          tag.setAttribute("aria-label","Remove "+reason+" from "+id);
          tags.append(tag);
        }
        row.append(tags);
      }
      container.append(row);
    }
    if(!annVisible.length)container.append(element("p","No matching active hosts.","muted"));
    container.scrollTop=scrollTop;
    annUpdatePreview();
  }
  function annSelectDisplayed(select=true) {
    for(const host of annVisible){
      if(select)annDraft.selected.add(String(host.poppo_id));
      else annDraft.selected.delete(String(host.poppo_id));
    }
    annRenderHosts();
  }
  function openAnnouncement(host=null) {
    if(state.busy || $("lhMain").hidden)return;
    if(host) {
      annDraft.selected.add(String(host.poppo_id));
      $("lhAnnFilter").value="selected";
      $("lhAnnSearch").value="";
    }
    message("lhAnnStatus","");
    annRenderHosts();
    if (!$("lhAnnouncementDialog").open) $("lhAnnouncementDialog").showModal();
  }
  function annSetup() {
    const reasons=$("lhAnnReasons");
    for(const [reason] of ANN_REASONS) {
      const label=element("label",undefined,"lh-ann-check");
      const check=element("input");check.type="checkbox";check.value=reason;
      label.append(check,document.createTextNode(reason));
      reasons.append(label);
    }
    $("lhAnnouncementOpen").addEventListener("click",()=>openAnnouncement());
    $("lhAnnSearch").addEventListener("input",annRenderHosts);
    $("lhAnnFilter").addEventListener("change",annRenderHosts);
    $("lhAnnMode").addEventListener("change",annRenderHosts);
    $("lhAnnSelectAll").addEventListener("click",()=>annSelectDisplayed(true));
    $("lhAnnDeselectShown").addEventListener("click",()=>annSelectDisplayed(false));
    $("lhAnnClear").addEventListener("click",()=>{
      // Clear selection; keep the draft's assigned reasons until explicitly cleared.
      annDraft.selected.clear();annRenderHosts();
    });
    $("lhAnnResetDraft").addEventListener("click",()=>{
      if ((annDraft.selected.size || annDraft.reasons.size || $("lhAnnExtra").value) && !confirm("Clear this announcement draft and all assigned improvements?")) return;
      annDraft.selected.clear();annDraft.reasons.clear();
      $("lhAnnSearch").value="";$("lhAnnFilter").value="all";
      $("lhAnnMode").value="combined";$("lhAnnExtra").value="";$("lhAnnCustomReason").value="";
      $("lhAnnNames").checked=true;$("lhAnnGuide").checked=true;
      for(const el of reasons.querySelectorAll("input:checked"))el.checked=false;
      annRenderHosts();message("lhAnnStatus","Announcement draft reset.");
    });
    $("lhAnnAddReasons").addEventListener("click",()=>{
      const chosen=Array.from(reasons.querySelectorAll("input:checked")).map(el=>el.value);
      const custom=$("lhAnnCustomReason").value.trim();
      if(custom)chosen.push(custom);
      const hosts=annSelectedHosts();
      if(!chosen.length||!hosts.length) {
        message("lhAnnStatus","Choose at least one host and one improvement.",true);return;
      }
      for(const host of hosts) for(const reason of chosen)annAddReason(host.poppo_id,reason);
      for(const el of reasons.querySelectorAll("input:checked"))el.checked=false;
      $("lhAnnCustomReason").value="";
      annRenderHosts();
      message("lhAnnStatus","Improvements assigned to "+hosts.length+" selected host(s).");
    });
    $("lhAnnRemoveReasons").addEventListener("click",()=>{
      for(const host of annSelectedHosts())annDraft.reasons.delete(String(host.poppo_id));
      annRenderHosts();message("lhAnnStatus","Selected hosts' improvements cleared.");
    });
    for(const field of ["lhAnnNames","lhAnnGuide"])$(field).addEventListener("change",annUpdatePreview);
    $("lhAnnExtra").addEventListener("input",annUpdatePreview);
    $("lhAnnCopy").addEventListener("click",async()=>{
      annUpdatePreview();
      try {
        if(!$("lhAnnPreview").value)return;
        await copyText($("lhAnnPreview").value);message("lhAnnStatus","Announcement copied. Review and paste in WhatsApp.");
      } catch(error){
        $("lhAnnPreview").focus();$("lhAnnPreview").select();message("lhAnnStatus","Clipboard unavailable. Copy the selected preview manually.",true);
      }
    });
    $("lhAnnCopyIds").addEventListener("click",async()=>{
      try{
        const ids=annSelectedHosts().map(h=>h.poppo_id).join("\n");
        if(!ids)return;
        await copyText(ids);message("lhAnnStatus","Selected Poppo IDs copied.");
      }catch(error){message("lhAnnStatus","Clipboard unavailable. Copy IDs from the preview manually.",true);}
    });
    $("lhAnnShare").addEventListener("click",async()=>{
      annUpdatePreview();
      const text=$("lhAnnPreview").value;
      if(!text)return;
      try {
        if(navigator.share && (!navigator.canShare || navigator.canShare({text}))){
          await navigator.share({text});
          message("lhAnnStatus","Share dialog completed. Verify in your hosts group.");
        }else{
          await copyText(text);message("lhAnnStatus","Announcement copied. Paste into WhatsApp.");
        }
      }catch(error){
        if(error.name!=="AbortError")message("lhAnnStatus","Sharing unavailable. Use Copy Announcement.",true);
      }
    });
  }
  annSetup();


  function renderHosts() {
    const container = $("lhHostList");
    container.replaceChildren();
    const search = $("lhHostSearch").value.trim().toLowerCase();
    const filter = $("lhHostFilter").value;
    const hosts = state.hosts.filter(host => matchesHost(host.poppo_id, search) &&
      (filter === "all" || (filter === "restricted" ? restrictionInfo(host.poppo_id).restricted : eligibilityStatus(host.poppo_id) === filter)));
    if (!hosts.length) {
      container.append(element("p", "No registered hosts match these filters.", "muted"));
      return;
    }
    for (const host of hosts) {
      const id = host.poppo_id;
      const card = element("article", undefined, "host-card");
      card.append(hostIdentity(host));
      const e = latestEligibility(id);
      card.append(statusBadge(eligibilityStatus(id)));
      if (!host.is_active) card.append(element("p", "Inactive host", "muted"));
      card.append(element("p", "Program: " + (e?.program || normalizeProgram(host.application_type)) + (e ? " · " + e.livehouse_type : "")));
      const count = currentWeekCount(id);
      const restriction = restrictionInfo(id);
      card.append(element("strong", "Estimated weekly quota: " + count + "/1"));
      const progress = element("div", undefined, "progress");
      const fill = element("div");
      fill.style.width = count ? "100%" : "0%";
      progress.append(fill);
      card.append(progress, element("div", "No-shows in last 30 days: " + restriction.count, "muted"));
      if (restriction.restricted) card.append(element("p", "Estimated restriction until " + displaySchedule(new Date(restriction.until).toISOString()), "notice"));
      const upcoming = recordsFor(state.schedules, id).filter(s => s.status === "scheduled").sort((a,b) => Date.parse(a.scheduled_start)-Date.parse(b.scheduled_start));
      if (upcoming.length) card.append(element("p", "Next recorded session: " + displaySchedule(upcoming[0].scheduled_start), "muted"));
      const actions = element("div", undefined, "actions");
      if (canApply(host)) actions.append(button("Eligibility Application", () => openApply(host), ""));
      if (e?.status === "pending") {
        actions.append(button("Approve", () => changeEligibility(e,"approved"), ""),button("Reject", () => changeEligibility(e,"rejected"),"danger"));
      }
      if (e?.status === "approved") {
        if (host.is_active) actions.append(button("Record Booking", () => openArrange(host), ""));
        actions.append(button("Copy Booking Guide", () => copyBookingGuide(host)),button("Revoke Eligibility", () => changeEligibility(e,"revoked"),"danger"));
      }
      actions.append(
        button("Refresh Profile", () => refreshLiveHouseProfile(host)),
        button("Edit Host", () => openEdit(host)),
        ...(host.is_active ? [button("Add to Announcement", () => openAnnouncement(host))] : []),
        button("Records", () => {
          $("lhEligibilitySearch").value = id; $("lhEligibilityFilter").value = "all";
          $("lhApplicationSearch").value = id; $("lhApplicationFilter").value = "all"; $("lhPeriodFilter").value = "all";
          renderEligibility(); renderApplications();
          $("lhEligibilityPanel").scrollIntoView({behavior:"smooth"});
        }),
        button("Legacy History", () => openHistory("all", id))
      );
      card.append(actions);
      container.append(card);
    }
  }

  function applicationDetails() {
    const host = state.selectedHost;
    if (!host || !canApply(host)) throw new Error("Host cannot submit another eligibility application.");
    const program = $("lhApplyType").value;
    const livehouse_type = $("lhApplyKind").value;
    if (!PROGRAMS.includes(program) || !["Live","Party"].includes(livehouse_type)) throw new Error("Select a valid program and Livehouse type.");
    const caption = [
      "📢 *Livehouse Eligibility Application*",
      "",
      "Host Name: " + host.host_name,
      "Host ID: " + host.poppo_id,
      "Program: " + program,
      "Livehouse Type: " + livehouse_type,
      "Poppo Live Streaming Video: Attached"
    ].join("\n");
    return {poppo_id:host.poppo_id,program,livehouse_type,video_path:host.video_path,video_name:host.video_name,application_message:caption};
  }

  function updatePreview() {
    try {
      $("lhMessagePreview").value = applicationDetails().application_message;
      $("lhConfirmApplied").disabled = !state.videoBlob && !state.videoSignedUrl;
      $("lhRecordApproved").disabled = false;
      $("lhCopyApplication").disabled = false;
      $("lhShareApplication").disabled = !state.videoBlob;
    } catch (error) {
      $("lhMessagePreview").value = error.message;
      for (const id of ["lhConfirmApplied","lhRecordApproved","lhCopyApplication","lhShareApplication"]) $(id).disabled = true;
    }
  }


  async function openApply(host) {
    if (state.busy) return;

    state.selectedHost = host;

    releaseVideo();

    if (!canApply(host)) throw new Error("Eligibility already pending/approved, or no video.");
    $("lhApplyHost").replaceChildren(hostIdentity(host));
    $("lhApplyType").value = normalizeProgram(host.application_type);
    $("lhApplyKind").value = latestEligibility(host.poppo_id)?.livehouse_type || "Live";

    $("lhDownloadVideo").disabled = true;

    message("lhApplyStatus", "Loading saved video...");

    updatePreview();

    $("lhApplyDialog").showModal();

    try {
      const controller = new AbortController();
      applyVideoController = controller;

      const isCurrent = () =>
        !controller.signal.aborted &&
        $("lhApplyDialog").open &&
        state.selectedHost === host;

      const cachedVideo = await fhGetCachedVideo(
        host.video_path
      );

      if (!isCurrent()) return;

      if (cachedVideo) {

        state.videoBlob = cachedVideo;

        state.videoUrl =
          URL.createObjectURL(cachedVideo);

        $("lhApplyVideo").src = state.videoUrl;

        $("lhDownloadVideo").disabled = false;

        updatePreview();

        message(
          "lhApplyStatus",
          "Video ready from local cache."
        );

        return;
      }


      try {

        const response = await storageRequest(
          `object/sign/${BUCKET}/${storagePath(host.video_path)}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              expiresIn: 900
            }),
            signal: controller.signal
          }
        );

        const data = await response.json();

        if (!isCurrent()) return;

        if (!data.signedURL ||
            !data.signedURL.startsWith("/object/sign/")) {
          throw new Error("Invalid video URL.");
        }

        state.videoSignedUrl =
          `${FH_SUPABASE_URL}/storage/v1${data.signedURL}`;

        $("lhApplyVideo").preload = "metadata";
        $("lhApplyVideo").src = state.videoSignedUrl;

        $("lhDownloadVideo").disabled = false;
        updatePreview();

        message(
          "lhApplyStatus",
          "Loading preview. Preparing video sharing..."
        );

      } catch (error) {
        if (!isCurrent()) return;

        console.warn("Using standard video loading.");
      }

      try {

        const video = $("lhApplyVideo");

        // Prioritize video preview before preparing sharing.
        if (
          state.videoSignedUrl &&
          !video.error &&
          video.readyState < 2
        ) {
          await new Promise(resolve => {
            const done = () => {
              clearTimeout(timer);
              video.removeEventListener("loadeddata", done);
              video.removeEventListener("error", done);
              controller.signal.removeEventListener("abort", done);
              resolve();
            };

            const timer = setTimeout(done, 5000);

            video.addEventListener("loadeddata", done);
            video.addEventListener("error", done);
            controller.signal.addEventListener("abort", done);

            video.preload = "auto";

            if (video.readyState >= 2 ||
                controller.signal.aborted) done();
          });
        }

        if (!isCurrent()) return;

        message(
          "lhApplyStatus",
          video.readyState >= 2
            ? "Preview ready. Preparing WhatsApp sharing..."
            : "Preparing saved video..."
        );

        const response = await storageRequest(
          `object/authenticated/${BUCKET}/${storagePath(host.video_path)}`,
          {
            signal: controller.signal,
            priority: "low"
          }
        );

        const blob = await response.blob();

        if (!isCurrent()) return;

        state.videoBlob = blob;

        void fhCacheVideo(host.video_path, blob);
        state.videoUrl = URL.createObjectURL(blob);

        if (
          !state.videoSignedUrl || $("lhApplyVideo").error || $("lhApplyVideo").readyState < 2
        ) {
          $("lhApplyVideo").src = state.videoUrl;
        }

        $("lhDownloadVideo").disabled = false;

        updatePreview();

        message("lhApplyStatus", "Video ready.");

      } catch (error) {

        if (!isCurrent()) return;

        if (state.videoSignedUrl) {

          message(
            "lhApplyStatus",
            "Preview available. Sharing unavailable. Reopen to retry.",
            true
          );

          return;
        }

        throw error;
      }

    } catch (error) {
      if (
        $("lhApplyDialog").open &&
        state.selectedHost === host
      ) {
        message("lhApplyStatus", error.message, true);
      }
    }
  }

  ["lhApplyType", "lhApplyKind"].forEach(id => {
    $(id).addEventListener("change", updatePreview);
  });

  // ==========================================
  // COPY / DOWNLOAD / SHARE
  // ==========================================

  async function copyText(text) {
    if (!navigator.clipboard) {
      throw new Error("Clipboard unavailable in this browser.");
    }

    await navigator.clipboard.writeText(text);
  }

  $("lhCopyApplication").addEventListener("click", async () => {
    try {
      const details = applicationDetails();

      await copyText(details.application_message);

      message("lhApplyStatus", "Application caption copied.");

    } catch (error) {
      $("lhMessagePreview").focus();
      $("lhMessagePreview").select();

      message(
        "lhApplyStatus",
        "Copy the selected caption manually.",
        true
      );
    }
  });

  $("lhDownloadVideo").addEventListener("click", () => {
    if ((!state.videoUrl && !state.videoSignedUrl) || !state.selectedHost) return;

    const link = document.createElement("a");

    if (state.videoUrl) {
      link.href = state.videoUrl;
    } else {
      const url = new URL(state.videoSignedUrl);

      url.searchParams.set(
        "download",
        state.selectedHost.video_name || "live-house.mp4"
      );

      link.href = url.href;
    }
    link.download =
      state.selectedHost.video_name || "live-house.mp4";

    document.body.append(link);
    link.click();
    link.remove();

    message("lhApplyStatus", "Video download requested.");
  });

  $("lhShareApplication").addEventListener("click", async () => {
    try {
      const details = applicationDetails();

      if (!state.videoBlob) {
        throw new Error("Video is not ready.");
      }

      const file = new File(
        [state.videoBlob],
        state.selectedHost.video_name || "live-house.mp4",
        {
          type: state.videoBlob.type
        }
      );

      const shareData = {
        files: [file],
        text: details.application_message
      };

      if (
        navigator.share &&
        navigator.canShare &&
        navigator.canShare(shareData)
      ) {
        await navigator.share(shareData);

        message(
          "lhApplyStatus",
          "Verify video and caption in WhatsApp, then confirm submission."
        );

      } else {
        message(
          "lhApplyStatus",
          "Use Download Video and Copy Caption on this device."
        );
      }

    } catch (error) {
      if (error.name !== "AbortError") {
        message("lhApplyStatus", error.message, true);
      }
    }
  });

  // ==========================================
  // SAVE APPLIED STATUS
  // ==========================================

  async function saveEligibility(status) {
    const details = applicationDetails();
    if (status === "pending" && !state.videoBlob && !state.videoSignedUrl) throw new Error("Saved video must be available.");
    const msg = status === "approved"
      ? "Has Poppo already confirmed this host's eligibility? This records existing approval only."
      : "Have you actually submitted this caption and video to the official group with the host's consent?";
    if (!confirm(msg)) return;
    // Recheck live rows; DB partial indexes also protect duplicate pending/approved records.
    const rows = await request(ELIGIBILITY + "?select=id,status&poppo_id=eq." + encodeURIComponent(details.poppo_id) + "&status=in.(pending,approved)");
    if (!Array.isArray(rows) || rows.length) throw new Error("Host already has a pending or approved record. Refresh first.");
    const now = new Date().toISOString();
    await insertRow(ELIGIBILITY, {...details,status,applied_at:status==="pending"?now:null,approved_at:status==="approved"?now:null,
      admin_remarks:status==="approved"?"Existing Poppo approval confirmed by administrator.":null});
    $("lhApplyDialog").close();
    await loadData();
    message("lhStatus", status==="pending"?"Eligibility saved as Pending.":"Existing eligibility approval recorded.");
  }
  $("lhConfirmApplied").addEventListener("click", () => runBusy("lhConfirmApplied","lhApplyStatus",() => saveEligibility("pending")));
  $("lhRecordApproved").addEventListener("click", () => runBusy("lhRecordApproved","lhApplyStatus",() => saveEligibility("approved")));

  async function changeEligibility(e,status) {
    if (state.busy) return;
    if ((e.status !== "pending" || !["approved","rejected"].includes(status)) && !(e.status==="approved" && status==="revoked")) return;
    const answer = prompt("Confirm Poppo's actual " + status + " decision. Add remarks (optional), or Cancel to stop.", "");
    if (answer === null) return;
    state.busy = true;
    try {
      const now = new Date().toISOString();
      const payload = {status,admin_remarks:answer.trim() || null};
      if (status === "approved") payload.approved_at = now;
      if (status === "rejected") payload.rejected_at = now;
      await updateRow(ELIGIBILITY,"id=eq."+e.id+"&status=eq."+e.status,payload);
      await loadData();
      message("lhStatus","Eligibility marked "+status+".");
    } finally { state.busy=false; }
  }

  function renderEligibility() {
    const container = $("lhEligibilityList");
    container.replaceChildren();
    const search=$("lhEligibilitySearch").value.trim().toLowerCase(), filter=$("lhEligibilityFilter").value;
    const rows = state.eligibility.filter(e => matchesHost(e.poppo_id,search) && (filter==="all" || e.status===filter));
    if (!rows.length) container.append(element("p","No matching eligibility records.","muted"));
    for (const e of rows) {
      const host=findHost(e.poppo_id);
      if (!host) continue;
      const card=element("article",undefined,"application");
      card.append(element("strong",host.host_name,"host-name"),element("p","Poppo ID: "+e.poppo_id),statusBadge(e.status),
        element("p",e.program+" · "+e.livehouse_type),element("p","Submitted: "+displaySchedule(e.applied_at)),
        element("p","Approved: "+displaySchedule(e.approved_at)));
      if (e.rejected_at) card.append(element("p","Rejected: "+displaySchedule(e.rejected_at)));
      if (e.admin_remarks) card.append(element("p","Remarks: "+e.admin_remarks));
      if (e.application_message) {
        const detail=element("details"); const caption=element("p",e.application_message);caption.style.whiteSpace="pre-wrap";
        detail.append(element("summary","Eligibility caption"),caption);card.append(detail);
      }
      const actions=element("div",undefined,"actions");
      if (e.application_message) actions.append(button("Copy Caption",async()=>{await copyText(e.application_message);message("lhStatus","Eligibility caption copied.");}));
      if (e.status==="pending") actions.append(button("Approve",()=>changeEligibility(e,"approved"),""),button("Reject",()=>changeEligibility(e,"rejected"),"danger"));
      if (e.status==="approved") actions.append(button("Copy Booking Guide",()=>copyBookingGuide(host)));
      card.append(actions);container.append(card);
    }
  }

  async function copyBookingGuide(host) {
    const text=[
      "🎬 *FH EMPIRE | LIVEHOUSE ELIGIBILITY APPROVED*",
      "Host: "+host.host_name, "Poppo ID: "+host.poppo_id, "",
      "Aap Livehouse ke liye eligible hain. Ab group mein dobara apply karne ki zaroorat nahi.",
      "Poppo App → Me → Streamer Center → Livehouse Schedule mein apna slot khud book karein.",
      "Har week maximum 1 session; duration 60 ya 120 minutes. Booking 24–168 hours advance mein karein.",
      "Confirmed booking ka screenshot FH EMPIRE ko bhej dein. Booked slot change nahi ho sakta.",
      "Complete guide: "+new URL("live-house-guide.html",location.href).href, "",
      "*FH EMPIRE AGENCY*"
    ].join("\n");
    await copyText(text);message("lhStatus","Host booking guide copied.");
  }

  function openArrange(host) {
    const eligibility=approvedEligibility(host.poppo_id);
    if (!eligibility || !host.is_active) throw new Error("Approved eligibility and active host required.");
    state.selectedHost=host;
    $("lhArrangeHost").replaceChildren(hostIdentity(host));
    $("lhBookingType").value=eligibility.livehouse_type;
    $("lhBookingDuration").value="60";
    const candidate=new Date(Date.now()+25*HOUR);
    $("lhConfirmedDate").value=pakistanDate(candidate);
    $("lhConfirmedTime").value=pakistanTime(candidate);
    $("lhBookedDate").value=pakistanDate();
    $("lhBookedTime").value=pakistanTime(new Date());
    $("lhArrangeRemarks").value="";
    message("lhArrangeStatus","");
    $("lhArrangeDialog").showModal();
    updateQuotaNotice();
  }
  function readSchedule() {
    const host=state.selectedHost, eligibility=host && approvedEligibility(host.poppo_id);
    if (!host || !eligibility || !host.is_active) throw new Error("Active eligible host required.");
    const start=scheduleISO($("lhConfirmedDate").value,$("lhConfirmedTime").value);
    const booked=scheduleISO($("lhBookedDate").value,$("lhBookedTime").value);
    const duration=Number($("lhBookingDuration").value), type=$("lhBookingType").value;
    if (![60,120].includes(duration) || !["Live","Party"].includes(type)) throw new Error("Invalid booking details.");
    if (Date.parse(booked)>Date.now()) throw new Error("Actual booking time cannot be in the future.");
    if (Date.parse(start)<=Date.parse(booked)) throw new Error("Start must be after actual booking time.");
    if (state.schedules.some(s=>s.poppo_id===host.poppo_id && Date.parse(s.scheduled_start)===Date.parse(start) && s.status!=="cancelled")) throw new Error("This session is already recorded.");
    const advance=(Date.parse(start)-Date.parse(booked))/HOUR;
    const count=currentWeekCount(host.poppo_id,poppoWeek(start)), warnings=[];
    if (advance<24 || advance>168) warnings.push("booking is outside 24–168 hours");
    if (count>=1) warnings.push("estimated weekly quota already used");
    const restriction=restrictionInfo(host.poppo_id);
    if (restriction.restricted && Date.parse(start)<restriction.until) warnings.push("session falls within estimated restriction");
    if (type!==eligibility.livehouse_type) warnings.push("booking type differs from eligibility record");
    return {warnings,advance,count,data:{poppo_id:host.poppo_id,eligibility_id:eligibility.id,livehouse_type:type,duration_minutes:duration,
      scheduled_start:start,scheduled_end:new Date(Date.parse(start)+duration*60000).toISOString(),
      booked_at:booked,status:"scheduled",quota_used:true,no_show:false,admin_remarks:$("lhArrangeRemarks").value.trim()||null}};
  }
  function updateQuotaNotice() {
    try {
      const {warnings,advance,count,data}=readSchedule();
      $("lhQuotaNotice").textContent="End: "+displaySchedule(data.scheduled_end)+" | Advance: "+advance.toFixed(1)+" h | Estimated usage before this booking: "+count+"/1"+
        (warnings.length ? " | Check Poppo: "+warnings.join("; ")+".":"");
      $("lhConfirmArranged").disabled=false;
    } catch(error) { $("lhQuotaNotice").textContent=error.message; $("lhConfirmArranged").disabled=true; }
  }
  ["lhConfirmedDate","lhConfirmedTime","lhBookedDate","lhBookedTime","lhBookingType","lhBookingDuration"].forEach(id=>$(id).addEventListener("input",updateQuotaNotice));
  $("lhArrangeForm").addEventListener("submit",event=>{
    event.preventDefault();
    runBusy("lhConfirmArranged","lhArrangeStatus",async()=>{
      const {data,warnings}=readSchedule();
      const promptText=warnings.length
        ? "Warning: "+warnings.join("; ")+". This website records actual Poppo bookings only. Save this exception only if Poppo has confirmed it?"
        : "Has this host actually booked this slot in Poppo? Save the confirmed session?";
      if (!confirm(promptText)) return;
      const liveApproval = await request(ELIGIBILITY + "?select=id,status&poppo_id=eq." + encodeURIComponent(data.poppo_id) + "&id=eq." + data.eligibility_id + "&status=eq.approved");
      if (!Array.isArray(liveApproval) || liveApproval.length !== 1) throw new Error("Approval changed. Refresh first.");
      const duplicates = await request(SCHEDULES + "?select=id,status&poppo_id=eq." + encodeURIComponent(data.poppo_id) + "&scheduled_start=eq." + encodeURIComponent(data.scheduled_start) + "&status=neq.cancelled");
      if (!Array.isArray(duplicates) || duplicates.length) throw new Error("Session already recorded or could not verify. Refresh first.");
      await insertRow(SCHEDULES,data);
      $("lhArrangeDialog").close();await loadData();message("lhStatus","Confirmed Poppo booking recorded.");
    });
  });

  function isToday(s) { return s.status==="scheduled" && pakistanDate(s.scheduled_start)===pakistanDate(); }
  function openOutcome(s) {
    state.selectedSchedule=s;
    $("lhOutcomeHost").replaceChildren(element("strong",findHost(s.poppo_id)?.host_name || s.poppo_id),element("p","Session: "+displaySchedule(s.scheduled_start)));
    $("lhOutcome").value="completed";
    $("lhCancelSource").value="host";
    $("lhOutcomeDate").value=pakistanDate();
    $("lhOutcomeTime").value=pakistanTime(new Date());
    $("lhOutcomeReason").value="";
    message("lhOutcomeStatus","");
    $("lhOutcomeDialog").showModal();
    previewOutcome();
  }
  function outcomeData() {
    const s=state.selectedSchedule;
    if (!s || s.status!=="scheduled") throw new Error("Select a scheduled session.");
    const outcome=$("lhOutcome").value, actual=scheduleISO($("lhOutcomeDate").value,$("lhOutcomeTime").value);
    const t=Date.parse(actual),start=Date.parse(s.scheduled_start);
    if (t>Date.now() || t<Date.parse(s.booked_at)) throw new Error("Outcome time must be between booking time and now.");
    const reason=$("lhOutcomeReason").value.trim()||null;
    let quota_used=true,no_show=false,source=null;
    if (outcome==="completed") {
      if (t<Date.parse(s.scheduled_end)) throw new Error("Session has not ended at the selected time.");
    } else if (outcome==="no_show") {
      if (t<=start+15*60000) throw new Error("No-show can be recorded only after the 15-minute grace period.");
      no_show=true;
    } else if (outcome==="cancelled") {
      source=$("lhCancelSource").value;
      const early=start-t>24*HOUR;
      if (source==="poppo") quota_used=false;
      else {
        quota_used=!early;
        no_show=source==="host"&&!early;
      }
    } else throw new Error("Invalid outcome.");
    const count=no_show ? noShowEvents(s.poppo_id,s.id).filter(x=>x<=t && x>=t-30*DAY).length+1 : 0;
    const until=no_show ? new Date(t+(count>=2?30:7)*DAY).toISOString():null;
    return {data:{status:outcome,quota_used,no_show,no_show_at:no_show?actual:null,restriction_until:until,
      completed_at:outcome==="completed"?actual:null,cancelled_at:outcome==="cancelled"?actual:null,
      cancellation_source:source,cancellation_reason:outcome==="cancelled"?reason:null,
      admin_remarks:[s.admin_remarks,reason].filter(Boolean).join("\n")||null},count};
  }
  function previewOutcome() {
    $("lhCancelSourceField").hidden=$("lhOutcome").value!=="cancelled";
    try {
      const {data,count}=outcomeData();
      $("lhOutcomePreview").textContent="Estimated quota: "+(data.quota_used?"Used":"Restored")+" | No-show: "+(data.no_show?"Yes":"No")+
        (data.restriction_until?" | Estimated "+(count>=2?"30":"7")+"-day restriction until "+displaySchedule(data.restriction_until):"")+
        ". Verify exact status and restriction in Poppo.";
      $("lhSaveOutcome").disabled=false;
    } catch(error) { $("lhOutcomePreview").textContent=error.message;$("lhSaveOutcome").disabled=true; }
  }
  ["lhOutcome","lhOutcomeDate","lhOutcomeTime","lhCancelSource"].forEach(id=>$(id).addEventListener("input",previewOutcome));
  $("lhOutcomeForm").addEventListener("submit",event=>{
    event.preventDefault();
    runBusy("lhSaveOutcome","lhOutcomeStatus",async()=>{
      const record=state.selectedSchedule,{data}=outcomeData();
      if (!confirm("Has this outcome been confirmed in Poppo? Save as "+prettyStatus(data.status)+"?")) return;
      await updateRow(SCHEDULES,"id=eq."+record.id+"&status=eq.scheduled",data);
      $("lhOutcomeDialog").close();await loadData();message("lhStatus","Session outcome recorded.");
    });
  });
  async function copyConfirmation(s) {
    const host=findHost(s.poppo_id);
    const text=["🎬 *FH EMPIRE | LIVEHOUSE REMINDER*","","Host: "+(host?.host_name||s.poppo_id),"Poppo ID: "+s.poppo_id,
      "Type: "+s.livehouse_type,"Start: "+displaySchedule(s.scheduled_start),"End: "+displaySchedule(s.scheduled_end),
      "Duration: "+s.duration_minutes+" minutes","","Time se pehle ready rahain. 15 minutes se zyada late hone par No-show lag sakta hai.",
      "Agar cancel karna ho to scheduled time se 24 hours se zyada pehle Poppo app mein cancel karein. Slot change nahi kiya ja sakta.",
      "*FH EMPIRE AGENCY*"].join("\n");
    await copyText(text);message("lhStatus","Session reminder copied.");
  }
  function renderApplications() {
    const container=$("lhApplicationList");
    container.replaceChildren();
    const search=$("lhApplicationSearch").value.trim().toLowerCase(),filter=$("lhApplicationFilter").value,period=$("lhPeriodFilter").value;
    const rows=state.schedules.filter(s=>matchesHost(s.poppo_id,search) && (period!=="week"||poppoWeek(s.scheduled_start)===poppoWeek()) &&
      (filter==="all"||(filter==="today"?isToday(s):filter==="no_show"?s.no_show:s.status===filter)));
    rows.sort((a,b)=> (a.status==="scheduled"?0:1)-(b.status==="scheduled"?0:1) ||
      (a.status==="scheduled"?Date.parse(a.scheduled_start)-Date.parse(b.scheduled_start):Date.parse(b.scheduled_start)-Date.parse(a.scheduled_start)));
    if (!rows.length) container.append(element("p","No matching session records.","muted"));
    for (const s of rows) {
      const host=findHost(s.poppo_id),card=element("article",undefined,"application");
      card.append(element("strong",host?.host_name||s.poppo_id,"host-name"),element("p","Poppo ID: "+s.poppo_id),statusBadge(s.status),
        element("p",s.livehouse_type+" · "+s.duration_minutes+" minutes"),element("p","Start: "+displaySchedule(s.scheduled_start)),element("p","End: "+displaySchedule(s.scheduled_end)),
        element("p","Booked: "+displaySchedule(s.booked_at)),element("p","Estimated quota: "+(s.quota_used?"Used":"Restored")));
      if(s.status==="scheduled") {
        const left=Date.parse(s.scheduled_start)-24*HOUR-Date.now();
        card.append(element("p",left>0?"Penalty-free cancellation remaining: "+Math.floor(left/HOUR)+"h "+Math.floor(left%HOUR/60000)+"m":"Penalty-free cancellation window closed.","muted"));
      }
      if(s.cancelled_at) card.append(element("p","Cancelled: "+displaySchedule(s.cancelled_at)+" · "+s.cancellation_source));
      if(s.completed_at) card.append(element("p","Completed: "+displaySchedule(s.completed_at)));
      if(s.no_show) card.append(element("p","No-show recorded: "+displaySchedule(s.no_show_at),"notice"));
      if(s.restriction_until) card.append(element("p","Restriction estimate when recorded: "+displaySchedule(s.restriction_until)));
      if(s.admin_remarks) card.append(element("p","Remarks: "+s.admin_remarks));
      const actions=element("div",undefined,"actions");
      if(s.status==="scheduled") actions.append(button("Copy Reminder",()=>copyConfirmation(s)),button("Record Outcome",()=>openOutcome(s),""));
      card.append(actions);container.append(card);
    }
  }


  // ==========================================
  // EDIT HOST / REPLACE VIDEO
  // ==========================================

  function openEdit(host) {
    $("lhEditId").value = host.poppo_id;
    $("lhEditName").value = host.host_name;
    $("lhEditType").value = normalizeProgram(host.application_type);
    $("lhEditVideo").value = "";
    setTimePreference("lhEdit", {time_preference: "any_time"});

    message("lhEditStatus", "");

    $("lhEditDialog").showModal();
  }

  $("lhEditForm").addEventListener("submit", event => {
    event.preventDefault();

    runBusy("lhSaveEdit", "lhEditStatus", async () => {
      const id = $("lhEditId").value;
      const host = findHost(id);

      if (!host) {
        throw new Error("Host not found.");
      }

      const name = $("lhEditName").value.trim();
      const type = $("lhEditType").value.trim();

      if (!name || !type) {
        throw new Error("Complete host details.");
      }

      const data = {
        host_name: name,
        application_type: type,
        preferences: host.preferences || {},
        updated_at: new Date().toISOString()
      };

      const file = $("lhEditVideo").files[0];

      if (file) {
        message("lhEditStatus", "Uploading replacement video...");

        data.video_path = await uploadVideo(id, file);
        data.video_name = file.name;
      }

      await updateRow(
        HOSTS,
        "poppo_id=eq." + encodeURIComponent(id),
        data
      );

      $("lhEditDialog").close();

      await loadData();

      message("lhStatus", "Host updated successfully.");
    });
  });

  // ==========================================
  // DASHBOARD
  // ==========================================

  function renderDashboard() {
    $("lhTotalHosts").textContent=state.hosts.length;
    $("lhNotApplied").textContent=state.hosts.filter(h=>eligibilityStatus(h.poppo_id)==="not_applied").length;
    $("lhApplied").textContent=state.hosts.filter(h=>eligibilityStatus(h.poppo_id)==="pending").length;
    $("lhEligible").textContent=state.hosts.filter(h=>eligibilityStatus(h.poppo_id)==="approved").length;
    $("lhArranged").textContent=state.schedules.filter(s=>s.status==="scheduled").length;
    $("lhToday").textContent=state.schedules.filter(isToday).length;
    $("lhCompleted").textContent=state.schedules.filter(s=>s.status==="completed").length;
    $("lhRestricted").textContent=state.hosts.filter(h=>restrictionInfo(h.poppo_id).restricted).length;
    const week=poppoWeek();
    $("lhWeek").textContent="1 Livehouse per host/week | 24–168h advance | Current tracking week: "+
      displayDate(week)+" – "+displayDate(addDays(week,6))+
      " (agency's previous UTC+8 week assumption; verify the actual quota and restrictions in Poppo).";
  }
  async function loadData() {
    const [hosts,eligibility,schedules] = await Promise.all([loadTable(HOSTS),loadTable(ELIGIBILITY),loadTable(SCHEDULES)]);
    state.hosts=hosts;state.eligibility=eligibility;state.schedules=schedules;
    renderDashboard();renderHosts();renderEligibility();renderApplications();
    if ($("lhAnnouncementDialog").open) annRenderHosts();
  }
  $("lhHostSearch").addEventListener("input",renderHosts);
  $("lhHostFilter").addEventListener("change",renderHosts);
  $("lhEligibilitySearch").addEventListener("input",renderEligibility);
  $("lhEligibilityFilter").addEventListener("change",renderEligibility);
  $("lhApplicationSearch").addEventListener("input",renderApplications);
  $("lhApplicationFilter").addEventListener("change",renderApplications);
  $("lhPeriodFilter").addEventListener("change",renderApplications);
  $("lhEligibilityReset").addEventListener("click",()=>{$("lhEligibilitySearch").value="";$("lhEligibilityFilter").value="all";renderEligibility();});
  $("lhScheduleReset").addEventListener("click",()=>{$("lhApplicationSearch").value="";$("lhApplicationFilter").value="all";$("lhPeriodFilter").value="all";renderApplications();});
  $("lhOldHistory").addEventListener("click",()=>openHistory());
  $("lhCopyGuide").addEventListener("click",async()=>{
    try{await copyText(new URL("live-house-guide.html",location.href).href);message("lhStatus","Host guide link copied.");}
    catch(error){message("lhStatus",error.message,true);}
  });
  document.querySelectorAll("[data-view]").forEach(btn=>btn.addEventListener("click",()=>{
    const view=btn.dataset.view;
    if(["hosts","not_applied","pending","approved","restricted"].includes(view)){
      $("lhHostFilter").value=view==="hosts"?"all":view;$("lhHostSearch").value="";renderHosts();
      $("lhHostsPanel").scrollIntoView({behavior:"smooth"});return;
    }
    $("lhApplicationFilter").value=view;$("lhApplicationSearch").value="";$("lhPeriodFilter").value="all";renderApplications();
    $("lhApplicationsPanel").scrollIntoView({behavior:"smooth"});
  }));


  document.querySelectorAll("[data-close]").forEach(btn => {
    btn.addEventListener("click", () => {
      if (!state.busy) {
        $(btn.dataset.close).close();
      }
    });
  });

  document.querySelectorAll("dialog").forEach(dialog => {
    dialog.addEventListener("cancel", event => {
      if (state.busy) {
        event.preventDefault();
      }
    });
  });

  $("lhApplyVideo").addEventListener("error", () => {
    const video = $("lhApplyVideo");
    if (
      $("lhApplyDialog").open &&
      state.videoSignedUrl &&
      state.videoUrl &&
      video.src !== state.videoUrl
    ) {
      video.src = state.videoUrl;
    }
  });

  $("lhApplyDialog").addEventListener("close", () => {
    releaseVideo();
    if (!$("lhArrangeDialog").open) state.selectedHost = null;
  });

  $("lhRefresh").addEventListener("click", () => {
    runBusy("lhRefresh", "lhStatus", async () => {
      await loadData();

      message("lhStatus", "Data refreshed successfully.");
    });
  });

  // ==========================================
  // ADMIN AUTHENTICATION
  // ==========================================

  async function init() {
    try {
      const token = getSendingAdminToken();

      if (!token) {
        throw new Error("Please login through the Admin Portal.");
      }

      const response = await fetch(
        `${FH_SUPABASE_URL}/auth/v1/user`,
        {
          headers: {
            apikey: FH_SUPABASE_PUBLISHABLE_KEY,
            Authorization: `Bearer ${token}`
          }
        }
      );

      if (!response.ok) {
        throw new Error("Admin session expired. Please login again.");
      }

      const user = await response.json();

      if (user.id !== ADMIN_ID) {
        throw new Error("Unauthorized access.");
      }

      await loadData();

      $("lhMain").hidden = false;
      $("lhRefresh").disabled = false;

      message("lhStatus", "Administrator verified.");

    } catch (error) {
      $("lhMain").hidden = true;

      message("lhStatus", error.message, true);
    }
  }

  function updateUploadDisplay() {

    const file = $("lhVideoFile").files[0];
    const box = $("lhUploadBox");

    box.classList.remove("has-video");

    if (!file) {

      $("lhUploadTitle").textContent =
        "Click or Drag & Drop Video";

      $("lhUploadDetails").textContent =
        "MP4, MOV, WebM, M4V | Max 50 MB";

      return;
    }

    try {

      validateVideo(file);

      box.classList.add("has-video");

      $("lhUploadTitle").textContent = file.name;

      $("lhUploadDetails").textContent =
        (file.size / 1024 / 1024).toFixed(2) +
        " MB | Video Ready";

    } catch (error) {

      $("lhVideoFile").value = "";

      $("lhUploadTitle").textContent =
        "Invalid Video";

      $("lhUploadDetails").textContent =
        error.message;

    }
  }

  $("lhVideoFile").addEventListener(
    "change",
    updateUploadDisplay
  );

  $("lhRegisterForm").addEventListener(
    "reset",
    () => setTimeout(updateUploadDisplay, 0)
  );

  // ==========================================
  // PAGINATED APPLICATION HISTORY
  // ==========================================

  let historyPage = 1;
  let historyTotal = 0;
  let historyVersion = 0;

  async function loadHistoryPage(page = 1) {

    const version = ++historyVersion;

    const container = $("lhHistoryList");
    const from = $("lhHistoryFrom").value || null;
    const to = $("lhHistoryTo").value || null;

    $("lhHistoryPrev").disabled = true;
    $("lhHistoryNext").disabled = true;

    container.replaceChildren();

    if (from && to && from > to) {
      $("lhHistoryInfo").textContent =
        "Invalid date range.";
      return;
    }

    $("lhHistoryInfo").textContent =
      "Loading application history...";

    try {

      const result = await request(
        "rpc/fh_live_house_history",
        {
          method: "POST",
          body: JSON.stringify({
            p_page: page,
            p_search: $("lhHistorySearch").value.trim(),
            p_status: $("lhHistoryStatus").value,
            p_from: from,
            p_to: to
          })
        }
      );

      if (version !== historyVersion) return;

      if (!result || !Array.isArray(result.records)) {
        throw new Error("Invalid history response.");
      }

      historyPage = Number(result.page);
      historyTotal = Number(result.total);

      const totalPages = Math.max(
        1,
        Math.ceil(historyTotal / 20)
      );

      if (historyPage > totalPages) {
        return loadHistoryPage(totalPages);
      }

      $("lhHistoryInfo").textContent =
        "Total Records: " + historyTotal;

      $("lhHistoryPage").textContent =
        "Page " + historyPage + " of " + totalPages;

      $("lhHistoryPrev").disabled =
        historyPage <= 1;

      $("lhHistoryNext").disabled =
        historyPage >= totalPages;

      if (!result.records.length) {

        container.append(
          element("p", "No matching records found.", "muted")
        );

        return;
      }

      for (const app of result.records) {

        const card = element(
          "article",
          undefined,
          "application"
        );

        const host = findHost(app.poppo_id);

        if (host) {
          card.append(hostIdentity(host));
        } else {
          card.append(
            element("strong", app.host_name, "host-name"),
            element("p", "Poppo ID: " + app.poppo_id)
          );
        }

        card.append(

          element(
            "span",
            app.status.toUpperCase(),
            "badge " + app.status
          ),

          element(
            "p",
            "Applied: " + displaySchedule(app.applied_at)
          )

        );

        if (app.confirmed_start) {

          const schedule = element(
            "p",
            "Confirmed: " +
            displaySchedule(app.confirmed_start)
          );

          schedule.style.color = "#60a5fa";

          card.append(schedule);
        }

        if (app.confirmed_end) {
          card.append(
            element(
              "p",
              "Ends: " + displaySchedule(app.confirmed_end)
            )
          );
        }

        if (app.completed_at) {
          card.append(
            element(
              "p",
              "Completed: " +
              displaySchedule(app.completed_at)
            )
          );
        }

        if (app.admin_remarks) {
          card.append(
            element("p", "Remarks: " + app.admin_remarks)
          );
        }

        const original = element("details");

        const caption = element(
          "p",
          app.application_message
        );

        caption.style.whiteSpace = "pre-wrap";

        original.append(
          element("summary", "Original Application"),
          caption
        );

        card.append(original);

        const actions = element(
          "div",
          undefined,
          "actions"
        );

        actions.append(
          button("Copy Application", async () => {
            await copyText(app.application_message);

            $("lhHistoryInfo").textContent =
              "Application copied successfully.";
          })
        );

        if (host && canApply(host)) {

          actions.append(
            button("New Eligibility Application", () => {

              $("lhHistoryDialog").close();

              return openApply(host);

            })
          );
        }

        card.append(actions);
        container.append(card);
      }

    } catch (error) {

      if (version !== historyVersion) return;

      $("lhHistoryInfo").textContent =
        error.message || "History loading failed.";
    }
  }

  function openHistory(status = "all", search = "") {

    $("lhHistoryStatus").value = status;
    $("lhHistorySearch").value = search;
    $("lhHistoryFrom").value = "";
    $("lhHistoryTo").value = "";

    if (!$("lhHistoryDialog").open) {
      $("lhHistoryDialog").showModal();
    }

    loadHistoryPage(1);
  }

  $("lhHistoryClose").addEventListener("click", () => {
    $("lhHistoryDialog").close();
  });

  $("lhHistoryFind").addEventListener("click", () => {
    loadHistoryPage(1);
  });

  $("lhHistoryReset").addEventListener("click", () => {

    $("lhHistorySearch").value = "";
    $("lhHistoryStatus").value = "all";
    $("lhHistoryFrom").value = "";
    $("lhHistoryTo").value = "";

    loadHistoryPage(1);
  });

  $("lhHistoryPrev").addEventListener("click", () => {

    if (historyPage > 1) {
      loadHistoryPage(historyPage - 1);
    }
  });

  $("lhHistoryNext").addEventListener("click", () => {

    if (historyPage * 20 < historyTotal) {
      loadHistoryPage(historyPage + 1);
    }
  });

  $("lhHistorySearch").addEventListener("keydown", event => {

    if (event.key === "Enter") {
      event.preventDefault();
      loadHistoryPage(1);
    }
  });

  $("lhHistoryDialog").addEventListener("close", () => {
    historyVersion++;
    $("lhHistoryList").replaceChildren();
  });

  init();

})();