(() => {
  "use strict";

  const API =
    "https://vmllowldjzwmzsvxccui.supabase.co/functions/v1/poppo-profile";

  const cache = new Map();
  const pending = new Map();
  const TTL = 5 * 60 * 1000;

  const profileQueue = [];
  const MAX_CONCURRENT = 3;
  let activeRequests = 0;
  let cooldownUntil = 0;
  let cooldownTimer = null;

  function processProfileQueue() {

    if (Date.now() < cooldownUntil) {
      if (!cooldownTimer) {
        cooldownTimer = setTimeout(() => {
          cooldownTimer = null;
          processProfileQueue();
        }, cooldownUntil - Date.now());
      }
      return;
    }

    while (
      activeRequests < MAX_CONCURRENT &&
      profileQueue.length
    ) {

      const task = profileQueue.shift();

      if (!task.wrapper.isConnected) continue;

      activeRequests++;

      (async () => {

        try {

          const data = await getProfile(task.id);

          if (task.wrapper.isConnected) {
            task.render(data);
          }

        } catch (error) {

          if (task.wrapper.isConnected) {
            task.failed();
          }

          cooldownUntil = Math.max(
            cooldownUntil,
            Date.now() + 5000
          );

        } finally {

          activeRequests--;
          processProfileQueue();

        }

      })();
    }
  }
  const style = document.createElement("style");

  style.textContent = `
    @keyframes fhPoppoWave {
      0%, 100% { transform: scaleY(.45); }
      50% { transform: scaleY(1); }
    }

    .fh-poppo-wave {
      display:inline-flex;
      align-items:center;
      gap:2px;
      height:13px;
    }

    .fh-poppo-wave i {
      width:3px;
      height:12px;
      border-radius:3px;
      background:currentColor;
      animation:fhPoppoWave .8s infinite ease-in-out;
    }

    .fh-poppo-wave i:nth-child(2) {
      animation-delay:.15s;
    }

    .fh-poppo-wave i:nth-child(3) {
      animation-delay:.3s;
    }

    @media (prefers-reduced-motion: reduce) {
      .fh-poppo-wave i {
        animation:none;
      }
    }
  `;

  document.head.appendChild(style);

  async function getProfile(id, force = false) {

    id = String(id);

    if (!/^\d+$/.test(id)) {
      throw new Error("Invalid Poppo ID");
    }

    const saved = cache.get(id);

    if (!force && saved && Date.now() - saved.time < TTL) {
      return saved.data;
    }

    if (pending.has(id)) {
      return pending.get(id);
    }

    const request = (async () => {

      const response = await fetch(API, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ poppoId: id }),
        signal: AbortSignal.timeout(15000)
      });

      const data = await response.json();

      if (
        !response.ok ||
        !data.success ||
        String(data.id) !== id
      ) {
        throw new Error("Profile unavailable");
      }

      cache.set(id, {
        data,
        time: Date.now()
      });

      return data;

    })();

    pending.set(id, request);

    try {
      return await request;
    } finally {
      pending.delete(id);
    }
  }

  window.fhCreatePoppoProfile = function(host) {

    const id = String(host.id);

    const wrapper = document.createElement("div");

    wrapper.style.cssText =
      "display:flex;align-items:center;" +
      "gap:12px;flex-wrap:wrap;margin-top:10px;";

    const link = document.createElement("a");

    link.href = "https://www.poppo.com/@" + encodeURIComponent(id);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = "Open Poppo Profile";

    link.style.cssText =
      "width:58px;height:58px;border-radius:50%;" +
      "border:2px solid #d4af37;background:#242424;" +
      "display:flex;align-items:center;" +
      "justify-content:center;overflow:hidden;" +
      "flex-shrink:0;text-decoration:none;";

    const fallback = document.createElement("span");
    fallback.textContent = "👤";
    fallback.style.fontSize = "27px";

    const avatar = document.createElement("img");

    avatar.alt = host.name || "Poppo Host";
    avatar.referrerPolicy = "no-referrer";

    avatar.style.cssText =
      "width:100%;height:100%;object-fit:cover;" +
      "display:none;";

    avatar.onload = () => {
      avatar.style.display = "block";
      fallback.style.display = "none";
    };

    avatar.onerror = () => {
      avatar.style.display = "none";
      fallback.style.display = "block";
    };

    link.append(fallback, avatar);

    const info = document.createElement("div");
    info.style.cssText = "flex:1;min-width:100px;";

    const status = document.createElement("div");

    status.style.cssText =
      "display:flex;align-items:center;gap:6px;" +
      "font-size:12px;font-weight:700;color:#aaa;";

    status.textContent = "Status not checked";

    const checked = document.createElement("div");

    checked.style.cssText =
      "color:#888;font-size:10px;margin-top:5px;";

    const refresh = document.createElement("button");

    refresh.type = "button";
    refresh.textContent = "↻ Check Status";

    refresh.style.cssText =
      "background:#242424;color:#ffd700;" +
      "border:1px solid #80651d;border-radius:7px;" +
      "padding:7px 10px;font-size:11px;" +
      "width:auto;cursor:pointer;";

    function render(data) {

      status.replaceChildren();

      if (
        typeof data.avatar_url === "string" &&
        data.avatar_url.startsWith(
          "https://static.pp-static.com/image/"
        )
      ) {
        avatar.src = data.avatar_url;
      }

      if (data.user_status === 3 ||
          data.user_status === 8) {

        const wave = document.createElement("span");
        wave.className = "fh-poppo-wave";

        for (let i = 0; i < 3; i++) {
          wave.append(document.createElement("i"));
        }

        const live = data.user_status === 3;

        status.style.color =
          live ? "#c084fc" : "#fb923c";

        status.append(
          wave,
          document.createTextNode(
            live ? "LIVE NOW" : "IN PARTY"
          )
        );

      } else {

        status.style.color = "#9ca3af";

        status.textContent =
          data.user_status === 1
            ? "● NOT LIVE / PARTY"
            : "● STATUS UNKNOWN";
      }

      const date = new Date(data.checked_at);

      checked.textContent =
        Number.isNaN(date.getTime())
          ? ""
          : "Checked: " + date.toLocaleTimeString(
              "en-PK",
              { timeZone: "Asia/Karachi" }
            );
    }

    refresh.addEventListener("click", async () => {

      refresh.disabled = true;
      refresh.textContent = "Checking...";

      try {

        const data = await getProfile(id, true);
        render(data);

      } catch (error) {

        status.textContent = "⚠ Status Unavailable";
        status.style.color = "#fbbf24";

      } finally {

        refresh.disabled = false;
        refresh.textContent = "↻ Check Status";

      }
    });

    info.append(status, checked);
    wrapper.append(link, info, refresh);

    const saved = cache.get(id);

    if (saved && Date.now() - saved.time < TTL) {
      render(saved.data);
    }

    setTimeout(() => {

      if (!wrapper.isConnected) return;

      const saved = cache.get(id);

      if (saved && Date.now() - saved.time < TTL) {
        render(saved.data);
        return;
      }

      status.textContent = "Waiting for status...";

      profileQueue.push({
        id,
        wrapper,
        render,
        failed: () => {
          status.textContent = "Status Unavailable";
          status.style.color = "#fbbf24";
        }
      });

      processProfileQueue();

    }, 300);

    return wrapper;
  };

})();