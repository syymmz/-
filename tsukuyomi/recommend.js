(() => {
  const featureCache = new WeakMap();
  const { classify, matchesEra, buckets, sections, validInterestTerm, isWidelySeen, trendSearchKey, trendStyleQuery } = globalThis.biliYearsTaxonomy;
  const chains = globalThis.biliYearsChains;
  const historySimulation = globalThis.biliYearsHistory;
  const { sharesMusic } = globalThis.biliYearsMedia;

  function normalize(vector) {
    const entries = Object.entries(vector);
    const length = Math.hypot(...Object.values(vector));
    return length ? Object.fromEntries(entries.map(([key, value]) => [key, value / length])) : {};
  }

  function similarity(entries, vector) {
    let score = 0;
    for (const [key, value] of entries) score += value * (vector[key] ?? 0);
    return score;
  }

  function reciprocalFusion(candidates, channels) {
    const k = 12;
    const scores = new Map();
    let totalWeight = 0;
    for (const { signal, weight } of channels) {
      if (weight <= 0) continue;
      const ranked = candidates.map(candidate => ({ id: candidate.video.id, value: candidate[signal] }))
        .filter(item => item.value > 0).sort((left, right) => right.value - left.value);
      if (!ranked.length) continue;
      totalWeight += weight;
      let position = 1;
      for (const [index, item] of ranked.entries()) {
        if (index && item.value !== ranked[index - 1].value) position = index + 1;
        const contribution = weight * (k + 1) / (k + position);
        scores.set(item.id, (scores.get(item.id) ?? 0) + contribution);
      }
    }
    return id => totalWeight ? (scores.get(id) ?? 0) / totalWeight : 0;
  }

  const creatorKey = video => video.creatorId || video.creator;

  function features(video) {
    if (featureCache.has(video)) return featureCache.get(video);
    const tags = Object.fromEntries(video.tags.map(tag => [`tag:${tag}`, 1]));
    const { section, styles } = classify(video);
    const raw = { ...tags };
    if (section !== "其他") raw[`section:${section}`] = 0.65;
    if (video.creator) raw[`creator:${video.creator}`] = 0.7;
    const unit = normalize(raw);
    const styleUnit = normalize(Object.fromEntries(styles.map(style => [style, 1])));
    const vector = { raw, unit, entries: Object.entries(unit), tags: Object.entries(normalize(tags)), styles: Object.entries(styleUnit) };
    featureCache.set(video, vector);
    return vector;
  }

  // Compare distinct creators within a section so one prolific uploader cannot create a trend.
  function monthlyTrends(grouped, collect) {
    const signatures = new Map();
    for (const [section, months] of grouped) {
      const yearly = new Map();
      let exposures = 0;
      const periods = [];
      for (const [month, videos] of months) {
        if (!month) continue;
        const creators = new Set();
        const counts = new Map();
        const items = [];
        for (const video of videos) {
          const category = classify(video);
          const styles = new Set(category.styles.map(style => style.toLowerCase()));
          const topics = video.tags.map(tag => tag.trim().toLowerCase()).filter(tag =>
            tag.length >= 2 && tag !== category.section.toLowerCase() && !styles.has(tag));
          const axes = [
            topics.map(tag => "topic:" + tag),
            [...styles].map(style => "style:" + style),
            (video.music ?? []).filter(track => globalThis.biliYearsMedia.isMusicId(track.id)).map(track => "music:" + track.id)
          ];
          items.push({ video, axes });
          const creator = creatorKey(video);
          if (!creator) continue;
          creators.add(creator);
          for (const key of axes.flat()) {
            if (!counts.has(key)) counts.set(key, new Set());
            counts.get(key).add(creator);
          }
        }
        for (const [key, authors] of counts) yearly.set(key, (yearly.get(key) ?? 0) + authors.size);
        exposures += creators.size;
        periods.push({ month, items, counts, size: creators.size });
      }
      for (const { month, items, counts, size } of periods) {
        const outside = exposures - size;
        if (size < 3 || outside < 4) continue;
        const lifts = new Map();
        for (const [key, authors] of counts) {
          if (authors.size < 2) continue;
          const baseline = (yearly.get(key) - authors.size + 1) / (outside + 2);
          lifts.set(key, Math.max(0, (authors.size - size * baseline) / (size + 6)));
        }
        collect?.(section, month, lifts, items);
        for (const { video, axes } of items) {
          const signals = axes.map(keys => Math.max(0, ...keys.map(key => lifts.get(key) ?? 0)));
          const strongest = Math.max(...signals);
          signatures.set(video.id, 0.5 * strongest + 0.16 * signals[0] + 0.19 * signals[1] + 0.15 * signals[2]);
        }
      }
    }
    return signatures;
  }

  function engagementSignals(groups) {
    const scores = new Map();
    const medianRate = (videos, minimum) => {
      const rates = videos.filter(video => video.engagement?.views >= 300)
        .map(video => video.engagement.positive / video.engagement.views)
        .filter(rate => rate >= 0 && Number.isFinite(rate)).sort((left, right) => left - right);
      return rates.length >= minimum ? rates[Math.floor(rates.length / 2)] : null;
    };
    for (const months of groups.values()) {
      const yearPrior = medianRate([...months].filter(([month]) => month).flatMap(([, videos]) => videos), 6);
      for (const [month, videos] of months) {
        if (!month) continue;
        const baseline = medianRate(videos, 4) ?? yearPrior;
        if (baseline == null) continue;
        for (const video of videos) {
          const { views, positive } = video.engagement ?? {};
          if (!Number.isFinite(views) || views <= 0 || !Number.isFinite(positive) || positive < 0) continue;
          const posterior = (positive + 2000 * baseline) / (views + 2000);
          scores.set(video.id, Math.tanh((posterior - baseline) / Math.max(0.005, baseline)));
        }
      }
    }
    return scores;
  }

  function populationModel(statistics, liked, scopeWeight) {
    const { distinctUsers, positiveRate, items, neighbors } = statistics ?? {};
    if (!Number.isSafeInteger(distinctUsers) || distinctUsers <= 100) return null;

    const additionalUsers = distinctUsers - 100;
    const confidence = scopeWeight * additionalUsers / (additionalUsers + 2000);
    const qualityWeight = positiveRate > 0 && positiveRate < 1 && items ? 0.08 * confidence : 0;
    const affinities = new Map();
    let matchedSeeds = 0;
    for (const id of liked.slice(-30)) {
      const edges = neighbors?.[id];
      if (!Array.isArray(edges)) continue;
      let matched = false;
      for (const edge of edges.slice(0, 50)) {
        if (!edge || typeof edge.id !== "string" || edge.id === id || !(edge.similarity > 0 && edge.similarity <= 1) ||
            !Number.isSafeInteger(edge.sharedUsers) || edge.sharedUsers < 10 || edge.sharedUsers > distinctUsers) continue;
        const similarity = edge.similarity * edge.sharedUsers / (edge.sharedUsers + 100);
        affinities.set(edge.id, Math.max(affinities.get(edge.id) ?? 0, similarity));
        matched = true;
      }
      if (matched) matchedSeeds++;
    }
    const collaborativeWeight = 0.16 * confidence * matchedSeeds / (matchedSeeds + 3);

    return id => {
      let qualityAdjustment = 0;
      const { impressions, positives } = items?.[id] ?? {};
      if (qualityWeight && Number.isSafeInteger(impressions) && impressions >= 30 && impressions <= distinctUsers &&
          Number.isSafeInteger(positives) && positives >= 0 && positives <= impressions) {
        const posterior = (positives + 250 * positiveRate) / (impressions + 250);
        const relativeChange = (posterior - positiveRate) / Math.max(0.05, positiveRate);
        qualityAdjustment = Math.max(-1, Math.min(1, relativeChange));
      }
      return qualityWeight * qualityAdjustment + collaborativeWeight * (affinities.get(id) ?? 0);
    };
  }

  function relatedRecall(neighborhoods, watched, now = Date.now()) {
    const scores = new Map();
    for (const [seed, { time, links, author, works = [] }] of neighborhoods ?? []) {
      if (now - time > 30 * 60_000) continue;
      const engagedAt = watched.get(seed);
      const confirmed = engagedAt != null && now - engagedAt <= 30 * 60_000;
      const decay = 2 ** (-Math.max(0, now - (confirmed ? engagedAt : time)) / 600_000);
      const seenLinks = new Set();
      for (const { id, weight } of links) {
        if (id === seed || seenLinks.has(id) || !(weight > 0)) continue;
        seenLinks.add(id);
        const score = scores.get(id) ?? { confirmed: [], preview: 0 };
        const value = Math.min(1, weight) * decay;
        if (confirmed) {
          score.confirmed.push({ value, author, works });
        } else score.preview = Math.max(score.preview, value);
        scores.set(id, score);
      }
    }
    return new Map([...scores].map(([id, { confirmed, preview }]) => {
      confirmed.sort((left, right) => right.value - left.value);
      const strongest = confirmed[0]?.value ?? 0;
      const authors = new Set();
      const worksSeen = new Set();
      let support = 0;
      for (const [index, edge] of confirmed.entries()) {
        if ((edge.author && authors.has(edge.author)) || edge.works.some(work => worksSeen.has(work))) continue;
        if (edge.author) authors.add(edge.author);
        for (const work of edge.works) worksSeen.add(work);
        if (index) support += edge.value;
      }
      return [id, Math.max(0.18 * preview, Math.min(1, strongest + 0.20 * support))];
    }));
  }

  function rank(catalog, { year, month: selectedMonth = 0, vertical, interests = [], follows = [], feedback = {}, shown = [], statistics,
    ratings = {}, account, simulateHistory = true, nativeHome = [], nativeHints = new Map(), userProfile, limit = Infinity, excluded = [] }) {
    if (limit <= 0) return [];
    const seen = new Set([...shown, ...excluded]);
    const profile = Object.fromEntries(interests.map(tag => [`tag:${tag}`, 2]));
    const styleProfile = {};
    const musicProfile = new Map();
    const nativeSections = new Map();
    for (const [index, item] of nativeHome.entries()) {
      const section = classify({ title: item.title, tags: [], date: "" }).section;
      if (section !== "其他") nativeSections.set(section, (nativeSections.get(section) ?? 0) + 1 / (1 + index / 8));
    }
    const homeScale = Math.max(1, ...nativeSections.values());
    const accountProfile = {};
    const accountStyles = {};
    const followedIds = new Set(account?.follows?.map(author => author.id));
    const followedNames = new Set(account?.follows?.map(author => author.name));
    const favoriteIds = new Set(account?.favorites?.map(video => video.id));
    for (const favorite of account?.favorites ?? []) {
      const vector = features(favorite);
      for (const [tag, value] of Object.entries(vector.raw)) accountProfile[tag] = (accountProfile[tag] ?? 0) + value;
      for (const [style, value] of vector.styles) accountStyles[style] = (accountStyles[style] ?? 0) + value;
    }
    const eraVotes = {};
    const eraRating = rating => !selectedMonth || !rating?.eraMonth || rating.eraMonth === selectedMonth ? rating?.era : undefined;
    let interestEvidence = interests.length;
    const historicalProfile = simulateHistory ? historySimulation.profileFor(year, selectedMonth) : null;
    const surfaceStats = statistics?.[year]?.[vertical ? "vertical" : "home"];
    const monthStats = selectedMonth ? surfaceStats?.months?.[selectedMonth] : null;
    const hasMonthCohort = Number.isSafeInteger(monthStats?.distinctUsers) && monthStats.distinctUsers > 100;
    const cohort = hasMonthCohort ? monthStats : surfaceStats;
    const yearVideos = catalog.filter(video => matchesEra(video, year));
    for (const video of yearVideos) {
      const rating = ratings[video.id];
      const interest = rating?.interest == null ? feedback[video.id] : rating.interest * 2;
      const era = eraRating(rating);
      if (!interest && !era) continue;
      const vector = features(video);
      if (interest) interestEvidence += rating?.interest == null ? 0.25 : Math.abs(rating.interest);
      if (interest) for (const [key, value] of Object.entries(vector.raw)) {
        profile[key] = (profile[key] ?? 0) + value * interest;
      }
      if (interest) for (const [style, value] of vector.styles) {
        styleProfile[style] = (styleProfile[style] ?? 0) + value * interest;
      }
      if (interest) for (const track of video.music ?? []) {
        musicProfile.set(track.id, (musicProfile.get(track.id) ?? 0) + interest);
      }
      if (era) for (const [key, value] of vector.tags) {
        eraVotes[key] = (eraVotes[key] ?? 0) + value * era;
      }
    }

    const profileUnit = normalize(profile);
    const styleUnit = normalize(styleProfile);
    const accountUnit = normalize(accountProfile);
    const accountStyleUnit = normalize(accountStyles);
    const hasStylePreference = Object.keys(styleUnit).length > 0;
    const interestConfidence = Math.max(Math.min(1, interestEvidence / 3), userProfile?.confidence ?? 0);
    const interestWeight = 0.30 + 0.35 * interestConfidence;
    const eraWeight = 0.35 + 0.12 * (1 - interestConfidence);
    const yearIds = cohort?.neighbors ? new Set(yearVideos.filter(video =>
      !hasMonthCohort || matchesEra(video, year, selectedMonth)).map(video => video.id)) : null;
    const liked = yearIds ? [...new Set([...Object.keys(feedback), ...Object.keys(ratings)])]
      .filter(id => (ratings[id]?.interest ?? feedback[id]) > 0 && yearIds.has(id)) : [];
    const population = populationModel(cohort, liked, selectedMonth && !hasMonthCohort ? 0.35 : 1);
    const recentVideos = shown.slice(-3).map(id => catalog.find(video => video.id === id)).filter(Boolean);
    const recent = recentVideos.map(features);
    const recentMonths = recentVideos.map(video => video.date.startsWith(`${year}-`) ? classify(video).publishedMonth : 0);
    const grouped = buckets(catalog, year, vertical);
    const signatures = monthlyTrends(vertical ? buckets(catalog, year, false) : grouped);
    const history = historySimulation.ranking(historicalProfile, year, selectedMonth);
    const annualHistory = !selectedMonth && simulateHistory ? new Map() : null;
    function historicalSignal(video, month) {
      if (history) return history.identify(video);
      if (!annualHistory || !month) return undefined;
      if (!annualHistory.has(month)) {
        annualHistory.set(month, historySimulation.ranking(historySimulation.profileFor(year, month), year, month));
      }
      return annualHistory.get(month)?.identify(video);
    }
    const quality = history || interestConfidence < 0.5 ? new Map() : engagementSignals(grouped);
    const recentTrail = recentVideos.map((video, index) => ({
      video, link: chains.match(video), historical: historicalSignal(video, recentMonths[index]), category: classify(video)
    }));
    const chainCoverage = new Map();
    const openingSections = new Set(recentVideos.map(video => classify(video).section));
    const openingIds = new Set(shown.slice(0, 8));
    let openingHits = yearVideos.filter(video => openingIds.has(video.id) && isWidelySeen(video)).length;
    const openingStyles = new Set(recentVideos.flatMap(video => classify(video).styles));
    const eraExploration = Number(year) <= 2013 ? 1.35 : 1;
    const exploration = eraExploration * (1 - interestConfidence) * (account?.favorites?.length ? 0.65 : 1);
    const candidates = [...grouped.values()].flatMap(months => [...months].flatMap(([month, videos]) =>
      videos.map(video => ({ video, month }))))
      .filter(({ video }) => matchesEra(video, year, selectedMonth) && !seen.has(video.id) &&
        (ratings[video.id]?.interest != null || feedback[video.id] !== -2))
      .map(({ video, month }) => {
        const vector = features(video);
        const followed = video.creatorId ? followedIds.has(video.creatorId) : followedNames.has(video.creator);
        const followBoost = followed ? 0.14 : video.creator && follows.includes(video.creator) ? 0.14 : 0;
        const rating = ratings[video.id];
        const eraSignal = eraRating(rating) ?? Math.max(-2, Math.min(2, similarity(vector.tags, eraVotes)));
        const agePenalty = video.date.startsWith(`${year}-`) ? 0 : 0.05;
        const topicMatch = similarity(vector.entries, profileUnit);
        const styleMatch = similarity(vector.styles, styleUnit);
        const legacyPreference = vector.styles.length && hasStylePreference ? 0.52 * topicMatch + 0.48 * styleMatch : topicMatch;
        const prototypeShare = 0.80 * (userProfile?.confidence ?? 0);
        const preference = (1 - prototypeShare) * legacyPreference + prototypeShare * (userProfile?.score(video) ?? 0);
        const coldStart = (0.12 * similarity(vector.entries, accountUnit) +
          0.15 * similarity(vector.styles, accountStyleUnit) + (favoriteIds.has(video.id) ? 0.05 : 0)) * (1 - 0.65 * interestConfidence);
        const periodTrend = signatures.get(video.id) ?? 0;
        const periodScore = video.era + 0.46 * periodTrend - agePenalty;
        const qualityScore = quality.get(video.id) ?? 0;
        const category = classify(video);
        const nativeScore = nativeHints.get(video.id) ?? 0;
        const homeScore = (nativeSections.get(category.section) ?? 0) / homeScale;
        const tracks = video.music ?? [];
        const audioPreference = tracks.length ? Math.tanh(tracks.reduce((sum, track) => sum + (musicProfile.get(track.id) ?? 0), 0) / 3) : 0;
        const historical = historicalSignal(video, month);
        const workMatch = userProfile?.workAffinity?.(video) ?? 0;
        const pathMatch = userProfile?.pathAffinity?.(video) ?? 0;
        const personalScore = interestWeight * preference + eraWeight * video.era + coldStart + (0.40 - 0.10 * interestConfidence + 0.15 * Math.max(0, preference)) * periodTrend +
          followBoost + 0.16 * eraSignal + 0.13 * (rating?.interest ?? 0) - agePenalty +
          0.015 * qualityScore + 0.08 * (historical?.score ?? 0) +
          0.15 * audioPreference + 0.13 * nativeScore + 0.10 * workMatch + 0.09 * pathMatch + 0.055 * homeScore * (1 - 0.5 * interestConfidence);
        const relevance = personalScore + (population?.(video.id) ?? 0);
        const link = chains.match(video);
        if (link) {
          if (!chainCoverage.has(link.id)) chainCoverage.set(link.id, new Set());
          chainCoverage.get(link.id).add(link.step);
        }
        return { video, vector, month, relevance, link, category, historical, periodScore, qualityScore, nativeScore,
          historyScore: historical?.score ?? 0,
          interestScore: preference + coldStart + followBoost + 0.2 * audioPreference + 0.2 * workMatch,
          similarities: recent.map(previous => similarity(vector.entries, previous.unit)) };
      });

    const fusedScore = reciprocalFusion(candidates, [
      { signal: "periodScore", weight: 0.35 },
      { signal: "historyScore", weight: historicalProfile ? historicalProfile.weight * (1 - 0.3 * interestConfidence) : 0 },
      { signal: "interestScore", weight: 0.25 + 0.25 * interestConfidence },
      { signal: "nativeScore", weight: 0.22 },
      { signal: "qualityScore", weight: quality.size ? 0.03 : 0 }
    ]);
    for (const candidate of candidates) {
      candidate.relevance = 0.74 * candidate.relevance + 0.26 * fusedScore(candidate.video.id);
    }
    const ranked = [];
    while (candidates.length && ranked.length < limit) {
      let bestIndex = 0;
      let bestScore = -Infinity;
      const lastMonth = recentMonths.at(-1);
      const recentMonthCounts = new Map();
      for (const month of recentMonths) recentMonthCounts.set(month, (recentMonthCounts.get(month) ?? 0) + 1);
      const recentAuthors = recentTrail.slice(-3).map(item => creatorKey(item.video)).filter(Boolean);
      const openingIndex = shown.length + ranked.length;
      const explore = openingIndex < 8 ? exploration : 0;
      const diversifyEarly = explore && Number(year) <= 2015 && candidates.some(candidate =>
        candidate.category.section !== "其他" && !openingSections.has(candidate.category.section));
      const role = explore ? history?.roleAt(openingIndex) : undefined;
      const hasSmallerCandidate = openingIndex < 8 && (explore || !vertical) && candidates.some(({ video }) =>
        Number.isFinite(video.engagement?.views) && !isWidelySeen(video));
      const last = recentTrail.at(-1);
      const sameTopicCount = last?.historical?.topic
        ? recentTrail.filter(item => item.historical?.topic === last.historical.topic).length : 0;
      for (const [index, candidate] of candidates.entries()) {
        if (!vertical && hasSmallerCandidate && openingHits >= 2 && isWidelySeen(candidate.video)) continue;
        const redundancy = Math.max(0, ...candidate.similarities);
        const nearby = candidate.month && lastMonth && Math.abs(candidate.month - lastMonth) <= 1 ? 0.035 : 0;
        const repeats = candidate.month ? recentMonthCounts.get(candidate.month) ?? 0 : 0;
        const continuity = chains.score(candidate, recentTrail, chainCoverage, ratings);
        const authorRepeats = recentAuthors.filter(author => author === creatorKey(candidate.video)).length;
        const explorationBoost = explore && explore * (
          (candidate.category.section !== "其他" && !openingSections.has(candidate.category.section) ? (diversifyEarly ? 0.17 : 0.065) : 0) +
          (candidate.category.styles.some(style => !openingStyles.has(style)) ? 0.025 : 0)
        );
        const historicalScore = candidate.historical?.score ?? 0;
        const eraOpening = explore * (
          (openingIndex < 2 && historicalScore >= 0.47 ? 0.14 * historicalScore : 0) +
          (role && candidate.historical?.role === role ? 0.06 : 0)
        );
        const commonTopic = sameTopicCount && candidate.historical?.topic === last.historical.topic;
        const topicBridge = commonTopic ? sameTopicCount >= 2 ? -0.12 :
          (candidate.category.section !== classify(last.video).section ? 0.08 : 0) : 0;
        const sameTrack = last && sharesMusic(last.video, candidate.video);
        const recentTrackRepeat = sameTrack && recentTrail.slice(-2).every(item => sharesMusic(item.video, candidate.video)) &&
          recentTrail.length >= 2;
        const musicBridge = recentTrackRepeat ? -0.11 : sameTrack &&
          (candidate.category.section !== last.category.section ||
            candidate.category.styles.some(style => !last.category.styles.includes(style))) ? 0.07 : 0;
        const recentCategory = last?.category;
        const sameSection = recentCategory && candidate.category.section === recentCategory.section;
        const sameStyle = recentCategory && candidate.category.styles.some(style => recentCategory.styles.includes(style));
        const explorationSlot = (openingIndex === 3 || openingIndex === 6) && candidates.length >= 5 &&
          interestConfidence >= 0.25 && historicalScore >= 0.35;
        const alternativeBoost = explorationSlot &&
          (openingIndex === 3 ? sameSection && !sameStyle && candidate.category.styles.length : sameStyle && !sameSection)
          ? 0.10 : 0;
        const hitPenalty = hasSmallerCandidate && isWidelySeen(candidate.video)
          ? explore * (openingHits >= 2 ? 0.42 : 0.12) : 0;
        const score = 0.8 * candidate.relevance - 0.2 * redundancy + nearby - 0.035 * Math.max(0, repeats - 1) +
          continuity - 0.12 * authorRepeats + explorationBoost + eraOpening + topicBridge + musicBridge + alternativeBoost - hitPenalty;
        if (score > bestScore) {
          bestIndex = index;
          bestScore = score;
        }
      }
      const [selected] = candidates.splice(bestIndex, 1);
      ranked.push(selected.video);
      if (isWidelySeen(selected.video)) openingHits++;
      openingSections.add(selected.category.section);
      for (const style of selected.category.styles) openingStyles.add(style);
      recentTrail.push(selected);
      if (recentTrail.length > 4) recentTrail.shift();
      recentMonths.push(selected.month);
      if (recentMonths.length > 3) recentMonths.shift();
      for (const candidate of candidates) {
        candidate.similarities.push(similarity(candidate.vector.entries, selected.vector.unit));
        if (candidate.similarities.length > 3) candidate.similarities.shift();
      }
    }
    return ranked;
  }

  function trendSearchPlan(catalog, { year, month, attempted, profile }) {
    const best = new Map();
    monthlyTrends(buckets(catalog, year), (section, period, lifts, items) => {
      if ((month && period !== month) || !Object.hasOwn(sections, section)) return;
      for (const [feature, strength] of lifts) {
        if (!strength) continue;
        const [axis, label] = feature.split(":", 2);
        const kind = axis === "music" ? "bgm" : axis;
        const key = trendSearchKey(section, period, kind, label);
        if (attempted.has(key)) continue;
        const priorProbes = [...attempted].filter(key => key.startsWith(`trend:${section}:${kind}:${period}:`)).length;
        const score = strength / (1 + 0.5 * priorProbes) + 0.10 * (profile?.sections?.[section] ?? 0);
        if ((best.get(key)?.score ?? -Infinity) >= score) continue;
        const musicId = kind === "bgm" ? label : undefined;
        const term = musicId ? items.flatMap(({ video }) => video.music ?? [])
          .find(track => track.id === musicId)?.name : label;
        const query = kind === "style" ? trendStyleQuery(section, label) : sections[section].queries[0];
        if (!query || (kind !== "style" && !validInterestTerm(term))) continue;
        best.set(key, { section, month: period, key, query, trend: kind, score,
          style: kind === "style" ? label : undefined, term: kind === "style" ? undefined : term,
          kind: kind === "style" ? undefined : kind, musicId });
      }
    });
    return [...best.values()].sort((left, right) => right.score - left.score);
  }

  globalThis.biliYearsTrendSearch = trendSearchPlan;
  globalThis.biliYearsRelatedRecall = relatedRecall;
  globalThis.biliYearsRank = rank;
})();
