(() => {
  const { availableYears, monthsFor, periodKey, sections, searchFormat } = globalThis.biliYearsTaxonomy;
  const weekly = new Map();
  const cache = new Map();
  for (const [issue, from, published, headline] of globalThis.biliYearsWeeklyIndex) {
    const period = published.slice(0, 7);
    if (!weekly.has(period)) weekly.set(period, []);
    weekly.get(period).push({ issue, from, published, headline });
  }

  const phases = [
    { until: 2011, name: "早期同人社区", queries: [
      ["东方 手书", "东方Project", "东方手书", "Bad Apple"], ["音MAD", "音mad", "蓝蓝路", "鬼畜"], ["初音 MMD", "初音未来", "MMD"],
      ["蓝蓝路 松冈修造 音MAD", "蓝蓝路", "松冈修造"], ["东方 非想天则 对战", "非想天则", "非想天則"]
    ] },
    { until: 2015, name: "弹幕创作与中文虚拟歌手", queries: [
      ["洛天依 原创", "洛天依", "言和", "VOCALOID"], ["纯弹幕 PV", "弹幕PV", "弹幕合作祭"],
      ["游戏 实况", "游戏 实况", "实况解说"], ["鬼畜 调教", "鬼畜", "音MAD", "人力调教"]
    ] },
    { until: 2018, name: "同人音乐、国创与游戏", queries: [
      ["国创 短片", "国创", "原创动画", "动画短片"], ["英雄联盟 集锦", "英雄联盟", "电竞 集锦"],
      ["V家 原创曲", "洛天依", "乐正绫", "原创曲"], ["古风 翻唱", "古风 翻唱", "古风 合唱"]
    ] },
    { until: 2020, name: "游戏实况、生活与二创", queries: [
      ["游戏 高能集锦", "高能集锦", "游戏 踩点"], ["鬼畜 调教", "鬼畜", "人力调教"],
      ["日常 vlog", "vlog", "生活记录"], ["跨区 音乐翻唱", "翻唱", "REMIX"]
    ] },
    { until: 2023, name: "泛知识、国创与短视频剪辑", queries: [
      ["科普 解说", "科普", "硬核 科普"], ["国创 混剪", "国创", "动画 混剪"],
      ["游戏 高能剪辑", "游戏 高能", "游戏 踩点"], ["变装 踩点", "变装", "卡点 换装"]
    ] },
    { until: Infinity, name: "近期内容与剪辑形态", queries: [
      ["国产游戏 解说", "国产游戏", "游戏 攻略"], ["动画 二创", "动画 二创", "动画 手书"],
      ["数码 体验", "数码", "硬核 测评"], ["生活 vlog", "生活记录", "vlog"], ["踩点 混剪", "踩点", "混剪"]
    ] }
  ];
  const headlineAliases = {
    3: ["黑洞照片", "黑洞照片"],
    64: ["周杰伦 Mojito", "Mojito"],
    66: ["杨超越 RAP", "杨超越 RAP"],
    283: ["黑神话 无伤攻略", "黑神话 无伤", "黑神话 攻略"],
    354: ["证明你不是AI", "证明你不是AI", "一个字 不是AI"]
  };
  // Dated sources seed search phrases, never a fixed playback list.
  const datedEvents = {
    "2009-10": [["31", "東方 Bad Apple 影絵", ["Bad Apple", "影絵"], "https://www.bilibili.com/video/BV1xx411c79H/"]],
    "2010-02": [["01", "春节X圣战 大拜年", ["春节X圣战", "大拜年", "拜年祭"], "https://www.bilibili.com/video/BV1xx411c7LS/"]],
    "2011-02": [["01", "2011拜年祭 MMD", ["2011拜年祭", "BiLiBili拜年祭2011", "MMD群星大串联"], "https://www.bilibili.com/video/BV1ax411c7jy/"]],
    "2012-07": [["01", "洛天依 原创曲 PV", ["洛天依", "VOCALOID"], "https://www.bilibili.com/video/BV1Ex411F7ST/"]],
    "2013-09": [["01", "東方 輝針城 AfterExtra", ["东方辉针城", "東方輝針城", "辉针城"], "https://www.bilibili.com/video/BV1ds411f7Q9/"]],
    "2014-03": [["01", "恋爱循环 宅舞 镜面", ["恋爱循环", "恋愛サーキュレーション"], "https://www.bilibili.com/video/BV1Js411Z7Vf/"]],
    "2014-09": [["01", "Minecraft 生存实况", ["Minecraft", "我的世界"], "https://www.bilibili.com/video/BV1xx411K7dY/"]],
    "2014-10": [["01", "Minecraft 单机生存", ["Minecraft", "我的世界"], "https://www.bilibili.com/video/BV1Mx411P75g/"]],
    "2015-08": [["01", "漫展 宅舞 快闪", ["宅舞快闪", "恋爱循环", "YACA"], "https://www.bilibili.com/video/BV1Cs411m7Bv/"]],
    "2014-08": [["01", "东方红辉心 实况", ["东方红辉心", "紅輝心"], "https://www.bilibili.com/video/BV1Jx411K7so/"]],
    "2015-11": [["01", "大圣归来 西游序曲 混剪", ["大圣归来", "西游序曲"], "https://www.bilibili.com/video/BV1ps411d7NX/"]],
    "2010-06": [["01", "东方 VOCALOID 编曲", ["东方VOCALOID", "東方VOCALOID", "Bad Apple"], "https://www.bilibili.com/video/BV1tx411c7EU/"]],
    "2010-12": [["01", "危险的黑子 音MAD", ["危险的黑子", "危险的黑子 音MAD"], "https://www.bilibili.com/h5/good-history?navhide=1"]],
    "2011-09": [["01", "东方非想天则 Bad Apple 剪辑", ["东方非想天则", "東方非想天則", "Bad Apple"], "https://www.bilibili.com/video/BV1ux411w7LM/"]],
    "2014-01": [["30", "拜年祭 单品", ["拜年祭", "拜年祭 单品"], "https://www.bilibili.com/opus/267486972607387867"]],
    "2015-03": [["21", "普通DISCO 翻唱", ["普通DISCO", "普通的DISCO"], "https://www.bilibili.com/video/av2129461/"]],
    "2016-02": [["07", "拜年祭 单品", ["拜年祭", "拜年祭 单品"], "https://www.bilibili.com/html/bnj2016_m.html"]],
    "2016-08": [["30", "极乐净土 鬼畜", ["极乐净土"], "https://www.bilibili.com/video/BV1ps41167L8/"]],
    "2016-10": [["28", "极乐净土 宅舞", ["极乐净土"], "https://www.bilibili.com/video/av6850708/"]],
    "2017-09": [["09", "极乐净土 快闪 翻跳", ["极乐净土"], "https://www.bilibili.com/video/BV1nx41147mG/"]],
    "2018-08": [["11", "火箭少女101 卡路里", ["火箭少女101 卡路里", "西虹市首富 卡路里"], "https://www.bilibili.com/video/BV1Ps411T7Nx/"]],
    "2019-04": [["07", "王祖贤 处处吻 混剪", ["处处吻"], "https://www.bilibili.com/video/BV1Lb411u7Qd/"]],
    "2019-12": [["30", "处处吻 群像 混剪", ["处处吻"], "https://www.bilibili.com/video/BV1SJ41187aj/"]],
    "2020-01": [["03", "港片 处处吻 踩点", ["处处吻"], "https://www.bilibili.com/video/BV1ZJ411j77N/"]],
    "2020-02": [["21", "动物森友会 直面会", ["动物森友会", "动物之森"], "https://www.bilibili.com/video/BV1P7411w7sA/"]],
    "2020-03": [["05", "处处吻 香港电影 混剪", ["处处吻"], "https://www.bilibili.com/video/BV1LE41147j5/"]],
    "2020-04": [["02", "动物森友会 小岛 实况", ["动物森友会", "动物之森"], "https://www.bilibili.com/video/BV1Lg4y1a7Lp/"]],
    "2020-07": [
      ["01", "从零开始的异世界生活 手书", ["从零开始的异世界生活", "Re0 第二季"], "https://www.bilibili.com/blackboard/2020bangumiQ3.html"],
      ["01", "刀剑神域 爱丽丝篇 混剪", ["刀剑神域 爱丽丝篇", "异界战争"], "https://www.bilibili.com/blackboard/2020bangumiQ3.html"]
    ],
    "2020-08": [["20", "黑神话 悟空 实机", ["黑神话 悟空", "黑神话 实机"], "https://www.bilibili.com/video/BV1x54y1e7zf"]],
    "2020-10": [["01", "天官赐福 手书", ["天官赐福"], "https://ir.bilibili.com/media/aa4hs5g1/cn-2020.pdf#page=69"]],
    "2021-03": [["11", "赛马娘 DMM 入坑 教学", ["赛马娘", "赛马娘DMM"], "https://www.bilibili.com/video/BV1YK4y1D7W6/"]],
    "2021-04": [["13", "赛马娘 URA 育成攻略", ["赛马娘", "樱花进王"], "https://www.bilibili.com/video/BV1R54y1b7c7/"]],
    "2021-07": [
      ["01", "小林家的龙女仆 二创", ["小林家的龙女仆", "龙女仆 第二季"], "https://www.bilibili.com/video/BV1cy4y1M786/"],
      ["01", "转生史莱姆 第二季 混剪", ["转生史莱姆", "转生成为史莱姆"], "https://www.bilibili.com/video/BV1cy4y1M786/"]
    ],
    "2021-11": [["20", "国创 寻光 动画短片", ["国创 寻光", "寻光计划"], "https://ir.bilibili.com/media/fyqpw0s0/2021-esg-cs.pdf#page=40"],
      ["08", "双城之战 孤勇者 混剪", ["双城之战", "孤勇者"], "https://www.bilibili.com/video/BV1k34y1d7yG/"]],
    "2022-08": [["21", "黑神话 悟空 实机 解析", ["黑神话 悟空", "黑神话 实机"], "https://www.bilibili.com/video/BV1fd4y1R7qx/"]],
    "2022-10": [["08", "孤独摇滚 吉他", ["孤独摇滚", "后藤独"], "https://www.bilibili.com/bangumi/media/md28339735/"]],
    "2023-03": [["24", "铃芽之旅 周深 混剪", ["铃芽之旅", "铃芽户缔"], "https://www.bilibili.com/video/BV1JY4y1S7bY/"]],
    "2023-05": [["12", "王国之泪 究极手 初见实况", ["王国之泪", "究极手"], "https://www.bilibili.com/video/BV1M24y1K7VR/"]],
    "2023-09": [["01", "国创动画作品发布会 导视", ["国创动画作品发布会", "国创发布会"], "https://www.bilibili.com/bangumi/media/md21084780"]],
    "2023-12": [["01", "胶囊计划 第二季 解析", ["胶囊计划 第二季", "胶囊计划"], "https://ir.bilibili.com/media/jj4cmyl1/bilibili-2023-environmental-social-and-governance-report-c.pdf#page=38"]],
    "2024-01": [["09", "繁花 偷心 影视剪辑", ["繁花", "张学友 偷心"], "https://www.bilibili.com/video/BV1Wg4y1S7h7/"]],
    "2024-03": [["31", "小米 SU7 沉浸体验", ["小米 SU7", "小米SU7"], "https://www.bilibili.com/video/BV1dp42117C1/"]],
    "2024-12": [["21", "B站国创 发布会 PV", ["国创动画发布会", "国创动画作品发布会", "B看国创"], "https://www.bilibili.com/opus/1009521535967297558"]],
    "2025-01": [["30", "魔童闹海 何者 混剪", ["魔童闹海", "哪吒2"], "https://www.bilibili.com/video/BV1RVFMeKEjj/"]],
    "2025-02": [["14", "哪吒2 壁上观 混剪", ["魔童闹海", "哪吒2"], "https://www.bilibili.com/video/BV1AkKKecEsJ/"]],
    "2025-08": [["20", "黑神话 钟馗 PV解析", ["黑神话 钟馗"], "https://www.bilibili.com/video/BV1sHePzWEbG"]],
    "2025-10": [["16", "逃离鸭科夫 攻略", ["逃离鸭科夫"], "https://ir.bilibili.com/media/o4bldyk4/q3-2025-bilibili-inc-investor-presentation_cn.pdf#page=19"]]
  };

  const homeFeatures = [
    ["event", "2010-02-20", "2010《春节X圣战》大拜年", "活动回放", "https://www.bilibili.com/video/BV1xx411c7LS/",
      "https://i0.hdslb.com/bfs/archive/76795074143e7f04e8c8e34934eeb795b2c4800e.jpg"],
    ["event", "2011-02-02", "BiLiBili 拜年祭 2011", "活动回放", "https://www.bilibili.com/video/BV1ax411c7jy/",
      "https://i2.hdslb.com/bfs/archive/8d6cd433207b1264e2e6017e65b949f9635b5864.jpg"],
    ["event", "2012-01-22", "哔哩哔哩2012拜年祭", "活动回放", "https://www.bilibili.com/video/BV1tx411w7Ay/",
      "https://i1.hdslb.com/bfs/archive/8d5be5f84e29be3a18a50135fd4d280c150690fb.png"],
    ["event", "2013-02-09", "哔哩哔哩2013拜年祭", "活动上线 · 补档封面", "https://www.bilibili.com/video/BV1Ts411R7Lr/",
      "https://i1.hdslb.com/bfs/archive/911f2cc7a0bac12f6b3ab665777571c49e467a2d.jpg"],
    ["bangumi", "2014-04-10", "乒乓", "日本首播", "https://www.bilibili.com/bangumi/play/ss192",
      "https://i0.hdslb.com/bfs/bangumi/0494ac3168e9e4b4acbf463a2f80c37e162e205f.jpg"],
    ["movie", "2015-11-20", "西游记之大圣归来", "B 站弹幕版上线 · 同期预告封面",
      "https://www.bilibili.com/html/monkey-mb.html",
      "https://i0.hdslb.com/bfs/archive/16b7c42b0fae16db54cbe38f2fa3921b8befd914.jpg"],
    ["event", "2016-02-07", "哔哩哔哩2016拜年祭", "活动上线", "https://www.bilibili.com/video/BV1js411R7qi/",
      "https://i2.hdslb.com/bfs/archive/18823c132fecbaab2799cb31f553ad50aabdebd8.jpg"],
    ["event", "2017-02-11", "2017 bilibili拜年祭之元宵会", "活动回放", "https://www.bilibili.com/video/BV1Lx41127bc/",
      "https://i0.hdslb.com/bfs/archive/6c876a4925603f2ca76f7eef39445f1f604f976b.jpg"],
    ["event", "2018-08-19", "bilibili Moe 2018 动画艺术大赏", "获奖揭晓", "https://www.bilibili.com/video/BV17W411975F/",
      "https://i0.hdslb.com/bfs/archive/0e68209c07e722a3a8425911544d83c5940162f8.jpg"],
    ["event", "2019-02-04", "2019 哔哩哔哩拜年祭", "活动回放", "https://www.bilibili.com/video/BV17t411y7R1/",
      "https://i0.hdslb.com/bfs/archive/98180bfc90101d561f34fb598cac31aa4e4a6492.jpg"],
    ["bangumi", "2020-01-10", "某科学的超电磁炮 T", "日本首播", "https://www.bilibili.com/bangumi/play/ss29325",
      "https://i0.hdslb.com/bfs/bangumi/image/d6b96118a865be0a88eb69f4ee7c455c82d4276e.jpg"],
    ["bangumi", "2021-11-06", "英雄联盟：双城之战", "开播", "https://www.bilibili.com/bangumi/media/md28348963/",
      "https://i0.hdslb.com/bfs/bangumi/image/19ede2f3b057cae6d3155a8012aca7d2922388ae.png"],
    ["bangumi", "2022-10-08", "孤独摇滚！", "开播", "https://www.bilibili.com/bangumi/media/md28339735/",
      "https://i0.hdslb.com/bfs/bangumi/image/d9d6284e0919ecfda41981c1f9119f993db62935.jpg"],
    ["bangumi", "2023-01-01", "中国奇谭", "开播", "https://www.bilibili.com/bangumi/media/md28235401/",
      "https://i0.hdslb.com/bfs/bangumi/image/e9ad30dd6f8fa74df16c62de048e35dd5d7ffda1.png"],
    ["event", "2023-01-21", "2023 哔哩哔哩拜年纪", "活动回放", "https://www.bilibili.com/video/BV1zv4y117zo/",
      "https://i2.hdslb.com/bfs/archive/0e5a4cb0eabe39679f09f8bcb0f2d8517d5dc389.jpg"],
    ["movie", "2023-03-24", "铃芽之旅", "中国大陆上映", "https://www.bilibili.com/bangumi/play/ss45005",
      "https://i0.hdslb.com/bfs/bangumi/image/3fcb5df8ac27fb05087376fce63c2b1e8eeb03cf.png"],
    ["movie", "2023-12-06", "机器人之梦", "上映", "https://www.bilibili.com/bangumi/play/ss68518",
      "https://i0.hdslb.com/bfs/bangumi/image/40cef599cb54334020f21c187b35178b32d258b7.png"],
    ["event", "2024-02-09", "2024 哔哩哔哩拜年纪", "活动回放", "https://www.bilibili.com/festival/bnj2024",
      "https://i0.hdslb.com/bfs/common_activity/3f9f0ca5d4a718bfb8b361d4d471808a.png"],
    ["event", "2025-01-28", "2025 哔哩哔哩拜年纪", "活动回放", "https://www.bilibili.com/festival/bnj2025",
      "https://i0.hdslb.com/bfs/common_activity/18cb187a90422588b1cce669339edd23.png"],
    ["event", "2026-02-16", "2026 哔哩哔哩拜年纪", "活动回放", "https://www.bilibili.com/festival/bnj2026",
      "https://i0.hdslb.com/bfs/common_activity/12587946b89a192d96b20ce20b74ae50.png"]
  ];

  const mascotArtwork = {
    "2010-08": {
      url: "https://i0.hdslb.com/bfs/article/922fcc6fbb8b2ba762571445666375dbef9efc51.png@320w.webp",
      caption: "2010 年 8 月 · 原始 22 号参赛稿",
      description: "画师ハオ为 BILI 娘投票活动绘制的 22 号作品",
      companions: [{
        url: "https://bimp.hdslb.com/videoshotpvhdboss/490926291_48dccb-0001.jpg@2400w.webp",
        caption: "2010 年 8 月 · 33 号参赛稿存档",
        description: "作品集标为参与作品 33 的 bilibili-01 设定画面",
        frame: { columns: 10, rows: 10, column: 4, row: 6 }
      }]
    },
    "2015-02": {
      url: "https://i0.hdslb.com/bfs/article/603d161cf65ed8241688f7a61f08fe09d1bae459.jpg@320w.webp",
      caption: "2015 年 2 月 · 情人节插画存档",
      description: "白色版情人节插画中的 22 和 33，画面底部保留 B 站署名",
      portrait: true
    },
    "2017-06": {
      url: "https://i0.hdslb.com/bfs/activity-plat/activity5080/images/init_bg.jpg@320w.webp",
      caption: "2017 年 6 月 · B 站八周年",
      description: "八周年活动主视觉中的 22 和 33"
    },
    "2018-02": {
      url: "https://activity.hdslb.com/blackboard/static/20180206/3f23658826b7a0a46f812d368533dc9f/images/02k6jl1z5p.jpg",
      caption: "2018 年 2 月 · 拜年祭原版页头",
      description: "2018 拜年祭官方专题页头中的 22 和 33",
      wide: true
    },
    "2019-08": {
      url: "https://i0.hdslb.com/bfs/archive/a9eccd6ee300237b69e68e00a7248ea3463843dc.jpg@320w.webp",
      caption: "2019 年 8 月 · 2233 的奇妙冒险",
      description: "站娘官方互动视频封面"
    },
    "2020-08": {
      url: "https://i2.hdslb.com/bfs/archive/4de30194b6cad79617cd8db86b8f762f0070ff84.jpg@320w.webp",
      caption: "2020 年 8 月 · 2233 十周年",
      description: "站娘生日曲《时光软糖》的官方封面"
    },
    "2020-09": {
      url: "https://i0.hdslb.com/bfs/article/5cc930d4873676e575f5389c2c320ab942c736ef.jpg@320w.webp",
      caption: "2020 年 9 月 · 小电视平行宇宙",
      description: "bilibiliGoods 九月预告里刊出的展会海报",
      portrait: true
    },
    "2022-08": {
      url: "https://i2.hdslb.com/bfs/archive/8710bf4de9d947e59da800828848aee81845f5b4.jpg@320w.webp",
      caption: "2022 年 8 月 · 任其蔚蓝",
      description: "22 和 33 的十二周年生日曲封面"
    },
    "2024-08": {
      url: "https://i2.hdslb.com/bfs/archive/4d364749989a59183a265e866618edc3258644fa.jpg@320w.webp",
      caption: "2024 年 8 月 · 心中的永无岛",
      description: "22 和 33 的十四周年生日曲封面"
    },
    "2025-01": {
      url: "https://i0.hdslb.com/bfs/emote/b98656855d782f61cb8edc7f7fca6563ecafff7e.gif@96w.png",
      caption: "2025 年 1 月 · 小电视",
      description: "2025 拜年纪节目单公告使用的微笑小电视表情"
    },
    "2026-08": {
      url: "https://i2.hdslb.com/bfs/archive/7807c67c3e594f23dd10d2223e0db9d2283110bf.jpg@320w.webp",
      caption: "2026 年 8 月 · 夏日幻梦列车",
      description: "22 和 33 的十六周年生日曲封面"
    }
  };

  function archiveMascots(year, month) {
    const period = month ? periodKey(year, month) : `${year}-`;
    const entries = Object.entries(mascotArtwork).filter(([date]) => month ? date === period : date.startsWith(period));
    return entries.flatMap(([, mascot]) => [mascot, ...(mascot.companions ?? [])]);
  }

  function featuredHome(year, month, nativeHome, capacity) {
    const period = periodKey(year, month) + "-";
    const counts = new Map();
    for (const [index, item] of nativeHome.entries()) {
      counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1 / (1 + index / 6));
    }
    const ordered = homeFeatures.filter(([, date]) => date.startsWith(period)).sort((left, right) =>
      (counts.get(right[0]) ?? 0) - (counts.get(left[0]) ?? 0));
    const kinds = new Set();
    const results = [];
    const limit = Math.min(3, Math.max(0, Math.floor(capacity / 4)));
    for (const [kind, date, title, milestone, href, cover] of ordered) {
      if (results.length >= limit) break;
      if (kinds.has(kind)) continue;
      kinds.add(kind);
      results.push({ id: href, kind, date, title, milestone, href, ...(cover && { cover: `${cover}@480w.webp` }) });
    }
    if (!results.length && limit) {
      const video = globalThis.biliYearsLandmarks?.find(entry => entry.cover && entry.date.startsWith(period)) ??
        globalThis.biliYearsArchiveCovers?.get(periodKey(year, month));
      if (video) {
        const href = `https://www.bilibili.com/video/${video.id}/`;
        const { title, date, cover, creator } = video;
        results.push({ id: href, kind: "video", date, title, milestone: creator, href, cover });
      }
    }
    return results;
  }

  function homeTypes(year, month, from, to) {
    const oldest = Number(year) <= 2013;
    const earlyTypes = {
      "游戏": ["游戏 实况解说", "游戏 对战", "游戏 名场面集锦"],
      "动画影视": ["动画 MAD", "动画 手书"],
      "鬼畜娱乐": ["鬼畜 音MAD", "鬼畜 调教", "鬼畜 恶搞模仿"],
      "舞蹈": ["宅舞 翻跳"],
      "音乐": ["音乐 VOCALOID", "歌曲 翻唱"],
      "生活": ["美食 教程", "宠物 日常", "旅行 纪录"],
      "运动": ["篮球 比赛集锦", "骑行 纪录"],
      "手工": ["折纸 教程", "模型 组装"],
      "知识科技": ["数码 评测", "科学 科普"]
    };
    const groups = Object.entries(sections).map(([section, config], group) => {
      const queries = oldest ? earlyTypes[section] : Number(year) <= 2015
        ? [...earlyTypes[section], ...config.queries.filter(query => !/竖屏|踩点|vlog|整活/i.test(query))]
        : config.queries;
      return queries.map((query, type) => ({
        id: `home-type-${group}-${type}`, section, query, terms: [query], from, to,
        style: searchFormat(query)?.style, source: "generated-type"
      }));
    });
    const offset = (month - 1) % groups.length;
    const rotated = [...groups.slice(offset), ...groups.slice(0, offset)];
    return Array.from({ length: Math.max(...groups.map(group => group.length)) }, (_, round) =>
      rotated.flatMap(group => group[round] ? [group[round]] : [])).flat();
  }

  function profileFor(year, month) {
    if (!monthsFor(year).includes(month)) return null;
    const period = periodKey(year, month);
    if (cache.has(period)) return cache.get(period);
    const phase = phases.find(entry => Number(year) <= entry.until);
    const monthFrom = period === "2009-06" ? "2009-06-26" : `${period}-01`;
    const monthTo = new Date(Date.UTC(Number(year), month, 0)).toISOString().slice(0, 10);
    const issues = weekly.get(period) ?? [];
    const landmarks = globalThis.biliYearsLandmarks.filter(video => video.history.observedOn.startsWith(period));
    const issueTopics = issues.map(issue => {
      const [query, ...terms] = headlineAliases[issue.issue] ?? [issue.headline, issue.headline];
      return { id: `weekly-${issue.issue}`, query, terms, from: issue.from < monthFrom ? monthFrom : issue.from,
        to: issue.published, source: "weekly-index" };
    });
    const season = month <= 2 && Number(year) >= 2010 ? [["拜年祭 单品", "拜年祭", "拜年纪"]] : [];
    const quarter = { 1: "一月", 4: "四月", 7: "七月", 10: "十月" }[month];
    if (quarter && Number(year) >= 2015) season.push([`${quarter} 新番 导视`, `${quarter} 新番`, `${month}月 新番`]);
    if (month === 6 && Number(year) >= 2015) season.push(["毕业 动画短片", "毕业动画", "毕业 短片"]);
    const fallback = Number(year) <= 2011
      ? [["东方 MAD", "东方Project", "东方MAD"], ["游戏 实况", "实况解说", "游戏实况"]]
      : [["游戏 高光合集", "高光合集", "实况解说"], ["动画 MAD", "动画混剪", "AMV", "MAD"],
        ["翻唱 原创曲", "翻唱", "原创曲"]];
    const contextTopics = [...season, ...phase.queries, ...fallback].map(([query, ...terms], index) => ({
      id: `context-${index}`, query, terms, from: monthFrom, to: monthTo, source: "era-context"
    }));
    const eventTopics = (datedEvents[period] ?? []).map(([day, query, terms, url], index) => ({
      id: `event-${index}`, query, terms, url, from: `${period}-${day}`, to: monthTo, source: "dated-event"
    }));
    const datedTopics = landmarks.filter(video => video.researchQuery).map(video => ({
      id: `landmark-${video.id}`, query: video.researchQuery, terms: video.researchTerms, from: monthFrom, to: monthTo,
      source: "dated-landmark"
    }));
    const profile = {
      label: `${year} 年 ${month} 月 · ${issues.length ? "当期目录线索" : landmarks.length || eventTopics.length ? "同期发布线索" : "时期线索"}`,
      note: phase.name,
      kind: issues.length ? "weekly-index" : landmarks.length || eventTopics.length ? "dated-landmark" : "era-context",
      weight: eventTopics.length ? 0.27 : issues.length ? 0.23 : landmarks.length ? 0.18 : 0.10,
      issues,
      landmarks: landmarks.length,
      homeTypes: homeTypes(year, month, monthFrom, monthTo),
      topics: [...issueTopics, ...eventTopics, ...datedTopics, ...contextTopics]
    };
    cache.set(period, profile);
    return profile;
  }

  function yearsCovered() {
    return availableYears().map(year => ({
      year, indexMonths: monthsFor(year).filter(month => weekly.has(periodKey(year, month))).length
    }));
  }

  function archiveHeadlines(year, month, includeRecent = false) {
    if (Number(year) > 2019 && !includeRecent) return [];
    const months = month ? [month] : monthsFor(year);
    const seen = new Set();
    const result = [];
    for (const period of months) {
      const context = profileFor(year, period);
      for (const topic of context?.topics ?? []) {
        if (!["dated-event", "dated-landmark", "weekly-index"].includes(topic.source)) continue;
        const title = topic.terms?.[0]?.trim();
        if (!title || seen.has(title)) continue;
        seen.add(title);
        result.push({ title, month: period });
        if (result.length === 2) return result;
      }
    }
    return result;
  }

  globalThis.biliYearsTimeline = { profileFor, yearsCovered, featuredHome, archiveHeadlines, archiveMascots };
})();
