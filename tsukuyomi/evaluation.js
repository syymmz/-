(() => {
  const heading = document.querySelector("#heading");
  const status = document.querySelector("#status");
  const form = document.querySelector("#rating-form");
  const videoSelect = document.querySelector("#video");
  const era = document.querySelector("#era");
  const interest = document.querySelector("#interest");
  const date = document.querySelector("#date");
  const submit = form.querySelector("button");
  const accountStatus = document.querySelector("#account");
  const profileStatus = document.querySelector("#preferences");
  const coverage = document.querySelector("#coverage");
  const simulationStatus = document.querySelector("#simulation");

  function fillRatings(select, labels) {
    select.add(new Option("不评分", ""));
    for (const [index, label] of labels.entries()) select.add(new Option(label, String(index - 2)));
  }

  function displayContext(context) {
    const { account, library, vertical, simulation, preferences } = context;
    const interests = [...new Set([...(preferences?.sections ?? []), ...(preferences?.styles ?? [])])];
    if (interests.length) {
      profileStatus.textContent = `本地画像近期采用 ${interests.join("、")} 等兴趣线索。`;
      profileStatus.hidden = false;
    }
    if (simulation) {
      const detail = simulation.archiveCount ? `已核实 ${simulation.archiveCount} 条当期入选稿件` :
        simulation.issueCount ? `有 ${simulation.issueCount} 期目录标题可用于找片` :
        simulation.landmarkCount ? `有 ${simulation.landmarkCount} 条日期可核对的原稿` :
        simulation.note ? `用「${simulation.note}」等时期线索按月找片` : "当前播放形态缺少入选样本";
      simulationStatus.textContent = `${simulation.label}，${detail}。`;
      simulationStatus.hidden = false;
    }
    const messages = {
      "ready": `已读取关注 UP 主 ${account?.follows} 位、收藏稿件 ${account?.favorites} 条。`,
      "partial": `已读取关注 UP 主 ${account?.follows} 位、收藏稿件 ${account?.favorites} 条。部分数据暂不可读。`,
      "signed-out": "扩展未读到 B 站登录会话，当前使用本地兴趣推荐。",
      "unavailable": "当前无法读取 B 站登录数据，仍可使用年代推荐。"
    };
    if (messages[account?.status]) {
      accountStatus.textContent = messages[account.status];
      accountStatus.hidden = false;
    }
    if (!library?.length) return;
    document.querySelector("#coverage-note").textContent = `${vertical ? "竖屏" : "首页"}候选按本地片库统计。目录月表示有每周必看期次的月份。`;
    const body = coverage.querySelector("tbody");
    for (const entry of library) {
      const row = document.createElement("tr");
      for (const field of [entry.year, entry.videos, entry.authors, `${entry.months}/${entry.eligibleMonths}`, entry.indexMonths ?? 0]) {
        const cell = document.createElement("td");
        cell.textContent = String(field);
        row.append(cell);
      }
      body.append(row);
    }
    coverage.hidden = false;
  }

  async function init() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const context = tab && await chrome.tabs.sendMessage(tab.id, { type: "evaluation-context" }).catch(() => null);
    if (context) displayContext(context);
    if (context?.year) {
      heading.textContent = context.month ? `${context.year} 年 ${context.month} 月的推荐` : `${context.year} 年的推荐`;
    }
    if (!context?.videos.length) {
      status.textContent = context?.year ? "当前时段还没有可评分的稿件。" : "请先在 B 站首页或竖屏页选择年份，再打开此面板。";
      return;
    }
    const { year, videos } = context;
    const key = id => `bili-years-rating:${year}:${id}`;
    const scores = await chrome.storage.local.get(videos.map(video => key(video.id)));
    fillRatings(era, ["完全不像", "不太像", "一般", "挺像", "一下就想到那段时间"]);
    fillRatings(interest, ["完全不想看", "不太想看", "一般", "想看", "很想继续刷"]);
    for (const video of videos) videoSelect.add(new Option(video.title, video.id));

    function updateForm() {
      const video = videos.find(item => item.id === videoSelect.value);
      const current = scores[key(video.id)];
      date.textContent = `原始投稿日期 ${video.date}`;
      era.value = !context.month || !current?.eraMonth || context.month === current.eraMonth ? current?.era ?? "" : "";
      interest.value = current?.interest ?? "";
      status.textContent = current ? "可以修改评分，或选「不评分」撤回。" : "可以只评其中一项。";
    }

    videoSelect.addEventListener("change", updateForm);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      videoSelect.disabled = submit.disabled = true;
      const itemKey = key(videoSelect.value);
      const score = {};
      const previous = scores[itemKey];
      if (era.value !== "") {
        score.era = Number(era.value);
        score.eraMonth = context.month;
      } else if (context.month && previous?.eraMonth && previous.eraMonth !== context.month) {
        score.era = previous.era;
        score.eraMonth = previous.eraMonth;
      }
      if (interest.value !== "") {
        score.interest = Number(interest.value);
        const sameRating = previous?.interest === score.interest;
        score.time = (sameRating && previous.time) || Date.now();
        score.surface = (sameRating && previous.surface) || (context.vertical ? "vertical" : "home");
      }
      try {
        if (Object.keys(score).length) {
          await chrome.storage.local.set({ [itemKey]: score });
          scores[itemKey] = score;
          status.textContent = "已保存，同年份的推荐会据此更新。";
        } else {
          await chrome.storage.local.remove(itemKey);
          delete scores[itemKey];
          status.textContent = "已清除这条稿件的评分。";
        }
      } catch {
        status.textContent = "保存失败，可以再试一次。";
      } finally {
        videoSelect.disabled = submit.disabled = false;
      }
    });
    updateForm();
    form.hidden = false;
  }

  init().catch(() => { status.textContent = "读取推荐失败，请刷新 B 站页后重试。"; });
})();
