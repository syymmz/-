(() => {
  function node(tag, className, label = "") {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = label;
    if (tag === "button") element.type = "button";
    return element;
  }

  function create({ availableYears, monthsFor, onChange }) {
    const root = node("section", "by-dial");
    root.setAttribute("aria-label", "推荐年月");
    const summary = node("button", "by-dial-summary");
    summary.setAttribute("aria-expanded", "false");
    const body = node("div", "by-dial-body");
    body.id = "bili-years-dial-body";
    summary.setAttribute("aria-controls", body.id);
    const heading = node("div", "by-dial-heading");
    heading.setAttribute("aria-live", "polite");
    const caption = node("small", "by-dial-caption");
    const modes = node("div", "by-dial-modes");
    const yearButton = node("button", "", "年份");
    const monthButton = node("button", "", "月份");
    const face = node("div", "by-dial-face");
    const ticks = node("div", "by-dial-ticks");
    ticks.tabIndex = 0;
    ticks.setAttribute("role", "group");
    face.append(ticks);
    modes.append(yearButton, monthButton);
    body.append(heading, caption, modes, face);
    root.append(summary, body);
    let settings;
    let mode = "year";
    let values = [];
    let index = 0;
    let lastWheel = -Infinity;
    let wheelDistance = 0;
    let animation;
    let touchStart;

    const format = value => mode === "year" ? (value ? `${value} 年` : "现在") :
      (value ? `${value} 月` : "全年");

    function select(next) {
      if (next === index || next < 0 || next >= values.length) return;
      const direction = Math.sign(next - index);
      const value = values[next];
      onChange(mode === "year" ? { year: value, month: 0 } : { month: value });
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        animation?.cancel();
        animation = ticks.animate(
          [{ rotate: `${direction * 17}deg` }, { rotate: "0deg" }],
          { duration: 170, easing: "ease-out" },
        );
      }
    }

    function draw() {
      if (!settings.year) mode = "year";
      values = mode === "year" ? ["", ...availableYears()] : [0, ...monthsFor(settings.year)];
      index = Math.max(0, values.indexOf(mode === "year" ? settings.year : settings.month));
      yearButton.setAttribute("aria-pressed", String(mode === "year"));
      monthButton.setAttribute("aria-pressed", String(mode === "month"));
      monthButton.disabled = !settings.year;
      ticks.setAttribute("aria-label", `${mode === "year" ? "年份" : "月份"}刻度，当前${format(values[index])}`);
      const buttons = [];
      for (let offset = -3; offset <= 3; offset++) {
        const next = index + offset;
        if (next < 0 || next >= values.length) continue;
        const angle = offset * Math.PI / 8;
        const button = node("button", "by-dial-tick", format(values[next]));
        button.dataset.distance = String(Math.abs(offset));
        button.style.setProperty("--x", `${(96 * (1 - Math.cos(angle))).toFixed(1)}px`);
        button.style.setProperty("--y", `${(96 * Math.sin(angle)).toFixed(1)}px`);
        if (!offset) button.setAttribute("aria-current", "true");
        button.addEventListener("click", () => {
          ticks.focus({ preventScroll: true });
          select(next);
        });
        buttons.push(button);
      }
      ticks.replaceChildren(...buttons);
    }

    function setMode(value) {
      if (mode === value) return;
      mode = value;
      wheelDistance = 0;
      draw();
    }
    yearButton.addEventListener("click", () => setMode("year"));
    monthButton.addEventListener("click", () => setMode("month"));
    function setExpanded(expanded) {
      root.classList.toggle("by-dial-open", expanded);
      summary.setAttribute("aria-expanded", String(expanded));
    }
    summary.addEventListener("click", () => {
      setExpanded(!root.classList.contains("by-dial-open"));
    });
    root.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !root.classList.contains("by-dial-open")) return;
      event.stopPropagation();
      setExpanded(false);
      summary.focus({ preventScroll: true });
    });
    face.addEventListener("touchstart", event => {
      touchStart = event.touches.length === 1 ? event.touches[0].clientY : undefined;
    }, { passive: true });
    face.addEventListener("touchend", event => {
      const end = event.changedTouches[0]?.clientY;
      const distance = touchStart - end;
      touchStart = undefined;
      if (Math.abs(distance) >= 34) select(index + Math.sign(distance));
    }, { passive: true });
    face.addEventListener("touchcancel", () => { touchStart = undefined; }, { passive: true });
    root.addEventListener("wheel", event => {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      if (!root.classList.contains("by-dial-open") && event.target === summary) {
        setExpanded(true);
      }
      event.preventDefault();
      event.stopPropagation();
      const now = performance.now();
      if (event.deltaMode === 0) {
        if (Math.sign(wheelDistance) !== Math.sign(event.deltaY)) wheelDistance = 0;
        wheelDistance += event.deltaY;
        if (Math.abs(wheelDistance) < 18 || now - lastWheel < 35) return;
      }
      lastWheel = now;
      wheelDistance = 0;
      select(index + Math.sign(event.deltaY));
    }, { passive: false });
    ticks.addEventListener("keydown", event => {
      const next = {
        ArrowUp: index - 1, ArrowLeft: index - 1, ArrowDown: index + 1,
        ArrowRight: index + 1, Home: 0, End: values.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      ticks.focus({ preventScroll: true });
      select(next);
    });

    return {
      root,
      update(selection, era) {
        settings = selection;
        root.dataset.byTheme = era.theme;
        heading.textContent = settings.year
          ? `${settings.year} 年${settings.month ? ` ${settings.month} 月` : " · 全年"}`
          : "现在";
        summary.textContent = settings.year ? heading.textContent : "现在 · 选年月";
        caption.textContent = settings.year ? `${era.label} · ${era.note}` : "正在浏览 B 站原生推荐。向下滚动轮盘回到过去。";
        draw();
      },
    };
  }

  globalThis.biliYearsDateDial = { create };
})();
