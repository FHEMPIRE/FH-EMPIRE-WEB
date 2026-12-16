(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const MAX_SIZE = 50 * 1024 * 1024;

  const dialog = $("lhVideoEditor");
  const preview = $("lhEditorPreview");
  const resultPreview = $("lhEditorResultPreview");

  const start = $("lhEditorStart");
  const end = $("lhEditorEnd");
  const startRange = $("lhEditorStartRange");
  const endRange = $("lhEditorEndRange");

  const processBtn = $("lhEditorProcess");
  const useBtn = $("lhEditorUse");
  const mode = $("lhEditorMode");

  const base = new URL(".", document.currentScript.src);

  let source = null;
  let targetInput = null;
  let output = null;
  let sourceURL = null;
  let outputURL = null;
  let duration = 0;
  let engine = null;
  let busy = false;
  let generation = 0;
  let playingSelection = false;

  const mb = bytes =>
    (bytes / 1024 / 1024).toFixed(2) + " MB";

  function status(text, error = false) {
    $("lhEditorStatus").textContent = text;
    $("lhEditorStatus").style.color =
      error ? "#ff7777" : "#4ade80";
  }

  function clearResult() {
    output = null;
    useBtn.disabled = true;
    $("lhEditorResult").hidden = true;

    resultPreview.pause();
    resultPreview.removeAttribute("src");
    resultPreview.load();

    if (outputURL) {
      URL.revokeObjectURL(outputURL);
      outputURL = null;
    }
  }

  function selectionValid() {
    return duration > 0 &&
      Number(start.value) >= 0 &&
      Number(end.value) <= duration &&
      Number(end.value) > Number(start.value);
  }

  function updateSelection() {
    clearResult();

    const seconds =
      Math.max(0, Number(end.value) - Number(start.value));

    $("lhEditorDuration").textContent =
      seconds.toFixed(1) + " seconds";

    $("lhEditorEstimate").textContent =
      duration && source
        ? mb(source.size * seconds / duration) + " (estimated)"
        : "--";

    processBtn.disabled = busy || !selectionValid();
  }

  function setBusy(value) {
    busy = value;

    [
      start, end, startRange, endRange, mode,
      $("lhEditorSetStart"),
      $("lhEditorSetEnd"),
      $("lhEditorReset"),
      $("lhEditorPlaySelection"),
      $("lhEditorClose")
    ].forEach(element => {
      element.disabled = value;
    });

    $("lhEditorProgressBox").hidden = !value;
    processBtn.disabled = value || !selectionValid();
    useBtn.disabled = value || !output ||
      output.size > MAX_SIZE;
  }

  function closeEditor() {
    if (busy) return;

    generation++;
    clearResult();

    preview.pause();
    preview.removeAttribute("src");
    preview.load();

    if (sourceURL) URL.revokeObjectURL(sourceURL);

    sourceURL = null;
    source = null;
    targetInput = null;
    duration = 0;
    playingSelection = false;

    if (dialog.open) dialog.close();
  }

  function openEditor(file, input) {
    if (dialog.open || busy) return;

    source = file;
    targetInput = input;
    duration = 0;

    clearResult();

    mode.value = "copy";
    start.value = 0;
    end.value = 0;

    $("lhEditorOriginalInfo").textContent =
      file.name + " | " + mb(file.size);

    status("Loading video...");
    processBtn.disabled = true;

    sourceURL = URL.createObjectURL(file);
    dialog.showModal();

    preview.src = sourceURL;
    preview.load();
  }

  preview.addEventListener("loadedmetadata", () => {
    if (!dialog.open || !source) return;

    duration = preview.duration;

    if (!Number.isFinite(duration) || duration <= 0) {
      status("Unable to read video duration.", true);
      return;
    }

    [start, end, startRange, endRange].forEach(el => {
      el.min = 0;
      el.max = duration;
      el.step = "0.001";
    });

    start.value = startRange.value = 0;
    end.value = endRange.value = duration;

    $("lhEditorOriginalInfo").textContent =
      source.name + " | " +
      mb(source.size) + " | " +
      duration.toFixed(1) + " seconds";

    status("Select the part you want to keep.");
    updateSelection();
  });

  preview.addEventListener("error", () => {
    if (!dialog.open || !source) return;

    status(
      "Browser cannot preview this video format.",
      true
    );

    processBtn.disabled = true;
  });

  startRange.addEventListener("input", () => {
    start.value = startRange.value;
    updateSelection();
  });

  endRange.addEventListener("input", () => {
    end.value = endRange.value;
    updateSelection();
  });

  start.addEventListener("input", () => {
    startRange.value = start.value;
    updateSelection();
  });

  end.addEventListener("input", () => {
    endRange.value = end.value;
    updateSelection();
  });

  mode.addEventListener("change", updateSelection);

  $("lhEditorSetStart").onclick = () => {
    start.value = startRange.value =
      preview.currentTime.toFixed(3);

    updateSelection();
  };

  $("lhEditorSetEnd").onclick = () => {
    end.value = endRange.value =
      preview.currentTime.toFixed(3);

    updateSelection();
  };

  $("lhEditorReset").onclick = () => {
    start.value = startRange.value = 0;
    end.value = endRange.value = duration;
    preview.currentTime = 0;
    updateSelection();
  };

  $("lhEditorPlaySelection").onclick = async () => {
    if (!selectionValid()) return;

    try {
      playingSelection = true;
      preview.currentTime = Number(start.value);
      await preview.play();
    } catch (error) {
      playingSelection = false;
      status(error.message, true);
    }
  };

  preview.addEventListener("timeupdate", () => {
    if (
      playingSelection &&
      preview.currentTime >= Number(end.value)
    ) {
      preview.pause();
      playingSelection = false;
    }
  });

  $("lhEditorClose").onclick = closeEditor;

  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    closeEditor();
  });

  processBtn.onclick = async () => {

    if (busy || !source || !selectionValid()) return;

    clearResult();
    preview.pause();

    const job = ++generation;
    const original = source;
    const from = Number(start.value);
    const length = Number(end.value) - from;
    const whatsapp = mode.value === "whatsapp";
    const compress = mode.value === "compress" || whatsapp;

    let ffmpeg = null;

    const check = () => {
      if (job !== generation) {
        throw new Error("Cancelled");
      }
    };

    const progress = message => {
      $("lhEditorProgressText").textContent = message;
    };

    setBusy(true);
    $("lhEditorProgress").removeAttribute("value");

    try {
      status("Preparing video editor...");
      progress("Loading video engine...");

      const { FFmpeg } = await import(
        new URL("vendor/ffmpeg/wrapper/index.js", base).href
      );

      check();

      ffmpeg = new FFmpeg();
      engine = ffmpeg;

      await ffmpeg.load({
        coreURL: new URL(
          "vendor/ffmpeg/core/ffmpeg-core.js", base
        ).href,

        wasmURL: new URL(
          "vendor/ffmpeg/core/ffmpeg-core.wasm", base
        ).href
      });

      check();
      progress("Reading original video...");

      let extension =
        original.name.split(".").pop().toLowerCase();

      if (!["mp4", "mov", "webm", "m4v"].includes(extension)) {
        extension = "mp4";
      }

      const inputName = "input." + extension;

      const outputExt = compress || extension === "m4v"
        ? "mp4"
        : extension;

      const outputName = "output." + outputExt;

      const bytes = new Uint8Array(
        await original.arrayBuffer()
      );

      check();
      await ffmpeg.writeFile(inputName, bytes);
      check();

      let args;

      if (!compress) {

        progress("Trimming in original quality...");

        args = [
          "-ss", String(from),
          "-i", inputName,
          "-t", String(length),
          "-map", "0:v:0",
          "-map", "0:a:0?",
          "-c", "copy",
          "-avoid_negative_ts", "make_zero"
        ];

      } else {

        progress("Compressing video...");

        const bitrate = Math.max(
          100,
          Math.min(
            (whatsapp ? 3000 : 8000),
            Math.floor(
              (whatsapp ? 11.5 : 45) * 1024 * 1024 * 8 / length / 1000 - 128
            )
          )
        );

        args = [
          "-ss", String(from),
          "-i", inputName,
          "-t", String(length),
          "-map", "0:v:0",
          "-map", "0:a:0?",
          "-vf", whatsapp
            ? (preview.videoHeight > preview.videoWidth
                ? "scale=720:1280:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30"
                : "scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30")
            : "scale=trunc(iw/2)*2:trunc(ih/2)*2",
          "-c:v", "libx264",
          "-preset", "ultrafast",
          "-b:v", bitrate + "k",
          "-maxrate", bitrate + "k",
          "-bufsize", (bitrate * 2) + "k",
          "-pix_fmt", "yuv420p",
          "-c:a", "aac",
          "-b:a", "128k"
        ];
      }

      if (whatsapp) {
        args.push(
          "-profile:v", "main",
          "-level:v", "3.1",
          "-ac", "2",
          "-ar", "48000"
        );
      }

      if (outputExt !== "webm") {
        args.push("-movflags", "+faststart");
      }

      args.push("-y", outputName);

      ffmpeg.on("progress", ({ time }) => {
        if (job !== generation) return;

        if (Number.isFinite(time) && time > 0) {
          progress(
            (compress ? "Compressing" : "Trimming") +
            "... " +
            (time / 1000000).toFixed(1) + "s processed"
          );
        }
      });

      const exitCode = await ffmpeg.exec(args);

      check();

      if (exitCode !== 0) {
        throw new Error("Video processing failed.");
      }

      progress("Preparing final video...");

      const data = await ffmpeg.readFile(outputName);
      check();

      const types = {
        mp4: "video/mp4",
        mov: "video/quicktime",
        webm: "video/webm"
      };

      output = new File(
        [data],
        original.name.replace(/\.[^.]+$/, "") +
        (whatsapp ? "-whatsapp." : "-edited.") + outputExt,
        { type: types[outputExt] }
      );

      if (!output.size) {
        throw new Error("Empty video generated.");
      }

      outputURL = URL.createObjectURL(output);
      resultPreview.src = outputURL;

      $("lhEditorResult").hidden = false;

      $("lhEditorResultInfo").textContent =
        "Original: " + mb(original.size) +
        " | Final: " + mb(output.size);

      if (output.size > MAX_SIZE) {
        status(
          "Still above 50 MB. Trim further or use compression.",
          true
        );
      } else {
        status("Video ready. Preview and use this video.");
      }

    } catch (error) {

      if (job === generation) {
        clearResult();

        status(
          error.message || "Processing failed.",
          true
        );
      }

    } finally {

      if (ffmpeg) ffmpeg.terminate();

      if (engine === ffmpeg) engine = null;

      if (job === generation) {
        setBusy(false);
      }
    }
  };

  $("lhEditorCancelProcess").onclick = () => {

    generation++;

    if (engine) {
      engine.terminate();
      engine = null;
    }

    clearResult();
    setBusy(false);
    status("Processing cancelled.");
  };

  useBtn.onclick = () => {
    if (
      busy || !output ||
      output.size > MAX_SIZE ||
      !targetInput
    ) return;

    try {
      const transfer = new DataTransfer();
      transfer.items.add(output);

      targetInput.files = transfer.files;

      targetInput.dispatchEvent(
        new Event("change", { bubbles: true })
      );

      closeEditor();

    } catch (error) {
      status("Unable to select edited video.", true);
    }
  };

  function connectInput(id, container) {

    const input = $(id);

    if (!input) return;

    const button = document.createElement("button");

    button.type = "button";
    button.textContent = "Trim / Compress Video";

    button.style.cssText = `
      display:block;
      width:100%;
      margin:10px 0;
      padding:12px;
      border:1px solid #80651d;
      border-radius:9px;
      background:#29220e;
      color:#ffd700;
      font-weight:700;
      cursor:pointer;
    `;

    container.after(button);

    button.onclick = () => {
      const file = input.files[0];

      if (!file) {
        alert("Please select a video first.");
        return;
      }

      openEditor(file, input);
    };

    input.addEventListener("change", event => {

      const file = input.files[0];

      if (!file || file.size <= MAX_SIZE) return;

      event.stopImmediatePropagation();

      input.value = "";

      input.dispatchEvent(
        new Event("change", { bubbles: true })
      );

      openEditor(file, input);

    }, true);
  }

  connectInput("lhVideoFile", $("lhUploadBox"));
  connectInput("lhEditVideo", $("lhEditVideo"));

})();