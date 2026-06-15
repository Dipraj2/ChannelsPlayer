const PLAYLIST_URL = "channels.m3u";
const FALLBACK_LOGO =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='96' viewBox='0 0 96 96'%3E%3Crect width='96' height='96' rx='16' fill='%23232931'/%3E%3Cpath fill='%2336c28a' d='M22 30h52a8 8 0 0 1 8 8v26a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8V38a8 8 0 0 1 8-8Zm10-12 16 12 16-12 4 5-9 7H37l-9-7 4-5Z'/%3E%3C/svg%3E";

const state = {
  channels: [],
  filtered: [],
  activeIndex: -1,
  hls: null,
  onlyFavorites: false,
  onlyHttps: false,
  favorites: new Set(JSON.parse(localStorage.getItem("favoriteChannels") || "[]")),
};

const els = {
  video: document.querySelector("#video"),
  playerState: document.querySelector("#playerState"),
  channelCount: document.querySelector("#channelCount"),
  channelList: document.querySelector("#channelList"),
  searchInput: document.querySelector("#searchInput"),
  groupSelect: document.querySelector("#groupSelect"),
  favoritesButton: document.querySelector("#favoritesButton"),
  httpsButton: document.querySelector("#httpsButton"),
  nowLogo: document.querySelector("#nowLogo"),
  nowGroup: document.querySelector("#nowGroup"),
  nowTitle: document.querySelector("#nowTitle"),
  nowUrl: document.querySelector("#nowUrl"),
  statusText: document.querySelector("#statusText"),
  prevButton: document.querySelector("#prevButton"),
  playButton: document.querySelector("#playButton"),
  nextButton: document.querySelector("#nextButton"),
  muteButton: document.querySelector("#muteButton"),
  volumeSlider: document.querySelector("#volumeSlider"),
  pipButton: document.querySelector("#pipButton"),
  fullscreenButton: document.querySelector("#fullscreenButton"),
  themeButton: document.querySelector("#themeButton"),
};

init();

async function init() {
  setupEvents();
  createIcons();

  try {
    const response = await fetch(PLAYLIST_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`Playlist returned ${response.status}`);
    const text = await response.text();
    state.channels = parseM3u(text);
    state.filtered = [...state.channels];
    populateGroups();
    renderChannels();
    setStatus(`Loaded ${state.channels.length} channels.`);
    els.channelCount.textContent = `${state.channels.length} channels from channels.m3u`;
  } catch (error) {
    setStatus(`Could not load channels.m3u. Start a local server and refresh. ${error.message}`, true);
    els.channelCount.textContent = "Playlist not loaded";
  }
}

function parseM3u(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const channels = [];
  let pending = null;

  for (const line of lines) {
    if (!line || line.startsWith("# ") || line.startsWith("##")) continue;

    if (line.startsWith("#EXTINF")) {
      pending = parseExtinf(line);
      continue;
    }

    if (/^https?:\/\//i.test(line) && pending) {
      channels.push({
        ...pending,
        url: line,
        id: `${pending.name}|${line}`,
        secure: line.startsWith("https://"),
      });
      pending = null;
    }
  }

  return channels;
}

function parseExtinf(line) {
  const info = {
    name: "Unnamed channel",
    logo: FALLBACK_LOGO,
    group: "Ungrouped",
  };
  const commaIndex = line.lastIndexOf(",");
  const attrs = commaIndex >= 0 ? line.slice(0, commaIndex) : line;
  const label = commaIndex >= 0 ? line.slice(commaIndex + 1).trim() : "";

  attrs.replace(/([\w-]+)="([^"]*)"/g, (_, key, value) => {
    if (key === "tvg-name" && value) info.name = value.trim();
    if (key === "tvg-logo" && value) info.logo = value.trim();
    if (key === "group-title" && value) info.group = value.trim();
    return "";
  });

  if (label) info.name = label;
  return info;
}

function populateGroups() {
  const groups = [...new Set(state.channels.flatMap((channel) => channel.group.split(",").map((group) => group.trim())))];
  groups.filter(Boolean).sort((a, b) => a.localeCompare(b)).forEach((group) => {
    const option = document.createElement("option");
    option.value = group;
    option.textContent = group;
    els.groupSelect.append(option);
  });
}

function setupEvents() {
  els.searchInput.addEventListener("input", applyFilters);
  els.groupSelect.addEventListener("change", applyFilters);

  els.favoritesButton.addEventListener("click", () => {
    state.onlyFavorites = !state.onlyFavorites;
    els.favoritesButton.setAttribute("aria-pressed", String(state.onlyFavorites));
    applyFilters();
  });

  els.httpsButton.addEventListener("click", () => {
    state.onlyHttps = !state.onlyHttps;
    els.httpsButton.setAttribute("aria-pressed", String(state.onlyHttps));
    applyFilters();
  });

  els.prevButton.addEventListener("click", () => stepChannel(-1));
  els.nextButton.addEventListener("click", () => stepChannel(1));
  els.playButton.addEventListener("click", togglePlay);
  els.muteButton.addEventListener("click", toggleMute);
  els.volumeSlider.addEventListener("input", () => {
    els.video.volume = Number(els.volumeSlider.value);
    els.video.muted = els.video.volume === 0;
    syncMuteButton();
  });
  els.fullscreenButton.addEventListener("click", toggleFullscreen);
  els.pipButton.addEventListener("click", togglePictureInPicture);
  els.themeButton.addEventListener("click", toggleTheme);

  els.video.addEventListener("play", syncPlayButton);
  els.video.addEventListener("pause", syncPlayButton);
  els.video.addEventListener("volumechange", syncMuteButton);
  els.video.addEventListener("waiting", () => setStatus("Buffering..."));
  els.video.addEventListener("playing", () => setStatus("Playing."));
  els.video.addEventListener("error", () => {
    const active = state.channels[state.activeIndex];
    setStatus(`Playback failed${active ? ` for ${active.name}` : ""}. The stream may be offline or blocked by CORS.`, true);
  });

  document.addEventListener("keydown", (event) => {
    if (event.target.matches("input, select")) return;
    if (event.key === "ArrowDown") stepChannel(1);
    if (event.key === "ArrowUp") stepChannel(-1);
    if (event.key === " ") {
      event.preventDefault();
      togglePlay();
    }
  });
}

function applyFilters() {
  const query = els.searchInput.value.trim().toLowerCase();
  const group = els.groupSelect.value;

  state.filtered = state.channels.filter((channel) => {
    const matchesQuery = !query || `${channel.name} ${channel.group} ${channel.url}`.toLowerCase().includes(query);
    const matchesGroup = !group || channel.group.split(",").map((item) => item.trim()).includes(group);
    const matchesFavorite = !state.onlyFavorites || state.favorites.has(channel.id);
    const matchesHttps = !state.onlyHttps || channel.secure;
    return matchesQuery && matchesGroup && matchesFavorite && matchesHttps;
  });

  renderChannels();
}

function renderChannels() {
  els.channelList.replaceChildren();

  if (!state.filtered.length) {
    const empty = document.createElement("div");
    empty.className = "empty-list";
    empty.textContent = "No channels match the current filters.";
    els.channelList.append(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const channel of state.filtered) {
    const index = state.channels.indexOf(channel);
    const row = document.createElement("div");
    row.className = `channel${index === state.activeIndex ? " is-active" : ""}`;
    row.role = "button";
    row.tabIndex = 0;
    row.dataset.index = index;
    row.title = channel.name;
    row.addEventListener("click", () => playChannel(index));
    row.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        playChannel(index);
      }
    });

    const logo = document.createElement("img");
    logo.src = channel.logo || FALLBACK_LOGO;
    logo.alt = "";
    logo.loading = "lazy";
    logo.addEventListener("error", () => {
      logo.src = FALLBACK_LOGO;
    }, { once: true });

    const text = document.createElement("span");
    const title = document.createElement("span");
    title.className = "channel-title";
    title.textContent = channel.name;
    const meta = document.createElement("span");
    meta.className = "channel-meta";
    meta.textContent = `${channel.group || "Ungrouped"} ${channel.secure ? "" : " • HTTP"}`.trim();
    text.append(title, meta);

    const favorite = document.createElement("button");
    favorite.className = `favorite-toggle${state.favorites.has(channel.id) ? " is-on" : ""}`;
    favorite.type = "button";
    favorite.title = "Toggle favorite";
    favorite.setAttribute("aria-label", "Toggle favorite");
    favorite.innerHTML = '<i data-lucide="star"></i>';
    favorite.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleFavorite(channel.id);
    });

    row.append(logo, text, favorite);
    fragment.append(row);
  }

  els.channelList.append(fragment);
  createIcons();
}

function playChannel(index) {
  const channel = state.channels[index];
  if (!channel) return;

  state.activeIndex = index;
  els.playerState.classList.add("is-hidden");
  els.nowLogo.src = channel.logo || FALLBACK_LOGO;
  els.nowGroup.textContent = channel.group || "Ungrouped";
  els.nowTitle.textContent = channel.name;
  els.nowUrl.textContent = channel.url;
  setStatus(`Loading ${channel.name}...`);
  renderChannels();

  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }

  els.video.pause();
  els.video.removeAttribute("src");
  els.video.load();

  const isHls = /\.m3u8($|\?)/i.test(channel.url);
  if (isHls && window.Hls?.isSupported()) {
    state.hls = new Hls({
      enableWorker: true,
      lowLatencyMode: true,
      backBufferLength: 90,
    });
    state.hls.loadSource(channel.url);
    state.hls.attachMedia(els.video);
    state.hls.on(Hls.Events.MANIFEST_PARSED, () => startPlayback());
    state.hls.on(Hls.Events.ERROR, (_, data) => handleHlsError(data));
    return;
  }

  els.video.src = channel.url;
  startPlayback();
}

function startPlayback() {
  els.video.play().catch(() => {
    setStatus("Tap Play to start. Chrome blocked autoplay until you interact.");
    syncPlayButton();
  });
}

function handleHlsError(data) {
  if (!data.fatal) return;

  if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
    setStatus("Network error. Retrying stream...", true);
    state.hls.startLoad();
    return;
  }

  if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
    setStatus("Media error. Recovering playback...", true);
    state.hls.recoverMediaError();
    return;
  }

  setStatus("This stream could not be played. Try another channel.", true);
  state.hls.destroy();
  state.hls = null;
}

function stepChannel(direction) {
  if (!state.filtered.length) return;

  const currentFilteredIndex = state.filtered.findIndex((channel) => state.channels.indexOf(channel) === state.activeIndex);
  const nextFilteredIndex =
    currentFilteredIndex === -1
      ? 0
      : (currentFilteredIndex + direction + state.filtered.length) % state.filtered.length;
  playChannel(state.channels.indexOf(state.filtered[nextFilteredIndex]));
}

function togglePlay() {
  if (!els.video.src && !state.hls) {
    const first = state.filtered[0];
    if (first) playChannel(state.channels.indexOf(first));
    return;
  }

  if (els.video.paused) {
    startPlayback();
  } else {
    els.video.pause();
  }
}

function toggleMute() {
  els.video.muted = !els.video.muted;
  syncMuteButton();
}

async function togglePictureInPicture() {
  if (!document.pictureInPictureEnabled || !els.video.requestPictureInPicture) {
    setStatus("Picture in picture is not available in this browser.", true);
    return;
  }

  if (document.pictureInPictureElement) {
    await document.exitPictureInPicture();
  } else {
    await els.video.requestPictureInPicture();
  }
}

async function toggleFullscreen() {
  const target = document.querySelector(".video-wrap");
  if (!document.fullscreenElement) {
    await target.requestFullscreen?.();
  } else {
    await document.exitFullscreen?.();
  }
}

function toggleFavorite(id) {
  if (state.favorites.has(id)) {
    state.favorites.delete(id);
  } else {
    state.favorites.add(id);
  }
  localStorage.setItem("favoriteChannels", JSON.stringify([...state.favorites]));
  applyFilters();
}

function toggleTheme() {
  document.documentElement.classList.toggle("light");
  localStorage.setItem("theme", document.documentElement.classList.contains("light") ? "light" : "dark");
}

function syncPlayButton() {
  const icon = els.video.paused ? "play" : "pause";
  const text = els.video.paused ? "Play" : "Pause";
  els.playButton.innerHTML = `<i data-lucide="${icon}"></i><span>${text}</span>`;
  createIcons();
}

function syncMuteButton() {
  const muted = els.video.muted || els.video.volume === 0;
  els.muteButton.innerHTML = `<i data-lucide="${muted ? "volume-x" : "volume-2"}"></i><span>${muted ? "Unmute" : "Mute"}</span>`;
  createIcons();
}

function setStatus(message, isError = false) {
  els.statusText.textContent = message;
  els.statusText.style.color = isError ? "var(--danger)" : "var(--muted)";
}

function createIcons() {
  window.lucide?.createIcons({ attrs: { "stroke-width": 2 } });
}

if (localStorage.getItem("theme") === "light") {
  document.documentElement.classList.add("light");
}
