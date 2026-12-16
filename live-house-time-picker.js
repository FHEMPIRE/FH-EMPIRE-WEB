(() => {
  "use strict";

  const style = document.createElement("style");

  style.textContent = `
    .fh-time12 {
      display:grid;
      grid-template-columns:repeat(3,minmax(0,1fr));
      gap:6px;
      width:100%;
    }

    .fh-time12 select {
      min-width:0;
      width:100%;
      padding:12px 5px;
      text-align:center;
      font-weight:600;
      font-size:14px;
    }

    @media(max-width:600px) {
      .lh-time-grid {
        grid-template-columns:1fr;
      }
    }
  `;

  document.head.appendChild(style);

  function makeSelect(values, label) {
    const select = document.createElement("select");

    select.setAttribute("aria-label", label);

    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value || "--";
      select.append(option);
    }

    return select;
  }

  function convertTimeInput(input) {

    const initialValue = input.value;

    const label =
      input.labels?.[0]?.textContent.trim() || input.id;

    const wrapper = document.createElement("div");
    wrapper.className = "fh-time12";

    const hour = makeSelect(
      ["", ...Array.from(
        {length:12},
        (_, i) => String(i + 1).padStart(2, "0")
      )],
      label + " - Hour"
    );

    const minute = makeSelect(
      Array.from(
        {length:60},
        (_, i) => String(i).padStart(2, "0")
      ),
      label + " - Minute"
    );

    const period = makeSelect(
      ["AM", "PM"],
      label + " - AM/PM"
    );

    wrapper.append(hour, minute, period);

    input.type = "hidden";
    input.value = initialValue;

    input.after(wrapper);

    function sync() {

      const value = input.value;

      if (/^\d{2}:\d{2}/.test(value)) {

        const [h, m] = value.split(":").map(Number);

        hour.value = String(h % 12 || 12)
          .padStart(2, "0");

        minute.value = String(m).padStart(2, "0");

        period.value = h >= 12 ? "PM" : "AM";

      } else {

        hour.value = "";
        minute.value = "00";
        period.value = "AM";

      }

      hour.required =
        input.required && !input.disabled;

      [hour, minute, period].forEach(select => {
        select.disabled = input.disabled;
      });
    }

    function update() {

      let value = "";

      if (hour.value) {

        let h = Number(hour.value) % 12;

        if (period.value === "PM") {
          h += 12;
        }

        value =
          String(h).padStart(2, "0") +
          ":" +
          minute.value;

      }

      if (input.value === value) return;

      input.value = value;

      input.dispatchEvent(
        new Event("input", {bubbles:true})
      );

      input.dispatchEvent(
        new Event("change", {bubbles:true})
      );
    }

    [hour, minute, period].forEach(select => {
      select.addEventListener("change", update);
    });

    const observer = new MutationObserver(sync);

    observer.observe(input, {
      attributes:true,
      attributeFilter:[
        "value",
        "disabled",
        "required"
      ]
    });

    if (input.form) {
      input.form.addEventListener("reset", () => {
        setTimeout(() => {
          input.value = initialValue;
          sync();
        }, 0);
      });
    }

    sync();
  }

  document.querySelectorAll('input[type="time"]')
    .forEach(convertTimeInput);

})();