(() => {
  const validMusicId = /^MA[\dA-Z]{8,30}$/;

  function musicTags(tags) {
    const tracks = new Map();
    for (const tag of tags ?? []) {
      if (tag.tag_type !== "bgm" || !validMusicId.test(tag.music_id)) continue;
      const name = typeof tag.tag_name === "string" ? tag.tag_name.replace(/^发现《(.+)》$/, "$1").trim() : "";
      if (name) tracks.set(tag.music_id, { id: tag.music_id, name: name.slice(0, 80) });
    }
    return [...tracks.values()].slice(0, 4);
  }

  function sharesMusic(left, right) {
    return (left.music ?? []).some(track => (right.music ?? []).some(other => track.id === other.id));
  }

  globalThis.biliYearsMedia = { musicTags, sharesMusic, isMusicId: id => typeof id === "string" && validMusicId.test(id),
    key: videoId => `bili-years-media:${videoId}` };
})();
