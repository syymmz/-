(() => {
  const { classify, matchesEra } = globalThis.biliYearsTaxonomy;
  const chains = {
    "gaba": {
      year: "2020",
      topic: /雷霆嘎巴|无情哈拉少|小鸟伏特加|\bzbc\b/i,
      stages: [
        { months: [5, 6], query: "雷霆嘎巴 原版", form: /原版|原声|原片|出处|万恶之源/, sections: ["鬼畜娱乐", "生活"] },
        { months: [5, 6, 7], query: "无情哈拉少 鬼畜", form: /鬼畜|调教|remix|混音|大战/i, sections: ["鬼畜娱乐", "音乐"] },
        { months: [6, 7], query: "雷霆嘎巴 模仿", form: /模仿|合集|挑战|加字幕|复刻/, sections: ["鬼畜娱乐", "生活"] }
      ]
    },
    "plum": {
      year: "2020",
      topic: /一剪梅|雪花飘飘|xuehuapiaopiao/i,
      stages: [
        { months: [6], query: "一剪梅 走红 起源", form: /走红|起源|爆火|原版|费玉清|对比/, sections: ["音乐", "鬼畜娱乐", "生活"] },
        { months: [6, 7], query: "一剪梅 remix", form: /remix|混音|鬼畜|电音|踩点/i, sections: ["音乐", "鬼畜娱乐"] },
        { months: [6, 7], query: "一剪梅 翻唱", form: /翻唱|翻弹|演唱|男低|cover|改编|合唱/i, sections: ["音乐", "鬼畜娱乐"] },
        { months: [6, 7], query: "一剪梅 雪花飘飘 古筝", form: /古筝|乐器|吉他|钢琴|编曲|演奏/, sections: ["音乐"] }
      ]
    },
    "smirk": {
      year: "2020",
      topic: /歪嘴|最强赘婿|龙王赘婿/,
      stages: [
        { months: [7, 8], query: "歪嘴战神 原版", form: /原版|原片|原广告|原视频|全集|^最强赘婿$/, sections: ["鬼畜娱乐", "动画影视", "生活"] },
        { months: [7, 8, 9], query: "歪嘴赘婿 鬼畜 配音", form: /鬼畜|配音|调教|模仿|复刻/, sections: ["鬼畜娱乐", "动画影视", "生活"] },
        { months: [8, 9], query: "歪嘴战神 手书 动画", form: /手书|原创动画|沙雕动画|歪嘴战龟|歪嘴战羊/, sections: ["动画影视", "鬼畜娱乐"] },
        { months: [8, 9], query: "光之国 最强赘婿", form: /光之国|奥特曼|火影|木叶|二次元|盘点/, sections: ["动画影视", "鬼畜娱乐"] }
      ]
    }
  };
  const text = values => values.join(" ").replace(/\s+/g, "");
  const matchCache = new WeakMap();

  function match(video) {
    if (matchCache.has(video)) return matchCache.get(video);
    const { section, publishedMonth } = classify(video);
    const title = text([video.title]);
    const metadata = text([video.title, ...(video.tags ?? [])]);
    let result = null;
    for (const [id, chain] of Object.entries(chains)) {
      if (!video.date.startsWith(`${chain.year}-`) || !chain.topic.test(metadata)) continue;
      const eligible = stage => stage.months.includes(publishedMonth) && stage.sections.includes(section);
      let step = chain.stages.findLastIndex(stage => eligible(stage) && stage.form.test(title));
      if (step < 0) step = chain.stages.findLastIndex(stage => eligible(stage) && stage.form.test(metadata));
      if (step >= 0) {
        result = { id, step };
        break;
      }
    }
    matchCache.set(video, result);
    return result;
  }

  function validSearch(year, month, id, step, query, section) {
    const chain = Object.hasOwn(chains, id) ? chains[id] : null;
    const stage = Number.isInteger(step) ? chain?.stages[step] : null;
    return Boolean(stage && chain.year === year && stage.months.includes(month) && stage.query === query && stage.sections[0] === section);
  }

  function discoverySlot(catalog, { year, month, vertical, attempted, ratings, feedback, recent }) {
    const coverage = new Map();
    const interests = new Map();
    const coveredSteps = new Map();
    for (const video of catalog) {
      if (!matchesEra(video, year, month)) continue;
      const item = match(video);
      if (!item) continue;
      const { publishedMonth } = classify(video);
      const key = `${item.id}:${item.step}:${publishedMonth}`;
      if (!vertical || video.vertical) {
        coverage.set(key, (coverage.get(key) ?? 0) + 1);
        if (!coveredSteps.has(item.id)) coveredSteps.set(item.id, new Set());
        coveredSteps.get(item.id).add(item.step);
      }
      const signal = ratings[video.id]?.interest ?? ((feedback[video.id] ?? 0) * 0.25);
      interests.set(item.id, (interests.get(item.id) ?? 0) + signal);
    }
    const lastVideo = recent.findLast(video => match(video) && !(ratings[video.id]?.interest < 0));
    const last = lastVideo && match(lastVideo);
    const recentMonth = lastVideo && classify(lastVideo).publishedMonth;
    const candidates = [];
    for (const [id, chain] of Object.entries(chains)) {
      if (chain.year !== year) continue;
      for (const [step, stage] of chain.stages.entries()) for (const slotMonth of stage.months) {
        if (month && month !== slotMonth) continue;
        const key = `chain:${id}:${step}:${slotMonth}`;
        const size = coverage.get(`${id}:${step}:${slotMonth}`) ?? 0;
        if (attempted.has(key) || size >= 2) continue;
        const continuation = last?.id === id && last.step + 1 === step ? 2 : 0;
        const interest = Math.max(-2, Math.min(2, interests.get(id) ?? 0));
        const repeatedStage = [...attempted].some(entry => entry.startsWith(`chain:${id}:${step}:`));
        const steps = coveredSteps.get(id);
        const connector = steps && !steps.has(step) && (steps.has(step - 1) || steps.has(step + 1)) ? 0.8 : 0;
        const nearby = last?.id === id && recentMonth === slotMonth ? 0.25 : 0;
        candidates.push({ key, month: slotMonth, section: stage.sections[0], query: stage.query,
          chain: id, step, priority: continuation + connector + nearby + 0.75 * interest +
            (size === 0 ? 0.3 : 0) - 0.1 * step - (repeatedStage ? 0.5 : 0) });
      }
    }
    return candidates.sort((left, right) => right.priority - left.priority)[0];
  }

  function score(candidate, recent, coverage, ratings) {
    const previous = recent.at(-1);
    if (!previous) return candidate.link && coverage.get(candidate.link.id)?.size >= 2 && candidate.link.step === 0 ? 0.035 : 0;
    if (!previous.link || ratings[previous.video.id]?.interest < 0) return 0;
    const sameChain = candidate.link?.id === previous.link.id;
    const alreadyShown = recent.filter(item => item.link?.id === previous.link.id).length;
    if (!sameChain) {
      const before = classify(previous.video);
      const after = classify(candidate.video);
      return before.section !== after.section && before.styles.some(style => after.styles.includes(style)) ? 0.04 : 0;
    }
    if (alreadyShown >= 4) return -0.2;
    const distance = candidate.link.step - previous.link.step;
    if (distance <= 0) return -0.12;
    const repeatedCreator = candidate.video.creator && candidate.video.creator === previous.video.creator;
    return (distance === 1 ? 0.21 : 0.11) - (repeatedCreator ? 0.06 : 0);
  }

  globalThis.biliYearsChains = { match, validSearch, discoverySlot, score };
})();
