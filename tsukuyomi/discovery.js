importScripts("taxonomy.js", "era-chains.js", "keywords.js", "weekly-index.js", "history-landmarks.js", "timeline.js", "history.js", "media.js", "account.js");

const api = "https://api.bilibili.com";
const pending = new Map();
const personalPending = new Map();
const nativePending = new Map();
const { classify, sections, discoveryPrefix, discoveryCooldown, discoveryFresh, monthsFor, validInterestTerm, searchFormat,
  isHighPlay, isWidelySeen } = globalThis.biliYearsTaxonomy;
const { match: matchChain, validSearch } = globalThis.biliYearsChains;
const accountSignals = globalThis.biliYearsAccountSignals;
const history = globalThis.biliYearsHistory;
const media = globalThis.biliYearsMedia;
const { matcher, compiledInterest, fuseSearchResults, seedClues, neighborClue, neighborSimilarity, commentSignature } = globalThis.biliYearsKeywords;
let networkResumeAt = 0;
let activeRequests = 0;
const requestWaiters = [];

async function discoveryFetch(url) {
  if (activeRequests >= 3) await new Promise(resolve => requestWaiters.push(resolve));
  else activeRequests++;
  try {
    if (Date.now() < networkResumeAt) throw Error("B 站检索暂缓");
    const response = await fetch(url, {
      credentials: "omit", priority: "low", signal: AbortSignal.timeout(5000)
    });
    if (response.status === 412 || response.status === 429) {
      const header = response.headers?.get("Retry-After");
      const delay = /^\d+$/.test(header ?? "") ? Number(header) * 1000 : Date.parse(header) - Date.now();
      networkResumeAt = Math.max(networkResumeAt, Date.now() + Math.max(60_000, Number.isFinite(delay) ? delay : 0));
    }
    return response;
  } finally {
    const next = requestWaiters.shift();
    if (next) next();
    else activeRequests--;
  }
}

function publicationDate(seconds) {
  return Number.isFinite(seconds) && seconds > 0
    ? new Date((seconds + 8 * 3600) * 1000).toISOString().slice(0, 10)
    : "";
}

async function request(path, parameters) {
  const url = new URL(path, api);
  url.search = new URLSearchParams(parameters);
  const response = await discoveryFetch(url);
  if (!response.ok) throw Error(`B 站接口返回 HTTP ${response.status}`);
  const body = await response.json();
  if (body.code === -352 || body.code === -412) networkResumeAt = Math.max(networkResumeAt, Date.now() + 60_000);
  if (body.code !== 0) throw Error(`B 站接口返回 ${body.code}`);
  return body.data;
}

async function searchPage(query, start, end, page = 1, order) {
  const url = new URL("https://search.bilibili.com/video");
  url.search = new URLSearchParams({ keyword: query, page });
  if (order) url.searchParams.set("order", order);
  if (Number.isFinite(start) && Number.isFinite(end)) {
    url.searchParams.set("pubtime_begin_s", start);
    url.searchParams.set("pubtime_end_s", end);
  }
  const response = await discoveryFetch(url);
  if (!response.ok) throw Error(`B 站搜索页返回 HTTP ${response.status}`);
  const html = await response.text();
  const result = [];
  const records = /\bbvid:"(BV[\da-z]{10})",((?:(?!\bbvid:)[\s\S]){0,5000}?)\bpubdate:(\d{9,10})/gi;
  for (const record of html.matchAll(records)) {
    const [, bvid, fields, published] = record;
    const read = literal => {
      try { return literal ? JSON.parse(literal) : ""; } catch { return ""; }
    };
    const tag = read(fields.match(/\btag:("(?:[^"\\]|\\.)*")/)?.[1]);
    const title = read(fields.match(/\btitle:("(?:[^"\\]|\\.)*")/)?.[1]).replace(/<\/?em\b[^>]*>/gi, "");
    const views = fields.match(/\bplay:(\d+)\b/i)?.[1];
    result.push({ bvid, pubdate: Number(published), tag, title, views: views ? Number(views) : undefined });
  }
  // Only collect links inside explicitly labelled recommendation containers.
  const related = new Set();
  const blocks = /<(section|div|ul)\b[^>]*\b(?:class|data-module)=["'][^"']*\b(?:related-videos?|search-recommend(?:ation)?s?|recommend-video-list)\b[^"']*["'][^>]*>/gi;
  for (const block of html.matchAll(blocks)) {
    const tail = html.slice(block.index + block[0].length, block.index + block[0].length + 36000);
    let depth = 1;
    let end = -1;
    for (const tag of tail.matchAll(new RegExp(`<(/?)${block[1]}\\b[^>]*>`, "gi"))) {
      depth += tag[1] ? -1 : 1;
      if (!depth) { end = tag.index; break; }
    }
    if (end < 0) continue;
    for (const link of tail.slice(0, end).matchAll(/href=["'](?:https:\/\/www\.bilibili\.com|\/\/www\.bilibili\.com)?\/video\/(BV[\da-z]{10})(?=[/?#"'\s])/gi)) {
      related.add(link[1]);
      if (related.size >= 8) break;
    }
    if (related.size >= 8) break;
  }
  const count = html.match(/(?:^|[^\w])(?:["']?numPages["']?|["']?num_pages["']?)\s*:\s*(\d{1,5})\b/i)?.[1];
  return { items: result, related: [...related], pageCount: count ? Number(count) : null };
}

function samplePages(firstPage) {
  if (!firstPage?.items.length) return [];
  if (firstPage.pageCount == null) return firstPage.items.length >= 12 ? [2, 5] : [];
  const last = Math.min(firstPage.pageCount, 50);
  if (last < 2) return [];
  if (last <= 4) return [last];
  return [...new Set([Math.max(2, Math.ceil(Math.sqrt(last))), Math.ceil(last * 0.75)])];
}

function normalizePublicVideo(record, tag, vertical) {
  if (!record || !/^BV[\da-z]{10}$/i.test(record.bvid) || !record.cid || !record.title || !record.owner || record.state < 0 ||
      record.rights?.is_stein_gate || record.rights?.pay || record.rights?.ugc_pay) return null;
  const { width, height } = record.dimension ?? {};
  const isVertical = height > width && record.duration > 0 && record.duration <= 180;
  if (vertical && !isVertical) return null;
  const searchTags = typeof tag === "string" ? tag.split(/[,，]/).slice(0, 12) : [];
  const platformSection = record.tname || record.tname_v2 || record.tnamev2 || record.pid_name_v2;
  const tags = [...new Set([platformSection, ...searchTags.map(value => value.trim().slice(0, 30))].filter(Boolean))];
  const views = record.stat?.view;
  const honors = record.honor_reply?.honor;
  const platformFeatured = Array.isArray(honors) &&
    honors.some(item => /入站必(?:刷|看)|每周必看|全站排行榜/.test(item?.desc ?? ""));
  const interactions = [record.stat?.like, record.stat?.favorite, record.stat?.coin];
  const engagement = Number.isFinite(views) && views > 0 && interactions.every(value => Number.isFinite(value) && value >= 0)
    ? { views, positive: 0.45 * interactions[0] + 0.30 * interactions[1] + 0.25 * interactions[2] }
    : undefined;
  const video = { id: record.bvid, title: record.title, creator: record.owner.name ?? "", creatorId: String(record.owner.mid ?? ""),
    date: publicationDate(record.pubdate), tags, platformSection, era: 0.3, vertical: isVertical, cover: record.pic,
    ...(Number.isFinite(record.duration) && record.duration > 0 && { duration: Math.floor(record.duration) }),
    ...(engagement && { engagement }), ...(platformFeatured && { platformFeatured }) };
  return { ...video, section: classify(video).section };
}

async function publicVideo(id, tag, vertical) {
  const record = await request("/x/web-interface/view", { bvid: id }).catch(() => null);
  return record?.bvid === id ? normalizePublicVideo(record, tag, vertical) : null;
}

function monthStart(year, index) {
  return (Date.UTC(Number(year), index, 1) - 8 * 3600000) / 1000;
}

async function discoverMonthSample({ year, month, section, seed, known, lane = 0, onFirstBatch }) {
  const period = `${year}-${String(month).padStart(2, "0")}-`;
  const start = Math.max(monthStart(year, month - 1), Date.parse("2009-06-26T00:00:00+08:00") / 1000);
  const end = monthStart(year, month) - 1;
  const seen = new Set(known);
  const creators = new Set();
  const picked = [];
  let settled = false;
  let failure;
  const read = async parameters => {
    try {
      return await request("/x/web-interface/view", parameters);
    } catch (error) {
      failure ??= error;
      return null;
    }
  };
  async function add(record, discoverySource) {
    const video = normalizePublicVideo(record, "", false);
    const views = record?.stat?.view;
    if (picked.length >= 3 || !video?.date.startsWith(period) || record.pubdate < start || record.pubdate > end || seen.has(video.id) ||
        !video.creatorId || creators.has(video.creatorId) || isWidelySeen(video) ||
        !Number.isFinite(views) || views < 0 || views > 120_000) return;
    seen.add(video.id);
    creators.add(video.creatorId);
    picked.push({ ...video, discoverySource });
    if (picked.length === 1 && onFirstBatch) await onFirstBatch(picked.slice());
  }
  if (seed) {
    const anchor = await read({ bvid: seed });
    if (anchor?.bvid === seed && Number.isSafeInteger(anchor.aid) && publicationDate(anchor.pubdate).startsWith(period)) {
      const offsets = lane ? [-61, -37, 71] : [-17, 19, 43];
      const ids = offsets.map(offset => anchor.aid + offset).filter(aid => aid > 0 && Number.isSafeInteger(aid));
      await Promise.all(ids.map(async aid => {
        const candidate = await read({ aid });
        if (candidate?.aid === aid) {
          settled = true;
          await add(candidate, "adjacent-upload");
        }
      }));
    }
  }
  if (picked.length < 2) {
    // Split the month so the end of the month cannot consume both date-ordered pages.
    const middle = Math.floor((start + end) / 2);
    const windows = [[start, middle], [middle + 1, end]];
    const pages = await Promise.allSettled(windows
      .map(([from, to]) => searchPage(sections[section].broad, from, to, lane + 1, "pubdate")));
    const candidates = new Map();
    for (const [index, page] of pages.entries()) {
      if (page.status === "rejected") {
        failure ??= page.reason;
        continue;
      }
      settled ||= Boolean(page.value.items.length);
      const [from, to] = windows[index];
      const sample = page.value.items
        .filter(item => !seen.has(item.bvid) && item.pubdate >= from && item.pubdate <= to &&
          (item.views === undefined || item.views <= 120_000))
        .sort((left, right) => (left.views ?? 120_000) - (right.views ?? 120_000)).slice(0, 2);
      for (const item of sample) candidates.set(item.bvid, { from, to });
    }
    await Promise.all([...candidates].map(async ([bvid, { from, to }]) => {
      const record = await read({ bvid });
      if (record?.bvid === bvid && record.pubdate >= from && record.pubdate <= to) await add(record, "date-window");
    }));
  }
  if (!settled && failure) throw failure;
  return picked;
}

async function discover({ year, month, section, query, term, kind, musicId, vertical, known, chain, step, research, trend, style, onFirstBatch, anchor, opening = false }) {
  const months = month ? [month] : monthsFor(year);
  const samePeriod = date => date.startsWith(`${year}-`) && months.includes(Number(date.slice(5, 7))) &&
    (!research || (date >= research.from && date <= research.to));
  const start = research ? Date.parse(`${research.from}T00:00:00+08:00`) / 1000 : monthStart(year, months[0] - 1);
  const end = research ? Date.parse(`${research.to}T23:59:59+08:00`) / 1000 : monthStart(year, months.at(-1)) - 1;
  const checked = new Set(known);
  let remainingChecks = research ? 14 : 8;
  const resultLimit = research ? 9 : 5;
  const result = [];
  const creators = new Map();
  const formatMatch = research ? matcher([query]) : null;
  const requestedStyle = trend === "style" ? style : searchFormat(query)?.style;
  const interest = term ? compiledInterest(term, query, kind) : null;
  let musicChecks = 2;
  let firstBatchSent = false;
  let relationSeed;
  function shortlist(items) {
    const candidates = new Map();
    for (const item of items) {
      const date = publicationDate(item.pubdate);
      if (checked.has(item.bvid) || candidates.has(item.bvid) || (date && !samePeriod(date))) continue;
      const preview = { title: item.title, tags: item.tag.split(/[,，]/), date };
      const link = chain ? matchChain(preview) : null;
      const category = classify(preview);
      const likely = chain ? link?.id === chain && link.step === step : category.section === section;
      const neutral = !chain && category.section === "其他";
      const weight = research ? Number(research.matches(preview)) * (1 + formatMatch(preview)) -
        (isHighPlay(item.views) ? 0.45 : 0) :
        (likely ? 2 : neutral ? 1 : 0) + (category.styles.includes(requestedStyle) ? 0.65 : 0) +
        (interest ? 3 * interest.relevance(preview) + 5 * (item.searchScore ?? 0) : 0);
      candidates.set(item.bvid, { item, weight });
    }
    return [...candidates.values()].sort((left, right) => right.weight - left.weight).map(candidate => candidate.item);
  }
  async function loadCandidate({ bvid, tag, record }) {
    const exactDetail = musicId
      ? await request("/x/web-interface/view/detail", { bvid }).catch(() => null) : null;
    const video = musicId
      ? (exactDetail?.View?.bvid === bvid ? normalizePublicVideo(exactDetail.View, tag, vertical) : null)
      : (record?.bvid === bvid ? normalizePublicVideo(record, tag, vertical) : null) ?? await publicVideo(bvid, tag, vertical);
    return { video, exactDetail };
  }
  async function verify(items, max) {
    if (result.length >= resultLimit) return;
    const pending = [];
    let index = 0;
    let inspected = 0;
    const startChecks = () => {
      while (pending.length < 2 && index < items.length && remainingChecks && inspected < max) {
        const item = items[index++];
        if (checked.has(item.bvid)) continue;
        checked.add(item.bvid);
        remainingChecks--;
        inspected++;
        const task = { item };
        task.loaded = loadCandidate(item).then(data => ({ task, data }));
        pending.push(task);
      }
    };
    startChecks();
    while (pending.length && result.length < resultLimit) {
      const { task, data: { video: found, exactDetail } } = await (opening && !firstBatchSent
        ? Promise.race(pending.map(item => item.loaded)) : pending[0].loaded);
      pending.splice(pending.indexOf(task), 1);
      const { bvid, relation } = task.item;
      let video = found;
      startChecks();
      if (!video || !samePeriod(video.date)) continue;
      if (musicId) {
        const music = media.musicTags(exactDetail.Tags);
        if (!music.some(track => track.id === musicId)) continue;
        video = { ...video, music };
      } else if (kind === "bgm" && musicChecks && (!interest.relevance(video) || video.section !== section)) {
        musicChecks--;
        const detail = await request("/x/web-interface/view/detail", { bvid }).catch(() => null);
        const music = detail?.View?.bvid === bvid ? media.musicTags(detail.Tags) : [];
        if (music.length) video = { ...video, music };
      }
      if (trend === "style" && !classify(video).styles.includes(requestedStyle)) continue;
      const indirect = relation && relationSeed && kind !== "work" && kind !== "bgm" &&
        neighborSimilarity(relationSeed, video, relation === "collection") >= 0.60;
      const interestRelevance = musicId ? 1.3 : interest?.relevance(video);
      if (interest && !interestRelevance && !indirect) continue;
      if (relation && !research && !chain && !interestRelevance && !indirect) continue;
      if (research) {
        if (!research.matches(video)) continue;
      } else if (chain) {
        const link = matchChain(video);
        if (link?.id !== chain || link.step !== step) continue;
      } else if (video.section !== section && !(kind === "bgm" && interestRelevance >= 1.3)) continue;
      const author = video.creatorId || video.creator;
      const count = creators.get(author) ?? 0;
      if (author && count >= 2) continue;
      if (author) creators.set(author, count + 1);
      result.push(video);
      if (onFirstBatch && !firstBatchSent) {
        const eligible = research || opening ? result.filter(item => !isWidelySeen(item)) : result;
        if (eligible.length) {
          firstBatchSent = true;
          await onFirstBatch(eligible.slice(0, 1));
        }
      }
    }
  }
  async function sampleDeeper(searchTerm, pageNumbers) {
    if (!pageNumbers.length || !remainingChecks || result.length >= resultLimit) return;
    const pages = await Promise.all(pageNumbers.map(page => searchPage(searchTerm, start, end, page).catch(() => null)));
    const lists = pages.filter(Boolean).map(page => shortlist(page.items));
    // Start with the best local match from each sampled page.
    const first = [];
    const selected = new Set();
    for (const items of lists) {
      const candidate = items.find(item => !selected.has(item.bvid));
      if (!candidate) continue;
      selected.add(candidate.bvid);
      first.push(candidate);
    }
    await verify(first, Math.min(2, remainingChecks));
    if (result.length < 3) await verify(shortlist(lists.flat()), Math.min(2, remainingChecks));
  }
  const seedPath = research?.url && new URL(research.url).pathname;
  const datedSeed = seedPath?.match?.(/^\/video\/(BV[\da-z]{10})\/?$/i)?.[1];
  const seed = datedSeed || anchor;
  let openingPage;
  if (opening && !datedSeed && !interest) {
    openingPage = await searchPage(query, start, end).catch(() => null);
    if (openingPage) await verify(shortlist(openingPage.items), 2);
  }
  if (seed && !musicId) {
    const detail = await request("/x/web-interface/view/detail", { bvid: seed }).catch(() => null);
    if (detail?.View?.bvid === seed) {
      const tags = (detail.Tags ?? []).map(item => item.tag_name).filter(value => typeof value === "string").join(",");
      relationSeed = normalizePublicVideo(detail.View, tags, false);
      if (datedSeed) await verify([{ bvid: seed, tag: tags, record: detail.View }], 1);
      const collection = collectionCandidates(detail, seed, samePeriod)
        .map(item => ({ bvid: item.id, tag: "", relation: "collection" }));
      const related = (detail.Related ?? []).slice(0, 16).filter(item => /^BV[\da-z]{10}$/i.test(item.bvid) &&
        (!item.pubdate || samePeriod(publicationDate(item.pubdate))))
        .map(item => ({ bvid: item.bvid, title: item.title ?? "", tag: "", relation: "related", record: item }));
      await verify(collection, 2);
      await verify(shortlist(related), 3);
    }
  }
  const sufficientRelations = () => {
    const candidates = research ? result.filter(video => !isWidelySeen(video)) : result;
    return candidates.length >= 3 && new Set(candidates.map(video => video.creatorId || video.creator).filter(Boolean)).size >= 2;
  };
  if (interest) {
    const [precise, plain, alternative] = interest.queries;
    if (musicId) {
      const matches = await request("/x/copyright-music-publicity/bgm/recommend_list", { music_id: musicId }).catch(() => null);
      const direct = (matches?.list ?? []).filter(item => /^BV[\da-z]{10}$/i.test(item.bvid)).slice(0, 6)
        .map(item => ({ bvid: item.bvid, tag: "" }));
      await verify(direct, 3);
    }
    if (sufficientRelations()) return result;
    const pages = await Promise.allSettled([searchPage(precise, start, end), searchPage(plain, start, end)]);
    if (pages.every(page => page.status === "rejected")) {
      if (result.length) return result;
      throw pages[0].reason;
    }
    const lists = pages.flatMap((page, index) => page.status === "fulfilled"
      ? [{ ...page.value, weight: index === 0 ? 1.1 : 1 }] : []);
    const plainPage = pages[1].status === "fulfilled" ? pages[1].value : null;
    const deepQuery = plainPage ? plain : precise;
    const pageNumbers = samplePages(plainPage ?? lists[0]);
    const initial = shortlist(fuseSearchResults(lists));
    await verify(initial, pageNumbers.length ? 3 : 4);
    await sampleDeeper(deepQuery, result.length >= 3 && creators.size >= 2 ? pageNumbers.slice(-1) : pageNumbers);
    if (alternative && (result.length < 3 || creators.size < 2)) {
      const expanded = await (result.length ? searchPage(alternative, start, end) : searchPage(`${year} ${alternative}`))
        .catch(() => null);
      if (expanded) lists.push({ ...expanded, weight: 0.85 });
    }
    const related = [...new Set(lists.flatMap(list => list.related))];
    await verify(shortlist(fuseSearchResults(lists)), Math.max(0, remainingChecks - (related.length ? 2 : 0)));
    if (result.length < 3 && remainingChecks) {
      await verify(related.map(bvid => ({ bvid, tag: "" })), 2);
    }
    if (remainingChecks) await verify(shortlist(fuseSearchResults(lists)), remainingChecks);
    return result;
  }
  if (sufficientRelations()) return research ? result.filter(video => !isWidelySeen(video)) : result;
  const initialQuery = query;
  const firstPage = openingPage ?? await searchPage(initialQuery, start, end).catch(error => {
    if (!result.length) throw error;
    return { items: [], related: [] };
  });
  const pageNumbers = samplePages(firstPage);
  const initial = shortlist(firstPage.items);
  await verify(initial, pageNumbers.length ? 3 : 4);
  await sampleDeeper(initialQuery, !research && result.length >= 3 && creators.size >= 2 ? pageNumbers.slice(-1) : pageNumbers);
  if ((research || result.length < 3) && remainingChecks) {
    let related = firstPage.related.map(bvid => ({ bvid, tag: "" }));
    if (!related.length && result.length) {
      const detail = await request("/x/web-interface/view/detail", { bvid: result[0].id }).catch(() => null);
      related = (detail?.View?.bvid === result[0].id ? detail.Related ?? [] : [])
        .filter(item => /^BV[\da-z]{10}$/i.test(item.bvid))
        .slice(0, 8).map(item => ({ bvid: item.bvid, tag: "", pubdate: item.pubdate }));
    }
    await verify(shortlist(related.map(item => ({ ...item, title: "" }))), 2);
  }
  if ((research && result.length < 6) || result.length < 2 || creators.size < 2) {
    const format = searchFormat(query);
    const fallback = format ? `${section} ${format.alternate}` : sections[section]?.broad;
    const alternate = research ? research.alternateQuery : chain ? query : fallback;
    const alternatePage = alternate === initialQuery ? 2 : 1;
    const expanded = await searchPage(alternate, start, end, alternatePage).catch(() => ({ items: [] }));
    await verify(shortlist(expanded.items), research ? Math.min(4, remainingChecks) : remainingChecks);
  }
  if (remainingChecks) await verify(initial, remainingChecks);
  if (result.length < 2 && remainingChecks) {
    const rescue = !research && !chain ? sections[section]?.broad ?? query : query;
    const available = await searchPage(`${year} ${rescue}`).catch(() => null);
    if (available) await verify(shortlist(available.items), Math.min(3, remainingChecks));
  }
  if (!research) return result;
  const regular = result.filter(video => !isWidelySeen(video));
  const hits = result.filter(isWidelySeen);
  return [...regular, ...hits.slice(0, Math.max(1, 3 - regular.length))];
}

function indexEntry({ id, title, creator, creatorId, date, tags, platformSection, section, era, vertical, cover, duration, engagement, music,
  platformFeatured, discoverySource }) {
  // The catalog retains lookup and ranking metadata. Playback and artwork stay on Bilibili.
  return { id, title, creator, creatorId, date, tags, platformSection, section, era, vertical,
    ...(cover && { cover }), ...(duration && { duration }), ...(engagement && { engagement }), ...(music?.length && { music }),
    ...(platformFeatured && { platformFeatured }), ...(discoverySource && { discoverySource }) };
}

async function savePublicVideos(videos) {
  if (videos.length) await chrome.storage.local.set(Object.fromEntries(videos.map(video => [`bili-years-video:${video.id}`, indexEntry(video)])));
}

async function discoverPersonal({ year, month, focusMonth, vertical, known }, account) {
  const prefix = month ? `${year}-${String(month).padStart(2, "0")}-` : `${year}-`;
  const authorPeriod = `${year}-${String(focusMonth).padStart(2, "0")}-`;
  const omitted = new Set(known);
  const verified = [];
  const add = video => { omitted.add(video.id); verified.push(video); };
  for (const favorite of account.favorites.filter(item => item.date.startsWith(prefix) && !omitted.has(item.id)).slice(0, 4)) {
    const video = await publicVideo(favorite.id, "", vertical);
    if (video?.date.startsWith(prefix)) add(video);
  }
  for (const item of (account.watchLater ?? []).filter(video => !omitted.has(video.id)).slice(0, 2)) {
    const video = await publicVideo(item.id, "", vertical);
    if (video?.date.startsWith(prefix)) add(video);
  }
  const start = (Number(year) * 12 + focusMonth - 1) * 2;
  const followCount = account.follows.length;
  for (let offset = 0; offset < Math.min(2, followCount); offset++) {
    const author = account.follows[(start + offset) % followCount];
    const seed = [...account.favorites, ...(account.history ?? []), ...(account.watchLater ?? [])]
      .find(video => video.creatorId === author.id && /^BV[\da-z]{10}$/i.test(video.id));
    if (seed) {
      const detail = await request("/x/web-interface/view/detail", { bvid: seed.id }).catch(() => null);
      if (detail?.View?.bvid === seed.id) {
        const entries = collectionCandidates(detail, seed.id, date => date.startsWith(authorPeriod));
        for (const entry of entries.filter(item => !omitted.has(item.id)).slice(0, 2)) {
          const video = await publicVideo(entry.id, "", vertical);
          if (video?.creatorId === author.id && video.date.startsWith(authorPeriod)) add(video);
        }
        if (verified.some(video => video.creatorId === author.id && video.date.startsWith(authorPeriod))) continue;
      }
    }
    const { items } = await searchPage(author.name, monthStart(year, focusMonth - 1), monthStart(year, focusMonth) - 1)
      .catch(() => ({ items: [] }));
    const ids = [...new Map(items.filter(item => !omitted.has(item.bvid) &&
      publicationDate(item.pubdate).startsWith(authorPeriod)).map(item => [item.bvid, item])).values()].slice(0, 4);
    for (const item of ids) {
      if (omitted.has(item.bvid)) continue;
      const video = await publicVideo(item.bvid, item.tag, vertical);
      if (video?.creatorId === author.id && video.date.startsWith(authorPeriod)) {
        add(video);
        break;
      }
    }
  }
  return verified;
}

async function cachedDiscovery(options, cacheKey) {
  const cache = (await chrome.storage.local.get(cacheKey))[cacheKey];
  if (discoveryFresh(cache)) return { count: cache?.count ?? 0, cached: true };
  try {
    const published = new Set();
    const onFirstBatch = options.backfill ? undefined : async batch => {
      await savePublicVideos(batch);
      for (const video of batch) published.add(video.id);
    };
    const collect = options.monthSample ? discoverMonthSample : discover;
    const videos = await collect({ ...options, onFirstBatch });
    await savePublicVideos(videos.filter(video => !published.has(video.id)));
    await chrome.storage.local.set({ [cacheKey]: { time: Date.now(), count: videos.length, status: videos.length ? "filled" : "empty" } });
    return { count: videos.length };
  } catch (error) {
    await chrome.storage.local.set({ [cacheKey]: { time: Date.now(), status: "error" } });
    throw error;
  }
}

async function cachedPersonal(message) {
  const account = await accountSignals();
  if (!account.identity || !(account.follows.length || account.favorites.length || account.watchLater?.length)) return [];
  const key = `bili-years-account-discovery:${account.identity}:${message.year}:${message.month}:${message.vertical}`;
  if (!personalPending.has(key)) {
    const run = async () => {
      const cached = (await chrome.storage.session.get(key))[key];
      if (cached && Date.now() - cached.time < discoveryCooldown) return cached.videos;
      const videos = await discoverPersonal(message, account);
      await chrome.storage.session.set({ [key]: { time: Date.now(), videos } });
      return videos;
    };
    personalPending.set(key, run().finally(() => personalPending.delete(key)));
  }
  return personalPending.get(key);
}

function queueDiscovery(options, key) {
  if (!pending.has(key)) {
    pending.set(key, cachedDiscovery(options, key).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

function collectionCandidates(detail, seed, samePeriod) {
  const collection = detail?.View?.ugc_season ?? detail?.ugc_season;
  const episodes = (collection?.sections ?? []).flatMap(section => section.episodes ?? []);
  const current = episodes.findIndex(episode => (episode.bvid ?? episode.arc?.bvid) === seed);
  return episodes.map((episode, index) => ({
    id: episode.bvid ?? episode.arc?.bvid, date: publicationDate(episode.arc?.pubdate),
    distance: current < 0 ? index : Math.abs(index - current)
  })).filter(item => /^BV[\da-z]{10}$/i.test(item.id) && item.id !== seed && (!item.date || samePeriod(item.date)))
    .sort((left, right) => Number(Boolean(right.date)) - Number(Boolean(left.date)) || left.distance - right.distance)
    .slice(0, 4);
}

async function addSoundtrackNeighbors({ seed, tracks, vertical, videos, updates, addNeighbor, samePeriod, searchInPeriod }) {
  if (!tracks.length) return;
  updates[media.key(seed)] = tracks;
  const firstTrack = tracks[0];
  const list = await request("/x/copyright-music-publicity/bgm/recommend_list", { music_id: firstTrack.id }).catch(() => null);
  const seenTracks = new Set([seed]);
  const verifyTracks = async (items, limit) => {
    const ids = [...new Set(items.map(item => item.bvid))].filter(id =>
      /^BV[\da-z]{10}$/i.test(id) && !seenTracks.has(id)).slice(0, limit);
    ids.forEach(id => seenTracks.add(id));
    let accepted = 0;
    const details = await Promise.all(ids.map(bvid => request("/x/web-interface/view/detail", { bvid }).catch(() => null)));
    for (const [index, detail] of details.entries()) {
      if (detail?.View?.bvid !== ids[index]) continue;
      const video = normalizePublicVideo(detail.View, "", vertical);
      const otherTracks = media.musicTags(detail.Tags);
      if (!video || !samePeriod(video.date) || !otherTracks.some(track => track.id === firstTrack.id)) continue;
      updates[media.key(video.id)] = otherTracks;
      addNeighbor(video, 0.78);
      accepted++;
    }
    return accepted;
  };
  if (await verifyTracks(list?.list ?? [], 4) < 2 && videos.size < 8) {
    const page = await searchInPeriod(firstTrack.name);
    await verifyTracks(page.items.filter(item => !item.pubdate || samePeriod(publicationDate(item.pubdate))), 2);
  }
}

async function addDiscussionNeighbors({ seed, comments, tracks, vertical, videos, nearby, updates,
  addNeighbor, samePeriod, searchInPeriod, clueWeight }) {
  if (!comments?.terms.length || videos.size >= 10) return;
  const normalizeTrack = name => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  let searchesLeft = comments.origin === "danmaku" ? 1 : 2;
  let checksLeft = comments.origin === "danmaku" ? 3 : 5;
  for (const [index, term] of comments.terms.entries()) {
    if (videos.size >= 10 || checksLeft <= 0) break;
    const kind = comments.kinds?.[index] ?? "work";
    const match = compiledInterest(term, "", "work");
    const name = normalizeTrack(term);
    const knownTrack = kind === "bgm" ? tracks.find(track => normalizeTrack(track.name) === name) : null;
    const matchesTrack = track => knownTrack ? track.id === knownTrack.id : normalizeTrack(track.name) === name;
    if (kind !== "bgm") {
      const existingWork = [...videos.values()].some(video => match.relevance(video) >= 0.86);
      const relatedWork = [...nearby.values()].find(video => match.relevance(video) >= 0.86);
      if (existingWork) continue;
      if (relatedWork) {
        const reference = await request("/x/web-interface/view/detail", { bvid: relatedWork.id }).catch(() => null);
        let found = false;
        if (reference?.View?.bvid === relatedWork.id) {
          for (const record of (reference.Related ?? []).slice(0, 5)) {
            const candidate = normalizePublicVideo(record, "", vertical);
            if (!candidate || !samePeriod(candidate.date) || (match.relevance(candidate) < 0.86 &&
                neighborSimilarity(relatedWork, candidate) < 0.60)) continue;
            addNeighbor(candidate, 0.56 * clueWeight);
            found = true;
          }
        }
        if (found) continue;
      }
    } else if ([...videos.values()].some(video => (updates[media.key(video.id)] ?? []).some(matchesTrack))) {
      continue;
    }
    if (searchesLeft <= 0) continue;
    searchesLeft--;
    const query = kind === "bgm" ? `${term} 配乐` : term;
    const page = await searchInPeriod(query);
    const candidates = page.items.filter(item => item.bvid !== seed && !videos.has(item.bvid) &&
      (!item.pubdate || samePeriod(publicationDate(item.pubdate))) &&
      (kind === "bgm" || match.relevance({ title: item.title, tags: item.tag?.split(/[,，]/) ?? [], date: "" }) >= 0.86))
      .slice(0, Math.min(3, checksLeft));
    checksLeft -= candidates.length;
    for (const item of candidates) {
      if (kind === "bgm") {
        const detail = await request("/x/web-interface/view/detail", { bvid: item.bvid }).catch(() => null);
        const video = detail?.View?.bvid === item.bvid ? normalizePublicVideo(detail.View, item.tag, vertical) : null;
        const candidateTracks = media.musicTags(detail?.Tags);
        if (!video || !samePeriod(video.date) || !candidateTracks.some(matchesTrack)) continue;
        updates[media.key(video.id)] = candidateTracks;
        addNeighbor(video, (knownTrack ? 0.72 : 0.55) * clueWeight);
      } else {
        const video = await publicVideo(item.bvid, item.tag, vertical);
        if (video && match.relevance(video) >= 0.86) addNeighbor(video, (kind === "source" ? 0.57 : 0.48) * clueWeight);
      }
    }
  }
}

async function discoverNative({ year, month, vertical, seed, pageRelated = [], comments }) {
  const detail = await request("/x/web-interface/view/detail", { bvid: seed }).catch(() => null);
  if (detail?.View?.bvid !== seed && !pageRelated.length && !comments) return { links: [] };
  const source = detail?.View?.bvid === seed ? detail : null;
  const seedDate = publicationDate(source?.View.pubdate);
  const lastMonth = month || monthsFor(year).at(-1);
  if (seedDate && seedDate.slice(0, 7) > `${year}-${String(lastMonth).padStart(2, "0")}`) return { links: [] };
  const tracks = media.musicTags(source?.Tags);
  const samePeriod = date => date.startsWith(`${year}-`) && (!month || Number(date.slice(5, 7)) === month);
  const videos = new Map();
  const links = new Map();
  const clueWeight = comments?.origin === "danmaku" ? 0.68 : 1;
  const updates = {};
  const pageRanks = new Map(pageRelated.map((id, index) => [id, index]));
  const related = (source?.Related ?? []).slice(0, 40);
  const nearby = new Map();
  const addNeighbor = (video, weight) => {
    if (!video || video.id === seed) return;
    nearby.set(video.id, video);
    if (!samePeriod(video.date) || (vertical && !video.vertical)) return;
    videos.set(video.id, video);
    links.set(video.id, Math.max(links.get(video.id) ?? 0, weight));
  };
  for (const [index, record] of related.entries()) {
    const agreement = pageRanks.has(record.bvid) ? 0.11 / (1 + pageRanks.get(record.bvid) * 0.08) : 0;
    addNeighbor(normalizePublicVideo(record, "", false), Math.min(1, 1 / (1 + index * 0.12) + agreement));
  }
  const pageOnly = [...pageRanks.keys()].filter(id => id !== seed && !nearby.has(id)).slice(0, 6);
  const pageVideos = await Promise.all(pageOnly.map(id => publicVideo(id, "", false)));
  for (const video of pageVideos) {
    if (video) addNeighbor(video, 0.88 / (1 + pageRanks.get(video.id) * 0.08));
  }
  const extra = new Map(collectionCandidates(source, seed, samePeriod).map((item, index) => [item.id, 0.79 / (1 + index * 0.09)]));
  for (const id of comments?.ids ?? []) {
    if (id !== seed) extra.set(id, Math.max(extra.get(id) ?? 0, 0.69 * clueWeight));
  }
  const references = await Promise.all([...extra].map(async ([id, weight]) => ({
    video: nearby.get(id) ?? await publicVideo(id, "", false), weight
  })));
  for (const { video, weight } of references) addNeighbor(video, weight);
  for (const aid of comments?.aids ?? []) {
    const record = await request("/x/web-interface/view", { aid }).catch(() => null);
    if (record?.aid === aid) addNeighbor(normalizePublicVideo(record, "", vertical), 0.69 * clueWeight);
  }
  const months = month ? [month] : monthsFor(year);
  const searchInPeriod = query => searchPage(query, monthStart(year, months[0] - 1), monthStart(year, months.at(-1)) - 1)
    .catch(() => ({ items: [] }));
  await addSoundtrackNeighbors({ seed, tracks, vertical, videos, updates, addNeighbor, samePeriod, searchInPeriod });
  await addDiscussionNeighbors({ seed, comments, tracks, vertical, videos, nearby, updates,
    addNeighbor, samePeriod, searchInPeriod, clueWeight });
  const creators = new Set([...videos.values()].map(video => video.creatorId || video.creator).filter(Boolean));
  const seedVideo = normalizePublicVideo(source?.View, "", false);
  if (seedVideo && (videos.size < 5 || creators.size < 3)) {
    const labels = (source.Tags ?? []).filter(tag => tag.tag_type !== "bgm" && typeof tag.tag_name === "string")
      .map(tag => tag.tag_name);
    const clues = seedClues({ ...seedVideo, tags: [...seedVideo.tags, ...labels] }, labels);
    const [main, second, third] = clues.searches;
    const other = third ?? second;
    const pageFirst = [...new Set([...pageRanks.keys(), ...nearby.keys()])].map(id => nearby.get(id)).filter(Boolean);
    const neighbor = neighborClue(seedVideo, pageFirst);
    const comparison = neighbor ? { query: neighbor.query, weight: 0.76 } : other;
    const searches = [main, comparison && comparison !== main ? { ...comparison, query: `${year} ${comparison.query}` } : null].filter(Boolean);
    const lists = await Promise.all(searches.map(async item =>
      ({ ...(await searchPage(item.query).catch(() => ({ items: [] }))), weight: item.weight })
    ));
    const candidates = fuseSearchResults(lists)
      .filter(item => item.bvid !== seed && !videos.has(item.bvid) &&
        (!item.pubdate || samePeriod(publicationDate(item.pubdate)))).slice(0, 4);
    const verified = await Promise.all(candidates.map(item => publicVideo(item.bvid, item.tag, vertical)));
    for (const video of verified) {
      if (!video || !samePeriod(video.date)) continue;
      const weight = Math.max(clues.relevance(video), neighbor?.relevance(video) ?? 0, 0.8 * neighborSimilarity(seedVideo, video));
      if (!weight) continue;
      addNeighbor(video, weight);
    }
  }
  const bestLinks = [...links].sort((left, right) => right[1] - left[1]).slice(0, 16);
  const existing = bestLinks.length ? await chrome.storage.local.get(bestLinks.map(([id]) => `bili-years-video:${id}`)) : {};
  for (const [id] of bestLinks) {
    const key = `bili-years-video:${id}`;
    if (!existing[key]) updates[key] = indexEntry(videos.get(id));
  }
  if (Object.keys(updates).length) await chrome.storage.local.set(updates);
  return { links: bestLinks.map(([id, weight]) => ({ id, weight })) };
}

function queueNative(message) {
  const page = message.pageRelated?.slice(0, 5).join(",") ?? "";
  const commentLane = commentSignature(message.comments);
  const key = `bili-years-native:${message.year}:${message.month}:${message.vertical}:${message.seed}:${page}:${commentLane}`;
  if (!nativePending.has(key)) {
    const run = async () => {
      const cached = (await chrome.storage.session.get(key))[key];
      if (cached && Date.now() - cached.time < 30 * 60_000) return cached.result;
      const result = await discoverNative(message);
      await chrome.storage.session.set({ [key]: { time: Date.now(), result } });
      return result;
    };
    nativePending.set(key, run().finally(() => nativePending.delete(key)));
  }
  return nativePending.get(key);
}

// Archive references, rechecked against Bilibili before entering the catalog.
// https://www.bilibili.com/opus/995486244312973315
const earlyArchiveAids = [2, 12, 47, 50, 64, 84, 86, 87, 88, 102, 106, 107, 127, 130, 139, 140, 141, 164, 167, 189, 195, 217, 240, 248, 249, 252, 259, 264, 265, 271, 273, 287, 288, 289, 292, 298, 302, 313, 316, 321, 322, 329, 349, 351, 354, 355, 377, 495, 497, 507, 509, 516, 530, 531, 532, 535, 537, 540, 550, 552, 557, 559, 560, 561, 580, 596, 598, 603, 606, 637, 638, 640, 641, 653, 663, 670, 676, 680, 688, 696, 704, 706, 721, 725, 738, 767, 774, 776, 788, 790, 799, 804, 859, 880, 883, 886, 888, 896, 898, 916, 921, 926, 968, 974, 980];
const earlyArchiveKey = "bili-years-early-archive-v1";
let earlyArchivePending;

async function fillEarlyArchive() {
  const stored = (await chrome.storage.local.get(earlyArchiveKey))[earlyArchiveKey];
  let offset = stored?.offset ?? 0;
  if (offset >= earlyArchiveAids.length || Date.now() < (stored?.resumeAfter ?? 0)) return { scanned: 0 };
  const videos = [];
  let scanned = 0;
  let blocked = false;
  for (const aid of earlyArchiveAids.slice(offset, offset + 4)) {
    let record;
    try {
      record = await request("/x/web-interface/view", { aid });
    } catch (error) {
      if (!/^B 站接口返回 (-404|62002|62012)$/.test(error.message)) {
        blocked = true;
        break;
      }
    }
    const video = normalizePublicVideo(record, "东方Project", false);
    if (record?.aid === aid && video?.date.startsWith("2009-") && video.date >= "2009-06-26") videos.push(video);
    scanned++;
  }
  await savePublicVideos(videos);
  offset += scanned;
  await chrome.storage.local.set({ [earlyArchiveKey]: { offset, resumeAfter: Date.now() + (blocked ? 600_000 : 60_000) } });
  return { scanned, count: videos.length };
}

let lastArchiveProbe = 0;

function validDiscussionHints(hints) {
  if (!hints || (hints.origin !== undefined && !["comment", "danmaku"].includes(hints.origin))) return false;
  const { ids, aids, terms, kinds } = hints;
  if (!Array.isArray(ids) || ids.length > 4 || !ids.every(id => typeof id === "string" && /^BV[\da-z]{10}$/i.test(id))) return false;
  if (!Array.isArray(terms) || terms.length > 3 || !terms.every(validInterestTerm)) return false;
  if (aids !== undefined && (!Array.isArray(aids) || aids.length > 2 ||
      !aids.every(id => Number.isSafeInteger(id) && id > 0))) return false;
  return kinds === undefined || (Array.isArray(kinds) && kinds.length === terms.length &&
    kinds.every(kind => ["work", "source", "bgm"].includes(kind)));
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || !sender.url?.startsWith("https://www.bilibili.com/")) return;
  const { year, month, section, query, term, kind, musicId, vertical, known, chain, step } = message;
  if (message.type === "discover-native-related") {
    const months = monthsFor(year);
    const { pageRelated, seed, comments } = message;
    if (!months.length || (month !== 0 && !months.includes(month)) || typeof vertical !== "boolean" ||
        !/^BV[\da-z]{10}$/i.test(seed)) return;
    if (pageRelated !== undefined && (!Array.isArray(pageRelated) || pageRelated.length > 28 ||
        !pageRelated.every(id => typeof id === "string" && /^BV[\da-z]{10}$/i.test(id)) ||
        (pageRelated.length && new URL(sender.url).pathname.match(/^\/video\/(BV[\da-z]{10})(?:\/|$)/i)?.[1] !== seed))) return;
    if (comments !== undefined && (vertical ||
        new URL(sender.url).pathname.match(/^\/video\/(BV[\da-z]{10})(?:\/|$)/i)?.[1] !== seed ||
        !validDiscussionHints(comments))) return;
    queueNative(message).then(value => respond({ ok: true, ...value }), () => respond({ ok: false }));
    return true;
  }
  if (message.type === "discover-early-archive") {
    earlyArchivePending ??= fillEarlyArchive().finally(() => { earlyArchivePending = undefined; });
    earlyArchivePending.then(result => respond({ ok: true, ...result }), () => respond({ ok: false }));
    return true;
  }
  if (message.type === "discover-month-sample") {
    const { seed, lane } = message;
    if (!monthsFor(year).includes(month) || !Object.hasOwn(sections, section) ||
        ![0, 1].includes(lane) ||
        !Array.isArray(known) || known.length > 500 ||
        !known.every(id => typeof id === "string" && /^BV[\da-z]{10}$/i.test(id)) ||
        (seed !== undefined && (typeof seed !== "string" || !/^BV[\da-z]{10}$/i.test(seed)))) return;
    const key = `${discoveryPrefix(year, false)}sample:${month}:${lane}`;
    queueDiscovery({ year, month, section, seed, known, lane, monthSample: true }, key)
      .then(value => respond({ ok: true, ...value }), () => respond({ ok: false }));
    return true;
  }
  if ((message.type === "discover-history" || message.type === "discover-year") &&
      message.anchor !== undefined && (typeof message.anchor !== "string" || !/^BV[\da-z]{10}$/i.test(message.anchor))) return;
  if (message.type === "discover-history") {
    const research = history.recipe(year, month, message.topic, vertical);
    if (!research || typeof vertical !== "boolean" || !Array.isArray(known) || known.length > 500) return;
    if (message.backfill === true) {
      const now = Date.now();
      if (now - lastArchiveProbe < 60_000) {
        respond({ ok: true, skipped: true });
        return;
      }
      lastArchiveProbe = now;
    }
    const key = `${discoveryPrefix(year, vertical)}history:${month}:${research.id}`;
    queueDiscovery({ ...message, opening: message.opening === true && !vertical && message.backfill !== true,
      query: research.query, research }, key)
      .then(value => respond({ ok: true, ...value }), () => respond({ ok: false }));
    return true;
  }
  if (message.type === "discover-personal") {
    const months = monthsFor(year);
    if ((month !== 0 && !months.includes(month)) || !months.includes(message.focusMonth) ||
        (month && month !== message.focusMonth) || typeof vertical !== "boolean" ||
        !Array.isArray(known) || known.length > 500) return;
    cachedPersonal(message).then(videos => respond({ ok: true, videos }), () => respond({ ok: false }));
    return true;
  }
  if (message.type !== "discover-year") return;
  const { trend, style } = message;
  const { trendSearchKey, trendStyleQuery } = globalThis.biliYearsTaxonomy;
  const trendKey = trendSearchKey(section, month, trend, style && trend === "style" ? style : musicId || term);
  const validQuery = trend === "style"
    ? !chain && term === undefined && kind === undefined && query === trendStyleQuery(section, style)
    : chain
    ? validSearch(year, month, chain, step, query, section)
    : Object.hasOwn(sections, section) && sections[section].queries.includes(query);
  if (!monthsFor(year).includes(month) ||
      !validQuery ||
      (trend !== undefined && (!trendKey || chain || (trend !== "style" && (kind !== trend || !term)))) ||
      (term !== undefined && (chain || !validInterestTerm(term))) ||
      (kind !== undefined && (!term || !["topic", "work", "bgm"].includes(kind))) ||
      (musicId !== undefined && (kind !== "bgm" || !media.isMusicId(musicId))) ||
      typeof vertical !== "boolean" || !Array.isArray(known) || known.length > 500) return;
  const suffix = trendKey || (chain ? `chain:${chain}:${step}:${month}` : `${term ? "interest:" : ""}${section}:${month}`);
  const key = discoveryPrefix(year, vertical) + suffix;
  queueDiscovery({ ...message, opening: message.opening === true && !vertical }, key)
    .then(result => respond({ ok: true, ...result }), error => respond({ ok: false, error: error.message }));
  return true;
});
