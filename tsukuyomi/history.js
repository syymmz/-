(() => {
  const { matcher, alternate } = globalThis.biliYearsKeywords;
  const calendar = globalThis.biliYearsTimeline;
  const { monthsFor, classify } = globalThis.biliYearsTaxonomy;
  const profiles = {
    "2020-06": {
      label: "2020 年 6 月 · 当月分发模拟",
      kind: "verified-sample",
      weight: 0.57,
      stages: ["weekly", "topic", "related", "weekly", "related", "topic"],
      topics: [
        { id: "esports", query: "Uzi 退役", terms: ["Uzi", "简自豪"], from: "2020-06-03", to: "2020-06-18" },
        { id: "bunny", query: "超级兔子人", terms: ["超级兔子人", "Super Bunny Man"], from: "2020-06-05", to: "2020-06-30" },
        { id: "mojito", query: "Mojito", terms: ["Mojito"], from: "2020-06-12", to: "2020-06-30" },
        { id: "plum", query: "一剪梅", terms: ["一剪梅", "雪花飘飘"], from: "2020-06-14", to: "2020-06-30" },
        { id: "graduation", query: "毕业答辩", terms: ["毕业答辩", "毕业设计", "毕业短片"], from: "2020-06-01", to: "2020-06-30" },
        { id: "tom", query: "猫和老鼠 鬼畜", terms: ["猫和老鼠", "汤姆 鬼畜"], from: "2020-06-12", to: "2020-06-30" },
        { id: "gaba", query: "雷霆嘎巴 模仿", terms: ["雷霆嘎巴", "无情哈拉少"], from: "2020-06-01", to: "2020-06-30" }
      ]
    }
  };

  function profileFor(year, month) {
    if (!month) return null;
    return profiles[`${year}-${String(month).padStart(2, "0")}`] ?? calendar.profileFor(year, month);
  }

  function withinTopic(video, topic, match) {
    return video.date >= topic.from && video.date <= topic.to && match(video) >= 0.75;
  }

  function evidence(video, year, month) {
    const record = video.history;
    if (!record || !month || !record.observedOn.startsWith(`${year}-${String(month).padStart(2, "0")}-`) ||
        video.date > record.observedOn) return null;
    return record;
  }

  function matchesType(video, topic, match) {
    if (topic.source !== "generated-type") return withinTopic(video, topic, match);
    if (video.date < topic.from || video.date > topic.to) return false;
    const category = classify(video);
    return category.section === topic.section &&
      (match(video) >= 0.75 || (topic.style && category.styles.includes(topic.style)));
  }

  function typeAffinity(topic, profile, year) {
    if (!(profile?.confidence >= 0.25)) return 0;
    const section = profile.sections?.[topic.section] ?? 0;
    const styles = profile.sectionStyles?.[topic.section] ?? {};
    const related = Number(year) <= 2013
      ? { "集锦": ["踩点", "混剪"], "鬼畜调教": ["模仿二创", "踩点"], "模仿二创": ["鬼畜调教"] }
      : {};
    const direct = styles[topic.style] ?? 0;
    const transferred = Math.max(0, ...(related[topic.style] ?? []).map(style => styles[style] ?? 0));
    return 0.25 * Math.max(0, section) + 0.55 * Math.max(0, direct, 0.55 * transferred);
  }

  function historicalSlots(catalog, { year, month, vertical, attempted, userProfile, occupied }) {
    const candidates = [];
    const byMonth = new Map();
    for (const video of catalog) {
      if ((vertical && !video.vertical) || !video.date.startsWith(`${year}-`)) continue;
      const period = Number(video.date.slice(5, 7));
      if (!byMonth.has(period)) byMonth.set(period, []);
      byMonth.get(period).push(video);
    }
    for (const scopedMonth of month ? [month] : monthsFor(year)) {
      const profile = profileFor(year, scopedMonth);
      if (!profile) continue;
      const generated = vertical ? [] : calendar.profileFor(year, scopedMonth)?.homeTypes ?? [];
      const topics = [...profile.topics, ...generated];
      for (const [index, topic] of topics.entries()) {
        const key = `history:${scopedMonth}:${topic.id}`;
        if (attempted.has(key)) continue;
        const match = matcher(topic.terms);
        const authors = new Set();
        for (const video of byMonth.get(scopedMonth) ?? []) {
          if (matchesType(video, topic, match)) {
            authors.add(video.creatorId || video.creator || video.id);
          }
        }
        const section = topic.section ?? classify({ title: topic.query, tags: [], date: topic.from }).section;
        candidates.push({ key, month: scopedMonth, topic: topic.id, section, supports: authors.size, index,
          source: topic.source ?? "verified-sample", lead: topic.terms[0],
          affinity: topic.source === "generated-type" ? typeAffinity(topic, userProfile, year) : 0 });
      }
    }
    const mapped = candidates.filter(slot => slot.affinity >= 0.3)
      .sort((left, right) => right.affinity - left.affinity || left.supports - right.supports);
    const ordered = candidates.sort((left, right) => left.supports - right.supports || left.index - right.index);
    const first = ordered.find(slot => slot.source === "dated-event" && !slot.supports) ??
      ordered.find(slot => !["era-context", "generated-type"].includes(slot.source)) ??
      ordered.find(slot => slot.source === "generated-type") ?? ordered[0];
    if (!first) return [];
    const alternatives = ordered.filter(slot => slot !== first && slot.lead !== first.lead);
    const early = !vertical && Number(year) <= 2015;
    const sectionSupply = new Map();
    if (early) {
      for (const videos of byMonth.values()) {
        for (const video of videos) {
          const section = classify(video).section;
          sectionSupply.set(section, (sectionSupply.get(section) ?? 0) + 1);
        }
      }
    }
    const diverse = early ? alternatives.filter(slot => slot.source === "generated-type" && slot.section !== first.section)
      .sort((left, right) => (sectionSupply.get(left.section) ?? 0) - (sectionSupply.get(right.section) ?? 0) ||
        left.supports - right.supports || right.affinity - left.affinity) : [];
    const second = month
      ? diverse[0] ?? mapped.find(slot => slot !== first && slot.lead !== first.lead) ??
        alternatives.find(slot => !slot.supports && slot.source === "generated-type" && first.source !== "generated-type") ??
        alternatives.find(slot => !slot.supports && slot.source !== "era-context") ?? alternatives.find(slot => slot.source !== first.source)
      : alternatives.find(slot => slot.month !== first.month);
    const prioritized = [first, ...(second ? [second] : [])];
    const bridge = diverse.find(slot => !prioritized.includes(slot) &&
      (month ? slot.section !== second?.section : !prioritized.some(item => item.month === slot.month))) ??
      mapped.find(slot => !prioritized.includes(slot));
    if (bridge) prioritized.push(bridge);
    const leads = new Set(prioritized.map(slot => slot.lead));
    const repeated = [];
    for (const slot of ordered) {
      if (slot === first || slot === second || slot === bridge) continue;
      if (leads.has(slot.lead)) repeated.push(slot);
      else {
        prioritized.push(slot);
        leads.add(slot.lead);
      }
    }
    if (!month) {
      const visited = new Set();
      const spread = [...prioritized, ...repeated].filter(slot => {
        if (visited.has(slot.month)) return false;
        visited.add(slot.month);
        return true;
      });
      const probesByMonth = new Map();
      for (const key of attempted) {
        const match = /^history:(\d+):/.exec(key);
        if (!match) continue;
        const period = Number(match[1]);
        probesByMonth.set(period, (probesByMonth.get(period) ?? 0) + 1);
      }
      const probeCost = month => (probesByMonth.get(month) ?? 0) + (occupied?.has(month) ? 2 : 0);
      spread.sort((left, right) => probeCost(left.month) - probeCost(right.month));
      const selected = new Set(spread);
      return [...spread, ...prioritized.filter(slot => !selected.has(slot)), ...repeated.filter(slot => !selected.has(slot))];
    }
    return [...prioritized, ...repeated];
  }

  function recipe(year, month, id, vertical = false) {
    const topic = profileFor(year, month)?.topics.find(item => item.id === id) ??
      (!vertical && calendar.profileFor(year, month)?.homeTypes.find(item => item.id === id));
    if (!topic) return null;
    const match = matcher(topic.terms);
    return { ...topic, alternateQuery: alternate(topic.query), matches: video => matchesType(video, topic, match) };
  }

  function ranking(profile, year, month) {
    if (!profile) return null;
    const matchers = profile.topics.map(topic => ({ ...topic, match: matcher(topic.terms), format: matcher([topic.query]) }));
    return {
      identify(video) {
        const record = evidence(video, year, month);
        const matched = matchers.filter(item => withinTopic(video, item, item.match));
        const topic = matched.find(item => item.source === "dated-event" && item.format(video) >= 0.75) ??
          matched.find(item => item.source === "dated-event") ?? matched[0];
        return {
          role: record?.kind === "weekly" ? "weekly" : record?.role ?? (record || topic ? "topic" : "related"),
          topic: topic ? `${month}:${topic.id}` : undefined,
          score: record?.kind === "weekly" ? 1 : record ? 0.74 :
            topic?.source === "dated-event" ? (topic.format(video) >= 0.75 ? 0.67 : 0.47) :
              topic?.source === "era-context" ? 0.22 : topic ? 0.38 : 0
        };
      },
      roleAt(index) { return profile.stages?.[index % profile.stages.length]; }
    };
  }

  globalThis.biliYearsHistory = { profileFor, historicalSlots, recipe, ranking };
})();
