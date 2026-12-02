(() => {
  const key = "bili-years-playback";
  const validId = /^BV[\da-z]{10}$/i;
  let state;
  let controls;
  let renderedId;
  let renderedContainer;
  let moving = false;
  const attempted = new WeakSet();
  const watched = new WeakMap();
  let reportEngaged;

  function read() {
    try {
      const value = JSON.parse(sessionStorage.getItem(key));
      if (value?.expires > Date.now() && Array.isArray(value.ids)) return value;
    } catch {
      // Normal video links still work when session storage is unavailable.
    }
    return null;
  }

  function write(next) {
    state = next;
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
    } catch {
      // Keep the ordinary B 站 link usable.
    }
  }

  function currentId() {
    return /^\/video\/(BV[\da-z]{10})(?:\/|$)/i.exec(location.pathname)?.[1];
  }

  function context(period) {
    const id = currentId();
    const index = state && id && state.expires > Date.now() && period === state.year ? state.ids.indexOf(id) : -1;
    if (index < 0) return null;
    return { id, recent: state.ids.slice(Math.max(0, index - 2), index + 1), remaining: state.ids.length - index - 1 };
  }

  function remember(year, current, ordered) {
    const ids = [...new Set([current, ...ordered].filter(id => validId.test(id)))].slice(0, 120);
    write({ year, ids, expires: Date.now() + 2 * 60 * 60 * 1000 });
  }

  function go(offset) {
    if (moving || !state) return;
    const index = state.ids.indexOf(currentId());
    const target = index >= 0 ? state.ids[index + offset] : null;
    if (!target || !validId.test(target)) return;
    moving = true;
    write({ ...state, expires: Date.now() + 2 * 60 * 60 * 1000 });
    location.assign(`https://www.bilibili.com/video/${target}/?autoplay=1`);
  }

  function refreshOrder(year, rank) {
    const current = currentId();
    const index = state?.year === year && state.expires > Date.now() ? state.ids.indexOf(current) : -1;
    if (index < 0 || moving) return;
    const played = state.ids.slice(0, index + 1);
    const ids = [...new Set([...played, ...rank(played)])].slice(0, 120);
    write({ ...state, ids });
    renderedId = undefined;
    sync(year);
  }

  function autoStart(player) {
    if (!controls?.isConnected || !player?.closest?.("#bilibili-player, .bpx-player-container") ||
        !player.matches("video, bwp-video") || !player.paused || typeof player.play !== "function" ||
        attempted.has(player) || new URLSearchParams(location.search).get("autoplay") !== "1") return;
    attempted.add(player);
    Promise.resolve(player.play()).catch(error => {
      if (error.name === "NotAllowedError" && controls?.isConnected) {
        controls.firstElementChild.textContent += " · 点播放器开始";
      }
    });
  }

  function button(label, action, disabled = false) {
    const item = document.createElement("button");
    item.type = "button";
    item.textContent = label;
    item.disabled = disabled;
    item.addEventListener("click", action);
    return item;
  }

  function sync(year) {
    if (state === undefined) state = read();
    const id = currentId();
    const index = state && id && state.expires > Date.now() && year === state.year ? state.ids.indexOf(id) : -1;
    if (index < 0) {
      controls?.remove();
      controls = null;
      renderedId = undefined;
      return;
    }
    const container = document.querySelector(".video-info-container, #bilibili-player, .bpx-player-container");
    if (renderedId === id && controls?.isConnected) {
      if (container && container !== renderedContainer) {
        container.before(controls);
        renderedContainer = container;
      }
      return;
    }
    moving = false;
    controls?.remove();
    controls = document.createElement("nav");
    controls.className = "by-playback by-player-actions";
    controls.setAttribute("aria-label", "年份连播");
    const status = document.createElement("span");
    const [displayYear, displayMonth] = year.split("-");
    const period = displayMonth ? `${displayYear} 年 ${Number(displayMonth)} 月` : `${displayYear} 年`;
    status.textContent = `${period}连播 · ${index + 1} / ${state.ids.length}`;
    controls.append(status, button("上一条", () => go(-1), index === 0),
      button("下一条", () => go(1), index === state.ids.length - 1),
      button("结束连播", () => {
        write(null);
        sync(year);
      }));
    if (container) container.before(controls);
    else document.body.prepend(controls);
    renderedId = id;
    renderedContainer = container;
    const player = document.querySelector("#bilibili-player video, #bilibili-player bwp-video");
    if (player?.readyState >= 2) autoStart(player);
  }

  document.addEventListener("ended", event => {
    const player = event.target;
    if (!controls?.isConnected || !player.closest?.("#bilibili-player, .bpx-player-container") ||
        !player.matches("video, bwp-video")) return;
    go(1);
  }, true);
  document.addEventListener("canplay", event => autoStart(event.target), true);

  document.addEventListener("timeupdate", event => {
    const player = event.target;
    const id = currentId();
    if (!reportEngaged || !id || !controls?.isConnected || !player.closest?.("#bilibili-player, .bpx-player-container") ||
        !player.matches("video, bwp-video") || !Number.isFinite(player.currentTime) || !Number.isFinite(player.duration) ||
        player.duration <= 0) return;
    let session = watched.get(player);
    if (session?.id !== id) {
      session = { id, elapsed: 0, reported: false };
      watched.set(player, session);
    }
    const now = performance.now();
    const delta = player.currentTime - session.position;
    const interval = (now - session.at) / 1000;
    session.position = player.currentTime;
    session.at = now;
    if (session.reported || document.visibilityState === "hidden" || player.seeking || player.paused || player.readyState < 2 ||
        !Number.isFinite(interval) || interval <= 0 || interval > 3 || delta <= 0 ||
        delta > interval * (player.playbackRate || 1) + 0.5) return;
    session.elapsed += Math.min(delta, interval);
    const threshold = Math.min(20, Math.max(3, player.duration * 0.2), player.duration * 0.6);
    if (session.elapsed < threshold) return;
    session.reported = true;
    reportEngaged(id);
  }, true);

  globalThis.biliYearsPlayback = { remember, sync, refreshOrder, context, onEngaged: listener => { reportEngaged = listener; } };
})();
