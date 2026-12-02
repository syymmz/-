(() => {
  const history = {
    home: [
      { from: 201312, theme: "classic", label: "早期首页过渡样式", evidence: "retrospective" },
      { from: 201409, theme: "archive", label: "分区首页样式", evidence: "retrospective" },
      { from: 201910, theme: "flat", label: "首页扁平化灰度", evidence: "observed" },
      { from: 202108, theme: "responsive", label: "响应式首页灰度", evidence: "observed" },
      { from: 202302, theme: "feed", label: "大卡片推荐流内测", evidence: "observed" },
    ],
    vertical: [
      { from: 201806, theme: "player", label: "同期网页播放页风格", evidence: "inspired" },
      { from: 202302, theme: "cinema", label: "同期网页播放页风格", evidence: "inspired" },
    ],
  };
  const origin = { from: 200906, theme: "early", label: "早期网页风格", evidence: "inspired" };

  function resolve(year, month, surface) {
    if (!year) return { theme: "native", label: "", note: "" };
    const period = Number(year) * 100 + (Number(month) || 1);
    const entry = history[surface]?.findLast(item => item.from <= period) ?? origin;
    const anchor = Boolean(month) && entry.from === period;
    const note = !month ? "全年采用年初样式" : entry.evidence === "inspired" ? "历史风格参考" :
      anchor && entry.evidence === "observed" ? "当月灰度记录" :
      anchor && entry.evidence === "retrospective" ? "回顾资料所载" : "沿用阶段样式";
    return { ...entry, note };
  }

  globalThis.biliYearsUiEras = { resolve };
})();
