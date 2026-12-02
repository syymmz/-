(() => {
  const { classify, validInterestTerm } = globalThis.biliYearsTaxonomy;
  const featureCache = new WeakMap();
  const channels = ["topic", "work", "purpose", "style", "topicStyle", "music", "creator"];
  const weights = { topic: 0.28, work: 0.13, purpose: 0.09, style: 0.17, topicStyle: 0.18, music: 0.10, creator: 0.05 };
  const observationPrefix = "bili-years-interest:";
  const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
  const genericWords = new Set(["视频", "推荐", "真的", "这个", "一个", "什么", "今天", "合集", "教程", "分享", "作品", "国产", "游戏", "动画"]);

  const purposes = {
    "初见实况": /初见|开荒|实况|盲玩/,
    "攻略教学": /攻略|入门|教学|教程|通关指南/,
    "机制分析": /机制|原理|帧数|拆解|实验/,
    "剧情解读": /剧情解析|剧情解读|人物解析|剧情梳理/,
    "二创娱乐": /恶搞|整活|鬼畜|二创/,
    "音乐欣赏": /翻唱|演奏|纯享|现场版/i
  };

  function normalize(vector) {
    const entries = Object.entries(vector);
    const norm = Math.hypot(...entries.map(([, value]) => value));
    return norm ? Object.fromEntries(entries.map(([key, value]) => [key, value / norm])) : {};
  }

  function features(video) {
    if (featureCache.has(video)) return featureCache.get(video);
    const { section, styles } = classify(video);
    const topic = Object.fromEntries((video.tags ?? [])
      .filter(tag => typeof tag === "string" && tag.trim())
      .map(tag => [`tag:${tag.normalize("NFKC").trim().toLowerCase()}`, 1]));
    const words = [...segmenter.segment((video.title ?? "").slice(0, 120).normalize("NFKC").toLowerCase())]
      .filter(({ segment, isWordLike }) => isWordLike && segment.length >= 2 && /\p{L}/u.test(segment) && !genericWords.has(segment))
      .slice(0, 10);
    for (const { segment } of words) topic[`word:${segment}`] = 0.5;
    if (section !== "其他") topic[`section:${section}`] = 0.85;
    const title = (video.title ?? "").normalize("NFKC").toLowerCase();
    const works = globalThis.biliYearsKeywords?.workNames(video) ??
      [...title.matchAll(/《([^《》]{2,32})》/g)].slice(0, 4).map(match => match[1].trim());
    const purpose = Object.keys(purposes).filter(name => purposes[name].test(title));
    const styleTerms = Object.entries(topic).filter(([key]) => !key.startsWith("section:"))
      .filter(([key]) => !genericWords.has(key.slice(key.indexOf(":") + 1)))
      .slice(0, 12);
    const topicStyle = Object.fromEntries(styles.flatMap(style =>
      styleTerms.map(([key, value]) => [`${style}:${key}`, value])));
    const vector = {
      section, styles,
      topic: normalize(topic),
      work: normalize(Object.fromEntries(works.map(work => [work, 1]))),
      purpose: normalize(Object.fromEntries(purpose.map(name => [`${section}:${name}`, 1]))),
      topicStyle: normalize(topicStyle),
      style: normalize(Object.fromEntries(styles.map(name => [name, 1]))),
      music: normalize(Object.fromEntries((video.music ?? []).map(track => [track.id, 1]))),
      creator: video.creatorId ? { [video.creatorId]: 1 } : {}
    };
    featureCache.set(video, vector);
    return vector;
  }

  function collect(bank, video, weight, quickSkip = false) {
    if (!weight) return;
    const vector = features(video);
    if (quickSkip ? !Object.keys(vector.topicStyle).length :
      !channels.some(channel => Object.keys(vector[channel]).length)) return;
    const key = `${vector.section}:${vector.styles[0] ?? ""}`;
    if (!bank.has(key)) bank.set(key, {
      section: vector.section, styles: new Set(), positive: 0, negative: 0, skips: 0,
      liked: {}, disliked: {}, creatorEvidence: new Map()
    });
    const prototype = bank.get(key);
    if (!quickSkip) for (const style of vector.styles) prototype.styles.add(style);
    const count = weight > 0 ? "positive" : "negative";
    const target = weight > 0 ? prototype.liked : prototype.disliked;
    const strength = Math.abs(weight);
    if (quickSkip) prototype.skips += strength;
    else prototype[count] += strength;
    const author = Object.keys(vector.creator)[0] ?? video.creator;
    const repeated = weight > 0 && author ? prototype.creatorEvidence.get(author) ?? 0 : 0;
    if (weight > 0 && author) prototype.creatorEvidence.set(author, repeated + strength);
    for (const channel of channels) {
      if (quickSkip && channel !== "topicStyle") continue;
      const entries = Object.entries(vector[channel]);
      if (!entries.length) continue;
      const state = target[channel] ??= { mass: 0, vector: {} };
      const amount = ["style", "purpose", "topicStyle", "music"].includes(channel) ? strength / (1 + 0.5 * repeated) : strength;
      state.mass += amount;
      for (const [property, value] of entries) state.vector[property] = (state.vector[property] ?? 0) + amount * value;
    }
  }

  function bankSize(bank) {
    return [...bank.values()].reduce((total, item) => total + item.positive + 0.4 * (item.negative + item.skips), 0);
  }

  function strongest(bank) {
    return [...bank.values()].sort((left, right) =>
      Math.max(right.positive, right.negative + right.skips) - Math.max(left.positive, left.negative + left.skips)).slice(0, 8);
  }

  function affinity(vector, prototype) {
    const directional = side => {
      let score = 0;
      for (const channel of channels) {
        const entry = side[channel];
        const query = Object.entries(vector[channel]);
        if (!entry || !query.length) continue;
        const overlap = query.reduce((sum, [key, value]) => sum + value * (entry.vector[key] ?? 0), 0);
        score += weights[channel] * overlap / (entry.mass + 1.6);
      }
      return score;
    };
    const positive = directional(prototype.liked);
    const negative = directional(prototype.disliked);
    return { positive, negative };
  }

  function scoreBank(video, bank) {
    const vector = features(video);
    let positive = 0;
    let negative = 0;
    for (const prototype of bank) {
      const score = affinity(vector, prototype);
      positive = Math.max(positive, score.positive);
      negative = Math.max(negative, score.negative);
    }
    return positive - 0.72 * negative;
  }

  function decay(time, now, halfLife) {
    return Number.isFinite(time) ? 2 ** (-Math.max(0, now - time) / halfLife) : 1;
  }

  function build({ catalog, favorites = [], history = [], watchLater = [], series = [], feedback = {}, ratings = {}, observations = [], nativeHome = [],
    vertical = false, now = Date.now() }) {
    const known = new Map(catalog.map(video => [video.id, video]));
    const long = new Map();
    const session = new Map();
    const intent = new Map();
    const searchEvidence = new Map();
    const musicTerms = new Map();
    const exactWorks = new Map();
    const workEvidence = new Map();
    const hour = 3600000;
    const day = hour * 24;
    const surface = vertical ? "vertical" : "home";
    const evidence = { engaged: 1.5, skip: -0.25, "native-engaged": 0.55, "native-sustained": 1.05 };
    const observed = new Map();
    for (const item of observations.slice(0, 120)) {
      const weight = evidence[item.kind];
      if (!weight || !Number.isFinite(item.time) || ratings[item.id]?.interest != null) continue;
      const previous = observed.get(item.id);
      if (!previous || (weight > 0 && (weight > evidence[previous.kind] ||
          (weight === evidence[previous.kind] && item.time > previous.time)))) observed.set(item.id, item);
    }
    for (const item of observed.values()) {
      if (item.video?.id !== item.id) continue;
      const cached = known.get(item.id);
      const video = item.video;
      known.set(item.id, cached ? { ...cached, ...video, date: video.date || cached.date,
        tags: [...new Set([...video.tags, ...(cached.tags ?? [])])],
        music: video.music?.length ? video.music : cached.music } : video);
    }
    const asTerm = text => String(text ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    function addSearchEvidence(video, id, weight, verified = false) {
      const { section, topic, work } = features(video);
      if (section === "其他") return;
      const terms = searchEvidence.get(section) ?? new Map();
      searchEvidence.set(section, terms);
      const keywords = [...Object.keys(topic).filter(key => /^(word|tag):/.test(key)).map(key => ({
        text: key.slice(key.indexOf(":") + 1), field: key.startsWith("tag:") ? "tag" : "title"
      })), ...Object.keys(work).map(text => ({ text, field: "work" })),
        ...(video.music ?? []).map(track => ({ text: track.name, field: "music" }))];
      for (const track of video.music ?? []) {
        const name = asTerm(track.name);
        const ids = musicTerms.get(name) ?? new Set();
        ids.add(track.id);
        musicTerms.set(name, ids);
      }
      for (const { text, field } of keywords) {
        const term = asTerm(text);
        if (genericWords.has(term) || term === asTerm(section) || !validInterestTerm(term)) continue;
        if (field === "work") {
          const names = workEvidence.get(section) ?? new Set();
          names.add(term);
          workEvidence.set(section, names);
        }
        const support = terms.get(term) ?? new Map();
        const fieldWeight = field === "work" || (verified && field === "tag") ? 1.20 : verified && field === "music" ? 1.35 : 1;
        support.set(id, Math.max(weight * fieldWeight, support.get(id) ?? 0));
        terms.set(term, support);
      }
    }
    for (const favorite of favorites.slice(0, 36)) {
      if (ratings[favorite.id]?.interest != null) continue;
      const video = known.get(favorite.id) ?? favorite;
      collect(long, video, 1.4);
      addSearchEvidence(video, favorite.id, 0.7);
    }
    const accountIntent = new Map();
    for (const video of watchLater.slice(0, 16)) accountIntent.set(video.id, { video, weight: 0.52 });
    for (const video of history.slice(0, 24)) {
      if (now - video.time > 14 * day || !video.strength) continue;
      const weight = video.strength * 0.65 * decay(video.time, now, 5 * day);
      if (weight > (accountIntent.get(video.id)?.weight ?? 0)) accountIntent.set(video.id, { video, weight });
    }
    for (const { video, weight } of accountIntent.values()) {
      if (ratings[video.id]?.interest != null) continue;
      const item = known.get(video.id) ?? video;
      if (!observed.has(video.id)) collect(intent, item, weight);
      addSearchEvidence(item, video.id, weight);
    }
    for (const [index, video] of series.slice(0, 12).entries()) {
      const term = asTerm(video.title);
      if (!validInterestTerm(term) || genericWords.has(term)) continue;
      exactWorks.set(term, 1.15 / (1 + index / 6));
      collect(intent, video, 0.35);
    }
    for (const [id, value] of Object.entries(feedback)) {
      const video = known.get(id);
      if (video && !observed.has(id) && ratings[id]?.interest == null) collect(long, video, Math.sign(value) * 0.22);
    }
    for (const [id, rating] of Object.entries(ratings)) {
      const video = known.get(id);
      if (!video || !rating.interest) continue;
      const weight = 1.6 * Math.max(-2, Math.min(2, rating.interest));
      const durableWeight = weight * decay(rating.time, now, 90 * day);
      collect(long, video, durableWeight);
      if (durableWeight > 0) addSearchEvidence(video, id, Math.min(1.2, durableWeight));
      if (rating.surface === surface && now - rating.time <= 6 * hour) collect(session, video, weight * decay(rating.time, now, 2 * hour));
    }
    const watched = [];
    for (const item of observed.values()) {
      const native = item.kind.startsWith("native-");
      const video = known.get(item.id) ?? (native && item.title ? { title: item.title, tags: [], date: "" } : null);
      if (!video) continue;
      const baseWeight = evidence[item.kind];
      const watchedShare = native && item.duration > 0 && Number.isFinite(item.seconds)
        ? Math.min(1, Math.max(0, item.seconds / item.duration)) : 0;
      const weight = baseWeight * (1 + 0.20 * watchedShare);
      const isSkip = item.kind === "skip";
      if (!isSkip && !native) collect(long, video, weight * decay(item.time, now, 45 * day) * (item.surface === surface ? 1 : 0.45));
      if ((native || item.surface === surface) && now - item.time <= 6 * hour) {
        collect(session, video, weight * decay(item.time, now, 2 * hour) * (item.surface === surface ? 1 : 0.55), isSkip);
      }
      if (weight > 0 && now - item.time <= 6 * hour) {
        if (item.surface === surface) watched.push({ item, video, vector: features(video) });
        addSearchEvidence(video, item.id, weight * decay(item.time, now, 2 * hour), item.video?.id === item.id);
      }
    }
    const trail = new Map();
    const decayWindow = 25 * 60_000;
    watched.sort((left, right) => left.item.time - right.item.time);
    for (let index = 1; index < watched.length; index++) {
      const from = watched[index - 1];
      const to = watched[index];
      if (to.item.time - from.item.time > decayWindow ||
          from.item.kind.startsWith("native-") !== to.item.kind.startsWith("native-") ||
          from.item.period !== to.item.period) continue;
      const weight = decay(to.item.time, now, 2 * hour);
      const sharedWork = Object.keys(to.vector.work).filter(name => Object.hasOwn(from.vector.work, name));
      const fromAuthor = from.video.creatorId || from.video.creator;
      const toAuthor = to.video.creatorId || to.video.creator;
      const differentWorks = Object.keys(from.vector.work).length && Object.keys(to.vector.work).length && !sharedWork.length;
      const independent = differentWorks && fromAuthor && toAuthor && fromAuthor !== toAuthor;
      const signals = sharedWork.map(name => [`work:${name}`, 0.50]);
      for (const name of sharedWork) {
        for (const purpose of Object.keys(to.vector.purpose).filter(key => Object.hasOwn(from.vector.purpose, key))) {
          signals.push([`work-purpose:${name}:${purpose}`, 0.65]);
        }
      }
      if (independent) {
        for (const style of to.vector.styles.filter(style => from.vector.styles.includes(style))) signals.push([`style:${style}`, 0.32]);
        for (const id of Object.keys(to.vector.music).filter(id => Object.hasOwn(from.vector.music, id))) signals.push([`music:${id}`, 0.35]);
      }
      for (const [key, strength] of signals) trail.set(key, Math.min(1, (trail.get(key) ?? 0) + strength * weight));
    }
    const durable = strongest(long);
    const recent = strongest(session);
    const accountBank = strongest(intent);
    const intentMass = bankSize(intent);
    const confidence = Math.min(1, (bankSize(long) + 0.35 * bankSize(session) + Math.min(1.4, 0.25 * intentMass)) / 4);
    const currentShare = Math.min(0.55, bankSize(session) / (bankSize(session) + 2));
    const intentShare = Math.min(0.35, intentMass / (intentMass + 4));
    const sections = {};
    const styles = {};
    const sectionStyles = {};
    for (const prototype of [...durable, ...recent, ...accountBank]) {
      const strength = Math.max(-2, Math.min(2, 0.55 * prototype.positive - 0.35 * prototype.negative));
      if (!strength) continue;
      if (prototype.section !== "其他") sections[prototype.section] = (sections[prototype.section] ?? 0) + strength;
      for (const style of prototype.styles) {
        styles[style] = (styles[style] ?? 0) + strength;
        if (prototype.section === "其他") continue;
        const withinSection = sectionStyles[prototype.section] ??= {};
        withinSection[style] = (withinSection[style] ?? 0) + strength;
      }
    }
    for (const [index, item] of nativeHome.slice(0, 12).entries()) {
      const section = classify({ title: item.title, tags: [], date: "" }).section;
      if (section !== "其他") sections[section] = (sections[section] ?? 0) + 0.12 / (1 + index / 6);
    }
    const searchTerms = Object.fromEntries([...searchEvidence].flatMap(([section, terms]) => {
      const ranked = [...terms].flatMap(([term, support]) => {
        const score = [...support.values()].reduce((sum, value) => sum + value, 0);
        return support.size >= 2 && score >= 1 ? [{ term, score }] : [];
      }).sort((left, right) => right.score - left.score);
      return ranked.length ? [[section, ranked[0].term]] : [];
    }));
    if (exactWorks.size) searchTerms["动画影视"] ??= exactWorks.keys().next().value;
    const searchKinds = Object.fromEntries(Object.entries(searchTerms).map(([section, term]) => [
      section, exactWorks.has(term) || workEvidence.get(section)?.has(term) ? "work" : musicTerms.has(term) ? "bgm" : "topic"
    ]));
    const searchMusicIds = Object.fromEntries(Object.entries(searchTerms).flatMap(([section, term]) => {
      const ids = musicTerms.get(term);
      return searchKinds[section] === "bgm" && ids?.size === 1 ? [[section, ids.values().next().value]] : [];
    }));
    const workMatches = [...exactWorks].map(([term, weight]) => ({
      match: globalThis.biliYearsKeywords.matcher([term]), weight
    }));
    return {
      confidence, sections, styles, sectionStyles, searchTerms, searchKinds, searchMusicIds,
      score(video) {
        const learned = (1 - currentShare) * scoreBank(video, durable) + currentShare * scoreBank(video, recent);
        return (1 - intentShare) * learned + intentShare * scoreBank(video, accountBank);
      },
      pathAffinity(video) {
        if (!trail.size) return 0;
        const vector = features(video);
        return Math.max(0,
          ...Object.keys(vector.work).flatMap(name => [
            trail.get(`work:${name}`) ?? 0,
            ...Object.keys(vector.purpose).map(purpose => trail.get(`work-purpose:${name}:${purpose}`) ?? 0)
          ]),
          ...vector.styles.map(style => trail.get(`style:${style}`) ?? 0),
          ...Object.keys(vector.music).map(id => trail.get(`music:${id}`) ?? 0));
      },
      workAffinity(video) {
        return Math.min(1, Math.max(0, ...workMatches.map(({ match, weight }) => match(video) >= 0.9 ? weight : 0)));
      }
    };
  }

  globalThis.biliYearsInterestProfile = { build, observationPrefix };
})();
