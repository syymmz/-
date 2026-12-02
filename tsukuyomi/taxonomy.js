(() => {
  const sections = {
    "游戏": { pattern: /游戏|电竞|电子竞技|单机|手游|网游|原神|王者荣耀|\bCSGO\b|实机演示/i,
      queries: ["游戏高能集锦", "游戏踩点混剪", "游戏整活", "游戏 实况解说"], broad: "游戏 高能" },
    "动画影视": { pattern: /动画|动漫|国创|番剧|影视|奥特曼|电影|电视剧|(?<!音)\bMAD\b|\bAMV\b/i,
      queries: ["动画手书", "动画AMV", "影视混剪", "新番导视"], broad: "动画 二创" },
    "鬼畜娱乐": { pattern: /鬼畜|搞笑|娱乐|整活|名梗|雷霆嘎巴|歪嘴赘婿|人力调教|人力\s*vocaloid|音\s*MAD/i,
      queries: ["鬼畜调教", "搞笑二创", "名场面剪辑", "人力VOCALOID"], broad: "鬼畜 名场面" },
    "舞蹈": { pattern: /舞蹈|宅舞|翻跳|韩舞|舞见/i,
      queries: ["宅舞翻跳", "舞蹈竖屏", "踩点换装", "舞蹈 练习室"], broad: "宅舞 翻跳" },
    "音乐": { pattern: /音乐|翻唱|演奏|乐器|乐评|音MAD|\bREMIX\b|\bBGM\b/i,
      queries: ["歌曲翻唱", "音乐remix", "吉他弹唱", "音乐 现场版"], broad: "音乐 翻唱" },
    "生活": { pattern: /生活|日常|美食|宠物|萌宠|\bvlog\b/i,
      queries: ["日常vlog", "美食日常", "萌宠搞笑", "生活 记录"], broad: "日常 记录" },
    "运动": { pattern: /体育|篮球|足球|羽毛球|乒乓球|跑酷|骑行|田径|\bNBA\b/i,
      queries: ["篮球 比赛集锦", "羽毛球 比赛", "骑行 记录", "跑酷 训练"], broad: "运动 比赛" },
    "手工": { pattern: /手工|折纸|羊毛毡|黏土|粘土|木工|模型制作|模型组装/i,
      queries: ["折纸 教程", "羊毛毡 制作", "模型 组装", "木工 制作"], broad: "手工 制作" },
    "知识科技": { pattern: /科技|知识|科普|数码|教程|科学|评测/i,
      queries: ["数码评测", "科普动画", "生活科普", "科技 原理演示"], broad: "科普 解说" }
  };

  const editStyles = {
    "踩点": [/踩点|卡点|节奏剪辑|鼓点剪辑/i, "节奏剪辑"],
    "鬼畜调教": [/鬼畜|人力\s*vocaloid|音\s*MAD|人力调教/i, "人力调教"],
    "混剪": [/混剪|群像剪辑|\bAMV\b|(?<!音)\bMAD\b|\bFMV\b/i, "混剪"],
    "集锦": [/集锦|名场面(?:合集|剪辑)?|高光合集/i, "名场面合集"],
    "变装转场": [/换装|变装|转场剪辑|卡点转场/i, "变装"],
    "翻跳": [/翻跳|宅舞|舞蹈翻拍|舞蹈复刻/i, "翻跳"],
    "混音": [/\bremix\b|混音|混音改编/i, "混音"],
    "手书": [/手书|手绘动画|同人动画短片/i, "手绘动画"],
    "模仿二创": [/恶搞|模仿秀|模仿二创|整活二创|山寨版/i, "恶搞模仿"],
    "解说": [/解说|盘点|剧情解析|旁白解读/i, "解析"],
    "日常记录": [/\bvlog\b|日常记录|生活记录|生活纪实/i, "生活记录"],
    "翻唱": [/翻唱|弹唱|\bcover\b/i, "翻唱"],
    "导视": [/新番导视|新番推荐|追番指南|番剧导视/i, "追番指南"],
    "评测": [/评测|开箱实测|上手体验/i, "上手体验"]
  };
  const methods = Object.fromEntries(Object.entries(editStyles).map(([name, [pattern]]) => [name, pattern]));

  function searchFormat(query) {
    const entry = Object.entries(editStyles).find(([, [pattern]]) => pattern.test(query));
    return entry ? { style: entry[0], alternate: entry[1][1] } : null;
  }
  const cache = new WeakMap();
  const discoveryCooldown = 6 * 60 * 60 * 1000;
  const launchYear = 2009;

  function availableYears(now = Date.now()) {
    const current = new Date(now + 8 * 3600000).getUTCFullYear();
    return Array.from({ length: Math.max(0, current - launchYear + 1) }, (_, index) => String(current - index));
  }

  function monthsFor(year, now = Date.now()) {
    const today = new Date(now + 8 * 3600000);
    const current = today.getUTCFullYear();
    if (!/^\d{4}$/.test(year) || Number(year) < launchYear || Number(year) > current) return [];
    const first = Number(year) === launchYear ? 6 : 1;
    const last = Number(year) === current ? today.getUTCMonth() + 1 : 12;
    return Array.from({ length: last - first + 1 }, (_, index) => first + index);
  }

  function periodKey(year, month) {
    return year && month ? `${year}-${String(month).padStart(2, "0")}` : year;
  }

  function periodLabel(year, month) {
    return month ? `${year} 年 ${month} 月` : `${year} 年`;
  }

  function discoveryPrefix(year, vertical) {
    return `bili-years-discovery-v2:${year}:${vertical ? "vertical" : "home"}:`;
  }

  function discoveryFresh(record, now = Date.now()) {
    if (typeof record === "number") return now - record < 20 * 60_000;
    if (!record || !Number.isFinite(record.time)) return false;
    const ttl = record.status === "filled" ? discoveryCooldown : record.status === "empty" ? 30 * 60_000 : 5 * 60_000;
    return now - record.time < ttl;
  }

  function validInterestTerm(term) {
    return typeof term === "string" && term.length >= 2 && term.length <= 26 &&
      /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+){0,3}$/u.test(term) && /\p{L}/u.test(term);
  }

  function scan(text) {
    return Object.keys(sections).find(name => sections[name].pattern.test(text));
  }

  function classify(video) {
    if (cache.has(video)) return cache.get(video);
    const tags = video.tags ?? [];
    const metadata = [video.title, ...tags, video.platformSection].filter(Boolean).join(" ");
    const section = (Object.hasOwn(sections, video.section) && video.section) ||
      scan(video.platformSection ?? "") || tags.map(scan).find(Boolean) || scan(metadata) || "其他";
    const styles = Object.keys(methods).filter(name => methods[name].test(metadata));
    const category = { section, styles, publishedMonth: Number(video.date.slice(5, 7)) };
    cache.set(video, category);
    return category;
  }

  function matchesEra(video, year, month = 0) {
    const publishedYear = video.date.slice(0, 4);
    if (month) {
      const period = periodKey(year, month);
      return video.date.startsWith(`${period}-`) || Boolean(video.date.slice(0, 7) < period && video.eraMonths?.includes(period));
    }
    return publishedYear === year || Boolean(publishedYear < year &&
      (video.eraYears?.includes(year) || video.eraMonths?.some(period => period.startsWith(`${year}-`))));
  }

  function buckets(catalog, year, vertical = false) {
    const groups = new Map();
    for (const video of catalog) {
      if (!matchesEra(video, year) || (vertical && !video.vertical)) continue;
      const { section, publishedMonth } = classify(video);
      const month = video.date.startsWith(`${year}-`) ? publishedMonth : 0;
      if (!groups.has(section)) groups.set(section, new Map());
      const months = groups.get(section);
      if (!months.has(month)) months.set(month, []);
      months.get(month).push(video);
    }
    return groups;
  }

  function discoveryPlan(catalog, { year, month: selectedMonth = 0, vertical, ratings, feedback, attempted, profile }) {
    const groups = buckets(catalog, year, vertical);
    const affinities = new Map();
    const styleAffinities = new Map();
    const monthAuthors = new Map();
    for (const months of groups.values()) for (const [month, videos] of months) {
      if (!month) continue;
      if (!monthAuthors.has(month)) monthAuthors.set(month, new Set());
      for (const video of videos) {
        const author = video.creatorId || video.creator;
        if (author) monthAuthors.get(month).add(author);
      }
    }
    for (const video of catalog) {
      if (!matchesEra(video, year)) continue;
      const rating = ratings[video.id]?.interest;
      const weight = rating == null ? (feedback[video.id] > 0 ? 0.25 : 0) : rating;
      if (!weight) continue;
      const { section, styles } = classify(video);
      affinities.set(section, (affinities.get(section) ?? 0) + weight);
      for (const style of styles) styleAffinities.set(style, (styleAffinities.get(style) ?? 0) + weight);
    }
    const plan = [];
    const cold = 1 - (profile?.confidence ?? 0);
    for (const [index, [section, config]] of Object.entries(sections).entries()) {
      const months = groups.get(section);
      const affinity = Math.max(-2, Math.min(2,
        0.55 * (affinities.get(section) ?? 0) + 0.65 * (profile?.sections[section] ?? 0)));
      const recentSearches = [...attempted].filter(key => key.startsWith(`${section}:`)).length;
      const term = profile?.searchTerms?.[section];
      const preferredQueries = config.queries.map(query => ({
        query, affinity: Object.entries(methods).reduce((sum, [style, pattern]) =>
          sum + (pattern.test(query) ? (styleAffinities.get(style) ?? 0) * 0.70 + (profile?.styles?.[style] ?? 0) * 0.30 +
            (profile?.sectionStyles?.[section]?.[style] ?? 0) * 0.75 : 0), 0)
      })).filter(item => item.affinity > 0).sort((left, right) => right.affinity - left.affinity);
      for (const month of monthsFor(year)) {
        if (selectedMonth && month !== selectedMonth) continue;
        const key = `${section}:${month}`;
        const entries = months?.get(month) ?? [];
        const count = entries.length;
        const authors = new Set(entries.map(video => video.creatorId || video.creator).filter(Boolean)).size;
        const needsGeneral = !attempted.has(key) && (count < 4 || authors < 3);
        const interestKey = `interest:${section}:${month}`;
        const needsInterest = validInterestTerm(term) && !attempted.has(interestKey);
        if (!needsGeneral && !needsInterest) continue;
        const coveredMethods = new Set(entries.flatMap(video => classify(video).styles));
        const queries = config.queries.map((query, offset) => ({
          query, score: (preferredQueries.find(item => item.query === query)?.affinity ?? 0) * (1 - 0.65 * cold) +
            cold * Object.entries(methods).filter(([style, pattern]) => pattern.test(query) && !coveredMethods.has(style)).length * 0.30 +
            0.01 * ((month + index + offset) % config.queries.length)
        }));
        const spread = (month + index * 4) % 12;
        const query = queries.sort((left, right) => right.score - left.score)[0].query;
        const supply = Math.min(count, 4) * 0.45 + Math.min(authors, 3) * 0.35;
        const monthSupply = selectedMonth ? 0 : (0.09 + 0.10 * cold) * Math.min(monthAuthors.get(month)?.size ?? 0, 4);
        const repeatedSection = (0.15 + 0.20 * cold) * recentSearches;
        const score = 2 - supply - monthSupply + 0.6 * affinity - repeatedSection + 0.01 * spread;
        if (needsGeneral) plan.push({ section, month, key, query, score });
        if (needsInterest) plan.push({ section, month, key: interestKey, query, term,
          kind: profile.searchKinds?.[section], musicId: profile.searchMusicIds?.[section], score });
      }
    }
    return plan.sort((left, right) => right.score - left.score);
  }

  function isHighPlay(views) {
    return Number.isFinite(views) && views >= 1_000_000;
  }

  function isWidelySeen(video) {
    return Boolean(video.platformFeatured || video.history?.kind === "weekly") || isHighPlay(video.engagement?.views);
  }

  function trendSearchKey(section, month, kind, feature) {
    if (!["topic", "style", "bgm"].includes(kind) || typeof feature !== "string" || !feature.trim()) return null;
    return `trend:${section}:${kind}:${month}:${feature.trim().toLowerCase()}`;
  }

  function trendStyleQuery(section, style) {
    return Object.hasOwn(sections, section) && Object.hasOwn(editStyles, style)
      ? `${section} ${editStyles[style][1]}` : null;
  }

  function coverage(catalog, vertical) {
    return availableYears().map(year => {
      const eligibleMonths = monthsFor(year);
      const groups = buckets(catalog, year, vertical);
      const videos = [...groups.values()].flatMap(months => [...months.values()].flat());
      const months = new Set(videos.filter(video => video.date.startsWith(`${year}-`)).map(video => classify(video).publishedMonth));
      const authors = new Set(videos.map(video => video.creatorId || video.creator).filter(Boolean));
      return { year, videos: videos.length, authors: authors.size, months: months.size, eligibleMonths: eligibleMonths.length };
    });
  }

  globalThis.biliYearsTaxonomy = {
    sections, classify, matchesEra, buckets, discoveryPlan, discoveryPrefix, discoveryCooldown, discoveryFresh,
    availableYears, monthsFor, periodKey, periodLabel, coverage, validInterestTerm, searchFormat, isHighPlay, isWidelySeen, trendSearchKey, trendStyleQuery
  };
})();
