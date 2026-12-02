(() => {
  const aliases = [
    [/卡点|节奏剪辑/g, "踩点"], [/翻跳|舞蹈翻拍/g, "宅舞"],
    [/变装|换装/g, "换装"], [/混音|remix/g, "remix"],
    [/手绘动画|动画手书/g, "手书"]
  ];
  const workAliases = [
    ["Re 从零开始的异世界生活", "从零开始的异世界生活", "Re Zero"],
    ["小林家的龙女仆", "小林家的妹抖龙"],
    ["关于我转生变成史莱姆这档事", "转生史莱姆"],
    ["刀剑神域 Alicization", "刀剑神域 爱丽丝篇"],
    ["黑神话 悟空", "Black Myth Wukong"],
    ["我的世界", "Minecraft"], ["东方辉针城", "東方輝針城"],
    ["东方非想天则", "東方非想天則"], ["某科学的超电磁炮", "超电磁炮"]
  ];
  const segmenter = new Intl.Segmenter("zh", { granularity: "word" });

  function comparable(value) {
    let text = String(value ?? "").normalize("NFKC").toLowerCase();
    for (const [pattern, label] of aliases) text = text.replace(pattern, label);
    return text.replace(/[^\p{L}\p{N}]+/gu, "");
  }

  function parse(input) {
    const values = Array.isArray(input) ? input : String(input ?? "").split(/[\n,，、;；]+/);
    const unique = new Map();
    for (const value of values) {
      const term = String(value).normalize("NFKC").trim().replace(/\s+/g, " ").slice(0, 30);
      const key = comparable(term);
      if (key && !unique.has(key)) unique.set(key, term);
      if (unique.size === 6) break;
    }
    return [...unique.values()];
  }

  function matcher(terms) {
    const queries = parse(terms).map(term => {
      const phrase = comparable(term);
      const words = term.split(/\s+/).map(comparable).filter(Boolean);
      if (words.length === 1) {
        const style = phrase.match(/踩点|混剪|手书|宅舞|换装|remix|翻唱|鬼畜/)?.[0];
        if (style && phrase !== style) words.splice(0, 1, phrase.replace(style, ""), style);
      }
      return { phrase, words };
    });
    return video => {
      if (!queries.length) return 0;
      const title = comparable(video.title);
      const fields = [title, ...(video.tags ?? []).map(comparable), comparable(video.platformSection)];
      let strength = 0;
      for (const query of queries) {
        if (title.includes(query.phrase)) return 1;
        if (fields.some(field => field.includes(query.phrase))) strength = Math.max(strength, 0.9);
        if (query.words.length > 1 && query.words.every(word => fields.some(field => field.includes(word)))) {
          strength = Math.max(strength, 0.78);
        }
      }
      return strength;
    };
  }

  function alternate(term) {
    for (const [pattern, replacement] of [
      [/踩点/, "卡点"], [/卡点/, "踩点"], [/宅舞/, "翻跳"], [/翻跳/, "宅舞"],
      [/换装/, "变装"], [/变装/, "换装"], [/remix/i, "混音"], [/混音/, "remix"]
    ]) {
      if (pattern.test(term)) return term.replace(pattern, replacement);
    }
    const words = term.split(/\s+/);
    return words.length > 1 ? words.toSorted((left, right) => right.length - left.length)[0] : term;
  }

  function compiledInterest(term, format, kind = "topic") {
    const identity = text => String(text ?? "").normalize("NFKC").toLowerCase();
    const canonical = comparable(term);
    const names = kind === "work" ? workAliases.find(group => group.some(name => comparable(name) === canonical)) ?? [] : [];
    const terms = parse([term, ...names]);
    const { classify, searchFormat } = globalThis.biliYearsTaxonomy;
    const matchedFormat = searchFormat(format);
    const alternateFormat = kind === "bgm" ? "翻唱" : matchedFormat?.alternate;
    const alternateTerm = terms[1] ?? term;
    const firstFormat = kind === "bgm" ? "BGM" : format;
    const queries = [...new Set([`${term} ${firstFormat}`, term,
      alternateTerm !== term || alternateFormat ? [alternateTerm, alternateFormat].filter(Boolean).join(" ") : ""].filter(Boolean))];
    const clues = terms.map(name => {
      const word = identity(name).match(/[a-z\d]+/g)?.join(" ");
      const ascii = /^[a-z\d ._-]+$/.test(identity(name));
      return value => {
        if (!ascii) return comparable(value).includes(comparable(name));
        const tokens = identity(value).match(/[a-z\d]+/g)?.join(" ") ?? "";
        return ` ${tokens} `.includes(` ${word} `);
      };
    });
    const formatClue = matcher([format, alternateFormat].filter(Boolean));
    return {
      queries,
      relevance(video) {
        const title = clues.some(matches => matches(video.title));
        const tag = (video.tags ?? []).some(value => clues.some(matches => matches(value)));
        const track = kind === "bgm" && (video.music ?? []).some(value => clues.some(matches => matches(value.name)));
        const anchor = track ? 1.3 : title ? 1 : tag ? 0.86 : 0;
        const formatHit = formatClue(video) >= 0.75 || (matchedFormat && classify(video).styles.includes(matchedFormat.style));
        return anchor ? anchor + (formatHit ? 0.24 : 0) : 0;
      }
    };
  }

  function fuseSearchResults(lists) {
    const merged = new Map();
    for (const { items, weight } of lists) {
      const seen = new Set();
      items.slice(0, 20).forEach((item, index) => {
        if (seen.has(item.bvid)) return;
        seen.add(item.bvid);
        const entry = merged.get(item.bvid) ?? { ...item, searchScore: 0 };
        entry.searchScore += weight / (10 + index + 1);
        entry.title ||= item.title;
        entry.tag ||= item.tag;
        entry.pubdate ||= item.pubdate;
        merged.set(item.bvid, entry);
      });
    }
    return [...merged.values()].sort((left, right) => right.searchScore - left.searchScore);
  }

  let knownWorkMatchers;
  function workNames(video) {
    const named = [...(video.title ?? "").matchAll(/《([^《》]{2,32})》/g)].slice(0, 4).map(match => match[1].trim());
    knownWorkMatchers ??= workAliases.map(([name]) => [name, compiledInterest(name, "", "work")]);
    const names = new Set(knownWorkMatchers.filter(([, match]) => match.relevance(video) >= 0.86).map(([name]) => name));
    for (const name of named) {
      const group = workAliases.find(group => group.some(alias => comparable(alias) === comparable(name)));
      names.add(group?.[0] ?? name);
    }
    return [...names].slice(0, 6);
  }

  function neighborSimilarity(seed, candidate, linkedCollection = false) {
    const { classify } = globalThis.biliYearsTaxonomy;
    const left = classify(seed);
    const right = classify(candidate);
    if (left.section === "其他" || left.section !== right.section) return 0;
    const author = seed.creatorId && seed.creatorId === candidate.creatorId;
    const style = left.styles.some(item => right.styles.includes(item));
    const rightWorks = new Set(workNames(candidate).map(comparable));
    const work = workNames(seed).some(item => rightWorks.has(comparable(item)));
    const generic = new Set([left.section, ...left.styles, "动画", "游戏", "音乐", "视频", "原创", "二创", "推荐", "剪辑"].map(comparable));
    const tags = new Set((candidate.tags ?? []).map(comparable));
    const sharedTags = new Set((seed.tags ?? []).map(comparable).filter(item =>
      item.length >= 2 && !generic.has(item) && tags.has(item))).size;
    if (work) return style ? 0.86 : 0.76;
    if (linkedCollection && (author || style)) return 0.74;
    if (style && (author || sharedTags >= 1)) return 0.66;
    if (sharedTags >= 2) return 0.60;
    return 0;
  }

  function seedClues(video, labels) {
    const { classify, validInterestTerm } = globalThis.biliYearsTaxonomy;
    const { section, styles } = classify(video);
    const normalize = value => String(value ?? "").normalize("NFKC")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const generic = new Set([section, ...styles, "原创", "二创", "热门", "推荐", "视频", "综艺", "影视", "剪辑", "动画", "游戏", "动漫", "音乐"]);
    const works = workNames(video).map(normalize);
    const tags = [...new Set(labels.map(normalize))].filter(term => validInterestTerm(term) && !generic.has(term));
    const tokens = [...segmenter.segment(video.title)]
      .filter(({ segment, isWordLike }) => isWordLike && validInterestTerm(segment) && !generic.has(segment))
      .map(({ segment }) => segment);
    const anchors = [...new Set([...works, ...tags, ...tokens])].filter(validInterestTerm)
      .filter((term, index, terms) => !terms.slice(0, index).some(earlier => comparable(earlier).includes(comparable(term))))
      .slice(0, 5);
    const work = works.find(validInterestTerm);
    const primary = work ?? anchors[0];
    const secondary = anchors.find(term => primary && !comparable(primary).includes(comparable(term)) &&
      !comparable(term).includes(comparable(primary)));
    const author = video.creatorId && normalize(video.creator);
    const searches = [
      primary && { query: [primary, styles[0] || secondary].filter(Boolean).join(" "), weight: 1 },
      primary && secondary && { query: `${primary} ${secondary}`, weight: 0.9 },
      author && { query: [author, primary || styles[0]].filter(Boolean).join(" "), weight: 0.74 }
    ].filter(Boolean);
    if (searches.length > 1 && searches[0].query === searches[1].query) searches.splice(1, 1);
    const matchers = anchors.map(term => compiledInterest(term, styles[0] ?? "", works.includes(term) ? "work" : "topic"));
    return {
      section, searches,
      relevance(candidate) {
        const sameAuthor = video.creatorId && video.creatorId === candidate.creatorId;
        const matches = matchers.map(match => match.relevance(candidate)).filter(Boolean);
        const sameFormat = styles.some(style => classify(candidate).styles.includes(style));
        if (sameAuthor && (matches.length || sameFormat || (section !== "其他" && classify(candidate).section === section))) {
          return 0.58 + (matches.length ? 0.14 : 0);
        }
        if (work && matchers[0]?.relevance(candidate)) return sameFormat ? 0.74 : 0.65;
        if (matches.length >= 2) return 0.67;
        if (matches.length === 1 && sameFormat && classify(candidate).section === section) return 0.52;
        return 0;
      }
    };
  }

  function neighborClue(seed, neighbors) {
    const { classify, validInterestTerm } = globalThis.biliYearsTaxonomy;
    const counts = new Map();
    const ignored = new Set(["视频", "推荐", "什么", "为什么", "一下", "一个", "这个", "第一", "第二", "全集", "合集", "动画", "游戏", "音乐", "电影",
      "剪辑", "更新", "原创", "实况", "粉丝", "新番", "短片", "手书", "混剪", "解说", "盘点", "配音", "挑战", "完整版", "翻唱", "高能"]);
    for (const video of neighbors.slice(0, 20)) {
      const author = video.creatorId || video.creator;
      if (!author) continue;
      const section = classify(video).section;
      const words = new Set([
        ...workNames(video),
        ...(video.tags ?? []).slice(0, 5),
        ...[...segmenter.segment(video.title)].map(({ segment }) => segment)
      ].map(term => term.trim().toLowerCase()));
      for (const term of words) {
        if (!validInterestTerm(term) || ignored.has(term) || comparable(seed.title).includes(comparable(term))) continue;
        const key = `${section}:${term}`;
        const entry = counts.get(key) ?? { term, section, authors: new Set() };
        entry.authors.add(author);
        counts.set(key, entry);
      }
    }
    const confirmed = [...counts.values()].filter(entry => entry.authors.size >= 2 && entry.section !== "其他");
    const best = confirmed.sort((left, right) => right.authors.size - left.authors.size || right.term.length - left.term.length)[0];
    if (!best) return null;
    const topic = compiledInterest(best.term, best.section);
    return {
      query: `${best.term} ${best.section}`,
      relevance: video => classify(video).section === best.section && topic.relevance(video) >= 0.86 ? 0.46 : 0
    };
  }

  const quote = /《([^》]+)》|「([^」]+)」|『([^』]+)』|【([^】]+)】/g;
  const clause = /((?:《[^》]*》|「[^」]*」|『[^』]*』|【[^】]*】|[^,，。；！？?!\r\n])+)([,，。；！？?!\r\n]?)/g;
  const musicCue = /(?:BGM|背景音乐|配乐|曲名|歌名|这首歌|插曲|伴奏|原曲|原声)\s*(?:放的|用的|用的是|换成了|改成了|来自|出自|叫作|就是|是|叫|为|[:：])?\s*$/i;
  const sourceCue = /(?:(?:原(?:视频|版|作|片)|出处|梗源|素材来源|前作|上(?:一期|一集)|传送门)\s*(?:就是|叫作|是|叫|为|[:：])?|(?:出|源|取|选|截)自\s*[:：]?)\s*$/i;
  const unquotedCue = /((?:BGM|背景音乐|配乐|曲名|歌名|插曲|原曲|原声|梗源|出处|原片|原作|原版|素材来源|前作|上(?:一期|一集))\s*(?:用的是|换成了|改成了|就是|叫作|来自|出自|[:：]|是|叫|为)|(?:出|源|取|选|截)自\s*[:：]?)\s*(.+)$/i;
  const uncertain = /有没有人知道|有人知道|求(?:个|一下)?(?:歌名|出处|原片|BGM)|请问|可能|好像|像是|疑似|大概|不确定|不知道|记不清|(?:是)?什么歌|是什么|哪里看|哪一集/i;
  const rejected = /(?:不是|并非|别搜|误传|说错了)/;
  const filler = /^(作品|原作|原视频|这首歌|某某|无题|前方高能|爷青回|名场面|空降|弹幕护体|打卡|评论区|看置顶|不知道|求歌名|求出处)$/;

  function quotedClues(sentence, quotes, correctedKind) {
    let previousKind;
    let previousEnd = 0;
    const mentions = [];
    for (const [index, match] of quotes.entries()) {
      const end = match.index + match[0].length;
      const before = sentence.slice(previousEnd, match.index);
      const after = sentence.slice(end, quotes[index + 1]?.index ?? sentence.length);
      const trailing = after.trimStart().replace(/^(?:才是|就是|是)\s*/, "");
      let kind = "work";
      if (/^\s*(?:里|中)?的\s*(?:BGM|配乐|插曲|原声|主题曲)/i.test(after)) kind = "source";
      else if (musicCue.test(before) || /^(?:BGM|配乐|原曲|歌名)(?:[。\s]|$)/i.test(trailing)) kind = "bgm";
      else if (sourceCue.test(before) || /^(?:原版|原作|原片|梗源|出处)(?:[。\s]|$)/.test(trailing)) kind = "source";
      else if (!index && correctedKind) kind = correctedKind;
      else if (previousKind && /^(?:[、和与及]|以及|还有)$/.test(before.trim())) kind = previousKind;
      mentions.push({ title: match.slice(1).find(Boolean).trim(), kind });
      previousKind = kind;
      previousEnd = end;
    }
    return mentions;
  }

  function clauseClues(message) {
    const mentions = [];
    const references = [];
    let hasRejectedClause = false;
    let correctionKind;
    for (const [, raw, punctuation] of message.matchAll(clause)) {
      const sentence = raw.trim();
      const quotes = [...sentence.matchAll(quote)];
      const outside = sentence.replace(quote, "　");
      const isQuestion = /[？?]/.test(punctuation) || uncertain.test(outside) || /(?:吗|嘛|么|是不是)\s*$/.test(outside);
      const isRejected = rejected.test(outside);
      const unquoted = quotes.length ? null : unquotedCue.exec(sentence);
      const explicitPrefix = quotes.length ? sentence.slice(0, quotes[0].index) : unquoted?.[1] ?? "";
      const cueWithoutNegation = explicitPrefix.replace(/(?:不是|并非|说错了)\s*$/, "");
      const cue = musicCue.test(cueWithoutNegation) ? "bgm" : sourceCue.test(cueWithoutNegation) ? "source" : undefined;
      const correction = /^(?:但|其实|更正[：:]?|纠正[：:]?)?\s*(?:才是|实际是|正确的是|就是|是|应该是)\s*/.exec(sentence);
      const correctionFrom = correctionKind;
      correctionKind = /[,，]/.test(punctuation) && isRejected && !isQuestion ? cue ?? correctionFrom : undefined;
      if (isQuestion || isRejected) {
        hasRejectedClause = true;
        continue;
      }
      references.push(sentence);
      if (quotes.length) mentions.push(...quotedClues(sentence, quotes, correction ? correctionFrom : undefined));
      else if (unquoted) {
        mentions.push({ title: unquoted[2].trim(), kind: musicCue.test(unquoted[1]) ? "bgm" : "source" });
      } else if (correction && correctionFrom) {
        mentions.push({ title: sentence.slice(correction[0].length).trim(), kind: correctionFrom });
      }
    }
    return { mentions, references, hasRejectedClause };
  }

  function commentClues(messages, origin = "comment") {
    const { validInterestTerm } = globalThis.biliYearsTaxonomy;
    const ids = new Set();
    const aids = new Set();
    const names = new Map();
    const seen = new Set();
    for (const input of messages.slice(0, 24)) {
      const value = typeof input === "string" ? { text: input } : input;
      const message = value.text?.trim().slice(0, 500) ?? "";
      const { mentions, references, hasRejectedClause } = clauseClues(message);
      const linked = hasRejectedClause ? [] : (value.links ?? []).slice(0, 4);
      for (const ref of [...references, ...linked]) {
        for (const match of ref.matchAll(/\bBV[\da-z]{10}\b/gi)) ids.add("BV" + match[0].slice(2));
        for (const match of ref.matchAll(/\bav([1-9]\d{0,14})\b/gi)) aids.add(Number(match[1]));
      }
      const fingerprint = comparable(message);
      if (!fingerprint || seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      for (const { title, kind } of mentions) {
        if (!validInterestTerm(title) || filler.test(title) ||
            /^(?:BV[\da-z]{10}|av\d+)$/i.test(title) || /^(?:可能是|疑似|不是|并非)/.test(title)) continue;
        const key = comparable(title);
        const entry = names.get(key) ?? { title, authors: new Set(), explicit: new Map() };
        const author = value.author || fingerprint;
        entry.authors.add(author);
        if (kind !== "work") {
          const votes = entry.explicit.get(kind) ?? new Set();
          votes.add(author);
          entry.explicit.set(kind, votes);
        }
        names.set(key, entry);
      }
    }
    const ranked = [...names.values()].flatMap(({ title, authors, explicit }) => {
      const bgm = explicit.get("bgm")?.size ?? 0;
      const source = explicit.get("source")?.size ?? 0;
      if (bgm && bgm === source) return [];
      const strong = Math.max(bgm, source);
      if (authors.size < 2 && (origin === "danmaku" || !strong)) return [];
      return [{ title, support: authors.size, strong, kind: bgm > source ? "bgm" : source ? "source" : "work" }];
    }).sort((left, right) => right.support - left.support || right.strong - left.strong).slice(0, 3);
    return { origin, ids: [...ids].slice(0, 4), aids: [...aids].slice(0, 2),
      terms: ranked.map(value => value.title), kinds: ranked.map(value => value.kind) };
  }

  function commentSignature(hints) {
    if (!hints) return "";
    const names = hints.terms.map((term, index) => [term, hints.kinds?.[index] ?? "work"]).sort();
    return JSON.stringify([hints.origin ?? "comment", [...hints.ids].sort(), [...(hints.aids ?? [])].sort(), names]);
  }

  globalThis.biliYearsKeywords = { matcher, alternate, compiledInterest, fuseSearchResults, seedClues, neighborClue, commentClues, commentSignature, workNames, neighborSimilarity };
})();
