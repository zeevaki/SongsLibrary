/*
  app.js
  Handles API fetching, sorting, DOM rendering, and audio playback.
  All state lives here; index.html and style.css have no logic.
*/


// ── State ─────────────────────────────────────────────────────────────────

// Persisted after fetch so re-sorts don't require a second API call.
let allSongs = [];

// Tracks the active audio and its card element so UI resets correctly
// when playback stops, a new track starts, or the grid is cleared.
let currentAudio = null;
let currentCard  = null;


// ── DOM References ────────────────────────────────────────────────────────

// Resolved once at startup to avoid repeated queries inside hot paths.
const searchForm    = document.getElementById('search-form');
const searchInput   = document.getElementById('search-input');
const sortSelect    = document.getElementById('sort-select');
const songGrid      = document.getElementById('song-grid');
const controlsBar   = document.getElementById('controls-bar');
const resultCount   = document.getElementById('result-count');
const statusMessage = document.getElementById('status-message');


// ── Utilities ─────────────────────────────────────────────────────────────

function formatDuration(ms) {
  if (!ms) return '—';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function getYear(dateString) {
  if (!dateString) return 'Unknown';
  return new Date(dateString).getFullYear();
}

// iTunes returns 100×100 thumbnails by default; swap the size token for
// a higher-resolution version without a separate API request.
function getHighResArtwork(url) {
  if (!url) return '';
  return url.replace('100x100bb', '400x400bb');
}


// ── Sorting ───────────────────────────────────────────────────────────────

// Spreads into a copy before sorting — Array.sort() mutates in place,
// which would corrupt allSongs and break subsequent sort changes.
function sortSongs(songs, method) {
  const copy = [...songs];

  switch (method) {
    case 'az':     return copy.sort((a, b) => a.trackName.localeCompare(b.trackName));
    case 'za':     return copy.sort((a, b) => b.trackName.localeCompare(a.trackName));
    case 'newest': return copy.sort((a, b) => new Date(b.releaseDate) - new Date(a.releaseDate));
    case 'oldest': return copy.sort((a, b) => new Date(a.releaseDate) - new Date(b.releaseDate));
    default:       return copy;
  }
}


// ── Rendering ─────────────────────────────────────────────────────────────

// Play button is omitted when previewUrl is absent — not all iTunes
// tracks include a 30-second clip.
function createSongCard(song) {
  const card = document.createElement('article');
  card.className = 'song-card';

  const year       = getYear(song.releaseDate);
  const duration   = formatDuration(song.trackTimeMillis);
  const artwork    = getHighResArtwork(song.artworkUrl100);
  const album      = song.collectionName || '';
  const previewUrl = song.previewUrl || '';

  const playBtn = previewUrl
    ? `<button
         class="card-play-btn"
         aria-label="Play 30-second preview"
         data-preview-url="${previewUrl}"
       >&#9654;</button>`
    : '';

  card.innerHTML = `
    <div class="card-artwork-wrapper">
      <img
        class="card-artwork"
        src="${artwork}"
        alt="${song.trackName} by ${song.artistName}"
        loading="lazy"
      />
      ${playBtn}
    </div>
    <div class="card-body">
      <p class="card-title"  title="${song.trackName}">${song.trackName}</p>
      <p class="card-artist" title="${song.artistName}">${song.artistName}</p>
      <p class="card-album"  title="${album}">${album}</p>
      <div class="card-meta">
        <span class="card-year">${year}</span>
        <span class="card-duration">${duration}</span>
      </div>
    </div>
  `;

  return card;
}

// Batches all card inserts into a single DocumentFragment so the browser
// performs one reflow instead of one per card.
function renderSongs(songs) {
  stopCurrentAudio();
  songGrid.innerHTML = '';

  if (songs.length === 0) {
    showStatus('No songs found. Try a different search.', 'info');
    controlsBar.classList.add('hidden');
    return;
  }

  const fragment = document.createDocumentFragment();
  songs.forEach(song => fragment.appendChild(createSongCard(song)));
  songGrid.appendChild(fragment);

  const label = songs.length === 1 ? 'song' : 'songs';
  resultCount.textContent = `${songs.length} ${label} found`;

  controlsBar.classList.remove('hidden');
  hideStatus();
}


// ── Status ────────────────────────────────────────────────────────────────

function showStatus(message, type = 'info') {
  statusMessage.textContent = message;
  statusMessage.className = 'status-message';
  if (type === 'error')   statusMessage.classList.add('is-error');
  if (type === 'loading') statusMessage.classList.add('is-loading');
  statusMessage.style.display = 'block';
}

function hideStatus() {
  statusMessage.style.display = 'none';
  statusMessage.textContent = '';
}


// ── Audio Playback ────────────────────────────────────────────────────────

function stopCurrentAudio() {
  if (!currentAudio) return;

  currentAudio.pause();
  currentAudio = null;

  if (currentCard) {
    const btn = currentCard.querySelector('.card-play-btn');
    if (btn) {
      btn.innerHTML = '&#9654;';
      btn.setAttribute('aria-label', 'Play 30-second preview');
    }
    currentCard.classList.remove('is-playing');
    currentCard = null;
  }
}

function togglePlay(previewUrl, card, btn) {
  // Same card — toggle between pause and resume.
  if (currentAudio && currentCard === card) {
    if (currentAudio.paused) {
      currentAudio.play();
      btn.innerHTML = '&#9646;&#9646;';
      btn.setAttribute('aria-label', 'Pause preview');
      card.classList.add('is-playing');
    } else {
      currentAudio.pause();
      btn.innerHTML = '&#9654;';
      btn.setAttribute('aria-label', 'Play 30-second preview');
      card.classList.remove('is-playing');
    }
    return;
  }

  // Different card — stop whatever is playing before starting the new track.
  stopCurrentAudio();

  const audio = new Audio(previewUrl);
  currentAudio = audio;
  currentCard  = card;

  audio.play();
  btn.innerHTML = '&#9646;&#9646;';
  btn.setAttribute('aria-label', 'Pause preview');
  card.classList.add('is-playing');

  audio.addEventListener('ended', () => {
    btn.innerHTML = '&#9654;';
    btn.setAttribute('aria-label', 'Play 30-second preview');
    card.classList.remove('is-playing');
    currentAudio = null;
    currentCard  = null;
  });
}


// ── API ───────────────────────────────────────────────────────────────────

async function fetchSongs(query) {
  const url =
    `https://itunes.apple.com/search` +
    `?term=${encodeURIComponent(query)}` +
    `&entity=song` +
    `&limit=40` +
    `&country=US`;

  stopCurrentAudio();
  showStatus('Loading songs…', 'loading');
  songGrid.innerHTML = '';
  controlsBar.classList.add('hidden');

  try {
    const response = await fetch(url);

    // fetch() only rejects on network failure; HTTP error codes still
    // resolve, so response.ok must be checked explicitly.
    if (!response.ok) {
      throw new Error(`API error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    allSongs = data.results;

    if (allSongs.length === 0) {
      showStatus(`No results for "${query}". Try another search.`, 'info');
      return;
    }

    renderSongs(sortSongs(allSongs, sortSelect.value));

  } catch (error) {
    console.error('fetchSongs error:', error);
    showStatus('Something went wrong. Check your connection and try again.', 'error');
    controlsBar.classList.add('hidden');
  }
}


// ── Event Listeners ───────────────────────────────────────────────────────

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;
  fetchSongs(query);
});

sortSelect.addEventListener('change', () => {
  if (allSongs.length === 0) return;
  renderSongs(sortSongs(allSongs, sortSelect.value));
});

// One delegated listener covers all play buttons rather than attaching
// individual handlers per card, which also works for dynamically added cards.
songGrid.addEventListener('click', (event) => {
  const btn = event.target.closest('.card-play-btn');
  if (!btn) return;

  const card = btn.closest('.song-card');
  const previewUrl = btn.dataset.previewUrl;

  togglePlay(previewUrl, card, btn);
});
