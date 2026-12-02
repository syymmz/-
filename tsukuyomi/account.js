(() => {
  const key = "bili-years-account";
  const checkInterval = 60_000;
  const importInterval = 15 * 60_000;
  const observationLifetime = 6 * 60 * 60_000;
  const defaultIdentityKey = "bili-years-default-identity";
  const observationStrength = { "native-open": 1, "native-engaged": 2, "native-sustained": 3 };
  let pending;
  let nativeWrites = Promise.resolve();
  let defaultWrites = Promise.resolve();

  async function get(path, params = {}) {
    const url = new URL(path, "https://api.bilibili.com");
    url.search = new URLSearchParams(params);
    const response = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return response.json();
  }

  async function data(path, params) {
    const reply = await get(path, params);
    if (reply.code !== 0) throw Error(`B 站接口返回 ${reply.code}`);
    return reply.data;
  }

  async function followsFor(mid) {
    const page = pn => data("/x/relation/followings", { vmid: mid, pn, ps: 50 });
    const first = await page(1);
    const second = first.total > 50 ? await page(2).catch(() => null) : null;
    return [...new Map([...(first.list ?? []), ...(second?.list ?? [])]
      .filter(item => Number.isSafeInteger(item.mid) && item.mid > 0 && item.uname)
      .map(item => [item.mid, { id: String(item.mid), name: item.uname }])).values()];
  }

  async function favoritesFor(mid) {
    const folders = await data("/x/v3/fav/folder/created/list-all", { up_mid: mid });
    const results = await Promise.allSettled((folders?.list ?? []).filter(folder => folder.media_count > 0).slice(0, 3)
      .map(folder => data("/x/v3/fav/resource/list", { media_id: folder.id, pn: 1, ps: 12, order: "mtime" })));
    if (results.length && results.every(result => result.status === "rejected")) throw Error("收藏夹读取失败");
    return [...new Map(results.flatMap(result => result.status === "fulfilled" ? result.value?.medias ?? [] : [])
      .filter(item => item.type === 2 && /^BV[\da-z]{10}$/i.test(item.bvid) && item.pubtime > 0 && item.title !== "已失效视频")
      .map(item => {
        const date = new Date(item.pubtime * 1000 + 8 * 3600000).toISOString().slice(0, 10);
        return [item.bvid, { id: item.bvid, title: item.title, date, tags: [], creator: item.upper?.name ?? "",
          creatorId: item.upper?.mid ? String(item.upper.mid) : "" }];
      })).values()];
  }

  function videoSignal(item, id, authorId) {
    if (typeof id !== "string" || !/^BV[\da-z]{10}$/i.test(id) || typeof item.title !== "string" || !item.title.trim()) return null;
    return { id, title: item.title.trim().slice(0, 120), date: "", tags: [],
      creatorId: authorId ? String(authorId) : "" };
  }

  async function historyFor() {
    const result = await data("/x/web-interface/history/cursor", { ps: 24, type: "archive" });
    const cutoff = Date.now() - 14 * 86400_000;
    return (result?.list ?? []).flatMap(item => {
      const video = videoSignal(item, item.history?.bvid, item.author_mid);
      const time = item.view_at * 1000;
      if (!video || !Number.isFinite(time) || time < cutoff || time > Date.now()) return [];
      const fraction = item.duration > 0 ? item.progress / item.duration : 0;
      const strength = item.progress === -1 || (item.progress >= 12 && fraction >= 0.7) ? 1 :
        item.progress >= 20 || (item.progress >= 6 && fraction >= 0.4) ? 0.55 : 0;
      return strength ? [{ ...video, time, strength }] : [];
    }).slice(0, 24);
  }

  async function watchLaterFor() {
    const result = await data("/x/v2/history/toview/web", { ps: 16, pn: 1 });
    return (result?.list ?? []).slice(0, 16).map(item => videoSignal(item, item.bvid, item.owner?.mid)).filter(Boolean);
  }

  async function seriesFor(mid) {
    const result = await data("/x/space/bangumi/follow/list", { vmid: mid, type: 1, follow_status: 0, pn: 1, ps: 12 });
    return (result?.list ?? []).flatMap(item => {
      const title = typeof item.title === "string" ? item.title.trim().slice(0, 50) : "";
      return Number.isSafeInteger(item.season_id) && title
        ? [{ id: `season:${item.season_id}`, title, date: "", tags: [], section: "动画影视" }] : [];
    }).slice(0, 12);
  }

  async function load() {
    const cached = (await chrome.storage.session.get(key))[key];
    const now = Date.now();
    if (cached && now - cached.checkedAt < (cached.mid ? checkInterval : 10_000)) return cached.account;
    let nav;
    try {
      nav = await get("/x/web-interface/nav");
    } catch {
      await chrome.storage.session.remove(key);
      return { status: "unavailable" };
    }
    const mid = nav.code === 0 && nav.data?.isLogin ? nav.data.mid : null;
    if (!Number.isSafeInteger(mid) || mid <= 0) {
      const account = { status: nav.code === -101 || nav.data?.isLogin === false ? "signed-out" : "unavailable" };
      await chrome.storage.session.set({ [key]: { checkedAt: now, account } });
      return account;
    }
    if (cached?.mid === mid && Array.isArray(cached.account?.series) && now - cached.loadedAt < importInterval) {
      await chrome.storage.session.set({ [key]: { ...cached, checkedAt: now } });
      return cached.account;
    }
    const [following, favorites, history, watchLater, series] = await Promise.allSettled([
      followsFor(mid), favoritesFor(mid), historyFor(), watchLaterFor(), seriesFor(mid)
    ]);
    const account = {
      identity: String(mid),
      status: [following, favorites, history, watchLater, series].every(result => result.status === "fulfilled") ? "ready" : "partial",
      follows: following.value ?? [], favorites: favorites.value ?? [],
      history: history.value ?? [], watchLater: watchLater.value ?? [], series: series.value ?? []
    };
    await chrome.storage.session.set({ [key]: { mid, checkedAt: now, loadedAt: now, account } });
    return account;
  }

  function accountSignals() {
    pending ??= load().finally(() => { pending = null; });
    return pending;
  }

  const nativeKey = identity => `bili-years-native-interest:${identity}`;

  async function nativeObservations(identity) {
    if (!identity) return [];
    const key = nativeKey(identity);
    const entries = (await chrome.storage.session.get(key))[key] ?? [];
    return entries.filter(entry => Date.now() - entry.time < observationLifetime);
  }

  async function claimNativeDefault(account) {
    if (account.status === "signed-out") {
      await chrome.storage.session.remove(defaultIdentityKey);
      return false;
    }
    if (!account.identity) return false;
    const values = await chrome.storage.session.get(defaultIdentityKey);
    if (values[defaultIdentityKey] === account.identity) return false;
    await chrome.storage.session.set({ [defaultIdentityKey]: account.identity });
    return true;
  }

  async function watchedMetadata(id) {
    const detail = await data("/x/web-interface/view/detail", { bvid: id }).catch(() => null);
    const view = detail?.View;
    if (view?.bvid !== id) return undefined;
    const video = videoSignal(view, id, view.owner?.mid);
    if (!video) return undefined;
    const platformSection = view.tname || view.tname_v2 || view.tnamev2 || "";
    const tags = [...new Set([platformSection, ...(detail.Tags ?? [])
      .filter(tag => tag.tag_type !== "bgm")
      .map(tag => typeof tag.tag_name === "string" ? tag.tag_name.trim().slice(0, 26) : "")
    ].filter(Boolean))].slice(0, 12);
    const date = Number.isFinite(view.pubdate) && view.pubdate > 0
      ? new Date((view.pubdate + 8 * 3600) * 1000).toISOString().slice(0, 10) : "";
    return { ...video, date, platformSection, tags, music: globalThis.biliYearsMedia.musicTags(detail.Tags) };
  }

  async function rememberNative(message, sender) {
    const { identity, id, title, kind, surface, progress } = message;
    if (!/^BV[\da-z]{10}$/i.test(id) || typeof title !== "string" || !title.trim() ||
        !["home", "vertical"].includes(surface)) return [];
    const pathname = new URL(sender.url).pathname;
    const playbackId = pathname.match(/^\/video\/(BV[\da-z]{10})(?:\/|$)/i)?.[1];
    if (kind === "native-open" ? pathname !== "/" || surface !== "home" :
        !["native-engaged", "native-sustained"].includes(kind) || playbackId !== id) return [];
    const account = await accountSignals();
    if (!identity || identity !== account.identity) return [];
    const entries = await nativeObservations(identity);
    const previous = entries.find(entry => entry.id === id);
    if (previous && (observationStrength[previous.kind] > observationStrength[kind] ||
        (previous.kind === kind && Date.now() - previous.time < 10 * 60_000))) return entries;
    const video = kind === "native-open" ? undefined : previous?.video ?? await watchedMetadata(id);
    const watched = Number.isFinite(progress?.seconds) ? Math.min(3600, Math.max(0, progress.seconds)) : undefined;
    const duration = Number.isFinite(progress?.duration) && progress.duration > 0 ? Math.min(3600, progress.duration) : undefined;
    const observation = { id, title: video?.title ?? title.trim().slice(0, 120), kind, surface, time: Date.now(),
      ...(video && { video }), ...(watched !== undefined && { seconds: watched }), ...(duration && { duration }) };
    const updated = [observation, ...entries.filter(entry => entry.id !== id)];
    const next = [
      ...updated.filter(entry => entry.kind !== "native-open").slice(0, 32),
      ...updated.filter(entry => entry.kind === "native-open").slice(0, 8),
    ];
    await chrome.storage.session.set({ [nativeKey(identity)]: next });
    return next;
  }

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (!sender.url?.startsWith("https://www.bilibili.com/")) return;
    if (message?.type === "account-signals") {
      accountSignals().then(async account => {
        const claim = defaultWrites.then(() => claimNativeDefault(account));
        defaultWrites = claim.catch(() => {});
        const [defaultToPresent, observations] = await Promise.all([claim, nativeObservations(account.identity)]);
        return { ...account, defaultToPresent, nativeObservations: observations };
      })
        .then(respond, () => respond({ status: "unavailable" }));
      return true;
    }
    if (message?.type === "observe-native-interest") {
      const write = nativeWrites.then(() => rememberNative(message, sender));
      nativeWrites = write.catch(() => {});
      write.then(respond, () => respond(null));
      return true;
    }
  });

  globalThis.biliYearsAccountSignals = accountSignals;
})();
