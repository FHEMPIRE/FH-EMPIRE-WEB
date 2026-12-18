(() => {
  "use strict";

  const ADMIN_ID = "f02e6f84-cce7-4838-8547-5b721a29f51f";

  const BUCKET = "fh-live-house-videos";
  const HOSTS = "fh_live_house_hosts";
  const APPS = "fh_live_house_applications";

  const PROFILE_API =
    "https://vmllowldjzwmzsvxccui.supabase.co/functions/v1/poppo-profile";

  const $ = id => document.getElementById(id);

  const state = {
    hosts: [],
    applications: [],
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
        `${table}?select=*&order=created_at.desc&limit=500&offset=${offset}`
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
    return request(table, {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify(data)
    });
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
    updateTimeFields(prefix);
  });

  $("lhRegisterForm").addEventListener("reset", () => {
    setTimeout(() => updateTimeFields("lhRegister"), 0);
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

  function currentWeekCount(id, week = poppoWeek(), exclude = null) {
    return state.applications.filter(app =>
      app.poppo_id === id &&
      app.id !== exclude &&
      ["arranged", "completed"].includes(app.status) &&
      app.confirmed_start &&
      poppoWeek(app.confirmed_start) === week
    ).length;
  }

  function isToday(app) {
    return (
      app.status === "arranged" &&
      app.confirmed_start &&
      pakistanDate(app.confirmed_start) === pakistanDate()
    );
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

      const preferences = readTimePreference("lhRegister");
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

  function renderHosts() {
    const container = $("lhHostList");

    container.replaceChildren();

    const search = $("lhHostSearch").value
      .trim()
      .toLowerCase();

    const hosts = state.hosts.filter(host =>
      host.host_name.toLowerCase().includes(search) ||
      host.poppo_id.includes(search)
    );

    if (!hosts.length) {
      container.append(
        element("p", "No registered hosts found.", "muted")
      );
      return;
    }

    for (const host of hosts) {
      const card = element("article", undefined, "host-card");

      card.append(hostIdentity(host));

      const count = currentWeekCount(host.poppo_id);

      const pending = state.applications.filter(app =>
        app.poppo_id === host.poppo_id &&
        app.status === "applied"
      ).length;

      const quota = element(
        "strong",
        `Weekly Live House: ${count} / 2`
      );

      quota.style.color =
        count >= 2 ? "#4ade80" : "#d4af37";

      const progress = element("div", undefined, "progress");
      const fill = element("div");

      fill.style.width = `${Math.min(count / 2, 1) * 100}%`;

      progress.append(fill);

      card.append(
        quota,
        progress,
        element("div", `Pending Applications: ${pending}`, "muted"),
        element(
          "div",
          "Time: " + formatTimePreference(host.preferences || {}) + " (PKT)",
          "muted"
        )
      );

      if (count >= 2) {
        card.append(
          element(
            "p",
            "Current week full. Advance application allowed.",
            "muted"
          )
        );
      }

      const schedules = state.applications
        .filter(app =>
          app.poppo_id === host.poppo_id &&
          ["arranged", "completed"].includes(app.status) &&
          app.confirmed_start &&
          poppoWeek(app.confirmed_start) === poppoWeek()
        )
        .sort((a, b) =>
          new Date(a.confirmed_start) -
          new Date(b.confirmed_start)
        );

      schedules.forEach((app, index) => {
        const item = element("div", undefined, "application");

        item.append(
          element("strong", `Live House #${index + 1}`),
          element("p", displaySchedule(app.confirmed_start)),
          element(
            "span",
            app.status.toUpperCase(),
            "badge " + app.status
          )
        );

        card.append(item);
      });

      const actions = element("div", undefined, "actions");

      if (host.is_active && host.video_path) {
        actions.append(
          button(
            "Apply Live House",
            () => openApply(host),
            ""
          )
        );
      }

      actions.append(
        button("Refresh Profile", () => refreshLiveHouseProfile(host)),
        button("Edit Host", () => openEdit(host)),
        button("History", () => openHistory("all", host.poppo_id)));

      card.append(actions);
      container.append(card);
    }
  }

  // ==========================================
  // APPLICATION GENERATOR
  // ==========================================

  function applicationDetails() {
    const host = state.selectedHost;

    if (!host) {
      throw new Error("Select a host.");
    }

    const dateMode = $("lhDatePreference").value;
    const timePreference = readTimePreference("lh");

    const needsDate = [
      "preferred_date",
      "preferred_or_any"
    ].includes(dateMode);

    const date = needsDate
      ? $("lhPreferredDate").value
      : null;

    const type = $("lhApplyType").value.trim();

    if (!type) {
      throw new Error("Enter application type.");
    }

    if (needsDate && !date) {
      throw new Error("Select preferred date.");
    }

    if (date && date < pakistanDate()) {
      throw new Error("Preferred date cannot be in the past.");
    }

    let dateText;

    switch (dateMode) {
      case "this_week":
        dateText = "Any available date this week";
        break;

      case "any_date":
        dateText = "Any available date";
        break;

      case "preferred_date":
        dateText = displayDate(date);
        break;

      default:
        dateText =
          displayDate(date) +
          " or any available date";
    }

    const timeText = formatTimePreference(timePreference);

    const caption = [
      "🎬 *APPLICATION FOR LIVE HOUSE* 🎬",
      "",
      "🆔 ID: " + host.poppo_id,
      "👤 Name: " + host.host_name,
      "📌 Type: " + type,
      "📅 Date: " + dateText,
      "⏰ Time: " + timeText + " (PKT)",
      "",
      "✨ Regards,",
      "*FH EMPIRE AGENCY* ✨"
    ].join("\n");

    return {
      poppo_id: host.poppo_id,
      application_type: type,
      date_preference: dateMode,
      preferred_date: date,
      ...timePreference,
      application_message: caption
    };
  }

  function updatePreview() {
    const dateMode = $("lhDatePreference").value;

    $("lhPreferredDateField").hidden =
      !["preferred_date", "preferred_or_any"].includes(dateMode);

    updateTimeFields("lh");

    try {
      const details = applicationDetails();

      $("lhMessagePreview").value =
        details.application_message;

      $("lhConfirmApplied").disabled = false;
      $("lhCopyApplication").disabled = false;

      $("lhShareApplication").disabled =
        !state.videoBlob;

    } catch (error) {
      $("lhMessagePreview").value = error.message;

      $("lhConfirmApplied").disabled = true;
      $("lhCopyApplication").disabled = true;
      $("lhShareApplication").disabled = true;
    }
  }

  async function openApply(host) {
    if (state.busy) return;

    state.selectedHost = host;

    releaseVideo();

    const prefs = host.preferences || {};

    $("lhApplyHost").replaceChildren(
      hostIdentity(host)
    );

    $("lhApplyType").value =
      host.application_type || "Normal";

    $("lhDatePreference").value =
      prefs.date_preference || "this_week";

    $("lhPreferredDate").min = pakistanDate();

    $("lhPreferredDate").value =
      prefs.preferred_date &&
      prefs.preferred_date >= pakistanDate()
        ? prefs.preferred_date
        : pakistanDate();

    setTimePreference("lh", prefs);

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

  [
    "lhApplyType",
    "lhDatePreference",
    "lhPreferredDate",
    "lhTimePreference",
    "lhPreferredTime",
    "lhPreferredTimeEnd"
  ].forEach(id => {
    $(id).addEventListener("input", updatePreview);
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

  $("lhConfirmApplied").addEventListener("click", () => {
    runBusy(
      "lhConfirmApplied",
      "lhApplyStatus",
      async () => {
        const details = applicationDetails();

        const pending = state.applications.filter(app =>
          app.poppo_id === details.poppo_id &&
          app.status === "applied"
        ).length;

        if (pending > 0) {
          if (!confirm(
            `This host already has ${pending} pending application(s). ` +
            "Save another application?"
          )) return;
        }

        if (!confirm(
          "Have you submitted this application to the official Live House group?"
        )) return;

        await insertRow(APPS, {
          ...details,
          status: "applied"
        });

        try {
          await updateRow(
            HOSTS,
            "poppo_id=eq." +
              encodeURIComponent(details.poppo_id),
            {
              preferences: {
                ...(state.selectedHost?.preferences || {}),
                date_preference: details.date_preference,
                preferred_date: details.preferred_date,
                time_preference: details.time_preference,
                preferred_time: details.preferred_time,
                preferred_time_end: details.preferred_time_end
              },
              updated_at: new Date().toISOString()
            }
          );
        } catch (error) {
          console.warn("Preference save failed:", error);
        }

        $("lhApplyDialog").close();

        await loadData();

        $("lhApplicationFilter").value = "applied";
        $("lhApplicationSearch").value = details.poppo_id;
        $("lhPeriodFilter").value = "all";

        renderApplications();

        $("lhApplicationsPanel").scrollIntoView({
          behavior: "smooth"
        });

        message("lhStatus", "Application saved as Applied.");
      }
    );
  });

  // ==========================================
  // ARRANGE / RESCHEDULE
  // ==========================================

  function openArrange(app) {
    state.selectedApplication = app;

    const host = findHost(app.poppo_id);

    $("lhArrangeHost").replaceChildren(
      hostIdentity(host)
    );

    $("lhArrangeHost").append(
      element(
        "p",
        app.application_message,
        "muted"
      )
    );

    $("lhConfirmedDate").value =
      app.confirmed_start
        ? pakistanDate(app.confirmed_start)
        : app.preferred_date || pakistanDate();

    $("lhConfirmedTime").value =
      app.confirmed_start
        ? pakistanTime(app.confirmed_start)
        : app.time_preference === "time_range"
          ? ""
          : (app.preferred_time || "21:00").slice(0, 5);

    $("lhConfirmedEnd").value =
      app.confirmed_end
        ? pakistanTime(app.confirmed_end)
        : "";

    $("lhArrangeRemarks").value =
      app.admin_remarks || "";

    message("lhArrangeStatus", "");

    updateQuotaNotice();

    $("lhArrangeDialog").showModal();
  }

  async function fetchWeeklyQuota(app, start) {

    const count = await request(
      "rpc/fh_live_house_weekly_quota",
      {
        method: "POST",
        body: JSON.stringify({
          p_poppo_id: String(app.poppo_id),
          p_start: start,
          p_exclude_id: String(app.id)
        })
      }
    );

    if (!Number.isInteger(count) || count < 0) {
      throw new Error("Invalid weekly quota response.");
    }

    return count;
  }

  let quotaVersion = 0;

  async function updateQuotaNotice() {

    const version = ++quotaVersion;
    const app = state.selectedApplication;

    if (!app) return;

    $("lhConfirmArranged").disabled = true;

    $("lhQuotaNotice").textContent =
      "Checking weekly quota...";

    try {

      const start = scheduleISO(
        $("lhConfirmedDate").value,
        $("lhConfirmedTime").value
      );

      const week = poppoWeek(start);

      const count = await fetchWeeklyQuota(app, start);

      if (version !== quotaVersion) return;

      if (!$("lhArrangeDialog").open) return;

      $("lhQuotaNotice").textContent =
        `Poppo Week: ${displayDate(week)} - ` +
        `${displayDate(addDays(week, 6))} | ` +
        `Other booked slots: ${count}/2`;

      if (count >= 2) {

        $("lhQuotaNotice").textContent +=
          " - Weekly quota full.";

      } else {

        $("lhQuotaNotice").textContent +=
          ` - ${2 - count} slot(s) available.`;
      }

      $("lhConfirmArranged").disabled =
        count >= 2 || state.busy;

    } catch (error) {

      if (version !== quotaVersion) return;

      $("lhQuotaNotice").textContent =
        error.message || "Quota checking failed.";

      $("lhConfirmArranged").disabled = true;
    }
  }
  ["lhConfirmedDate", "lhConfirmedTime"].forEach(id => {
    $(id).addEventListener("input", updateQuotaNotice);
  });

  $("lhArrangeForm").addEventListener("submit", event => {
    event.preventDefault();

    runBusy(
      "lhConfirmArranged",
      "lhArrangeStatus",
      async () => {
        const app = state.selectedApplication;

        if (!app) {
          throw new Error("Application not selected.");
        }

        const date = $("lhConfirmedDate").value;
        const time = $("lhConfirmedTime").value;
        const endTime = $("lhConfirmedEnd").value;

        const start = scheduleISO(date, time);

        let end = null;

        if (endTime) {
          if (endTime === time) {
            throw new Error("End time cannot equal start time.");
          }

          const endDate =
            endTime < time
              ? addDays(date, 1)
              : date;

          end = scheduleISO(endDate, endTime);
        }

        const count = await fetchWeeklyQuota(app, start);

        if (count >= 2) {
          throw new Error("Weekly quota full.");
        }

        await updateRow(
          APPS,
          "id=eq." + app.id +
          "&status=eq." + app.status,
          {
            status: "arranged",
            confirmed_start: start,
            confirmed_end: end,
            admin_remarks:
              $("lhArrangeRemarks").value.trim() || null
          }
        );

        $("lhArrangeDialog").close();

        await loadData();

        $("lhApplicationFilter").value = "arranged";
        $("lhPeriodFilter").value = "all";

        renderApplications();

        message("lhStatus", "Live House arranged successfully.");
      }
    );
  });

  // ==========================================
  // APPLICATION STATUS ACTIONS
  // ==========================================

  async function changeStatus(app, status) {
    if (state.busy) return;

    if (!confirm(
      `Mark this application as ${status.toUpperCase()}?`
    )) return;

    state.busy = true;

    try {
      await updateRow(
        APPS,
        "id=eq." + app.id +
        "&status=eq." + app.status,
        {
          status
        }
      );

      await loadData();

      message(
        "lhStatus",
        "Application marked as " + status + "."
      );

    } finally {
      state.busy = false;
    }
  }

  async function copyConfirmation(app) {
    const host = findHost(app.poppo_id);

    const text = [
      "🎬 *LIVE HOUSE CONFIRMED* 🎬",
      "",
      "👤 Host: " + host.host_name,
      "🆔 Poppo ID: " + app.poppo_id,
      "📌 Type: " + app.application_type,
      "📅 Date: " +
        displayDate(pakistanDate(app.confirmed_start)),
      "⏰ Start: " +
        displayTime(pakistanTime(app.confirmed_start)) +
        " PKT",
      app.confirmed_end
        ? "⏰ End: " + displaySchedule(app.confirmed_end)
        : "",
      "",
      "Please be ready before your scheduled time.",
      "",
      "*FH EMPIRE AGENCY*"
    ].filter(line => line !== null).join("\n");

    await copyText(text);

    message("lhStatus", "Confirmation message copied.");
  }

  // ==========================================
  // APPLICATION HISTORY
  // ==========================================

  function renderApplications() {
    const container = $("lhApplicationList");

    container.replaceChildren();

    const filter = $("lhApplicationFilter").value;
    const period = $("lhPeriodFilter").value;

    const search = $("lhApplicationSearch").value
      .trim()
      .toLowerCase();

    let rows = state.applications.filter(app => {
      if (!["applied", "arranged"].includes(app.status)) return false;
      const host = findHost(app.poppo_id);

      const matchesSearch =
        app.poppo_id.includes(search) ||
        (host?.host_name || "").toLowerCase().includes(search);

      if (!matchesSearch) return false;

      if (filter === "today" && !isToday(app)) {
        return false;
      }

      if (
        filter !== "all" &&
        filter !== "today" &&
        app.status !== filter
      ) return false;

      if (period === "week") {
        const date =
          app.confirmed_start || app.applied_at;

        if (poppoWeek(date) !== poppoWeek()) {
          return false;
        }
      }

      return true;
    });

    if (["arranged", "today"].includes(filter)) {
      rows.sort((a, b) =>
        new Date(a.confirmed_start) -
        new Date(b.confirmed_start)
      );
    }

    if (!rows.length) {
      container.append(
        element("p", "No applications found.", "muted")
      );

      return;
    }

    for (const app of rows) {
      const host = findHost(app.poppo_id);

      if (!host) continue;

      const card = element(
        "article",
        undefined,
        "application"
      );

      card.append(
        hostIdentity(host),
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

      const original = element("details");
      const summary = element("summary", "Original Application");
      const caption = element("p", app.application_message);

      caption.style.whiteSpace = "pre-wrap";

      original.append(summary, caption);
      card.append(original);

      if (app.confirmed_start) {
        const schedule = element(
          "p",
          "Confirmed: " +
          displaySchedule(app.confirmed_start)
        );

        schedule.style.color = "#60a5fa";
        schedule.style.fontWeight = "bold";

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

      if (app.admin_remarks) {
        card.append(
          element("p", "Remarks: " + app.admin_remarks)
        );
      }

      const actions = element("div", undefined, "actions");

      if (app.status === "applied") {
        actions.append(
          button("Arrange", () => openArrange(app), ""),
          button(
            "Rejected",
            () => changeStatus(app, "rejected"),
            "danger"
          ),
          button(
            "Cancel",
            () => changeStatus(app, "cancelled"),
            "danger"
          )
        );
      }

      if (app.status === "arranged") {
        actions.append(
          button("Reschedule", () => openArrange(app)),
          button(
            "Copy Confirmation",
            () => copyConfirmation(app)
          ),
          button(
            "Mark Completed",
            () => changeStatus(app, "completed"),
            ""
          ),
          button(
            "Cancel",
            () => changeStatus(app, "cancelled"),
            "danger"
          )
        );
      }

      if (host.is_active && host.video_path) {
        actions.append(
          button("Apply Again", () => openApply(host))
        );
      }

      card.append(actions);
      container.append(card);
    }
  }

  // ==========================================
  // EDIT HOST / REPLACE VIDEO
  // ==========================================

  function openEdit(host) {
    $("lhEditId").value = host.poppo_id;
    $("lhEditName").value = host.host_name;
    $("lhEditType").value = host.application_type;
    $("lhEditVideo").value = "";
    setTimePreference("lhEdit", host.preferences || {});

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
        preferences: {
          ...(host.preferences || {}),
          ...readTimePreference("lhEdit")
        },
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
    const apps = state.applications;

    $("lhTotalHosts").textContent = state.hosts.length;

    $("lhApplied").textContent =
      apps.filter(app => app.status === "applied").length;

    $("lhArranged").textContent =
      apps.filter(app => app.status === "arranged").length;

    $("lhToday").textContent =
      apps.filter(isToday).length;

    $("lhCompleted").textContent =
      apps.filter(app => app.status === "completed").length;

    $("lhHistory").textContent = apps.length;

    const week = poppoWeek();

    $("lhWeek").textContent =
      `Current Poppo Week: ${displayDate(week)} — ` +
      `${displayDate(addDays(week, 6))} | ` +
      "Weekly Reset: Sunday 09:00 PM PKT | " +
      "Maximum 2 Live Houses per Host";
  }

  async function loadRequiredApplications() {

    const week = poppoWeek();

    const start = new Date(
      week + "T00:00:00+08:00"
    ).toISOString();

    const end = new Date(
      addDays(week, 7) + "T00:00:00+08:00"
    ).toISOString();

    const filter =
      "or=(status.in.(applied,arranged)," +
      "and(status.eq.completed," +
      "confirmed_start.gte." + encodeURIComponent(start) +
      ",confirmed_start.lt." + encodeURIComponent(end) +
      "))";

    const rows = [];
    let offset = 0;

    while (true) {

      const result = await request(
        APPS + "?select=*&" + filter +
        "&order=created_at.desc,id.desc" +
        "&limit=500&offset=" + offset
      );

      if (!Array.isArray(result)) {
        throw new Error("Invalid application response.");
      }

      rows.push(...result);

      if (result.length < 500) break;

      offset += 500;
    }

    return rows;
  }

  async function loadData() {

    const [hosts, applications, summary] =
      await Promise.all([

        loadTable(HOSTS),

        loadRequiredApplications(),

        request("rpc/fh_live_house_summary", {
          method: "POST",
          body: JSON.stringify({})
        })

      ]);

    state.hosts = hosts;
    state.applications = applications;

    renderDashboard();

    $("lhTotalHosts").textContent = summary.total_hosts;
    $("lhApplied").textContent = summary.applied;
    $("lhArranged").textContent = summary.arranged;
    $("lhToday").textContent = summary.today;
    $("lhCompleted").textContent = summary.completed;
    $("lhHistory").textContent = summary.total_history;

    renderHosts();
    renderApplications();
  }
  // ==========================================
  // PAGE EVENTS
  // ==========================================

  $("lhHostSearch").addEventListener(
    "input",
    renderHosts
  );

  $("lhApplicationSearch").addEventListener(
    "input",
    renderApplications
  );

  $("lhApplicationFilter").addEventListener(
    "change",
    renderApplications
  );

  $("lhPeriodFilter").addEventListener(
    "change",
    renderApplications
  );

  document.querySelectorAll("[data-view]").forEach(btn => {
    btn.addEventListener("click", () => {
      const view = btn.dataset.view;

      if (view === "all" || view === "completed") {
        openHistory(view);
        return;
      }

      if (view === "hosts") {
        $("lhHostsPanel").scrollIntoView({
          behavior: "smooth"
        });

        return;
      }

      $("lhApplicationFilter").value = view;
      $("lhApplicationSearch").value = "";
      $("lhPeriodFilter").value = "all";

      renderApplications();

      $("lhApplicationsPanel").scrollIntoView({
        behavior: "smooth"
      });
    });
  });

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
    state.selectedHost = null;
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

        if (host && host.is_active && host.video_path) {

          actions.append(
            button("Apply Again", () => {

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