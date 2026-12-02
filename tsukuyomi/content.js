(() => {
  const seeds = [...new Map([...globalThis.biliYearsCatalog, ...globalThis.biliYearsHistorySeed, ...globalThis.biliYearsLandmarks]
    .map(video => [video.id, video])).values()];
  const rank = globalThis.biliYearsRank;
  const {
    classify: classifyVideo, matchesEra, discoveryPlan, discoveryPrefix, discoveryFresh,
    availableYears, monthsFor, periodKey, periodLabel, coverage, sections, isWidelySeen
  } = globalThis.biliYearsTaxonomy;
  const { discoverySlot: chainSlot, match: matchChain } = globalThis.biliYearsChains;
  const historical = globalThis.biliYearsHistory;
  const media = globalThis.biliYearsMedia;
  const profiles = globalThis.biliYearsInterestProfile;
  const playback = globalThis.biliYearsPlayback;
  let catalog = seeds;
  let catalogById = new Map(seeds.map(video => [video.id, video]));
  const storage = chrome.storage.local;
  const key = "bili-years-settings";
  const statisticsKey = "bili-years-statistics-v1";
  const collectedPrefix = "bili-years-video:";
  const ratingPrefix = "bili-years-rating:";
  const discoveryCachePrefix = "bili-years-discovery-v2:";
  const musicPrefix = media.key("");
  const defaults = { year: "", month: 0, interests: [], follows: [], feedback: {} };
  const coverRequests = new Map();
  const coverQueue = [];
  const posterLookups = new Set();
  const warmedOrigins = new Set();
  let activeCoverLookups = 0;
  let posterWarmup;
  const discoveryAttempts = new Set();
  const discoveryBudgets = new Map();
  const trendProbeTimes = [];
  const historyBudgets = new Map();
  const discoveryOutcome = new Map();
  const discoveryRuns = new Set();
  let discoveryScheduled;
  let lastNativeDiscovery;
  let localItems = {};
  let hydrated = false;
  let account = { status: "unchecked" };
  let accountRequestStarted = -Infinity;
  let accountRequestPending = false;
  const accountVideos = new Map();
  const relatedNeighborhoods = new Map();
  const relatedAttempts = new Map();
  const recentRelatedRequests = [];
  const commentAttempts = new Map();
  let nextCommentCheck = 0;
  let nextDanmakuCheck = 0;
  const visibleDanmaku = new Set();
  let nativeHome = [];
  const nativeWatch = new WeakMap();
  const videoIdInPath = path => path.match(/^\/video\/(BV[\da-z]{10})(?:\/|$)/i)?.[1];
  const personalAttempts = new Set();
  let settings = defaults;
  let periodRevision = 0;
  const settingsWriter = crypto.randomUUID();
  let pendingPeriodRefresh;
  let route;
  let dateDial;
  let panel;
  let feed;
  let nativeVideos = new Set();
  let history = [];
  let queue = [];
  let position = -1;
  let current;
  let verticalReadyAt = 0;
  let swipeStart;

  const videoUrl = video => `https://www.bilibili.com/video/${video.id}/`;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, handler) {
    const control = element("button", text);
    control.type = "button";
    control.addEventListener("click", handler);
    return control;
  }

  function link(video, text) {
    const anchor = element("a", text);
    anchor.href = videoUrl(video);
    return anchor;
  }

  function classifyRoute() {
    const { pathname, search } = location;
    if (pathname === "/") return "home";
    const flags = new URLSearchParams(search);
    if (/^\/(story|shorts)(\/|$)/.test(pathname) ||
        (/^\/video\//.test(pathname) && ["is_story_h5", "story", "story_mode"].some(flag => flags.get(flag) === "1")) ||
        document.querySelector(".bili-story-player, .story-video-player")) return "vertical";
    return "";
  }

  function normalizeSettings(raw) {
    const result = { ...defaults, ...raw };
    if (!availableYears().includes(result.year)) result.year = "";
    if (!monthsFor(result.year).includes(result.month)) result.month = 0;
    return result;
  }

  function selectedPeriod() {
    return periodKey(settings.year, settings.month);
  }

  function scopeFor(vertical) {
    return `${selectedPeriod()}:${vertical ? "vertical" : "home"}`;
  }

  function emptyMessage(vertical) {
    const period = periodLabel(settings.year, settings.month);
    if (navigator.onLine === false) return "网络已断开，连接后会继续补片。";
    const outcome = discoveryOutcome.get(scopeFor(vertical));
    if (outcome === "error") return `暂时无法搜索 ${period} 的稿件，本地缓存也没有可用结果。`;
    if (outcome === "empty") return `这轮搜索没有找到 ${period} 可用的${vertical ? "竖屏" : ""}稿件。`;
    return `正在搜索 ${period} 的${vertical ? "竖屏" : ""}稿件…`;
  }

  function updateCatalog(items) {
    const entries = new Map(seeds.map(video => [video.id, video]));
    for (const [name, video] of Object.entries(items)) {
      if (!name.startsWith(collectedPrefix) || !video?.id || name !== collectedPrefix + video.id) continue;
      const seed = entries.get(video.id);
      entries.set(video.id, seed ? {
        ...video, ...seed, creator: seed.creator || video.creator, cover: video.cover || seed.cover,
        coverDate: video.cover ? video.date : seed.date
      } : video);
    }
    for (const [id, video] of accountVideos) {
      if (!entries.has(id)) entries.set(id, video);
    }
    for (const [id, video] of entries) {
      const tracks = items[media.key(id)];
      if (Array.isArray(tracks) && tracks.length) entries.set(id, { ...video, music: tracks });
    }
    catalogById = entries;
    catalog = [...entries.values()];
  }

  function save(patch) {
    settings = { ...settings, ...patch };
    const snapshot = { ...settings, writer: settingsWriter };
    Promise.resolve().then(() => storage.set({ [key]: snapshot })).catch(console.warn);
  }

  function ratingsFor(year) {
    const prefix = `${ratingPrefix}${year}:`;
    return Object.fromEntries(Object.entries(localItems)
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, rating]) => [name.slice(prefix.length), rating]));
  }

  function observationKey() {
    return `${profiles.observationPrefix}${account.identity || "local"}:`;
  }

  function currentProfile(vertical) {
    const individualRatings = {};
    const observations = (account.nativeObservations ?? []).filter(item => Date.now() - item.time < 6 * 60 * 60_000);
    const ownPrefix = observationKey();
    for (const [name, value] of Object.entries(localItems)) {
      if (name.startsWith(ratingPrefix) && value?.interest != null) {
        const [year, id] = name.slice(ratingPrefix.length).split(":");
        const previous = individualRatings[id];
        if (!previous || (value.time ?? 0) > (previous.time ?? 0) ||
            ((value.time ?? 0) === (previous.time ?? 0) && year === settings.year)) individualRatings[id] = value;
      }
      if (name.startsWith(ownPrefix) && Number.isFinite(value?.time)) {
        const [surface, id] = name.slice(ownPrefix.length).split(":");
        observations.push({ ...value, id, surface });
      }
    }
    observations.sort((left, right) => right.time - left.time);
    return profiles.build({ catalog, favorites: account.favorites, history: account.history, watchLater: account.watchLater,
      series: account.series, feedback: settings.feedback, ratings: individualRatings,
      observations: observations.slice(0, 120), nativeHome: vertical ? [] : nativeHome, vertical });
  }

  function recordInterest(id, surface, kind) {
    if (!id || !settings.year) return;
    const name = `${observationKey()}${surface}:${id}`;
    const previous = localItems[name];
    const time = Date.now();
    if ((kind === "skip" && previous && previous.kind !== "skip") ||
        (kind === "open" && previous?.kind === "engaged") ||
        (previous?.kind === kind && time - previous.time < 30_000)) return;
    const record = { kind, time, period: selectedPeriod() };
    localItems[name] = record;
    storage.set({ [name]: record }).catch(console.warn);
  }

  function order(vertical, shown = [], limit = Infinity, excluded = []) {
    const neighborhoods = relatedNeighborhoods.get(scopeFor(vertical));
    const watched = new Map();
    const surface = vertical ? "vertical" : "home";
    for (const seed of neighborhoods?.keys() ?? []) {
      const entry = localItems[`${observationKey()}${surface}:${seed}`];
      if (entry?.kind === "engaged" && entry.period === selectedPeriod()) watched.set(seed, entry.time);
    }
    const nativeHints = globalThis.biliYearsRelatedRecall(neighborhoods, watched);
    return rank(catalog, { ...settings, vertical, shown, limit, excluded, statistics: localItems[statisticsKey],
      ratings: ratingsFor(settings.year), account, nativeHome: vertical ? [] : nativeHome,
      nativeHints, userProfile: currentProfile(vertical) });
  }

  function snapshotNativeHome() {
    const cards = feed?.querySelectorAll(".bili-video-card, .bili-feed-card") ?? [];
    const titles = new Map();
    for (const card of cards) {
      const anchor = card.querySelector(".bili-video-card__info--tit a[href], a[href*='/video/BV'], a[href*='/bangumi/'], a[href*='/festival/'], a[href*='/blackboard/']");
      if (!anchor || !["www.bilibili.com", "live.bilibili.com"].includes(anchor.hostname)) continue;
      const path = anchor.pathname.replace(/^\/(?:zh-Hans|zh-Hant)\//, "/");
      const label = card.querySelector(".bili-video-card__info--tit")?.textContent?.trim();
      const title = anchor.getAttribute("title") || label || anchor.textContent?.trim();
      const id = videoIdInPath(path) || path;
      const kind = path.startsWith("/video/") ? "video" : path.startsWith("/bangumi/") ?
        (/电影/.test(card.textContent) ? "movie" : /番剧|追番|国创/.test(card.textContent) ? "bangumi" : "series") :
        /^\/(festival|blackboard)\//.test(path) ? "event" : "";
      if (kind && title && !titles.has(id)) titles.set(id, { id, title, kind });
      if (titles.size >= 18) break;
    }
    if (titles.size) nativeHome = [...titles.values()];
  }

  function playbackRecommendations(seed) {
    if (videoIdInPath(location.pathname) !== seed) return [];
    const containers = document.querySelectorAll("#reco_list, .recommend-list-v1, .recommend-list-container, .video-page-recommend");
    const ids = new Set();
    for (const region of containers) {
      if (region.closest("[hidden], [aria-hidden='true']") || !region.getClientRects().length) continue;
      for (const link of region.querySelectorAll("a[href*='/video/BV']")) {
        if (link.hostname !== location.hostname) continue;
        const id = videoIdInPath(link.pathname);
        if (id && id !== seed) ids.add(id);
        if (ids.size === 28) return [...ids];
      }
    }
    return [...ids];
  }

  function playbackCommentClues(seed) {
    if (videoIdInPath(location.pathname) !== seed) return undefined;
    const region = document.querySelector("bili-comments, #comment, .comment-container");
    if (!region) return undefined;
    const roots = [region];
    let sortedByHeat = false;
    const messages = [];
    for (let index = 0; index < roots.length && index < 36; index++) {
      const root = roots[index];
      if (root.shadowRoot) roots.push(root.shadowRoot);
      for (const host of root.querySelectorAll("bili-comments, bili-comment-thread-renderer, bili-comment-renderer, bili-comment-rich-text, bili-comment-header-renderer")) {
        if (host.shadowRoot && !roots.includes(host.shadowRoot)) roots.push(host.shadowRoot);
        if (roots.length >= 36) break;
      }
      const selected = root.querySelectorAll("[aria-selected='true'], [aria-pressed='true'], [active], .active, .on");
      sortedByHeat ||= [...selected].some(node => /^(?:按)?(?:热度|最热|热门|热评)(?:排序)?$/.test(node.textContent.trim()));
      for (const node of root.querySelectorAll("bili-comment-rich-text, .reply-content, .reply-content-container .content")) {
        const text = node.shadowRoot?.textContent || node.textContent;
        if (messages.length >= 24) break;
        const owner = node.closest("[data-mid], [data-user-id]") ?? root.host?.closest("[data-mid], [data-user-id]");
        const links = [];
        for (const part of [node, node.shadowRoot].filter(Boolean)) {
          for (const anchor of part.querySelectorAll("a[href]")) {
            if (anchor.hostname === location.hostname && /^\/video\/(?:BV[\da-z]{10}|av\d+)(?:\/|$)/i.test(anchor.pathname)) {
              links.push(anchor.pathname);
            }
            if (links.length >= 4) break;
          }
        }
        if (text?.trim() || links.length) messages.push({ text, links, author: owner?.dataset.mid || owner?.dataset.userId });
      }
    }
    if (!sortedByHeat) return undefined;
    const hints = globalThis.biliYearsKeywords.commentClues(messages);
    return hints.ids.length || hints.aids.length || hints.terms.length ? hints : undefined;
  }

  function playbackDanmakuClues(seed) {
    if (videoIdInPath(location.pathname) !== seed || document.hidden) return undefined;
    const player = document.querySelector("#bilibili-player, .bpx-player-container");
    const video = player?.querySelector("video");
    const overlay = player?.querySelector(".bpx-player-dm-wrap, .bilibili-player-video-danmaku");
    if (!video || video.paused || video.seeking || !overlay?.getClientRects().length) return undefined;
    const bounds = overlay.getBoundingClientRect();
    let scanned = 0;
    for (const item of overlay.querySelectorAll(".b-danmaku, .bpx-player-dm-item, .bilibili-player-video-danmaku-item")) {
      if (++scanned > 40) break;
      const box = item.getBoundingClientRect();
      if (!box.width || !box.height || box.right <= bounds.left || box.left >= bounds.right ||
          box.bottom <= bounds.top || box.top >= bounds.bottom || getComputedStyle(item).visibility === "hidden") continue;
      const text = item.textContent?.trim().slice(0, 180);
      if (!text || visibleDanmaku.has(text)) continue;
      visibleDanmaku.add(text);
      if (visibleDanmaku.size > 24) visibleDanmaku.delete(visibleDanmaku.values().next().value);
    }
    const hints = globalThis.biliYearsKeywords.commentClues([...visibleDanmaku], "danmaku");
    return hints.ids.length || hints.aids.length || hints.terms.length ? hints : undefined;
  }

  function observeNative(id, title, surface, kind, progress) {
    const identity = account.identity;
    if (!identity || !id || !title) return;
    chrome.runtime.sendMessage({ type: "observe-native-interest", identity, id, title, surface, kind, progress })
      .then(entries => {
        if (!entries?.length || account.identity !== identity) return;
        account = { ...account, nativeObservations: entries };
        if (settings.year) {
          rerank();
          scheduleDiscovery();
        }
      }).catch(() => {});
  }

  document.addEventListener("click", event => {
    if (!event.isTrusted || settings.year || route !== "home") return;
    const anchor = event.target.closest?.(".bili-video-card a[href]");
    if (!anchor || !feed?.contains(anchor) || anchor.hostname !== location.hostname) return;
    const titleNode = anchor.closest(".bili-video-card")?.querySelector(".bili-video-card__info--tit");
    observeNative(videoIdInPath(anchor.pathname), titleNode?.textContent.trim(), "home", "native-open");
  }, true);

  document.addEventListener("timeupdate", event => {
    const player = event.target;
    const id = videoIdInPath(location.pathname);
    if (!event.isTrusted || !account.identity || !id || !(player instanceof HTMLVideoElement) ||
        !player.closest("#bilibili-player, .bpx-player-container, .bili-story-player, .story-video-player")) return;
    if (settings.year && (route || playback.context(selectedPeriod())?.id !== id)) return;
    const previous = nativeWatch.get(player);
    const position = player.currentTime;
    const now = performance.now();
    const sameVideo = previous?.id === id;
    const progress = sameVideo ? position - previous.position : 0;
    const elapsed = sameVideo ? (now - previous.time) / 1000 : 0;
    const visible = !document.hidden && !player.seeking && !player.paused;
    const advancing = visible && previous?.visible && progress > 0 && elapsed > 0 &&
      elapsed <= 2 && progress <= elapsed * player.playbackRate + 0.35;
    const watched = (sameVideo ? previous.watched : 0) + (advancing ? Math.min(elapsed, progress / player.playbackRate) : 0);
    const reported = sameVideo ? previous.reported : 0;
    const title = document.querySelector("h1.video-title, .video-info-container h1")?.textContent.trim();
    const duration = Number.isFinite(player.duration) ? player.duration : Infinity;
    const minimum = Math.max(3, Math.min(12, duration * 0.45));
    const sustained = Math.max(6, Math.min(30, duration * 0.75));
    const reached = title && visible ? (watched >= sustained ? 2 : watched >= minimum ? 1 : 0) : 0;
    nativeWatch.set(player, { id, position, time: now, watched, visible, reported: Math.max(reported, reached) });
    if (reached > reported) {
      observeNative(id, title, route === "vertical" ? "vertical" : "home",
        reached === 2 ? "native-sustained" : "native-engaged", {
          seconds: Math.round(watched), duration: Number.isFinite(duration) ? Math.round(duration) : undefined
        });
    }
  }, true);

  function queueNativeRelated(id, vertical, commentHints) {
    const { year, month } = settings;
    if (!id || !year) return;
    const now = Date.now();
    for (const [key, time] of relatedAttempts) if (now - time >= 30 * 60_000) relatedAttempts.delete(key);
    const scope = scopeFor(vertical);
    const seedKey = `${scope}:${id}`;
    const hintKey = commentHints?.origin === "danmaku" ? `${seedKey}:danmaku` : seedKey;
    const signature = globalThis.biliYearsKeywords.commentSignature(commentHints);
    const tried = commentAttempts.get(hintKey);
    const passLimit = commentHints?.origin === "danmaku" ? 1 : 2;
    if (signature && (tried?.has(signature) || (tried?.size ?? 0) >= passLimit)) return;
    const key = signature ? `${seedKey}:comments:${signature}` : seedKey;
    if (relatedAttempts.has(key)) return;
    relatedAttempts.set(key, now);
    const stillPlaying = () => scope === scopeFor(vertical) &&
      (vertical ? current?.id === id : playback.context(selectedPeriod())?.id === id);
    const invoke = async () => {
      if (!optionalNetworkAllowed()) {
        relatedAttempts.delete(key);
        return;
      }
      const time = Date.now();
      while (recentRelatedRequests.length && time - recentRelatedRequests[0] >= 90_000) recentRelatedRequests.shift();
      if (!stillPlaying() || recentRelatedRequests.length >= 4) {
        relatedAttempts.delete(key);
        return;
      }
      recentRelatedRequests.push(time);
      const pageRelated = vertical ? [] : playbackRecommendations(id);
      const comments = commentHints ?? (!vertical ? playbackCommentClues(id) : undefined);
      if (comments) {
        const seen = commentAttempts.get(hintKey) ?? new Set();
        seen.add(globalThis.biliYearsKeywords.commentSignature(comments));
        commentAttempts.delete(hintKey);
        commentAttempts.set(hintKey, seen);
        if (commentAttempts.size > 40) commentAttempts.delete(commentAttempts.keys().next().value);
      }
      const result = await chrome.runtime.sendMessage({
        type: "discover-native-related", year, month, vertical, seed: id, pageRelated, comments
      })
        .catch(() => null);
      if (!result?.ok || !stillPlaying() || !result.links?.length) return;
      const neighborhoods = relatedNeighborhoods.get(scope) ?? new Map();
      const merged = new Map((neighborhoods.get(id)?.links ?? []).map(link => [link.id, link]));
      for (const link of result.links) {
        if (link.weight > (merged.get(link.id)?.weight ?? 0)) merged.set(link.id, link);
      }
      neighborhoods.delete(id);
      const seedVideo = catalog.find(video => video.id === id);
      neighborhoods.set(id, {
        time: Date.now(), links: [...merged.values()].sort((left, right) => right.weight - left.weight).slice(0, 20),
        author: seedVideo?.creatorId || seedVideo?.creator,
        works: seedVideo ? globalThis.biliYearsKeywords.workNames(seedVideo) : []
      });
      if (neighborhoods.size > 6) neighborhoods.delete(neighborhoods.keys().next().value);
      relatedNeighborhoods.delete(scope);
      relatedNeighborhoods.set(scope, neighborhoods);
      if (relatedNeighborhoods.size > 8) relatedNeighborhoods.delete(relatedNeighborhoods.keys().next().value);
      rerank();
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(invoke, { timeout: 2500 });
    else setTimeout(invoke, 500);
  }

  function rerank() {
    if (!settings.year) return;
    if (route === "home" && panel) requestHomeRender();
    if (route === "vertical" && panel) {
      refill(false);
      if (!current && queue.length) move(1);
      else prepareNextPoster();
    }
    if (!route) playback.refreshOrder(selectedPeriod(), shown => order(false, shown).map(video => video.id));
  }

  async function accountDiscovery() {
    if (!optionalNetworkAllowed() || !account.identity ||
        !(account.follows.length || account.favorites.length || account.watchLater?.length) ||
        !["home", "vertical"].includes(route) || (route === "home" && !panel?.homeLimit)) return;
    const { year, month } = settings;
    const vertical = route === "vertical";
    if (!year) return;
    const key = `${account.identity}:${scopeFor(vertical)}`;
    if (personalAttempts.has(key)) return;
    const focusMonth = month || discoveryPlan(catalog, { year, vertical, ratings: ratingsFor(year),
      feedback: settings.feedback, attempted: new Set(), profile: currentProfile(vertical) })[0]?.month || monthsFor(year)[0];
    const identity = account.identity;
    personalAttempts.add(key);
    try {
      const result = await chrome.runtime.sendMessage({
        type: "discover-personal", year, month, focusMonth, vertical, known: catalog.slice(-500).map(video => video.id)
      });
      if (identity !== account.identity || !result?.ok || !result.videos?.length) return;
      for (const video of result.videos) accountVideos.set(video.id, video);
      updateCatalog(localItems);
      rerank();
    } catch {
      // General era discovery remains available.
    }
  }

  async function checkAccount() {
    if (accountRequestPending || Date.now() - accountRequestStarted < 60_000) return;
    accountRequestStarted = Date.now();
    accountRequestPending = true;
    const revision = periodRevision;
    const result = await chrome.runtime.sendMessage({ type: "account-signals" })
      .catch(() => ({ status: "unavailable" }));
    accountRequestPending = false;
    if (!result) return;
    const { defaultToPresent, ...updated } = result;
    if (account.identity !== updated.identity) {
      accountVideos.clear();
      personalAttempts.clear();
    }
    if (JSON.stringify(account) !== JSON.stringify(updated)) {
      account = updated;
      updateCatalog(localItems);
      if (!defaultToPresent || revision !== periodRevision || !settings.year) rerank();
    }
    if (defaultToPresent && revision === periodRevision && settings.year) {
      save({ year: "", month: 0 });
      refresh();
    }
    accountDiscovery();
  }

  function remaining(vertical, native) {
    if (native) return playback.context(selectedPeriod())?.remaining ?? 0;
    return vertical ? queue.length : catalog.filter(video =>
      matchesEra(video, settings.year, settings.month) && settings.feedback[video.id] !== -2
    ).length;
  }

  function canStartDiscovery(scope) {
    return !discoveryRuns.has(scope) && (!discoveryRuns.size ||
      (route === "home" && discoveryRuns.size === 1 && panel?.homeLimit && panel.homeView.cardCount < panel.homeLimit));
  }

  function scheduleDiscovery() {
    if (!hydrated || pendingPeriodRefresh || (route === "home" && !panel?.homeLimit) ||
        !settings.year || document.hidden || navigator.onLine === false) return;
    const scope = scopeFor(route === "vertical");
    if (!canStartDiscovery(scope) || discoveryScheduled?.scope === scope) return;
    const scheduled = { scope };
    discoveryScheduled = scheduled;
    const run = () => {
      if (discoveryScheduled !== scheduled) return;
      discoveryScheduled = undefined;
      if (!pendingPeriodRefresh && !document.hidden && navigator.onLine !== false &&
          scheduled.scope === scopeFor(route === "vertical")) replenish();
    };
    const urgent = (route === "home" && remaining(false) < (panel?.homeLimit ?? 12)) ||
      (route === "vertical" && !current);
    if (urgent) setTimeout(run, 0);
    else if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 600 });
    else setTimeout(run, 100);
  }

  function attemptedDiscovery(prefix) {
    const keys = new Set();
    for (const name of discoveryAttempts) {
      if (name.startsWith(prefix)) keys.add(name.slice(prefix.length));
    }
    for (const [name, entry] of Object.entries(localItems)) {
      if (name.startsWith(prefix) && discoveryFresh(entry)) keys.add(name.slice(prefix.length));
    }
    return keys;
  }

  function requestHistoricalSlot(year, slot, vertical, usedAnchors, backfill = false, opening = false) {
    const datePrefix = periodKey(year, slot.month) + "-";
    const known = catalog.filter(video => video.date.startsWith(datePrefix)).slice(-500).map(video => video.id);
    return chrome.runtime.sendMessage({
      type: "discover-history", year, month: slot.month, topic: slot.topic, vertical, backfill, opening, known,
      anchor: discoveryAnchor(year, slot, vertical, usedAnchors)
    });
  }

  function discoveryAnchor(year, slot, vertical, used) {
    const target = periodKey(year, slot.month);
    const taxonomy = globalThis.biliYearsTaxonomy;
    const recipe = slot.topic ? historical.recipe(year, slot.month, slot.topic, vertical) : null;
    const style = slot.style ?? taxonomy.searchFormat(slot.query)?.style;
    const interest = slot.term ? globalThis.biliYearsKeywords.compiledInterest(slot.term, "", slot.kind) : null;
    let best;
    let strength = 0;
    for (const video of catalog) {
      if (used.has(video.id) || !video.date.startsWith(`${year}-`) || video.date.slice(0, 7) > target) continue;
      const classified = classifyVideo(video);
      const sameSection = slot.section && classified.section === slot.section;
      const sameStyle = style && classified.styles.includes(style);
      const match = interest?.relevance(video) ?? 0;
      const datedMatch = recipe?.matches(video);
      if (!datedMatch && !(sameSection && (match || sameStyle))) continue;
      const score = (datedMatch ? 2 : 0) + match + (sameStyle ? 0.5 : 0) +
        (video.date.startsWith(target) ? 0.25 : 0);
      if (score > strength) {
        strength = score;
        best = video.id;
      }
    }
    if (best) used.add(best);
    return best;
  }

  function optionalNetworkAllowed() {
    const connection = navigator.connection;
    return !document.hidden && navigator.onLine !== false && !connection?.saveData &&
      !["slow-2g", "2g", "3g"].includes(connection?.effectiveType);
  }

  let archiveTimer;
  let archiveRunning = false;
  function scheduleArchive(delay = 8_000) {
    clearTimeout(archiveTimer);
    if (!settings.year || route !== "home" || !optionalNetworkAllowed()) return;
    archiveTimer = setTimeout(() => {
      const run = () => backfillArchive().catch(() => {});
      if (typeof requestIdleCallback === "function") requestIdleCallback(run);
      else run();
    }, delay);
  }

  async function backfillArchive() {
    if (!settings.year || route !== "home" || !optionalNetworkAllowed() || discoveryRuns.size || discoveryScheduled ||
        archiveRunning || remaining(false) < (panel?.homeLimit ?? 12)) return;
    archiveRunning = true;
    try {
      await runArchive();
    } finally {
      archiveRunning = false;
    }
  }

  async function runArchive() {
    const vertical = false;
    const archiveTurn = Math.floor(Date.now() / 60_000) % 2 === 0;
    if (!archiveTurn && await prefetchNearbyPeriod()) return;
    if (!vertical && (settings.year === "2009" || archiveTurn)) {
      const result = await chrome.runtime.sendMessage({ type: "discover-early-archive" });
      if (result?.scanned || route !== "home" || !settings.year || !optionalNetworkAllowed() ||
          discoveryRuns.size || discoveryScheduled) return;
    }
    const target = vertical ? 32 : 48;
    const sparseYears = coverage(catalog, vertical)
      .filter(entry => entry.videos < target || entry.months < entry.eligibleMonths)
      .sort((left, right) => left.months / left.eligibleMonths - right.months / right.eligibleMonths ||
        left.videos - right.videos);
    for (const { year } of sparseYears) {
      const prefix = discoveryPrefix(year, vertical);
      const attempted = attemptedDiscovery(prefix);
      const occupied = new Set(catalog.filter(video => video.date.startsWith(`${year}-`) &&
        (!vertical || video.vertical)).map(video => Number(video.date.slice(5, 7))));
      const [slot] = historical.historicalSlots(catalog, { year, vertical, attempted, occupied });
      if (!slot) continue;
      const result = await requestHistoricalSlot(year, slot, vertical, new Set(), true);
      if (result?.ok && !result.skipped) discoveryAttempts.add(prefix + slot.key);
      return;
    }
  }

  async function prefetchNearbyPeriod() {
    const year = Number(settings.year);
    const month = settings.month;
    const years = new Set(availableYears());
    const neighbors = [-1, 1].map(offset => {
      if (!month) return { year: String(year + offset), month: 0 };
      const date = new Date(Date.UTC(year, month - 1 + offset, 1));
      return { year: String(date.getUTCFullYear()), month: date.getUTCMonth() + 1 };
    }).filter(period => years.has(period.year) && (!period.month || monthsFor(period.year).includes(period.month)))
      .map(period => {
        const datePrefix = periodKey(period.year, period.month) + "-";
        return { ...period, count: catalog.filter(video => video.date.startsWith(datePrefix)).length };
      }).sort((left, right) => left.count - right.count);
    for (const period of neighbors) {
      if (period.count >= (period.month ? 6 : 18)) continue;
      const prefix = discoveryPrefix(period.year, false);
      const attempted = attemptedDiscovery(prefix);
      const [slot] = historical.historicalSlots(catalog, { ...period, vertical: false, attempted });
      if (!slot) continue;
      const result = await requestHistoricalSlot(period.year, slot, false, new Set(), true);
      if (result?.ok && !result.skipped) discoveryAttempts.add(prefix + slot.key);
      return true;
    }
    return false;
  }

  async function replenish() {
    const native = !route && playback.context(selectedPeriod());
    if (!settings.year || (!native && !["home", "vertical"].includes(route))) return;
    const year = settings.year;
    const month = settings.month;
    const vertical = route === "vertical";
    const surface = route;
    const sameScope = () => !document.hidden && navigator.onLine !== false &&
      settings.year === year && settings.month === month && route === surface &&
      (!native || playback.context(selectedPeriod())?.id === native.id);
    const scope = scopeFor(vertical);
    if (!canStartDiscovery(scope)) return;
    const opening = () => surface === "home" && (panel?.homeView?.cardCount ?? 0) < 3;
    const threshold = vertical ? 3 : native ? 4 : (panel?.homeLimit ?? 12) + (panel?.homeColumns ?? 3);
    const prefix = discoveryPrefix(year, vertical);
    const attempted = attemptedDiscovery(prefix);
    const hasOpeningSupply = () => {
      const authors = new Set();
      const coveredMonths = new Set();
      let count = 0;
      const baseline = month ? (vertical ? 8 : 12) : (vertical ? 32 : 48);
      const minimumVideos = Math.max(baseline, !vertical && !native ? threshold : 0);
      const minimumAuthors = month ? 3 : (vertical ? 6 : 8);
      const minimumMonths = month ? 1 : Math.min(8, monthsFor(year).length);
      const datePrefix = month ? `${year}-${String(month).padStart(2, "0")}-` : `${year}-`;
      for (const video of catalog) {
        const inPeriod = video.date.startsWith(datePrefix);
        if ((!vertical || video.vertical) && inPeriod && settings.feedback[video.id] !== -2) {
          const author = video.creatorId || video.creator;
          if (author) authors.add(author);
          count++;
          coveredMonths.add(video.date.slice(0, 7));
          if (count >= minimumVideos && authors.size >= minimumAuthors && coveredMonths.size >= minimumMonths) return true;
        }
      }
      return false;
    };
    const needsOpeningSupply = !hasOpeningSupply();
    const feedProbeLimit = !vertical && !native ? Math.ceil(threshold / 3) : 0;
    const historyLimit = needsOpeningSupply ? Math.max(month ? 12 : 30, feedProbeLimit) : 2;
    const historyCap = Math.min(optionalNetworkAllowed() ? 3 : 1,
      Math.max(0, historyLimit - (historyBudgets.get(scope) ?? 0)));
    const userProfile = currentProfile(vertical);
    const historySlots = historyCap
      ? historical.historicalSlots(catalog, { year, month, vertical, attempted, userProfile }).slice(0, historyCap) : [];
    const nextLane = value => [0, 1].find(lane => !attempted.has(`sample:${value}:${lane}`));
    const sampleMonth = month || historySlots.find(slot => nextLane(slot.month) !== undefined)?.month ||
      monthsFor(year).find(value => nextLane(value) !== undefined);
    const lane = nextLane(sampleMonth);
    const sampleKey = `sample:${sampleMonth}:${lane}`;
    let monthSample;
    if (surface === "home" && sampleMonth && lane !== undefined && optionalNetworkAllowed()) {
      const period = periodKey(year, sampleMonth) + "-";
      const dated = catalog.filter(video => (video.coverDate ?? video.date).startsWith(period));
      const ordinary = dated.filter(video => Number.isFinite(video.engagement?.views) &&
        video.engagement.views <= 120_000 && !isWidelySeen(video));
      if (ordinary.length < 4) {
        const pool = (ordinary.length ? ordinary : dated).filter(video => /^BV[\da-z]{10}$/i.test(video.id));
        const anchor = pool[lane % Math.max(1, pool.length)] ??
          globalThis.biliYearsArchiveCovers?.get(periodKey(year, sampleMonth));
        const types = Object.keys(sections);
        const preferred = historySlots.find(slot => slot.month === sampleMonth && Object.hasOwn(sections, slot.section))?.section;
        const sectionIndex = preferred ? types.indexOf(preferred) : Number(year) + sampleMonth;
        const section = types[(sectionIndex + lane) % types.length];
        monthSample = {
          type: "discover-month-sample", year, month: sampleMonth, section, lane, seed: anchor?.id,
          known: dated.slice(-500).map(video => video.id).filter(id => /^BV[\da-z]{10}$/i.test(id))
        };
      }
    }
    let coverageProbe = false;
    if (!native && !month && !vertical && remaining(vertical) > threshold) {
      const yearCoverage = coverage(catalog, false).find(entry => entry.year === year);
      coverageProbe = yearCoverage.months < yearCoverage.eligibleMonths || yearCoverage.authors < 8;
    }
    if (month && !native && remaining(vertical) > threshold) {
      const eligible = catalog.filter(video => (!vertical || video.vertical) && matchesEra(video, year, month));
      const sections = new Set(eligible.map(video => classifyVideo(video).section));
      sections.delete("其他");
      const creators = new Set(eligible.map(video => video.creatorId || video.creator).filter(Boolean));
      coverageProbe = sections.size < (vertical ? 2 : 3) || creators.size < (vertical ? 3 : 5);
    }
    const ratings = ratingsFor(year);
    const triedInterest = [...attempted].some(key => key.startsWith("interest:") && (!month || key.endsWith(`:${month}`)));
    let interestSlot = !native && !triedInterest && Object.keys(userProfile.searchTerms).length
      ? discoveryPlan(catalog, { year, month, vertical, ratings, feedback: settings.feedback, attempted, profile: userProfile })
        .find(slot => slot.term)
      : undefined;
    const now = Date.now();
    while (trendProbeTimes.length && now - trendProbeTimes[0] >= 60 * 60_000) trendProbeTimes.shift();
    const canProbeTrend = trendProbeTimes.length < 6 && now - (trendProbeTimes.at(-1) ?? 0) >= 30_000;
    const [trendSlot] = canProbeTrend
      ? globalThis.biliYearsTrendSearch(catalog, { year, month, attempted, profile: userProfile }) : [];
    if (!native && !monthSample && !interestSlot && !trendSlot && !coverageProbe && !historySlots.length && remaining(vertical) > threshold) return;
    const recent = vertical ? history.slice(Math.max(0, position - 2), position + 1) :
      (native ? native.recent.map(id => catalog.find(video => video.id === id)).filter(Boolean) : []);
    if (native && !trendSlot && !historySlots.length && remaining(false, native) > threshold && !recent.some(matchChain)) return;
    discoveryRuns.add(scope);
    let failed = false;
    let chainProbes = 0;
    let pendingTrend = trendSlot;
    let retryOpening = false;
    const usedAnchors = new Set();
    let sampleResult;
    try {
      if (monthSample) {
        discoveryAttempts.add(prefix + sampleKey);
        sampleResult = chrome.runtime.sendMessage(monthSample).catch(() => null);
      }
      for (const slot of historySlots) {
        if (!sameScope() || (needsOpeningSupply && hasOpeningSupply() && (historyBudgets.get(scope) ?? 0) >= 2)) break;
        attempted.add(slot.key);
        discoveryAttempts.add(prefix + slot.key);
        historyBudgets.set(scope, (historyBudgets.get(scope) ?? 0) + 1);
        const result = await requestHistoricalSlot(year, slot, vertical, usedAnchors, false, opening());
        if (!result?.ok) {
          failed = true;
          break;
        }
      }
      while (pendingTrend || (discoveryBudgets.get(scope) ?? 0) < 4) {
        if (failed || !sameScope()) break;
        const input = { year, month, vertical, ratings, feedback: settings.feedback, attempted, recent, profile: userProfile };
        const chainCandidate = chainProbes < 2 && chainSlot(catalog, input);
        const ready = remaining(vertical, native) > threshold;
        const regularSlot = (discoveryBudgets.get(scope) ?? 0) < 4 &&
          (interestSlot || (chainCandidate && (!ready || chainCandidate.priority >= 2) && chainCandidate) ||
            ((!ready || coverageProbe) && discoveryPlan(catalog, input).find(candidate => !candidate.term)));
        const slot = regularSlot || pendingTrend;
        if (!slot) break;
        if (slot === interestSlot) interestSlot = undefined;
        if (slot === pendingTrend) pendingTrend = undefined;
        attempted.add(slot.key);
        if (slot.trend) trendProbeTimes.push(Date.now());
        else {
          discoveryAttempts.add(prefix + slot.key);
          if (slot.chain) chainProbes++;
          else coverageProbe = false;
          discoveryBudgets.set(scope, (discoveryBudgets.get(scope) ?? 0) + 1);
        }
        const result = await chrome.runtime.sendMessage({
          type: "discover-year", year, month: slot.month, section: slot.section, query: slot.query, opening: opening(),
          anchor: slot.musicId ? undefined : discoveryAnchor(year, slot, vertical, usedAnchors),
          chain: slot.chain, step: slot.step, trend: slot.trend, style: slot.style, term: slot.term, kind: slot.kind, musicId: slot.musicId,
          vertical, known: catalog.slice(-500).map(video => video.id)
        });
        if (!result?.ok) {
          failed = true;
          break;
        }
        if (slot.trend && result.count > 0 && !result.cached) {
          setTimeout(() => {
            if (sameScope() && !document.hidden) scheduleDiscovery();
          }, 31_000);
        }
      }
      retryOpening = !failed && needsOpeningSupply && !hasOpeningSupply() &&
        historySlots.length > 0 && (historyBudgets.get(scope) ?? 0) < historyLimit;
    } catch {
      failed = true;
    } finally {
      if (sampleResult) await sampleResult;
      discoveryRuns.delete(scope);
      if (retryOpening) setTimeout(() => {
        if (sameScope() && !document.hidden) scheduleDiscovery();
      }, 2500);
      if (!sameScope()) scheduleDiscovery();
      else if (!native && panel && !vertical) {
        if (retryOpening) discoveryOutcome.delete(scope);
        else discoveryOutcome.set(scope, failed ? "error" : remaining(false) ? "settled" : "empty");
        requestHomeRender();
      } else if (!native && vertical && current && !queue.length && !retryOpening &&
          panel?.querySelector(".by-vertical-status")?.textContent) {
        setVerticalStatus(failed ? "暂时无法加载下一条。" : "所选时段暂无更多竖屏稿件。");
      } else if (!native && panel && vertical && !current) {
        discoveryOutcome.set(scope, failed ? "error" : "empty");
        showVideo();
      }
    }
  }

  function coverUrl(raw, folder = "archive") {
    if (typeof raw !== "string" || !raw) return "";
    try {
      const url = new URL(raw, location.origin);
      if (!url.hostname.endsWith(".hdslb.com") || !["http:", "https:"].includes(url.protocol)) return "";
      const activityHeader = folder === "activity-header";
      if (activityHeader && url.hostname !== "activity.hdslb.com") return "";
      const videoPreview = folder === "video-preview";
      if (videoPreview && url.hostname !== "bimp.hdslb.com") return "";
      const prefix = activityHeader ? "/blackboard/static/" : videoPreview ? "/videoshotpvhdboss/" : `/bfs/${folder}/`;
      if (!url.pathname.startsWith(prefix) ||
          !/\.(?:jpe?g|png|webp|gif|avif)(?:@[^/]*)?$/i.test(url.pathname)) return "";
      url.protocol = "https:";
      return url.href;
    } catch {
      return "";
    }
  }

  function knownCover(video) {
    if (video.href) {
      const folder = video.kind === "event" ? "common_activity" : "bangumi";
      return coverUrl(video.cover, folder) || coverUrl(video.cover);
    }
    const cached = localItems[`cover:${video.id}`];
    return coverUrl(video.cover) || (cached && Date.now() - cached.time < 7 * 86400000 ? coverUrl(cached.url) : "");
  }

  let coverRetryAt = 0;
  async function getCover(video) {
    if (Date.now() < coverRetryAt) return "";
    try {
      const response = await fetch(videoUrl(video), {
        credentials: "omit", priority: "low", signal: AbortSignal.timeout(4500)
      });
      if (response.status === 412 || response.status === 429) coverRetryAt = Date.now() + 60_000;
      if (!response.ok) return "";
      const landing = new URL(response.url);
      if (landing.origin !== "https://www.bilibili.com" || videoIdInPath(landing.pathname) !== video.id) return "";
      const html = await response.text();
      const meta = html.match(/<meta\b[^>]*\bproperty=["']og:image["'][^>]*>/i)?.[0];
      const raw = meta?.match(/\bcontent=["']([^"']+)["']/i)?.[1];
      const url = coverUrl(raw);
      if (!url) return "";
      const cacheKey = `cover:${video.id}`;
      localItems[cacheKey] = { url, time: Date.now() };
      storage.set({ [cacheKey]: localItems[cacheKey] }).catch(console.warn);
      return url;
    } catch {
      return "";
    }
  }

  const archiveArtworkBudgetMs = 800;

  function loadCoverImage(image, url, deadline, onLoad, onFailure) {
    let timer;
    const finish = loaded => {
      clearTimeout(timer);
      image.removeEventListener("load", handleLoad);
      image.removeEventListener("error", handleFailure);
      if (loaded && performance.now() < deadline) {
        onLoad();
      } else {
        image.removeAttribute("src");
        image.remove();
        onFailure();
      }
    };
    const handleLoad = () => finish(true);
    const handleFailure = () => finish(false);
    const remaining = deadline - performance.now();
    if (remaining <= 0) return handleFailure();
    image.addEventListener("load", handleLoad);
    image.addEventListener("error", handleFailure);
    if (Number.isFinite(remaining)) timer = setTimeout(handleFailure, remaining);
    image.src = url;
  }

  function prepareCover(video, card, deadline = Infinity) {
    const article = card.closest(".by-card");
    const revealDetails = () => article?.classList.remove("by-cover-first");
    const detailTimer = setTimeout(revealDetails, 220);
    const finish = () => {
      clearTimeout(detailTimer);
      revealDetails();
    };
    const show = url => {
      if (!url || !card.isConnected) return finish();
      const image = element("img");
      image.alt = "";
      image.decoding = "async";
      const bounds = card.getBoundingClientRect();
      const inView = bounds.bottom > 0 && bounds.top < window.innerHeight;
      image.fetchPriority = inView ? (card.dataset.coverPriority ?? "auto") : "low";
      card.prepend(image);
      loadCoverImage(image, url, deadline, () => {
        card.dataset.loaded = "true";
        finish();
      }, finish);
    };
    const known = knownCover(video);
    if (known) return show(known);
    if (video.href || !optionalNetworkAllowed()) return finish();
    let job = coverRequests.get(video.id);
    if (!job) {
      job = { video, targets: [] };
      coverRequests.set(video.id, job);
      coverQueue.push(job);
    }
    job.targets.push({ card, show });
    drainCoverQueue();
  }

  function drainCoverQueue() {
    while (optionalNetworkAllowed() && activeCoverLookups < 2 && coverQueue.length) {
      const job = coverQueue.shift();
      if (!job.targets.some(({ card }) => card.isConnected)) {
        coverRequests.delete(job.video.id);
        continue;
      }
      activeCoverLookups++;
      getCover(job.video).then(url => {
        for (const { show } of job.targets) show(url);
      }).finally(() => {
        activeCoverLookups--;
        coverRequests.delete(job.video.id);
        drainCoverQueue();
      });
    }
  }

  function createHomeView(home) {
    const grid = element("div", "", "by-grid");
    const tail = element("p", "", "by-feed-tail");
    tail.setAttribute("role", "status");
    const { archiveMascots, featuredHome, archiveHeadlines } = globalThis.biliYearsTimeline;
    const { year, month } = settings;
    const view = { grid, tail, artworkDeadline: performance.now() + archiveArtworkBudgetMs };
    const mascots = archiveMascots(year, month);
    if (Number(year) > 2019 && !month && !mascots.length) {
      home.append(grid, tail);
      return view;
    }
    const heading = element("header", "", "by-archive-heading");
    const headingText = element("div");
    headingText.append(element("h2", periodLabel(year, month)));
    const covered = mascots.length || featuredHome(year, month, [], 4).some(video => video.cover);
    const monthKey = month && !covered ? selectedPeriod() : "";
    const headlines = archiveHeadlines(year, month, Boolean(monthKey));
    if (headlines.length) {
      const names = headlines.map(({ title, month: issueMonth }) => month ? title : `${issueMonth} 月 ${title}`);
      headingText.append(element("p", names.join(" · ")));
    }
    heading.append(headingText);
    if (monthKey) {
      view.monthArtwork = {
        slot: element("div", "", "by-month-artwork"),
        period: monthKey,
        tried: new Set()
      };
      heading.classList.add("by-month-heading");
      heading.append(view.monthArtwork.slot);
    }
    for (const mascot of mascots) {
      const folders = mascot.frame ? ["video-preview"] : ["article", "archive", "activity-plat", "emote", "activity-header"];
      const mascotUrl = folders.map(folder => coverUrl(mascot.url, folder)).find(Boolean);
      if (!mascotUrl) continue;
      const figure = element("figure", "", "by-archive-mascot");
      figure.dataset.wide = String(Boolean(mascot.wide));
      if (mascot.portrait) figure.dataset.portrait = "true";
      const image = element("img");
      image.alt = mascot.description;
      image.width = mascot.wide ? 400 : 160;
      image.height = mascot.wide ? 81 : 90;
      image.decoding = "async";
      image.fetchPriority = "low";
      if (mascot.frame) {
        const { columns, rows, column, row } = mascot.frame;
        const frame = element("span", "", "by-archive-mascot-frame");
        image.style.width = `${columns * 100}%`;
        image.style.height = `${rows * 100}%`;
        image.style.left = `-${column * 100}%`;
        image.style.top = `-${row * 100}%`;
        frame.append(image);
        figure.append(frame);
      } else {
        figure.append(image);
      }
      figure.append(element("figcaption", mascot.caption));
      heading.append(figure);
      loadCoverImage(image, mascotUrl, view.artworkDeadline,
        () => { figure.dataset.loaded = "true"; }, () => figure.remove());
    }
    if (!["early", "classic", "archive"].includes(home.dataset.byTheme)) {
      home.append(heading, grid, tail);
      return view;
    }
    const layout = element("div", "", "by-archive-layout");
    const main = element("div", "", "by-archive-main");
    const rail = element("aside", "", "by-archive-rail");
    const sections = element("dl", "", "by-archive-sections");
    rail.append(element("h3", "同期片库"), sections);
    main.append(heading, grid, tail);
    layout.append(main, rail);
    home.append(layout);
    return { ...view, rail, sections };
  }

  function updateMonthArtwork(view, entries) {
    const artwork = view.monthArtwork;
    if (!artwork || artwork.slot.firstElementChild || artwork.tried.size >= 3 ||
        performance.now() >= view.artworkDeadline) return;
    for (const video of entries) {
      if (video.href || !(video.coverDate ?? video.date)?.startsWith(artwork.period + "-")) continue;
      const url = coverUrl(video.cover);
      if (!url || /\/transparent\.png(?:[@?]|$)/i.test(url) || artwork.tried.has(url)) continue;
      artwork.tried.add(url);
      const image = element("img");
      image.alt = video.title;
      image.decoding = "async";
      image.fetchPriority = "low";
      const reject = () => {
        image.remove();
        if (artwork.slot.isConnected) updateMonthArtwork(view, entries);
      };
      artwork.slot.append(image);
      loadCoverImage(image, url, view.artworkDeadline, () => {
        if (image.naturalWidth < 32 || image.naturalHeight < 32) reject();
        else artwork.slot.dataset.loaded = "true";
      }, reject);
      break;
    }
  }

  function updateArchiveSections(view, videos) {
    if (!view.sections) return;
    const counts = new Map();
    for (const video of videos) {
      const section = classifyVideo(video).section;
      counts.set(section, (counts.get(section) ?? 0) + 1);
    }
    const ordered = [...counts].sort((left, right) => right[1] - left[1]);
    const fingerprint = JSON.stringify(ordered);
    if (view.sectionFingerprint === fingerprint) return;
    view.sectionFingerprint = fingerprint;
    view.rail.hidden = !ordered.length;
    view.sections.replaceChildren(...ordered.map(([name, count]) => {
      const row = element("div");
      row.append(element("dt", name), element("dd", String(count)));
      return row;
    }));
  }

  const featuredLabels = { movie: "电影", bangumi: "番剧", event: "活动", video: "同期投稿" };

  function coverDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 1) return "";
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    const tail = String(total % 60).padStart(2, "0");
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
  }

  function createHomeCard(video, featured, priority) {
    const card = element("article", "", "by-card");
    card.dataset.video = video.id;
    const anchor = featured ? element("a") : link(video, "");
    anchor.className = "by-card-link";
    anchor.setAttribute("aria-label", video.title);
    anchor.title = video.title;
    const cover = element("span", "", "by-cover");
    const label = featured ? featuredLabels[video.kind] : video.tags?.[0] || video.date.slice(0, 4);
    cover.append(element("span", label, "by-cover-label"));
    cover.setAttribute("aria-hidden", "true");
    const title = element("span", video.title, "by-card-title");
    const details = featured ? [video.date, video.milestone] : [video.creator, video.date];
    const metadata = element("span", details.filter(Boolean).join(" · "), "by-card-meta");
    if (metadata.textContent) anchor.setAttribute("aria-description", metadata.textContent);
    if (featured) {
      anchor.href = video.href;
      cover.classList.add("by-feature");
      cover.dataset.kind = video.kind;
      if (coverUrl(video.cover, "common_activity")) cover.classList.add("by-feature-title-art");
    } else {
      card.classList.add("by-cover-first");
      cover.dataset.video = video.id;
      const duration = coverDuration(video.duration);
      if (duration) cover.append(element("span", duration, "by-cover-duration"));
      if (priority) cover.dataset.coverPriority = "high";
      anchor.addEventListener("click", event => {
        if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
          const remainder = order(false, [video.id], 119).map(candidate => candidate.id);
          playback.remember(selectedPeriod(), video.id, remainder);
        }
        recordInterest(video.id, "home", "open");
      });
    }
    anchor.append(cover, title, metadata);
    card.append(anchor);
    return { card, cover };
  }

  function showHomePlaceholders(view, count) {
    const placeholders = view.placeholders ??= [];
    while (placeholders.length > count) placeholders.pop().remove();
    while (placeholders.length < count) {
      const card = element("article", "", "by-card by-card-placeholder");
      card.setAttribute("aria-hidden", "true");
      const frame = element("div", "", "by-card-link");
      frame.append(element("span", "", "by-cover"), element("span", "", "by-card-title"),
        element("span", "", "by-card-meta"));
      card.append(frame);
      view.grid.append(card);
      placeholders.push(card);
    }
  }

  function warmHomeCovers(home, view, candidates) {
    clearTimeout(view.warmTimer);
    if (!candidates.length || !optionalNetworkAllowed()) return;
    view.warmTimer = setTimeout(() => {
      if (home !== panel || route !== "home" || !optionalNetworkAllowed()) return;
      const warmed = view.warmedCovers ??= new Set();
      for (const video of candidates) {
        const url = knownCover(video);
        if (!url || warmed.has(url) || warmed.size >= 12) continue;
        warmed.add(url);
        const image = new Image();
        image.fetchPriority = "low";
        image.src = url;
      }
    }, 240);
  }

  function afterHomeFrame(callback) {
    let frame;
    let timer;
    const cancel = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
    const run = () => {
      cancel();
      callback();
    };
    frame = requestAnimationFrame(run);
    timer = setTimeout(run, 50);
    return cancel;
  }

  function requestHomeRender() {
    const home = panel;
    if (!hydrated || route !== "home" || !settings.year || !home?.isConnected || home.openingFrame || home.renderFrame) return;
    home.renderFrame = afterHomeFrame(() => {
      home.renderFrame = undefined;
      if (pendingPeriodRefresh || panel !== home || !home.isConnected) return;
      const firstRender = !home.homeLimit;
      if (firstRender) snapshotNativeHome();
      renderHome();
      if (!firstRender) return;
      scheduleDiscovery();
      scheduleArchive();
      setTimeout(() => { if (panel === home) accountDiscovery(); }, 0);
    });
  }

  function renderHome() {
    if (panel.dataset.period !== selectedPeriod()) return;
    const view = panel.homeView;
    const { grid, tail } = view;
    const ratings = ratingsFor(settings.year);
    const eligible = catalog.filter(video => matchesEra(video, settings.year, settings.month) &&
      (ratings[video.id]?.interest != null || settings.feedback[video.id] !== -2));
    updateArchiveSections(view, eligible);
    const style = getComputedStyle(grid);
    const gap = parseFloat(style.columnGap) || 20;
    const minWidth = parseFloat(style.getPropertyValue("--by-card-min")) || 200;
    const width = grid.clientWidth || window.innerWidth;
    const columns = Math.max(1, Math.floor((width + gap) / (minWidth + gap)));
    const rowGap = parseFloat(style.rowGap) || gap;
    const ratio = parseFloat(style.getPropertyValue("--by-cover-aspect")) || 16 / 9;
    const inset = parseFloat(style.getPropertyValue("--by-card-inset")) || 0;
    const innerWidth = Math.max(1, (width - (columns - 1) * gap) / columns - 2 * inset);
    const coverShare = parseFloat(style.getPropertyValue("--by-inline-cover")) || 0;
    const coverLimit = parseFloat(style.getPropertyValue("--by-inline-cover-max")) || Infinity;
    const inlineHeight = Math.min(coverLimit, innerWidth * coverShare) / ratio;
    const contentHeight = coverShare ? Math.max(62, inlineHeight) : innerWidth / ratio + 76;
    const cardHeight = contentHeight + 2 * inset + rowGap;
    const viewport = Math.max(cardHeight, window.innerHeight - Math.max(0, grid.getBoundingClientRect().top));
    const firstScreen = Math.ceil(viewport / cardHeight) * columns;
    panel.homeColumns = columns;
    panel.homeLimit = Math.max(panel.homeLimit ?? 0, firstScreen);
    const features = panel.homeFeatures ??= globalThis.biliYearsTimeline.featuredHome(
      settings.year, settings.month, nativeHome, Math.max(4, firstScreen));
    const featureById = new Map(features.map(item => [item.id, item]));
    const existingCards = [...grid.children].filter(card => Boolean(card.dataset.video));
    const featuredVideoIds = new Set(features.map(item => videoIdInPath(new URL(item.href).pathname)).filter(Boolean));
    const videos = eligible.filter(video => !featuredVideoIds.has(video.id));
    view.totalEntries = videos.length + features.length;
    const byId = new Map([...videos, ...features].map(video => [video.id, video]));
    const retained = existingCards.map(card => byId.get(card.dataset.video)).filter(Boolean);
    const retainedIds = new Set(retained.map(video => video.id));
    const nextCount = panel.homeLimit - retained.length;
    const shown = retained.filter(video => !featureById.has(video.id)).map(video => video.id);
    const extraCoverCount = nextCount > 0 && optionalNetworkAllowed() ? Math.min(columns, 3) : 0;
    const hasLocalCandidates = videos.some(video => !retainedIds.has(video.id));
    const shortlist = nextCount > 0 && hasLocalCandidates
      ? order(false, shown, nextCount + extraCoverCount, featuredVideoIds) : [];
    const entries = [...retained, ...shortlist];
    for (const [index, feature] of features.entries()) {
      const position = Math.min(entries.length, 3 + index * 4, panel.homeLimit - 1);
      if (!retainedIds.has(feature.id)) entries.splice(position, 0, feature);
    }
    entries.length = Math.min(entries.length, panel.homeLimit);
    if (view.monthArtwork && !view.monthArtwork.slot.firstElementChild) {
      updateMonthArtwork(view, [...entries, ...eligible]);
    }
    view.cardCount = entries.length;
    const videoCount = entries.filter(item => !featureById.has(item.id)).length;
    const scope = scopeFor(false);
    const loading = discoveryRuns.has(scope);
    const pending = navigator.onLine !== false &&
      (!discoveryOutcome.has(scope) || loading || discoveryScheduled?.scope === scope);
    const missing = pending ? Math.max(0, Math.min(firstScreen, 24) - entries.length) : 0;
    showHomePlaceholders(view, missing);
    tail.textContent = videos.length > videoCount ? "" :
      entries.length ? (loading ? "正在补充同期作品…" : "") : emptyMessage(false);
    if (!panel.feedObserver) {
      const home = panel;
      home.loadFeedTail = () => {
        if (panel !== home || document.hidden || tail.getBoundingClientRect().top > window.innerHeight + 480) return;
        const visible = view.cardCount;
        const available = view.totalEntries;
        if (home.hasScrolledDown && visible >= home.homeLimit && available > visible) {
          home.homeLimit += home.homeColumns * 2;
          requestHomeRender();
        }
        if (remaining(false) <= home.homeLimit + home.homeColumns) scheduleDiscovery();
      };
      home.feedObserver = new IntersectionObserver(changes => {
        if (changes.some(change => change.isIntersecting)) home.loadFeedTail();
      }, { rootMargin: "0px 0px 480px" });
      home.feedObserver.observe(tail);
    }
    const observer = panel.coverObserver ??= new IntersectionObserver(changes => {
      for (const entry of changes) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        const video = catalogById.get(entry.target.dataset.video);
        if (video) prepareCover(video, entry.target);
      }
    }, { rootMargin: "140px" });
    const existing = new Map(existingCards.map(card => [card.dataset.video, card]));
    const rankedIds = new Set(entries.map(video => video.id));
    for (const [id, card] of existing) {
      if (rankedIds.has(id)) continue;
      const cover = card.querySelector(".by-cover[data-video]");
      if (cover) observer.unobserve(cover);
      card.remove();
    }
    for (const [index, video] of entries.entries()) {
      const previous = existing.get(video.id);
      if (previous) {
        if (grid.children[index] !== previous) grid.insertBefore(previous, grid.children[index] ?? null);
        continue;
      }
      const featured = featureById.has(video.id);
      const { card, cover } = createHomeCard(video, featured, index < Math.min(columns, 3));
      grid.insertBefore(card, grid.children[index] ?? null);
      if (featured) {
        if (video.cover) prepareCover(video, cover, view.artworkDeadline);
        continue;
      }
      if (index < Math.min(columns, 3) && knownCover(video)) prepareCover(video, cover);
      else observer.observe(cover);
    }
    const visibleIds = new Set(entries.map(video => video.id));
    const warmCandidates = !missing && extraCoverCount
      ? shortlist.filter(video => !visibleIds.has(video.id)).slice(0, extraCoverCount) : [];
    warmHomeCovers(panel, view, warmCandidates);
    if (entries.length !== existingCards.length && videos.length > videoCount) {
      panel.feedObserver.unobserve(tail);
      panel.feedObserver.observe(tail);
    }
  }

  function refill(keepNext) {
    const next = keepNext && queue[0] ? catalog.find(video =>
      video.id === queue[0].id && video.vertical && matchesEra(video, settings.year, settings.month)
    ) : null;
    queue = order(true, [...history.map(video => video.id), ...(next ? [next.id] : [])]);
    if (next && settings.feedback[next.id] !== -2) queue.unshift(next);
    if (queue.length) setVerticalStatus("");
  }

  function setVerticalStatus(message) {
    const status = panel?.querySelector(".by-vertical-status");
    if (status && status.textContent !== message) status.textContent = message;
  }

  function preconnect(origin) {
    if (warmedOrigins.has(origin)) return;
    warmedOrigins.add(origin);
    const hint = element("link");
    hint.rel = "preconnect";
    hint.href = origin;
    document.head.append(hint);
  }

  function prepareNextPoster() {
    clearTimeout(posterWarmup);
    const next = history[position + 1] ?? queue[0];
    if (!next || !optionalNetworkAllowed()) return;
    posterWarmup = setTimeout(async () => {
      if (!optionalNetworkAllowed()) return;
      let url = knownCover(next);
      if (!url && !posterLookups.has(next.id)) {
        posterLookups.add(next.id);
        url = await getCover(next);
      }
      if (!url || route !== "vertical" || (history[position + 1] ?? queue[0])?.id !== next.id) return;
      const image = new Image();
      image.fetchPriority = "low";
      image.src = url;
    }, 750);
  }

  function showVideo() {
    const activeControl = document.activeElement;
    const previousFocus = panel.contains(activeControl) ? activeControl?.dataset?.action : undefined;
    const video = history[position];
    current = video;
    verticalReadyAt = 0;
    if (!video) {
      const status = element("p", emptyMessage(true), "by-empty-vertical");
      status.setAttribute("role", "status");
      panel.replaceChildren(status);
      return;
    }
    const stage = element("div", "", "by-stage");
    const iframe = element("iframe");
    iframe.title = video.title;
    iframe.allow = "autoplay; fullscreen";
    iframe.allowFullscreen = true;
    iframe.src = `https://player.bilibili.com/player.html?bvid=${video.id}&p=1&autoplay=1&danmaku=0`;
    iframe.addEventListener("load", () => {
      if (iframe.isConnected && current === video && !document.hidden) verticalReadyAt = performance.now();
    }, { once: true });
    const cover = knownCover(video);
    if (cover) {
      const poster = element("img", "", "by-poster");
      poster.alt = "";
      poster.decoding = "async";
      poster.src = cover;
      iframe.addEventListener("load", () => poster.remove(), { once: true });
      stage.append(poster);
    }
    stage.append(iframe);
    const metadata = element("div", "", "by-meta");
    const heading = element("h2", video.title);
    heading.title = video.title;
    const details = element("p", [video.creator, video.date].filter(Boolean).join(" · "), "by-video-details");
    const controls = element("nav", "", "by-player-actions");
    controls.setAttribute("aria-label", "竖屏播放");
    const previous = button("上一条", () => move(-1));
    previous.dataset.action = "previous";
    previous.disabled = position <= 0;
    const next = button("下一条", () => move(1));
    next.dataset.action = "next";
    const original = link(video, "打开原视频");
    original.addEventListener("click", () => {
      recordInterest(video.id, "vertical", "open");
    });
    controls.append(previous, next, original);
    const status = element("p", "", "by-vertical-status");
    status.setAttribute("role", "status");
    metadata.append(heading, details, controls, status);
    panel.replaceChildren(stage, metadata);
    if (previousFocus === "previous" || previousFocus === "next") {
      (previousFocus === "previous" && !previous.disabled ? previous : next).focus({ preventScroll: true });
    }
    prepareNextPoster();
    queueNativeRelated(video.id, true);
  }

  function move(direction) {
    const target = position + direction;
    if (target < 0) return;
    if (target === history.length) {
      const next = queue.shift();
      if (!next) {
        setVerticalStatus(navigator.onLine === false ? "网络已断开，连接后会继续补片。" : "正在补充同期竖屏稿件…");
        scheduleDiscovery();
        return;
      }
      history.push(next);
    }
    const dwell = performance.now() - verticalReadyAt;
    if (direction > 0 && current && verticalReadyAt && !document.hidden && dwell >= 500 && dwell < 3000) {
      recordInterest(current.id, "vertical", "skip");
    }
    position = target;
    showVideo();
    scheduleDiscovery();
  }

  function hideNative(node) {
    if (node) node.classList.add("by-native-hidden");
  }

  function pauseNative(event) {
    if (event.target instanceof HTMLVideoElement && route === "vertical" && settings.year) {
      nativeVideos.add(event.target);
      event.target.pause();
    }
  }

  function clearPeriodPanel() {
    pendingPeriodRefresh?.();
    pendingPeriodRefresh = undefined;
    clearTimeout(posterWarmup);
    clearTimeout(panel?.homeView?.warmTimer);
    panel?.openingFrame?.();
    panel?.renderFrame?.();
    panel?.coverObserver?.disconnect();
    panel?.feedObserver?.disconnect();
    panel?.remove();
    feed?.classList.remove("by-native-hidden");
    panel = feed = null;
    history = [];
    queue = [];
    position = -1;
    current = null;
  }

  function changePeriod(patch) {
    periodRevision++;
    save(patch);
    dateDial.update(settings, globalThis.biliYearsUiEras.resolve(settings.year, settings.month, route));
    if (panel?.isConnected && panel.dataset.period !== selectedPeriod()) panel.hidden = true;
    if (pendingPeriodRefresh) return;
    pendingPeriodRefresh = afterHomeFrame(() => {
      pendingPeriodRefresh = undefined;
      refresh();
      if (route === "home" && settings.year && panel?.getBoundingClientRect().top < 0) {
        panel.scrollIntoView({ block: "start" });
      }
    });
  }

  function refresh() {
    clearPeriodPanel();
    if (!route || route !== "vertical" || !settings.year) {
      for (const video of nativeVideos) {
        if (video.isConnected && route === "vertical") video.play().catch(() => {});
      }
      nativeVideos = new Set();
    }
    if (!route) {
      dateDial?.root.remove();
      dateDial = null;
      return;
    }
    dateDial ??= globalThis.biliYearsDateDial.create({
      availableYears,
      monthsFor,
      onChange: changePeriod,
    });
    const era = globalThis.biliYearsUiEras.resolve(settings.year, settings.month, route);
    dateDial.root.dataset.surface = route;
    dateDial.update(settings, era);
    if (!dateDial.root.isConnected) document.body.append(dateDial.root);
    panel = element("section", "", route === "home" ? "by-home" : "by-vertical");
    panel.dataset.byTheme = era.theme;
    panel.dataset.period = selectedPeriod();
    if (route === "home") {
      feed = document.querySelector(".recommended-container_floor-aside, .recommended-container, .feed2");
      panel.lastScrollY = window.scrollY;
      if (settings.year) {
        hideNative(feed);
        if (feed) feed.before(panel);
        else document.body.prepend(panel);
        const home = panel;
        home.homeView = createHomeView(home);
        const [preview] = globalThis.biliYearsTimeline.featuredHome(settings.year, settings.month, [], 4);
        if (preview) {
          const { card, cover } = createHomeCard(preview, true, true);
          home.homeView.grid.append(card);
          if (preview.cover) prepareCover(preview, cover, home.homeView.artworkDeadline);
        }
        showHomePlaceholders(home.homeView, preview ? 5 : 6);
        home.openingFrame = afterHomeFrame(() => {
          home.openingFrame = undefined;
          if (panel === home) requestHomeRender();
        });
      } else snapshotNativeHome();
    } else {
      if (settings.year) preconnect("https://player.bilibili.com");
      if (settings.year) {
        for (const video of document.querySelectorAll("video")) {
          if (!video.paused) pauseNative({ target: video });
        }
        document.body.append(panel);
        refill(false);
        if (queue.length) move(1);
        else {
          showVideo();
          scheduleDiscovery();
        }
      }
    }
    if (settings.year && route === "vertical") accountDiscovery();
  }

  window.addEventListener("resize", () => {
    if (route === "home" && panel?.isConnected && settings.year) {
      requestHomeRender();
      scheduleDiscovery();
    }
  });
  window.addEventListener("scroll", () => {
    const home = panel;
    if (route !== "home" || !settings.year || !home?.isConnected) return;
    const previous = home.lastScrollY;
    home.lastScrollY = window.scrollY;
    if (window.scrollY <= previous) return;
    home.hasScrolledDown = true;
    if (home.scrollFrame) return;
    home.scrollFrame = requestAnimationFrame(() => {
      home.scrollFrame = 0;
      home.loadFeedTail?.();
    });
  }, { passive: true });
  document.addEventListener("visibilitychange", () => {
    verticalReadyAt = 0;
    if (document.hidden) clearTimeout(archiveTimer);
    else {
      scheduleDiscovery();
      scheduleArchive();
      drainCoverQueue();
      accountDiscovery();
    }
  });
  window.addEventListener("online", () => {
    scheduleDiscovery();
    scheduleArchive();
    drainCoverQueue();
    accountDiscovery();
  });
  document.addEventListener("play", pauseNative, true);
  window.addEventListener("keydown", event => {
    if (route !== "vertical" || !current || event.altKey || event.ctrlKey || event.metaKey ||
        event.target.closest?.("input, select, textarea, button, [contenteditable]")) return;
    if (!["ArrowDown", "ArrowUp", "PageDown", "PageUp"].includes(event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    move(["ArrowDown", "PageDown"].includes(event.key) ? 1 : -1);
  }, true);

  let lastWheel = 0;
  window.addEventListener("wheel", event => {
    if (route !== "vertical" || !current || !panel.contains(event.target)) return;
    if (event.ctrlKey || Math.abs(event.deltaY) < 15) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const now = performance.now();
    const gap = now - lastWheel;
    lastWheel = now;
    if (gap > 240) move(Math.sign(event.deltaY));
  }, { capture: true, passive: false });
  window.addEventListener("touchstart", event => {
    swipeStart = current && panel?.contains(event.target) ? event.touches[0].clientY : undefined;
  }, { passive: true });
  window.addEventListener("touchend", event => {
    if (swipeStart === undefined) return;
    const distance = swipeStart - event.changedTouches[0].clientY;
    swipeStart = undefined;
    if (Math.abs(distance) > 55) move(Math.sign(distance));
  }, { passive: true });

  function sync() {
    const next = classifyRoute();
    playback.sync(next === "vertical" ? "" : selectedPeriod());
    const native = !next && playback.context(selectedPeriod());
    const discoveryKey = native ? `${selectedPeriod()}:${native.id}` : "";
    if (lastNativeDiscovery !== discoveryKey) {
      lastNativeDiscovery = discoveryKey;
      nextDanmakuCheck = 0;
      visibleDanmaku.clear();
      if (native) {
        scheduleDiscovery();
        queueNativeRelated(native.id, false);
      }
    }
    if (native && !document.hidden && performance.now() >= nextDanmakuCheck) {
      nextDanmakuCheck = performance.now() + 1800;
      const hintKey = `${scopeFor(false)}:${native.id}:danmaku`;
      if (!commentAttempts.has(hintKey)) {
        const hints = playbackDanmakuClues(native.id);
        if (hints) queueNativeRelated(native.id, false, hints);
      }
    }
    if (native && !document.hidden && performance.now() >= nextCommentCheck) {
      const seedKey = `${scopeFor(false)}:${native.id}`;
      nextCommentCheck = performance.now() + 5000;
      if (Date.now() - (relatedAttempts.get(seedKey) ?? Infinity) > 3000 && (commentAttempts.get(seedKey)?.size ?? 0) < 2) {
        const comments = playbackCommentClues(native.id);
        if (comments) queueNativeRelated(native.id, false, comments);
      }
    }
    if (next !== route || (next && !dateDial?.root.isConnected) || (feed && !feed.isConnected) ||
        (next === "home" && !feed && document.querySelector(".recommended-container_floor-aside, .recommended-container, .feed2"))) {
      route = next;
      refresh();
    }
    if (hydrated && !(next === "home" && settings.year && !panel?.homeLimit) &&
        (next || native || (!settings.year && videoIdInPath(location.pathname))) && !document.hidden) checkAccount();
  }

  function handleStorageChanges(changes, area) {
    if (area !== "local") return;
    let interestChanged = false;
    let catalogChanged = false;
    let musicChanged = false;
    let currentRatingsChanged = false;
    const ownObservations = observationKey();
    const currentRatings = `${ratingPrefix}${settings.year}:`;
    for (const [name, change] of Object.entries(changes)) {
      if (name.startsWith(profiles.observationPrefix)) {
        interestChanged ||= name.startsWith(ownObservations);
      } else if (name.startsWith(collectedPrefix)) {
        catalogChanged = true;
      } else if (name.startsWith(musicPrefix)) {
        musicChanged = true;
      } else if (name.startsWith(ratingPrefix)) {
        currentRatingsChanged ||= name.startsWith(currentRatings) ||
          change.oldValue?.interest != null || change.newValue?.interest != null;
      } else if (!name.startsWith(discoveryCachePrefix) && name !== statisticsKey) {
        continue;
      }
      if (change.newValue === undefined) delete localItems[name];
      else localItems[name] = change.newValue;
    }
    if (catalogChanged || musicChanged) updateCatalog(localItems);
    if (interestChanged && settings.year) {
      rerank();
      scheduleDiscovery();
    }
    if (musicChanged && !catalogChanged) rerank();
    if (catalogChanged && !route) {
      playback.refreshOrder(selectedPeriod(), shown => order(false, shown).map(video => video.id));
    }
    if (settings.year && currentRatingsChanged) {
      if (route === "home" && panel) requestHomeRender();
      if (route === "vertical" && current) {
        refill(false);
        prepareNextPoster();
      }
      if (!route) playback.refreshOrder(selectedPeriod(), shown => order(false, shown).map(video => video.id));
      scheduleDiscovery();
    }
    if (changes[statisticsKey]) {
      if (settings.year && route === "home" && panel) requestHomeRender();
      if (settings.year && route === "vertical" && current) refill(true);
    }
    if (changes[key] && changes[key].newValue?.writer !== settingsWriter) {
      const updated = normalizeSettings(changes[key].newValue);
      if (JSON.stringify(updated) !== JSON.stringify(settings)) {
        const periodChanged = periodKey(updated.year, updated.month) !== selectedPeriod();
        settings = updated;
        if (periodChanged) {
          periodRevision++;
          refresh();
          return;
        }
        if (route === "home" && settings.year) requestHomeRender();
        if (route === "vertical") refill(true);
      }
    }
    if (catalogChanged && (route === "home" || route === "vertical")) {
      if (!settings.year) return;
      if (route === "home") requestHomeRender();
      else if (current) {
        refill(true);
        prepareNextPoster();
      } else refresh();
    }
  }

  storage.get(key).then(result => {
    if (hydrated || classifyRoute() !== "home") return;
    settings = normalizeSettings(result[key]);
    sync();
  }).catch(console.warn);

  storage.get(null).then(result => {
    const previous = selectedPeriod();
    localItems = result;
    updateCatalog(localItems);
    if (!periodRevision) settings = normalizeSettings(result[key]);
    hydrated = true;
    playback.onEngaged(id => recordInterest(id, "home", "engaged"));
    if (route === "home" && previous !== selectedPeriod()) refresh();
    sync();
    requestHomeRender();
    setInterval(sync, 600);
    setInterval(() => scheduleArchive(0), 60_000);
    chrome.storage.onChanged.addListener(handleStorageChanges);
  }).catch(error => {
    console.warn(error);
    hydrated = true;
    requestHomeRender();
  });
})();
