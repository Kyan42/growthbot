import { studies } from '/studies.js';
import { createBoard } from '/board.js';

const $ = (id) => document.getElementById(id);

const appState = {
  mode: 'demo', // 'demo' | 'live' | 'runtime'
  hostedMode: true,
  runtimeEnv: null,
  runtimeProjects: [],
  projectId: null,
  liveSourceMode: 'upload', // 'upload' | 'folder'
  scannedClips: [],
  demoData: null,
  sessionId: null,
  project: null,
  honesty: null,
  strategies: [],
  memory: [],
  assets: [],
  runs: [],
  posts: [],
  teardowns: [],
  ideas: [],
  workers: [],
  cuts: [],
  miloWorking: false,
  activeMiloRunId: null,
  miloStatusText: '',
  miloReply: '',
  activeStation: null, // 'hq' | 'ideas' | 'studio' | 'review' | null
  activeWorkerFocus: null,
  selectedTeardownIdx: 0,
  proofMode: 'audio', // 'audio' | 'muted'
  selectedCutIdx: 0,
  editingIdeaId: null,
  ideaIdx: 0,
  hqTab: 'milo', // 'milo' | 'memory' | 'strategies'
  hqMemSection: 'rules', // 'rules' | 'references' | 'footage'
  hqRunId: null, // the run shown on the Milo tab; null = the newest
  hqAbout: false,
  liveMiloRun: null, // the run being polled right now, ahead of the next snapshot
  miloIntent: null,
  toastTimer: null
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child == null) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function showToast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(appState.toastTimer);
  appState.toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

const button = (text, onClick, className = 'btn') => el('button', { type: 'button', text, className, onClick });
const label = (text, input) => el('label', { className: 'stack' }, [text, input]);
const row = (...children) => el('div', { className: 'line' }, children);
const copy = (text, tag = 'p') => el(tag, { text });
const projectUrl = () => '/api/runtime/projects/' + encodeURIComponent(appState.projectId);
async function save(path, payload, method = 'POST') {
  const res = await fetch(projectUrl() + path, { method, headers: runtimeHeaders(), body: JSON.stringify(payload) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not save changes');
  return data;
}

function memory(section) {
  appState.hqTab = 'memory';
  appState.hqMemSection = section;
  openPanel('hq');
}

function activity() {
  appState.hqTab = 'milo';
  appState.hqRunId = null;
  openPanel('hq');
}

function refreshTask() {
  const { mode, workers, ideas, cuts, project } = appState;
  const active = workers.find((w) => w.state !== 'sleep');
  const milo = miloStatus();
  const ready = cuts.find((c) => c.status === 'review');
  const waiting = waitingIdeasCount();
  const demo = mode === 'demo';
  let title = 'Where should Milo start?',
    detail = 'Add a reference, find videos in your niche or give Milo a direction.';
  let action = 'Start research',
    go = () => memory('references');
  if (active) {
    title = active.jobTitle || 'Editing video';
    detail = active.name + ' is editing in the production studio';
    action = 'View edit';
    go = () => {
      appState.activeWorkerFocus = active.id;
      openPanel('studio');
    };
  } else if (milo.running) {
    title = milo.text;
    detail = milo.detail;
    action = 'View activity';
    go = activity;
  } else if (ready) {
    title = ready.title;
    detail = 'Ready in the review bay, ' + ready.durationSec + 's vertical video';
    action = 'Review video';
    go = () => {
      appState.selectedCutIdx = cuts.indexOf(ready);
      openPanel('review');
    };
  } else if (waiting) {
    title = waiting === 1 ? 'One idea needs your attention' : waiting + ' ideas are ready';
    detail = 'Choose which video Rover should edit';
    action = 'See ideas';
    go = () => openPanel('ideas');
  } else if (cuts.length) {
    title = 'Your edits';
    detail = 'Review previous versions and download approved videos';
    action = 'Open review bay';
    go = () => openPanel('review');
  } else if (appState.runs.length || ideas.length) {
    title = 'Plan a video for ' + project.name;
    detail = 'Check activity or tell Milo what to make next';
    action = 'Open Milo’s HQ';
    go = activity;
  }
  const icon = document.querySelector('.wordmark svg').cloneNode(true);
  if (active || ready) icon.classList.add('rover');
  const extra = !active && !milo.running && go !== activity ? button('View activity', activity, 'quiet') : null;
  $('task').replaceChildren(
    icon,
    el('div', { className: 'grow' }, [copy(title, 'strong'), copy(detail, 'small')]),
    row(extra, button(action + '  →', go, 'btn btn-primary'))
  );
  if (active || milo.running) $('task').append(el('progress', { 'aria-label': 'Working' }));
  $('boardHint').textContent = demo
    ? 'Recorded demo with sample footage. Nothing is uploaded or posted.'
    : mode === 'runtime'
      ? 'Local project saved on this device'
      : 'Quick clip session';
  $('boardStage')
    .querySelectorAll('.working')
    .forEach((e) => e.remove());
  if (milo.running) $('boardStage').append(button(milo.word, activity, 'working'));
  workers.forEach((worker, i) => {
    if (worker.state === 'sleep') return;
    const flag = button(
      worker.name + ' editing',
      () => {
        appState.activeWorkerFocus = worker.id;
        openPanel('studio');
      },
      'working'
    );
    flag.style.left = [23.7, 44, 63.4][i] + '%';
    flag.style.top = '79%';
    $('boardStage').append(flag);
  });
}

let introBoard;
function renderReferences(refs) {
  const demo = appState.mode === 'demo';
  const index = Math.min(appState.refIndex || 0, refs.length - 1);
  const current = refs[index];
  const player = el('video', {
    poster: demo ? '/demo/media/p' + (index + 1) + '.jpg' : null,
    src: current.url,
    controls: true,
    playsinline: true,
    muted: true,
    autoplay: true,
    'aria-label': current.name
  });
  player.muted = true;
  const turn = (step) => {
    appState.refIndex = (index + refs.length + step) % refs.length;
    renderPanel();
  };
  const notes = current.notes.map(([time, note]) => {
    const beat = button(
      '',
      () => {
        player.currentTime = time;
        player.play().catch(() => {});
      },
      'beat'
    );
    beat.append(copy(clockLabel(time, true), 'b'), copy(note, 'span'));
    return beat;
  });
  function syncTime() {
    const at = current.notes.findLastIndex(([t]) => t <= player.currentTime);
    notes.forEach((n, i) => n.classList.toggle('current', i === at));
  }
  player.ontimeupdate = syncTime;
  player.onended = () => {
    if (index + 1 < refs.length) turn(1);
  };
  syncTime();
  const source = current.source;
  const link =
    source && /^https?:\/\//i.test(source)
      ? el('a', {
          href: source,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: demo ? '@fundimuhh ↗' : 'View original ↗'
        })
      : null;
  const pager = row(
    button('←', () => turn(-1)),
    copy(`${index + 1} of ${refs.length}`, 'span'),
    button('→', () => turn(1))
  );
  const deck = el('section', { className: 'research' }, [
    el('div', { className: 'spread' }, [
      el('div', {}, [
        copy(source?.includes('tiktok.com') ? 'TikTok reference' : 'Video reference', 'small'),
        copy(current.name, 'h3')
      ]),
      refs.length > 1 ? pager : null
    ]),
    el('div', { className: 'watch' }, [
      el('div', { className: 'player' }, [player, link]),
      el('div', { className: 'beats' }, [
        copy(current.focus || 'Video notes', 'strong'),
        ...notes,
        current.memory ? el('div', { className: 'takeaway' }, [copy('Takeaway', 'b'), copy(current.memory)]) : null
      ])
    ]),
    el('div', { className: 'spread' }, [
      button(
        demo ? 'Footage analysis' : 'Analysis log',
        () => {
          appState.hqRunId = 'latest';
          renderPanel();
        },
        'quiet'
      ),
      demo
        ? button('See ideas →', () => openPanel('ideas'), 'btn btn-primary')
        : button('Add references', () => memory('references'))
    ]),
    demo ? null : renderSteerBox()
  ]);
  return deck;
}

function researchClips() {
  if (appState.mode === 'demo')
    return studies.map((s, i) => ({
      ...s,
      url: `/demo/media/study${i + 1}.mp4`,
      source: 'https://www.tiktok.com/@fundimuhh/video/' + s.id
    }));
  return appState.teardowns
    .filter((t) => t.kind === 'reference')
    .map((t) => ({
      url: t.videoUrl,
      name: t.title,
      source: t.sourceUrl,
      notes: noteLines(t.astra?.parsed || t.astra).map((n) => [n.t, n.text]),
      memory: t.calibrated?.calibrated_takeaway || t.astra?.parsed?.summary || t.astra?.summary
    }));
}

const board = createBoard($('boardStage'), {
  onSelect({ station, focus }) {
    if (station === 'hq') {
      activity();
      return;
    }
    appState.activeWorkerFocus = station === 'hq' ? null : focus || null;
    openPanel(station);
  }
});

function waitingIdeasCount() {
  return appState.ideas.filter((i) => i.status === 'waiting').length;
}

function waitingReviewCount() {
  return appState.cuts.filter((c) => c.status === 'review').length;
}

function syncBoardAndChrome() {
  refreshTask();
  const ideasWaiting = waitingIdeasCount();
  const reviewWaiting = waitingReviewCount();
  const activeWorkers = appState.workers.filter((w) => w.state !== 'sleep');

  $('projectName').textContent = appState.project ? appState.project.name : 'Growth Engine';
  $('settingsBtn').hidden = appState.mode !== 'runtime';
  const pill = $('modePill');
  if (appState.mode === 'runtime') {
    pill.classList.add('is-live');
    $('modeLabel').textContent = `Local SQLite / ${appState.project?.driver || 'codex'}`;
    $('backDemoBtn').hidden = true;
  } else if (appState.mode === 'live') {
    pill.classList.add('is-live');
    $('modeLabel').textContent = 'Live / GPT-6.3 Astra';
    $('backDemoBtn').hidden = false;
  } else {
    pill.classList.remove('is-live');
    $('modeLabel').textContent = appState.demoData?.recordedLabel || 'Recorded run / Dec 17';
    $('backDemoBtn').hidden = true;
  }

  // Local mode project switcher (user's own SQLite projects only — no demo project)
  const sel = $('projectSelect');
  if (!appState.hostedMode && sel) {
    $('newProjectBtn').hidden = false;
    $('backDemoBtn').hidden = true;
    const hasProjects = appState.runtimeProjects.length > 0;
    sel.hidden = appState.mode === 'live' || !hasProjects;
    $('projectName').hidden = !sel.hidden;
    sel.textContent = '';
    appState.runtimeProjects.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.name}`;
      sel.appendChild(opt);
    });
    if (appState.mode === 'runtime' && appState.projectId) {
      sel.value = appState.projectId;
    }
  }

  // Station strip updates
  const ideasBadge = $('cardIdeasBadge');
  ideasBadge.textContent = String(ideasWaiting);
  ideasBadge.hidden = ideasWaiting === 0;

  const reviewBadge = $('cardReviewBadge');
  reviewBadge.textContent = String(reviewWaiting);
  reviewBadge.hidden = reviewWaiting === 0;

  const milo = miloStatus();
  $('cardHqSub').textContent = milo.running
    ? `Milo is ${milo.word.toLowerCase()}`
    : `${appState.teardowns.length} clip${appState.teardowns.length === 1 ? '' : 's'} watched`;
  $('cardIdeasSub').textContent = ideasWaiting > 0 ? `${ideasWaiting} waiting on you` : 'All ideas processed';
  $('cardStudioSub').textContent =
    activeWorkers.length > 0
      ? `${activeWorkers.length} Rover active / ${appState.workers.length - activeWorkers.length} idle`
      : 'All Rovers sleeping';
  $('cardReviewSub').textContent =
    reviewWaiting > 0
      ? `${reviewWaiting} cut${reviewWaiting === 1 ? '' : 's'} ready to screen`
      : `${appState.cuts.length} approved`;

  document.querySelectorAll('.station-card').forEach((card) => {
    card.classList.toggle('is-active', card.dataset.station === appState.activeStation);
  });

  // The chip under Milo carries one state word; the stage detail lives in the HQ panel.
  const miloBusy = milo.running;
  board.updateState({
    miloKind: miloBusy ? 'milo' : appState.mode === 'demo' ? 'milo' : 'sleep',
    miloLabel: miloBusy ? `Milo / ${milo.word}` : appState.mode === 'demo' ? 'Milo / Recorded Astra run' : 'Milo / Idle',
    miloDot: miloBusy || appState.mode === 'demo' ? '#4d9bff' : '#8a857b',
    ideasCount: ideasWaiting,
    ideasTotal: appState.ideas.length,
    reviewCount: reviewWaiting,
    totalCuts: appState.cuts.length,
    workers: appState.workers
  });
}

function defaultWorkers() {
  return [
    {
      id: 'w1',
      name: 'Rover 1',
      role: 'Rover / FFmpeg Cutter',
      state: 'sleep',
      jobTitle: '',
      trace: ['Standing by for approved ideas']
    },
    { id: 'w2', name: 'Rover 2', role: 'Rover / Packaging', state: 'sleep', jobTitle: '', trace: ['Standing by'] },
    { id: 'w3', name: 'Rover 3', role: 'Rover / Standby', state: 'sleep', jobTitle: '', trace: ['Standing by'] }
  ];
}

function runtimeHeaders(includeJson = true) {
  const h = {};
  if (includeJson) h['Content-Type'] = 'application/json';
  const key = sessionStorage.getItem('ge_openai_key') || '';
  if (key.startsWith('sk-')) h['X-OpenAI-Key'] = key;
  return h;
}

const watchedRenders = new Set();
function hydrateFromRuntimeSnapshot(snap) {
  if (appState.projectId !== snap.project.id) {
    Object.assign(appState, {
      ideaIdx: 0,
      editingIdeaId: null,
      refIndex: 0,
      hqRunId: null,
      selectedCutIdx: 0,
      hqAbout: false
    });
  }
  appState.mode = 'runtime';
  appState.projectId = snap.project.id;
  appState.project = snap.project;
  appState.honesty = null;
  appState.strategies = snap.strategies || [];
  appState.memory = snap.memory || [];
  appState.assets = snap.assets || [];
  appState.runs = snap.runs || [];
  appState.posts = snap.posts || [];
  appState.ideas = (snap.ideas || []).map((i) => ({
    ...i,
    sourceClip: (snap.assets || []).find((a) => a.id === i.sourceAssetId)?.filename || ''
  }));
  appState.cuts = snap.cuts || [];

  // Map analyzed assets (both footage and two-pass references) into HQ teardowns
  const analyzed = appState.assets.filter((a) => a.teardown);
  appState.teardowns = analyzed.map((a) => {
    const isTwoPass = a.teardown?.mode === 'two-pass-reference';
    const astraRun = isTwoPass ? a.teardown.blind : a.teardown;
    return {
      id: a.id,
      kind: a.kind,
      title: isTwoPass && a.sourceMeta?.title ? a.sourceMeta.title : a.filename,
      videoUrl: a.mediaUrl || `/api/runtime/media/${snap.project.id}/${a.id}.mp4`,
      coverUrl: null,
      durationSec: a.durationSec,
      hasAudio: Boolean(a.hasAudio),
      sourceUrl: a.sourceUrl || null,
      sourceMeta: a.sourceMeta || null,
      calibrated: isTwoPass ? a.teardown.calibrated : null,
      astra: astraRun,
      mutedProof: null
    };
  });

  // Reflect any active Rover runs on the board
  const workers = defaultWorkers();
  const roverRuns = appState.runs.filter((r) => r.agent === 'rover');
  roverRuns.slice(0, 3).forEach((r, idx) => {
    workers[idx].state = r.status === 'running' ? 'edit' : 'sleep';
    workers[idx].jobTitle = r.status === 'running' ? (r.promptSummary || 'Rendering 9:16 cut').slice(0, 32) : '';
    workers[idx].trace = Array.isArray(r.trace) && r.trace.length ? r.trace : [`${r.driver} / ${r.status}`];
    workers[idx].runId = r.id;
    workers[idx].pid = r.pid;
    workers[idx].status = r.status;
  });
  appState.workers = workers;

  const activeMilo = appState.runs.find((r) => r.agent === 'milo' && r.status === 'running');
  appState.miloWorking = Boolean(activeMilo);
  appState.activeMiloRunId = activeMilo ? activeMilo.id : null;
  appState.miloStatusText = activeMilo ? activeMilo.stageLabel || 'Milo / Working' : '';
  // The snapshot is the record: drop the polled copy once it has caught up, or when the project changed.
  const polled = appState.liveMiloRun;
  if (
    polled &&
    (polled.projectId !== snap.project.id || appState.runs.some((r) => r.id === polled.id && r.status !== 'running'))
  ) {
    appState.liveMiloRun = null;
  }
  // A run that was already going when this page loaded gets followed too, so its log keeps moving.
  if (activeMilo && followedRunId !== activeMilo.id) {
    const projectId = snap.project.id;
    followMiloRun(activeMilo.id, activeMilo)
      .catch(() => {})
      .then(() => {
        if (appState.projectId === projectId) return loadRuntimeProject(projectId);
      })
      .catch(() => {});
  }

  if (appState.selectedTeardownIdx >= appState.teardowns.length) appState.selectedTeardownIdx = 0;
  if (appState.selectedCutIdx >= appState.cuts.length) appState.selectedCutIdx = 0;
  syncBoardAndChrome();
  if (appState.activeStation) renderPanel();
  const activeRender = roverRuns.find((r) => r.status === 'running');
  if (activeRender && !watchedRenders.has(activeRender.id)) {
    const projectId = snap.project.id;
    watchedRenders.add(activeRender.id);
    pollRuntimeRun(activeRender.id)
      .catch((error) => showToast(error.message))
      .finally(() => {
        watchedRenders.delete(activeRender.id);
        if (appState.projectId === projectId) loadRuntimeProject(projectId).catch((error) => showToast(error.message));
      });
  }
}

async function refreshRuntimeStatus() {
  if (appState.hostedMode) return;
  try {
    const res = await fetch('/api/runtime/status');
    if (!res.ok) return;
    const data = await res.json();
    appState.runtimeEnv = data.env || appState.runtimeEnv;
    appState.runtimeProjects = data.projects || [];
    syncBoardAndChrome();
  } catch {}
}

async function loadRuntimeProject(projectId) {
  const res = await fetch(`/api/runtime/projects/${encodeURIComponent(projectId)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Could not load project');
  hydrateFromRuntimeSnapshot(data);
}

async function pollRuntimeRun(runId, onTick) {
  while (true) {
    await new Promise((r) => setTimeout(r, 1100));
    const res = await fetch(`/api/runtime/runs/${encodeURIComponent(runId)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lost run status');
    const run = data.run || data;
    if (onTick) onTick(run);
    if (run.status === 'done' || run.status === 'cancelled') return run;
    if (run.status === 'error') throw new Error(run.error || 'Run failed');
  }
}

function saveDemoMemory() {
  if (appState.mode !== 'demo') return;
  try {
    localStorage.setItem('growthbot.demo.memory', JSON.stringify(appState.memory));
  } catch {
    showToast('Rules are only available in this tab');
  }
}

function loadEmptyWorkspace() {
  appState.mode = 'empty';
  appState.projectId = null;
  appState.sessionId = null;
  appState.project = { name: 'New project' };
  appState.honesty = null;
  appState.teardowns = [];
  appState.strategies = [];
  appState.memory = [];
  appState.assets = [];
  appState.runs = [];
  appState.posts = [];
  appState.ideas = [];
  appState.cuts = [];
  appState.workers = defaultWorkers();
  appState.miloWorking = false;
  appState.miloIntent = 'idle';
  appState.activeMiloRunId = null;
  appState.miloStatusText = 'Milo · Ready';
  appState.miloReply = '';
  appState.hqRunId = null;
  syncBoardAndChrome();
}

function loadDemoWorkspace() {
  if (!appState.demoData) return loadEmptyWorkspace();
  const d = structuredClone(appState.demoData);
  appState.mode = 'demo';
  appState.projectId = null;
  appState.sessionId = null;
  appState.project = d.project;
  appState.honesty = d.honesty;
  appState.strategies = d.strategies;
  appState.memory = [
    {
      id: 'demo-mem-1',
      source: 'milo-reference',
      text: 'Open on the visual transformation or stakes within 0.5s — skip slow 3-4s walk-ups.'
    },
    {
      id: 'demo-mem-2',
      source: 'review',
      text: 'Export silent 9:16 studio showcases so a rights-cleared TikTok sound can be paired on the 8.5s reveal.'
    }
  ];
  appState.assets = [];
  appState.runs = [];
  appState.posts = [];
  appState.miloReply = '';
  appState.liveMiloRun = null;
  appState.miloWorking = false;
  appState.hqRunId = null;
  appState.hqAbout = false;
  appState.teardowns = d.teardowns;
  appState.ideas = d.ideas;
  appState.workers = defaultWorkers();
  appState.ideaIdx = 0;
  appState.refIndex = 0;
  appState.cuts = [];

  appState.memory.push(...studies.map((s) => ({ id: 'demo-mem-' + s.id, source: 'reference', text: s.memory })));
  try {
    const saved = JSON.parse(localStorage.getItem('growthbot.demo.memory'));
    if (Array.isArray(saved)) appState.memory = saved;
  } catch {}
  appState.selectedTeardownIdx = 0;
  appState.proofMode = 'audio';
  appState.selectedCutIdx = 0;
  appState.editingIdeaId = null;
  syncBoardAndChrome();
  if (appState.activeStation) renderPanel();
}

// ---------- Panel shell ----------
const STATION_META = {
  hq: { kicker: 'HQ', title: 'Milo' },
  ideas: { kicker: 'IDEAS BOARD / QUEUE', title: 'Ideas board' },
  studio: { kicker: 'PRODUCTION STUDIO / ROVERS', title: 'Production studio' },
  review: { kicker: 'REVIEW BAY / SCREENING ROOM', title: 'Review bay' }
};

function openPanel(station) {
  if (station === 'ideas' && appState.activeStation !== 'ideas') appState.editingIdeaId = null;
  appState.activeStation = station;
  document.querySelector('.app-shell').inert = true;
  $('panelBackdrop').classList.add('open');
  $('stationPanel').classList.add('open');
  syncBoardAndChrome();
  renderPanel();
  $('closePanelBtn').focus({ preventScroll: true });
}

function closePanel() {
  document.querySelector('.app-shell').inert = false;
  appState.activeStation = null;
  appState.activeWorkerFocus = null;
  $('panelBackdrop').classList.remove('open');
  $('stationPanel').classList.remove('open');
  $('panelBody')
    .querySelectorAll('video')
    .forEach((v) => v.pause());
  board.updateState({ selectedTarget: null });
  syncBoardAndChrome();
}

function renderPanel() {
  const st = appState.activeStation;
  if (!st) return;
  const meta = STATION_META[st];
  $('ideaTools')?.remove();
  $('stationPanel').dataset.station = st;
  $('stationPanel').classList.toggle('ideaSheet', st === 'ideas');
  $('stationPanel').style.setProperty('--cards', Math.max(1, Math.min(3, appState.ideas.length - appState.ideaIdx)));
  $('stationPanel').classList.toggle('show-cards', st === 'ideas' && appState.ideas.length > 0 && !appState.editingIdeaId);
  $('stationPanel')
    .querySelector('.panel-header')
    .classList.toggle('sheetTitle', st === 'ideas');
  $('panelBody').scrollTop = 0;
  $('panelKicker').textContent = meta.kicker;
  $('panelTitle').textContent =
    st === 'hq' ? (HQ_TABS.find((t) => t.id === appState.hqTab) || HQ_TABS[0]).title : meta.title;

  document.querySelectorAll('#panelTabs .panel-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === st);
  });
  syncHqTabs(st);

  const body = $('panelBody');
  // A video taken out of the page keeps playing its sound unless it is paused first.
  body.querySelectorAll('video').forEach((v) => v.pause());
  body.textContent = '';

  if (st === 'hq') renderHqPanel(body);
  else if (st === 'ideas') renderIdeasPanel(body);
  else if (st === 'studio') renderStudioPanel(body);
  else if (st === 'review') renderReviewPanel(body);
}

// HQ has its own tabs (Milo, Memory, Strategies) in place of the station tabs, which read as parts of HQ.
function syncHqTabs(st) {
  $('stationPanel').classList.toggle('is-hq', st === 'hq');
  let bar = $('hqTabs');
  if (!bar) {
    bar = el(
      'div',
      { className: 'panel-tabs', id: 'hqTabs', role: 'tablist', 'aria-label': 'HQ' },
      HQ_TABS.map((t) =>
        el('button', {
          type: 'button',
          className: 'panel-tab',
          role: 'tab',
          'data-hq-tab': t.id,
          text: t.label,
          onClick: () => {
            appState.hqTab = t.id;
            appState.hqRunId = null;
            renderPanel();
          }
        })
      )
    );
    $('panelTabs').after(bar);
  }
  if (st !== 'hq') return;
  [...bar.children].forEach((b) => {
    const on = b.dataset.hqTab === appState.hqTab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  // The brackets on the board follow the tab: Milo himself, or the room.
  board.updateState({ selectedTarget: appState.hqTab === 'milo' ? 'milo' : 'hq' });
}

// ---------- HQ panel ----------
// Three tabs. Milo: what he is doing, and the log of one run. Memory: the rows he keeps. Strategies.
// A line at the top of every tab says whether he is studying a reference, strategizing, or not running.

const HQ_TABS = [
  { id: 'milo', label: 'Activity', title: 'Milo' },
  { id: 'memory', label: 'Memory', title: "Milo's memory" },
  { id: 'strategies', label: 'Strategies', title: 'Strategies' }
];

// Studying = watching a reference video. Strategizing = watching your footage, or acting on a direction, to plan ideas.
const MILO_STATE = {
  studying: { word: 'Studying', doing: 'studying a reference', done: 'Studied' },
  strategizing: { word: 'Strategizing', doing: 'strategizing', done: 'Strategized' }
};

// Set while the HQ panel is drawn, so a poll tick refreshes the status line and the log without rebuilding
// the video or anything being typed.
let hqLive = null;
// The run this page is already polling, so a snapshot reload does not start a second poller for it.
let followedRunId = null;

function clockLabel(sec, tenths = false) {
  const t = Math.round(Math.max(0, Number(sec) || 0) * 10) / 10;
  const m = Math.floor(t / 60);
  const rest = t - m * 60;
  const whole = Math.floor(rest + 1e-6);
  const tenth = Math.round((rest - whole) * 10);
  const base = `${m}:${String(whole).padStart(2, '0')}`;
  return tenths && tenth > 0 ? `${base}.${tenth}` : base;
}

// Titles arrive with a trailing note in brackets ("… (Silent Export)"); the panel shows the name only.
function clipName(td) {
  return String(td.title || 'Clip').replace(/\s*\([^)]*\)\s*$/, '') || 'Clip';
}

function timeOfDay(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function tokensLabel(usage) {
  if (!usage) return '';
  const n = usage.total_tokens ?? (usage.input_tokens || 0) + (usage.output_tokens || 0);
  return n ? `${Number(n).toLocaleString('en-US')} tokens` : '';
}

function secondsLabel(ms) {
  return ms > 0 ? `${(ms / 1000).toFixed(1)}s` : '';
}

// The Responses API items recorded for a watch (video_metadata, video_read): one log line per call.
function apiLines(trace) {
  const items = Array.isArray(trace) ? trace : [];
  const outputs = new Map();
  items.forEach((item) => {
    if (/_output$/.test(item?.type || '') && item.call_id) outputs.set(item.call_id, item);
  });
  const lines = [];
  items.forEach((item) => {
    if (!item || /_output$/.test(item.type || '')) return;
    const name = String(item.type || 'call').replace(/_call$/, '');
    let detail = String(outputs.get(item.call_id)?.summary || item.summary || '');
    try {
      const meta = JSON.parse(detail);
      if (meta && typeof meta === 'object' && meta.duration_seconds != null) {
        detail = [
          `${meta.duration_seconds}s`,
          meta.width && meta.height ? `${meta.width}×${meta.height}` : null,
          meta.has_audio ? 'audio track' : 'no audio track'
        ]
          .filter(Boolean)
          .join(' / ');
      }
    } catch {}
    detail = detail.replace(/^video_read returned /, '');
    lines.push({ tag: 'api', text: detail ? `${name} → ${detail}` : name });
  });
  return lines;
}

// Milo's timestamped notes on a clip, as log lines that can jump the video.
function noteLines(parsed) {
  const beats = Array.isArray(parsed?.beats) ? parsed.beats : [];
  return beats
    .filter((b) => b && (b.note || b.visual))
    .map((b) => ({
      tag: b.timeLabel || clockLabel(b.t, true),
      t: Number(b.t) || 0,
      text: b.note || b.visual,
      sees: b.note ? b.visual || '' : '',
      hears: b.audio || ''
    }));
}

// Recorded demo and the hosted sandbox keep no run rows, so each saved read of a clip is shown as one run.
function recordedSessions() {
  const out = [];
  appState.teardowns.forEach((td) => {
    const file = String(td.videoUrl || '')
      .split('/')
      .pop();
    const ideas = appState.ideas.filter((i) => i.sourceClip && i.sourceClip === file);
    const add = (run, muted) => {
      if (!run) return;
      const parsed = run.parsed || {};
      const finished = [
        run.model,
        secondsLabel(run.elapsedMs) ? `finished in ${secondsLabel(run.elapsedMs)}` : null,
        tokensLabel(run.usage)
      ]
        .filter(Boolean)
        .join(' / ');
      out.push({
        id: `${td.id}${muted ? ':muted' : ''}`,
        assetId: td.id,
        state: td.kind === 'reference' ? 'studying' : 'strategizing',
        status: 'done',
        subjectLabel: td.kind === 'reference' ? 'Reference' : 'Your footage',
        subject: clipName(td),
        subjectMeta: [
          td.durationSec ? clockLabel(td.durationSec) : null,
          muted ? 'audio stripped' : td.hasAudio === false ? 'silent clip' : 'with sound'
        ]
          .filter(Boolean)
          .join(' / '),
        video: td.videoUrl ? { url: td.videoUrl, poster: td.coverUrl || null, muted } : null,
        link: td.sourceUrl || null,
        resultLabel: 'Verdict',
        result: parsed.hook_verdict || parsed.summary || '',
        doing: '',
        meta: [appState.mode === 'demo' ? 'recorded' : null, run.model || null].filter(Boolean),
        lines: [
          ...apiLines(run.trace),
          finished ? { tag: 'model', text: finished } : null,
          ...noteLines(parsed),
          ...(muted
            ? []
            : ideas.map((i) => ({ tag: i.kind === 'shot_request' ? 'shot' : 'idea', text: i.title, go: 'ideas' })))
        ].filter(Boolean)
      });
    };
    add(td.astra, false);
  });
  return out;
}

// Local SQLite projects: one session per row in `runs`, newest first.
function runtimeSessions() {
  const runs = appState.runs.filter((r) => r.agent === 'milo');
  // A poll tick can land after a project switch; only this project's run belongs in the list.
  const live = appState.liveMiloRun?.projectId === appState.projectId ? appState.liveMiloRun : null;
  if (live) {
    const at = runs.findIndex((r) => r.id === live.id);
    if (at < 0) runs.unshift(live);
    else if (runs[at].status === 'running') runs[at] = live;
  }
  // An asset row holds only its latest notes, so only the newest finished run on it shows them.
  const notesOwner = new Map();
  runs.forEach((r) => {
    const assetId = r.status === 'done' ? r.result?.assetId : null;
    if (assetId && !notesOwner.has(assetId)) notesOwner.set(assetId, r.id);
  });

  return runs.map((run) => {
    // Runs have no kind column; the server writes these two summary shapes (server.js). Anything else is a direction.
    const summary = String(run.promptSummary || '');
    const ref = summary.match(/^Import (\S+) reference: (\S+)/);
    const watch = summary.match(/^Watch & listen: (.+)$/);
    const asset =
      appState.assets.find((a) => a.id === run.result?.assetId) ||
      (ref ? appState.assets.find((a) => a.sourceUrl === ref[2]) : null) ||
      (watch ? appState.assets.find((a) => a.filename === watch[1]) : null) ||
      null;
    const studying = /^Auto-research/i.test(summary) || Boolean(ref) || asset?.kind === 'reference';
    // A CLI agent prints its JSON actions to stdout, which lands in the trace. Once that output has been parsed
    // (the reply shows as the result), the raw JSON folds into one line.
    const parsedOutput = Boolean(run.result?.reply);
    let foldedJson = false;
    const lines = [];
    (Array.isArray(run.trace) ? run.trace : []).forEach((entry) => {
      const text = String(entry);
      if (parsedOutput && /^\s*([{}\[\]]|"[^"]+"\s*:)/.test(text)) {
        if (!foldedJson) lines.push({ tag: 'log', text: 'Returned its actions as JSON.' });
        foldedJson = true;
        return;
      }
      lines.push({ tag: 'log', text });
    });
    let resultLabel = '';
    let result = '';

    const t = asset && notesOwner.get(asset.id) === run.id ? asset.teardown : null;
    if (t) {
      const twoPass = t.mode === 'two-pass-reference';
      const parsed = (twoPass ? t.blind : t.parsed) || {};
      let at = -1;
      lines.forEach((line, i) => {
        if (/(finished|locked its blind read) in \d/.test(line.text)) at = i;
      });
      if (at < 0) at = lines.length - 1;
      lines.splice(at + 1, 0, ...noteLines(parsed));
      lines.splice(at, 0, ...apiLines(t.trace));
      resultLabel = twoPass && t.calibrated?.calibrated_takeaway ? 'Takeaway' : 'Verdict';
      result = (twoPass && t.calibrated?.calibrated_takeaway) || parsed.hook_verdict || parsed.summary || '';
      if (twoPass && t.calibrated?.what_changed_my_mind)
        lines.push({ tag: 'pass 2', text: `Changed mind: ${t.calibrated.what_changed_my_mind}` });
      if (twoPass && t.calibrated?.transfer_to_product)
        lines.push({ tag: 'pass 2', text: `For this product: ${t.calibrated.transfer_to_product}` });
    } else if (run.status === 'done' && run.result?.reply) {
      resultLabel = 'Reply';
      result = run.result.reply;
    }
    // What the run left behind, each line a link to where it now lives.
    const applied = run.result?.applied || {};
    const ids = (...lists) => [...new Set(lists.flat().filter(Boolean))];
    ids(run.result?.ideaId, run.result?.shotRequestId, applied.ideas, applied.updatedIdeas).forEach((id) => {
      const idea = appState.ideas.find((i) => i.id === id);
      if (idea) lines.push({ tag: idea.kind === 'shot_request' ? 'shot' : 'idea', text: idea.title, go: 'ideas' });
    });
    ids(run.result?.strategyId, applied.strategies).forEach((id) => {
      const strategy = appState.strategies.find((x) => x.id === id);
      if (strategy) lines.push({ tag: 'strategy', text: strategy.title, tab: 'strategies' });
    });
    ids(applied.memory).forEach((id) => {
      const rule = appState.memory.find((m) => m.id === id);
      if (rule) lines.push({ tag: 'rule', text: rule.text, tab: 'memory' });
    });
    // While it runs, the last line is the stage the server reports right now.
    if (run.status === 'running' && run.stageLabel) lines.push({ tag: 'now', text: run.stageLabel, now: true });
    if (run.status === 'error') {
      resultLabel = 'Failed';
      result = run.error || 'This run failed.';
    } else if (run.status === 'cancelled') {
      resultLabel = 'Stopped';
      result = 'This run was stopped before it finished.';
    }

    const took = run.startedAt && run.finishedAt ? new Date(run.finishedAt) - new Date(run.startedAt) : 0;
    const meta = asset?.sourceMeta || {};
    return {
      id: run.id,
      assetId: asset?.id || null,
      state: studying ? 'studying' : 'strategizing',
      status: run.status || 'done',
      subjectLabel: ref || asset?.kind === 'reference' ? 'Reference' : watch ? 'Your footage' : 'Your direction',
      subject: ref ? meta.title || ref[2] : watch ? watch[1] : summary,
      subjectMeta: [
        ref ? meta.platform || ref[1] : null,
        asset?.durationSec ? clockLabel(asset.durationSec) : null,
        asset && !ref ? (asset.hasAudio ? 'with sound' : 'silent clip') : null,
        meta.viewCount != null ? `${Number(meta.viewCount).toLocaleString('en-US')} views` : null
      ]
        .filter(Boolean)
        .join(' / '),
      video: asset?.mediaUrl ? { url: asset.mediaUrl, poster: null, muted: false } : null,
      link: ref ? ref[2] : asset?.sourceUrl || null,
      resultLabel,
      result,
      doing: ref ? meta.title || ref[2] : watch ? `watching ${watch[1]}` : `on your direction: ${summary}`,
      meta: [run.driver, run.pid ? `PID ${run.pid}` : null, timeOfDay(run.startedAt), secondsLabel(took)].filter(Boolean),
      lines
    };
  });
}

function miloSessions() {
  return appState.mode === 'runtime' ? runtimeSessions() : recordedSessions();
}

function miloStatus() {
  const sessions = miloSessions();
  const running = sessions.find((s) => s.status === 'running');
  if (running || (appState.mode !== 'demo' && appState.miloWorking)) {
    const state = running?.state || appState.miloIntent || 'strategizing';
    return {
      sessions,
      running: true,
      dot: 'on',
      word: MILO_STATE[state].word,
      text: `Milo is ${MILO_STATE[state].doing}`,
      detail: running?.doing || String(appState.miloStatusText || '').replace(/^Milo \/ /, '')
    };
  }
  if (appState.mode === 'demo') {
    const when = String(appState.demoData?.recordedLabel || '').replace(/^Recorded run \/ /, '');
    return {
      sessions,
      running: false,
      dot: 'recorded',
      word: 'Recorded',
      text: 'Recorded run',
      detail: [when, 'nothing is running now'].filter(Boolean).join(' / ')
    };
  }
  const last = sessions[0];
  return {
    sessions,
    running: false,
    dot: 'idle',
    word: 'Idle',
    text: 'Milo is idle',
    detail: last ? `last run: ${last.subject}` : 'no runs yet'
  };
}

// Polls one run to its end, keeping the board chip, the status line and the open log in step with it.
async function followMiloRun(runId, seed = {}) {
  followedRunId = runId;
  appState.miloWorking = true;
  appState.activeMiloRunId = runId;
  appState.liveMiloRun = {
    id: runId,
    projectId: appState.projectId,
    agent: 'milo',
    status: 'running',
    stageLabel: 'Starting...',
    trace: [],
    startedAt: new Date().toISOString(),
    ...seed
  };
  appState.hqTab = 'milo';
  appState.hqRunId = null;
  syncBoardAndChrome();
  if (appState.activeStation === 'hq') renderPanel();
  try {
    return await pollRuntimeRun(runId, (run) => {
      appState.liveMiloRun = run;
      syncBoardAndChrome();
      if (appState.activeStation === 'hq' && hqLive) hqLive.tick();
    });
  } finally {
    appState.miloWorking = false;
    appState.activeMiloRunId = null;
    syncBoardAndChrome();
    if (appState.activeStation === 'hq') renderPanel();
  }
}

function openMiloRun(assetId) {
  const session = miloSessions().find((s) => s.assetId === assetId);
  if (!session) return;
  appState.hqTab = 'milo';
  appState.hqRunId = session.id;
  renderPanel();
}

function renderHqPanel(container) {
  hqLive = null;
  const status = miloStatus();
  const tab = HQ_TABS.some((t) => t.id === appState.hqTab) ? appState.hqTab : 'milo';

  if (appState.mode === 'demo') {
    status.text = 'Recorded demo';
    status.detail = tab === 'milo' && !appState.hqRunId ? 'Tracing TikTok references' : '';
  }
  const dot = el('span', { className: `hq-dot is-${status.dot}`, 'aria-hidden': 'true' });
  const statusText = el('strong', { text: status.text });
  const statusDetail = el('span', { className: 'hq-status-detail', text: status.detail });

  const stopBtn =
    appState.mode === 'runtime' && appState.activeMiloRunId
      ? el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Stop',
          onClick: async () => {
            await fetch(`/api/runtime/runs/${encodeURIComponent(appState.activeMiloRunId)}/cancel`, { method: 'POST' });
            showToast('Sent stop signal to Milo');
          }
        })
      : null;

  const canExplain = appState.mode === 'demo' && appState.honesty;
  const aboutBtn = canExplain
    ? el('button', {
        type: 'button',
        className: 'hq-link',
        'aria-expanded': String(Boolean(appState.hqAbout)),
        text: "What's real?",
        onClick: () => {
          appState.hqAbout = !appState.hqAbout;
          renderPanel();
        }
      })
    : null;

  const group = (label, lines) =>
    el('div', {}, [
      el('div', { className: 'hq-label', text: label }),
      el(
        'ul',
        {},
        lines.map((line) => el('li', { text: line }))
      )
    ]);
  const about =
    canExplain && appState.hqAbout
      ? el('div', { className: 'hq-about muted' }, [
          group('Real', appState.honesty.real),
          group('Recorded', appState.honesty.recorded),
          appState.project?.disclaimer ? el('div', { text: appState.project.disclaimer }) : null
        ])
      : null;

  const refs = researchClips();
  let milo = null;
  let content;
  if (tab === 'memory') content = renderHqMemory();
  else if (tab === 'strategies') content = renderHqStrategies();
  else {
    if (refs.length && !appState.hqRunId && !status.running) {
      content = renderReferences(refs);
    } else {
      milo = renderHqMilo(status.sessions);
      content = el('div', { className: 'stack' }, [
        refs.length ? button('← Reference studies', activity, 'quiet') : null,
        milo.node
      ]);
    }
  }

  hqLive = {
    tick() {
      const now = miloStatus();
      dot.className = `hq-dot is-${now.dot}`;
      statusText.textContent = now.text;
      statusDetail.textContent = now.detail;
      if (milo) milo.tick(now.sessions);
    }
  };

  container.appendChild(
    el('div', { className: 'hq' }, [
      el('div', { className: 'hq-status' }, [dot, statusText, statusDetail, stopBtn || aboutBtn]),
      about,
      content
    ])
  );
  if (milo) milo.ready();
}

// Milo tab: the selected run. What he watched on the left; the outcome and the log on the right.
function renderHqMilo(sessions) {
  const idle = { tick() {}, ready() {} };

  if (!sessions.length) {
    const goMemory = (section) => () => {
      appState.hqTab = 'memory';
      appState.hqMemSection = section;
      renderPanel();
    };
    const card = el(
      'div',
      { className: 'card' },
      appState.mode === 'runtime'
        ? [
            el('div', { className: 'card-title', text: 'Where should I start?' }),
            el('p', {
              className: 'muted',
              text: 'Give him a clip from your footage to watch, a TikTok or YouTube Shorts link to study, or a direction below. Each run shows up here with its log.'
            }),
            el('div', { className: 'steer-row' }, [
              el('button', {
                type: 'button',
                className: 'btn btn-primary btn-sm',
                text: appState.miloWorking ? 'Milo working...' : 'Start Autonomous Kickoff',
                disabled: appState.miloWorking,
                onClick: () => startAutonomousKickoff(appState.projectId)
              }),
              el('button', { type: 'button', className: 'btn btn-sm', text: 'Pick footage', onClick: goMemory('footage') }),
              el('button', {
                type: 'button',
                className: 'btn btn-sm',
                text: 'Add a reference',
                onClick: goMemory('references')
              })
            ])
          ]
        : [
            el('div', { className: 'card-title', text: 'No clips analyzed yet' }),
            el('p', {
              className: 'muted',
              text: 'Upload a short clip in "Try Your Own Clip" to have Milo watch and listen with GPT-6.3 Astra.'
            })
          ]
    );
    return {
      ...idle,
      node: el('div', { className: 'hq-milo' }, [card, appState.mode === 'runtime' ? renderSteerBox() : null])
    };
  }

  let idx = sessions.findIndex((s) => s.id === appState.hqRunId);
  if (idx < 0) idx = 0;
  const s = sessions[idx];

  const go = (to) => () => {
    appState.hqRunId = sessions[to].id;
    renderPanel();
  };
  const pager =
    sessions.length > 1
      ? el('div', { className: 'hq-pager' }, [
          el('button', {
            type: 'button',
            className: 'hq-step',
            'aria-label': 'Previous run',
            disabled: idx === 0,
            text: '‹',
            onClick: go(idx - 1)
          }),
          el('span', { className: 'hq-pager-count', text: `Run ${idx + 1} of ${sessions.length}` }),
          el('button', {
            type: 'button',
            className: 'hq-step',
            'aria-label': 'Next run',
            disabled: idx === sessions.length - 1,
            text: '›',
            onClick: go(idx + 1)
          })
        ])
      : null;

  const stateTag = el('span', { className: 'tag' });
  const paintState = (session) => {
    const words = MILO_STATE[session.state];
    stateTag.textContent =
      session.status === 'running'
        ? words.word
        : session.status === 'error'
          ? 'Failed'
          : session.status === 'cancelled'
            ? 'Stopped'
            : words.done;
    stateTag.className = 'tag' + (session.status === 'running' ? ' tag-blue' : '');
  };

  const runbar = el('div', { className: 'hq-runbar' }, [
    el('div', { className: 'hq-run-what' }, [
      stateTag,
      el('span', { className: 'hq-run-subject', title: s.subject, text: s.video ? s.subject : s.subjectLabel }),
      s.video && s.subjectMeta ? el('span', { className: 'hq-run-meta', text: s.subjectMeta }) : null
    ]),
    pager
  ]);

  let videoEl = null;
  let left;
  if (s.video) {
    videoEl = el('video', {
      src: s.video.url,
      poster: s.video.poster,
      controls: true,
      playsinline: true,
      preload: 'metadata'
    });
    if (s.video.muted) videoEl.muted = true;
    left = el('div', { className: 'hq-video' }, [videoEl]);
  } else {
    left = el('div', { className: 'hq-subject' }, [
      el('div', { className: 'hq-label', text: s.subjectLabel }),
      el('div', { className: 'hq-subject-text', text: s.subject }),
      s.subjectMeta ? el('div', { className: 'hq-run-meta', text: s.subjectMeta }) : null,
      s.link
        ? el('a', {
            className: 'hq-run-meta',
            href: s.link,
            target: '_blank',
            rel: 'noopener noreferrer',
            text: 'Open the original'
          })
        : null
    ]);
  }

  const resultBox = el('div', { className: 'hq-result' });
  const logMeta = el('span', { className: 'hq-log-meta' });
  const log = el('ol', { className: 'hq-log', 'aria-label': 'Run log' });
  let notes = [];
  let activeNote = -1;

  const showNote = (at) => {
    activeNote = at;
    notes.forEach((note, i) => note.li.classList.toggle('is-on', i === at));
  };

  const fill = (session) => {
    paintState(session);
    resultBox.textContent = '';
    resultBox.className = 'hq-result' + (session.status === 'error' ? ' is-error' : '');
    resultBox.hidden = !session.result;
    if (session.result) {
      resultBox.append(
        el('div', { className: 'hq-label', text: session.resultLabel }),
        el('p', { className: 'hq-verdict', text: session.result })
      );
    }
    logMeta.textContent = session.meta.join(' / ');
    log.textContent = '';
    notes = [];
    session.lines.forEach((line) => {
      const isNote = line.t != null;
      const li = el('li', { className: 'hq-line' + (isNote ? ' is-note' : '') + (line.now ? ' is-now' : '') });
      const at = notes.length;
      const tag =
        isNote && videoEl
          ? el('button', {
              type: 'button',
              className: 'hq-line-tag hq-line-time',
              title: 'Jump the clip to this moment',
              text: line.tag,
              onClick: () => {
                showNote(at);
                try {
                  videoEl.currentTime = line.t;
                  videoEl.play().catch(() => {});
                } catch {}
              }
            })
          : el('span', { className: 'hq-line-tag', text: line.tag });
      const follow = () => {
        if (line.go) return openPanel(line.go);
        appState.hqTab = line.tab;
        renderPanel();
      };
      const text =
        line.go || line.tab
          ? el('button', { type: 'button', className: 'hq-link', text: `${line.text} →`, onClick: follow })
          : el('span', { className: 'hq-line-main', text: line.text });
      const more =
        isNote && (line.sees || line.hears)
          ? el('div', { className: 'hq-line-more' }, [
              line.sees ? el('div', { text: `Sees: ${line.sees}` }) : null,
              line.hears ? el('div', { text: `Hears: ${line.hears}` }) : null
            ])
          : null;
      li.append(tag, el('div', { className: 'hq-line-text' }, [text, more]));
      if (isNote) notes.push({ li, t: line.t });
      log.appendChild(li);
    });
    if (activeNote >= 0) showNote(Math.min(activeNote, notes.length - 1));
  };
  fill(s);

  if (videoEl) {
    videoEl.addEventListener('timeupdate', () => {
      if (!notes.length || (videoEl.paused && videoEl.currentTime === 0)) return;
      const t = videoEl.currentTime + 0.05;
      let at = 0;
      notes.forEach((note, i) => {
        if (t >= note.t) at = i;
      });
      if (at !== activeNote) {
        showNote(at);
        notes[at].li.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  const steer = appState.mode === 'demo' ? null : renderSteerBox();

  const node = el('div', { className: 'hq-milo' }, [
    runbar,
    el('div', { className: 'hq-main' + (s.video ? '' : ' is-text') }, [
      left,
      el('div', { className: 'hq-read' }, [
        el('div', { className: 'hq-read-inner' }, [
          resultBox,
          el('div', { className: 'hq-log-head' }, [el('span', { className: 'hq-label', text: 'Log' }), logMeta]),
          log
        ])
      ])
    ]),
    steer
  ]);

  const toEnd = () => {
    log.scrollTop = log.scrollHeight;
  };
  return {
    node,
    // A running log follows its newest line; a finished one starts at the top.
    ready() {
      if (s.status === 'running') toEnd();
    },
    tick(next) {
      const now = next.find((x) => x.id === s.id);
      if (!now) return;
      fill(now);
      if (now.status === 'running') toEnd();
    }
  };
}

// Direction box for Milo. Works in a local SQLite project and in the hosted sandbox; the recorded demo has no Milo to wake.
function renderSteerBox() {
  const steerInput = el('input', {
    type: 'text',
    'aria-label': 'Direction for Milo',
    placeholder: 'Give Milo a direction, e.g. pitch 2 ideas from my references'
  });
  const steerBtn = el('button', {
    type: 'button',
    className: 'btn btn-primary btn-sm',
    text: appState.miloWorking ? 'Working...' : 'Wake Milo',
    disabled: appState.miloWorking,
    onClick: async () => {
      const instruction = steerInput.value.trim();
      if (!instruction) return showToast('Enter a direction for Milo');
      steerBtn.disabled = true;
      try {
        if (appState.mode === 'runtime') {
          const res = await fetch(`/api/runtime/projects/${encodeURIComponent(appState.projectId)}/milo/steer`, {
            method: 'POST',
            headers: runtimeHeaders(true),
            body: JSON.stringify({ instruction })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Could not wake Milo');
          const run = await followMiloRun(data.runId, {
            driver: data.driver,
            pid: data.pid || null,
            promptSummary: instruction
          });
          appState.miloReply = run.result?.reply || (run.status === 'cancelled' ? 'Run cancelled.' : 'Updated board.');
          await loadRuntimeProject(appState.projectId);
          showToast(run.status === 'cancelled' ? 'Milo was stopped' : 'Milo updated the board!');
        } else if (appState.mode === 'live') {
          appState.miloWorking = true;
          appState.miloIntent = 'strategizing';
          appState.miloStatusText = 'Milo / Thinking & updating board';
          syncBoardAndChrome();
          if (hqLive) hqLive.tick();
          const res = await fetch('/api/live/steer', {
            method: 'POST',
            headers: runtimeHeaders(true),
            body: JSON.stringify({ sessionId: appState.sessionId, instruction })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Steer failed');
          appState.miloWorking = false;
          appState.miloReply = data.reply || 'Updated ideas.';
          if (Array.isArray(data.ideas)) appState.ideas = data.ideas;
          if (Array.isArray(data.strategies)) appState.strategies = data.strategies;
          syncBoardAndChrome();
          renderPanel();
          showToast('Milo replied & updated your board!');
        }
      } catch (err) {
        appState.miloWorking = false;
        appState.activeMiloRunId = null;
        syncBoardAndChrome();
        if (hqLive) hqLive.tick();
        showToast(err.message);
      } finally {
        steerBtn.disabled = false;
      }
    }
  });
  steerInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') steerBtn.click();
  });

  return el('div', { className: 'steer-box' }, [
    el('div', { className: 'steer-row' }, [steerInput, steerBtn]),
    appState.mode === 'live' && appState.miloReply
      ? el('div', { className: 'steer-reply', text: `Milo: ${appState.miloReply}` })
      : null
  ]);
}

// Memory tab: the rows Milo keeps between runs. In a local project these are rows in the SQLite file.
function renderHqMemory() {
  const runtime = appState.mode === 'runtime';
  const refAssets = appState.assets.filter((a) => a.kind === 'reference');
  const footageAssets = appState.assets.filter((a) => a.kind === 'footage');
  const brandAssets = appState.assets.filter((a) => a.kind === 'audio' || a.kind === 'visual');
  const sections = [
    { id: 'rules', label: 'Rules', count: appState.memory.length },
    { id: 'references', label: 'References', count: appState.mode === 'demo' ? studies.length : refAssets.length },
    {
      id: 'footage',
      label: runtime ? 'Footage' : 'Clips watched',
      count: runtime ? footageAssets.length : appState.teardowns.length
    },
    ...(runtime ? [{ id: 'brand', label: 'Assets', count: brandAssets.length }] : [])
  ];
  const section = sections.some((x) => x.id === appState.hqMemSection) ? appState.hqMemSection : 'rules';
  const list = el('div', { className: 'hq-list' });

  if (section === 'rules') {
    const ruleIn = el('input', {
      type: 'text',
      'aria-label': 'New rule for Milo',
      placeholder: 'Add a rule Milo must follow, e.g. keep hooks under 5 words'
    });
    const addBtn = el('button', {
      type: 'button',
      className: 'btn btn-sm',
      text: 'Add rule',
      onClick: async () => {
        const text = ruleIn.value.trim();
        if (!text) return;
        if (runtime) {
          const res = await fetch(`/api/runtime/projects/${encodeURIComponent(appState.projectId)}/memory`, {
            method: 'POST',
            headers: runtimeHeaders(true),
            body: JSON.stringify({ text })
          });
          const data = await res.json();
          if (!res.ok) return showToast(data.error || 'Could not save rule');
          await loadRuntimeProject(appState.projectId);
        } else {
          appState.memory.unshift({ id: `m-${Date.now()}`, source: 'user', text });
          saveDemoMemory();
          renderPanel();
        }
        showToast('Saved to Strategy Memory');
      }
    });
    list.appendChild(el('div', { className: 'steer-row' }, [ruleIn, addBtn]));

    if (!appState.memory.length) {
      list.appendChild(
        el('div', {
          className: 'muted',
          text: 'No rules yet. Add one above, tick "Remember" in the Review Bay, or let Milo study a reference.'
        })
      );
    }
    appState.memory.forEach((m) => {
      list.appendChild(
        el('div', { className: 'mem-row' }, [
          el('div', {}, [
            el('div', { text: m.text }),
            el('div', { className: 'hq-row-meta', text: `from ${m.source || 'user'}` })
          ]),
          el('button', {
            type: 'button',
            className: 'btn btn-ghost btn-sm',
            title: 'Forget this rule',
            'aria-label': 'Forget this rule',
            text: '×',
            onClick: async () => {
              if (runtime) {
                await fetch(
                  `/api/runtime/projects/${encodeURIComponent(appState.projectId)}/memory/${encodeURIComponent(m.id)}`,
                  { method: 'DELETE' }
                );
                await loadRuntimeProject(appState.projectId);
              } else {
                appState.memory = appState.memory.filter((x) => x.id !== m.id);
                saveDemoMemory();
                renderPanel();
              }
              showToast('Removed from Memory');
            }
          })
        ])
      );
    });
  }

  if (section === 'references') {
    if (runtime) {
      const urlIn = el('input', {
        type: 'text',
        'aria-label': 'Reference link',
        placeholder: 'Paste a TikTok or YouTube Shorts link'
      });
      const btn = el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        text: 'Study it',
        onClick: async () => {
          const url = urlIn.value.trim();
          if (!url) return showToast('Paste a TikTok or YouTube Shorts URL first');
          btn.disabled = true;
          try {
            const res = await fetch(`/api/runtime/projects/${encodeURIComponent(appState.projectId)}/references/import`, {
              method: 'POST',
              headers: runtimeHeaders(true),
              body: JSON.stringify({ url })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Import failed');
            if (data.deduplicated) {
              showToast('Already studied this URL — showing saved Reference card.');
              await loadRuntimeProject(appState.projectId);
              return;
            }
            const run = await followMiloRun(data.runId, {
              driver: data.driver,
              promptSummary: `Import ${data.platform} reference: ${data.url}`
            });
            await loadRuntimeProject(appState.projectId);
            showToast(
              run.status === 'cancelled'
                ? 'Reference import cancelled'
                : 'Milo finished 2-pass reference study & updated Memory!'
            );
          } catch (err) {
            appState.miloWorking = false;
            syncBoardAndChrome();
            showToast(err.message);
          } finally {
            btn.disabled = false;
          }
        }
      });
      if (!appState.runtimeEnv?.openaiApiKeyAvailable && !sessionStorage.getItem('ge_openai_key')) {
        list.append(
          el('div', { className: 'spread' }, [
            copy('Video analysis needs an OpenAI API key.'),
            button('Add key', () => {
              closePanel();
              projectDialog(true);
              $('obKey').focus();
            })
          ])
        );
      }
      list.append(copy('Study a reference', 'h3'), el('div', { className: 'steer-row' }, [urlIn, btn]));

      // Autonomous research trigger (YouTube Shorts search or tracked @tiktok handle)
      const researchIn = el('input', {
        type: 'text',
        'aria-label': 'Auto-research query or @tiktok handle',
        placeholder: 'Topic or @handle'
      });
      const researchBtn = el('button', {
        type: 'button',
        className: 'btn btn-sm',
        text: 'Auto-research',
        disabled: appState.miloWorking,
        onClick: async () => {
          const raw = researchIn.value.trim();
          const payload = raw.startsWith('@')
            ? { tiktokHandle: raw, maxAnalyze: 1 }
            : raw
              ? { query: raw, maxAnalyze: 1 }
              : { maxAnalyze: 1 };
          researchBtn.disabled = true;
          try {
            const res = await fetch(`/api/runtime/projects/${encodeURIComponent(appState.projectId)}/research/run`, {
              method: 'POST',
              headers: runtimeHeaders(true),
              body: JSON.stringify(payload)
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Research failed to start');
            const label = data.tiktokHandle ? `@${data.tiktokHandle}` : data.query || 'niche shorts';
            const run = await followMiloRun(data.runId, {
              driver: appState.project?.driver || 'openai-api',
              promptSummary: `Auto-research (${label})`
            });
            await loadRuntimeProject(appState.projectId);
            const count = run.result?.analyzed ?? 0;
            showToast(
              run.status === 'cancelled'
                ? 'Research cancelled'
                : count > 0
                  ? `Milo discovered & studied ${count} reference clip!`
                  : run.result?.message || 'Research finished'
            );
          } catch (err) {
            appState.miloWorking = false;
            syncBoardAndChrome();
            showToast(err.message);
          } finally {
            researchBtn.disabled = false;
          }
        }
      });
      list.append(
        copy('Find references', 'h3'),
        copy('Enter a TikTok handle or search Shorts by topic. Leave this blank to use your brief.', 'small'),
        el('div', { className: 'steer-row' }, [researchIn, researchBtn])
      );
    } else {
      list.appendChild(
        el('div', {
          className: 'muted',
          text: 'References are part of a local project: paste a TikTok or YouTube Shorts link and Milo studies it in two passes, first blind, then against its real numbers.'
        })
      );
    }

    if (appState.mode === 'demo')
      studies.forEach((s, i) =>
        list.append(
          button(
            s.name,
            () => {
              appState.refIndex = i;
              activity();
            },
            'quiet'
          )
        )
      );
    refAssets.forEach((a) => {
      const cal = a.teardown?.calibrated;
      const meta = a.sourceMeta || {};
      list.appendChild(
        el('div', { className: 'ref-card' }, [
          el('div', { className: 'hq-row-head' }, [
            el('strong', { text: meta.title || a.filename }),
            el('span', { className: 'tag', text: meta.platform || 'Reference' })
          ]),
          meta.viewCount != null
            ? el('div', {
                className: 'hq-row-meta',
                text: `${Number(meta.viewCount).toLocaleString()} views / ${Number(meta.likeCount || 0).toLocaleString()} likes`
              })
            : null,
          el('div', {
            className: 'muted',
            text: cal?.calibrated_takeaway || a.teardown?.blind?.summary || a.teardown?.parsed?.summary || 'Not yet analyzed'
          }),
          el('div', { className: 'hq-row-foot' }, [
            a.sourceUrl
              ? el('a', {
                  href: a.sourceUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'hq-row-meta',
                  text: a.sourceUrl
                })
              : null,
            a.teardown
              ? el('button', { type: 'button', className: 'hq-link', text: 'Open run →', onClick: () => openMiloRun(a.id) })
              : null
          ])
        ])
      );
    });
  }

  if (section === 'footage' && runtime) {
    list.appendChild(
      el('div', { className: 'hq-row-head' }, [
        el('span', { className: 'hq-row-meta', text: appState.project.footageDir || 'No footage folder set' }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Rescan folder',
          onClick: async () => {
            const res = await fetch(`/api/runtime/projects/${encodeURIComponent(appState.projectId)}/scan`, {
              method: 'POST'
            });
            if (res.ok) {
              await loadRuntimeProject(appState.projectId);
              showToast('Rescanned local folders');
            }
          }
        })
      ])
    );

    if (!footageAssets.length) {
      list.appendChild(el('div', { className: 'muted', text: 'No clips found in the footage folder yet.' }));
    }
    footageAssets.forEach((a) => {
      list.appendChild(
        el('div', { className: 'asset-row' }, [
          el('div', { style: { minWidth: '0' } }, [
            el('div', { className: 'hq-list-title', text: a.filename }),
            el('div', {
              className: 'hq-row-meta',
              text: `${a.durationSec}s / ${a.width}x${a.height} / ${a.hasAudio ? 'audio' : 'silent'}${a.teardown ? ' / watched' : ''}`
            })
          ]),
          el('div', { className: 'hq-row-actions' }, [
            a.teardown
              ? el('button', { type: 'button', className: 'hq-link', text: 'Open run →', onClick: () => openMiloRun(a.id) })
              : null,
            el('button', {
              type: 'button',
              className: 'btn btn-primary btn-sm',
              text: a.teardown ? 'Re-watch' : 'Watch with Milo',
              disabled: appState.miloWorking,
              onClick: async () => {
                try {
                  const res = await fetch(
                    `/api/runtime/projects/${encodeURIComponent(appState.projectId)}/milo/analyze-asset`,
                    {
                      method: 'POST',
                      headers: runtimeHeaders(true),
                      body: JSON.stringify({
                        assetId: a.id,
                        mode: 'auto'
                      })
                    }
                  );
                  const data = await res.json();
                  if (!res.ok) throw new Error(data.error || 'Could not start analysis');
                  const run = await followMiloRun(data.runId, {
                    driver: 'openai-api',
                    promptSummary: data.mode === 'scout-reel' ? `Scout & watch: ${a.filename}` : `Watch & listen: ${a.filename}`
                  });
                  await loadRuntimeProject(appState.projectId);
                  showToast(run.status === 'cancelled' ? 'Milo was stopped' : 'Milo finished watching & pinned new Ideas!');
                } catch (err) {
                  appState.miloWorking = false;
                  syncBoardAndChrome();
                  showToast(err.message);
                }
              }
            })
          ])
        ])
      );
    });
  }

  if (section === 'brand' && runtime) {
    list.appendChild(
      el('div', { className: 'hq-row-head' }, [
        el('span', { className: 'hq-row-meta', text: appState.project.brandAssetsDir || 'No brand assets folder set' }),
        el('button', {
          type: 'button',
          className: 'btn btn-sm',
          text: 'Rescan folders',
          onClick: async () => {
            const res = await fetch(`/api/runtime/projects/${encodeURIComponent(appState.projectId)}/scan`, {
              method: 'POST'
            });
            if (res.ok) {
              await loadRuntimeProject(appState.projectId);
              showToast('Rescanned local folders');
            }
          }
        })
      ])
    );
    if (!brandAssets.length) {
      list.appendChild(
        el('div', {
          className: 'muted',
          text: 'No audio SFX/music or visual icons found. Set a Brand & edit assets folder when creating a project to share logos and sound effects with Milo and Rover.'
        })
      );
    }
    brandAssets.forEach((a) => {
      const detail =
        a.kind === 'audio'
          ? `audio${a.durationSec ? ` / ${a.durationSec}s` : ''}`
          : `visual${a.width && a.height ? ` / ${a.width}x${a.height}` : ''}`;
      list.appendChild(
        el('div', { className: 'asset-row' }, [
          el('div', { style: { minWidth: '0' } }, [
            el('div', { className: 'hq-list-title', text: a.filename }),
            el('div', { className: 'hq-row-meta', text: detail })
          ]),
          el('span', { className: 'tag', text: a.kind })
        ])
      );
    });
  }

  if (section === 'footage' && !runtime) {
    if (!appState.teardowns.length) {
      list.appendChild(el('div', { className: 'muted', text: 'Milo has not watched a clip yet.' }));
    }
    appState.teardowns.forEach((td) => {
      list.appendChild(
        el('div', { className: 'asset-row' }, [
          el('div', { style: { minWidth: '0' } }, [
            el('div', { className: 'hq-list-title', text: clipName(td) }),
            el('div', {
              className: 'hq-row-meta',
              text: [
                td.durationSec ? clockLabel(td.durationSec) : null,
                td.hasAudio === false ? 'silent' : 'audio',
                td.mutedProof ? 'watched twice: with sound and muted' : 'watched'
              ]
                .filter(Boolean)
                .join(' / ')
            })
          ]),
          el('button', { type: 'button', className: 'hq-link', text: 'Open run →', onClick: () => openMiloRun(td.id) })
        ])
      );
    });
  }

  const where = runtime
    ? 'Milo uses these rules and references for this project.'
    : appState.mode === 'demo'
      ? 'Demo rules are saved in this browser.'
      : 'This sandbox session only. Nothing here is saved.';

  return el('div', { className: 'hq-memory' }, [
    el('div', { className: 'hq-db' }, [el('span', { text: where })]),
    el(
      'div',
      { className: 'hq-seg', role: 'group', 'aria-label': 'What Milo keeps' },
      sections.map((x) =>
        el(
          'button',
          {
            type: 'button',
            className: x.id === section ? 'is-on' : '',
            'aria-pressed': String(x.id === section),
            onClick: () => {
              appState.hqMemSection = x.id;
              renderPanel();
            }
          },
          [x.label, el('span', { className: 'hq-len', text: String(x.count) })]
        )
      )
    ),
    list
  ]);
}

// Strategies tab: the bets Milo is working from, each with the rules he has attached to it.
function renderHqStrategies() {
  if (!appState.strategies.length) {
    return el('div', { className: 'hq-list' }, [
      el('div', { className: 'muted', text: 'No strategies yet. Milo writes one the first time he watches your footage.' })
    ]);
  }
  return el(
    'div',
    { className: 'hq-list' },
    appState.strategies.map((s) => {
      const rules = appState.memory.filter((m) => m.strategyId && m.strategyId === s.id);
      return el('div', { className: 'ref-card' }, [
        el('div', { className: 'hq-row-head' }, [
          el('div', { className: 'hq-list-title', text: s.title }),
          el('span', { className: 'tag ' + (s.status === 'active' ? 'tag-teal' : ''), text: s.status || 'active' })
        ]),
        appState.mode === 'runtime'
          ? button(
              s.status === 'active' ? 'Pause strategy' : 'Activate strategy',
              async () => {
                try {
                  await save('/strategies/' + s.id, { status: s.status === 'active' ? 'paused' : 'active' }, 'PATCH');
                  await loadRuntimeProject(appState.projectId);
                } catch (error) {
                  showToast(error.message);
                }
              },
              'quiet'
            )
          : null,
        s.hypothesis ? el('div', { className: 'muted', text: s.hypothesis }) : null,
        rules.length
          ? el(
              'ul',
              { className: 'hq-rule-list' },
              rules.map((m) => el('li', { text: m.text }))
            )
          : null
      ]);
    })
  );
}

// ---------- Ideas Board panel ----------
function ideaClip(idea) {
  const asset = appState.assets.find((x) => x.id === (idea.segments?.[0]?.assetId || idea.sourceAssetId));
  if (idea.previewUrl) return { url: idea.previewUrl, name: idea.sourceClip };
  if (asset?.mediaUrl) return { url: asset.mediaUrl, name: asset.filename };
  const td =
    appState.teardowns.find(
      (t) =>
        idea.sourceClip &&
        String(t.videoUrl || '')
          .split('/')
          .pop() === idea.sourceClip
    ) || (appState.mode === 'live' ? appState.teardowns[0] : null);
  if (td?.videoUrl) return { url: td.videoUrl, name: idea.sourceClip || clipName(td) };
  return null;
}

function flipIdea(step) {
  if (appState.editingIdeaId) return;
  appState.ideaIdx = Math.min(
    Math.max(0, appState.ideaIdx + step * 3),
    Math.floor(Math.max(0, appState.ideas.length - 1) / 3) * 3
  );
  renderPanel();
}

function shots(idea) {
  if (idea.segments?.length) return idea.segments;
  return [{ assetId: idea.sourceAssetId, start: idea.trimStart || 0, end: idea.trimEnd }];
}

function shotInputs(idea) {
  const assets = appState.assets.filter((a) => a.kind === 'footage');
  const list = el('div', { className: 'windows' });
  const add = (s = {}) => {
    const clip = el(
      'select',
      { 'aria-label': 'Footage' },
      assets.map((a) => el('option', { value: a.id, text: a.filename }))
    );
    if (s.assetId) clip.value = s.assetId;
    const start = el('input', {
      type: 'number',
      min: 0,
      step: 'any',
      required: true,
      value: s.start || 0,
      'aria-label': 'Start in seconds'
    });
    const end = el('input', { type: 'number', min: 0, step: 'any', required: true, 'aria-label': 'End in seconds' });
    clip.onchange = () => {
      start.value = 0;
      end.value = Math.min(12, assets.find((a) => a.id === clip.value)?.durationSec || 12);
    };
    if (s.end != null) end.value = s.end;
    else clip.onchange();
    const line = row(
      clip,
      start,
      end,
      button('×', () => line.remove(), 'quiet')
    );
    list.append(line);
  };
  if (assets.length) shots(idea).forEach(add);
  const node = el(
    'div',
    { className: 'stack' },
    assets.length
      ? [
          copy('Shot list in order (start and end in seconds)', 'b'),
          list,
          button(
            '+ Add shot',
            () => {
              if (list.children.length < 8) add();
              else showToast('Use up to eight shots');
            },
            'quiet'
          )
        ]
      : [copy('Scan your footage folder to add shots.')]
  );
  function read() {
    const segments = Array.from(list.children, (r) => {
      const [clip, start, end] = r.children;
      return { assetId: clip.value, start: Number(start.value), end: Number(end.value) };
    });
    if (!segments.length) return { segments: [], sourceAssetId: null };
    const first = segments[0];
    return { segments, sourceAssetId: first.assetId, trimStart: first.start, trimEnd: first.end };
  }
  return { node, read };
}

function ideaEditor(idea) {
  const form = el('form', { className: 'editor stack' });
  const title = el('input', { type: 'text', required: true, maxlength: 160, value: idea.title || '' });
  const brief = el('textarea', { rows: 3, maxlength: 2000 }, idea.brief || '');
  const hook = el('input', { type: 'text', maxlength: 120, value: idea.hookOverlay || '' });
  const caption = el('textarea', { rows: 2, maxlength: 600 }, idea.tiktokCaption || '');
  const sound = el('input', { type: 'text', maxlength: 600, value: idea.soundNote || '' });
  const picker = (kind, id) => {
    const input = el('select', {}, [
      el('option', { value: '', text: 'None' }),
      ...appState.assets.filter((a) => a.kind === kind).map((a) => el('option', { value: a.id, text: a.filename }))
    ]);
    input.value = id || '';
    return input;
  };
  const audio = picker('audio', idea.audioAssetId),
    visual = picker('visual', idea.overlayAssetId);
  const inputs = shotInputs(idea);
  const request = el('input', {
    type: 'checkbox',
    checked: idea.kind === 'shot_request' && !appState.assets.some((a) => a.kind === 'footage')
  });
  const edits = el('div', { className: 'stack' }, [
    inputs.node,
    label('Opening text', hook),
    label('Post caption', caption),
    label('Sound notes', sound),
    audio.length > 1 ? label('Audio mix', audio) : null,
    visual.length > 1 ? label('Logo or icon', visual) : null
  ]);
  request.onchange = () => {
    edits.hidden = request.checked;
  };
  request.onchange();
  const cancel = () => {
    appState.editingIdeaId = null;
    renderPanel();
  };
  const submit = el('button', { type: 'submit', className: 'btn btn-primary', text: 'Save idea' });
  form.append(
    label('Title', title),
    label('Brief', brief),
    row(el('label', {}, [request, ' Request missing footage'])),
    edits,
    row(submit, button('Cancel', cancel))
  );
  form.onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      const patch = {
        title: title.value.trim(),
        brief: brief.value.trim(),
        kind: request.checked ? 'shot_request' : 'idea'
      };
      if (!request.checked)
        Object.assign(patch, inputs.read(), {
          hookOverlay: hook.value,
          tiktokCaption: caption.value,
          soundNote: sound.value,
          audioAssetId: audio.value || null,
          overlayAssetId: visual.value || null
        });
      await save(idea.id ? '/ideas/' + idea.id : '/ideas', patch, idea.id ? 'PATCH' : 'POST');
      appState.editingIdeaId = null;
      if (!idea.id) appState.ideaIdx = 0;
      await loadRuntimeProject(appState.projectId);
    } catch (error) {
      showToast(error.message);
      submit.disabled = false;
    }
  };
  return form;
}

function ideaCard(idea) {
  const runtime = appState.mode === 'runtime';
  const waiting = ['queued', 'waiting'].includes(idea.status);
  const shot = idea.kind === 'shot_request';
  const edit = () => {
    appState.editingIdeaId = idea.id;
    renderPanel();
  };
  const clip = ideaClip(idea);
  const segments = shots(idea);
  const duration = segments.reduce((n, s) => n + (s.end - s.start), 0);
  const video = clip
    ? el('video', { src: clip.url + '#t=' + (segments[0].start || 0), playsinline: true, preload: 'metadata' })
    : null;
  if (video) {
    let index = 0;
    const advance = () => {
      if (index === segments.length - 1) {
        video.pause();
        index = -1;
      }
      const part = segments[++index];
      const src = appState.assets.find((a) => a.id === part.assetId)?.mediaUrl || clip.url;
      if (segments.length > 1) video.src = src;
      video.currentTime = part.start || 0;
      if (index > 0) video.play().catch(() => {});
    };
    video.onended = advance;
    video.ontimeupdate = () => {
      if (!video.paused && segments[index].end && video.currentTime >= segments[index].end) advance();
    };
  }
  const plan = el('div', { className: 'shotPlan', hidden: true }, [
    el('div', { className: 'spread' }, [
      copy(shot ? 'Missing shot' : 'Shot list', 'strong'),
      button('×', () => toggle(), 'quiet')
    ]),
    idea.shotList
      ? el(
          'ol',
          {},
          idea.shotList.map(([time, text]) => el('li', {}, [copy(time, 'b'), text]))
        )
      : el(
          'ol',
          {},
          segments.map((s) =>
            el('li', {}, [
              copy(s.end ? `${s.start}s – ${s.end}s` : 'To film', 'b'),
              appState.assets.find((a) => a.id === s.assetId)?.filename || idea.sourceClip || ''
            ])
          )
        ),
    ...(idea.shotList
      ? []
      : [copy(idea.shotSpec || idea.brief || ''), copy(idea.hookOverlay || ''), copy(idea.soundNote || '')])
  ]);
  const toggle = () => {
    video?.pause();
    plan.hidden = !plan.hidden;
    list.textContent = plan.hidden ? '+ Shot list' : '− Shot list';
    list.setAttribute('aria-expanded', String(!plan.hidden));
  };
  const list = button('+ Shot list', toggle, 'quiet');
  const play = button(
    '▶',
    () => {
      play.hidden = true;
      video.controls = true;
      video.play().catch(() => {
        play.hidden = false;
      });
    },
    'watchClip'
  );
  play.setAttribute('aria-label', 'Play ' + idea.title);
  if (video) {
    video.controls = false;
    if (!runtime && appState.mode === 'demo') {
      video.poster =
        '/demo/media/' +
        idea.sourceClip
          .replace('.mp4', '-cover.png')
          .replace('chase-gameplay', 'chase')
          .replace('snowball-steal-take', 'snowball-steal');
    }
    video.onplay = () =>
      document.querySelectorAll('.sourceBox video').forEach((other) => {
        if (other !== video) other.pause();
      });
  }
  const box = el('div', { className: 'sourceBox' }, [
    video || copy(shot ? 'Footage needed' : 'Choose footage'),
    video ? play : null,
    plan
  ]);
  let action = button('Approve  →', () => approveIdea(idea), 'primary');
  if (shot) action = runtime ? button('Attach footage', edit) : button('See missing shot', toggle);
  else if (!waiting)
    action =
      idea.status === 'producing'
        ? button('View edit', () => openPanel('studio'))
        : button('View cut', () => {
            appState.selectedCutIdx = Math.max(
              0,
              appState.cuts.findIndex((c) => c.ideaId === idea.id || c.id === idea.targetCutId)
            );
            openPanel('review');
          });
  else if (!clip && runtime) action = button('Choose footage', edit);
  const parent = appState.ideas.find((i) => i.id === idea.parentIdeaId);
  return el('article', { className: 'concept' }, [
    box,
    el('div', { className: 'conceptCopy' }, [
      copy(idea.title, 'h3'),
      copy(idea.summary || idea.brief || ''),
      parent ? copy('For ' + parent.title, 'small') : null
    ]),
    el('div', { className: 'conceptMeta' }, [
      list,
      copy(shot ? 'Needs footage' : duration ? (Math.round(duration * 10) / 10).toFixed(1) + 's' : '', 'small'),
      runtime && waiting ? button('Edit', edit, 'quiet') : null
    ]),
    el('div', { className: 'decision' }, action)
  ]);
}

function renderIdeasPanel(container) {
  const ideas = appState.ideas;
  const tools = el('div', { id: 'ideaTools', className: 'line' });
  $('closePanelBtn').before(tools);
  if (appState.editingIdeaId) {
    container.append(ideaEditor(ideas.find((i) => i.id === appState.editingIdeaId) || {}));
    return;
  }
  if (ideas.length > 3)
    tools.append(
      button('←', () => flipIdea(-1), 'quiet'),
      copy(`${1 + appState.ideaIdx / 3} of ${Math.ceil(ideas.length / 3)}`, 'span'),
      button('→', () => flipIdea(1), 'quiet')
    );
  if (appState.mode === 'runtime')
    tools.append(
      button(
        '+ New idea',
        () => {
          appState.editingIdeaId = 'new';
          renderPanel();
        },
        'quiet'
      )
    );
  if (!ideas.length) {
    container.append(
      el('div', { className: 'blank' }, [
        copy('No ideas yet', 'h3'),
        copy('Give Milo a direction or add your first idea here.'),
        button('Open Milo’s HQ', activity)
      ])
    );
    return;
  }
  container.append(el('div', { className: 'ideaGrid' }, ideas.slice(appState.ideaIdx, appState.ideaIdx + 3).map(ideaCard)));
}

async function approveIdea(idea) {
  const projectId = appState.projectId;
  if (!appState.workers.some((w) => w.state === 'sleep')) return showToast('All three Rovers are editing right now');
  closePanel();
  if (appState.mode === 'runtime') {
    idea.status = 'producing';
    const worker = appState.workers.find((w) => w.state === 'sleep') || appState.workers[0];
    worker.state = 'edit';
    worker.jobTitle = idea.title;
    worker.idea = idea;
    worker.trace = ['Starting local FFmpeg Rover render...'];
    syncBoardAndChrome();
    renderPanel();

    try {
      const res = await fetch(
        `/api/runtime/projects/${encodeURIComponent(appState.projectId)}/ideas/${encodeURIComponent(idea.id)}/approve`,
        {
          method: 'POST',
          headers: runtimeHeaders(true),
          body: JSON.stringify({ keepAudio: true })
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Approve failed');
      worker.runId = data.runId;
      watchedRenders.add(data.runId);
      worker.status = 'running';
      const run = await pollRuntimeRun(data.runId, (r) => {
        if (Array.isArray(r.trace)) {
          worker.trace = r.trace;
          if (appState.activeStation === 'studio' && appState.projectId === projectId) {
            const log = document.querySelector('[data-worker="' + worker.id + '"] .trace-list');
            if (log) log.replaceChildren(...r.trace.map((text) => el('div', { className: 'trace-item', text })));
          }
        }
      });
      watchedRenders.delete(worker.runId);
      if (projectId !== appState.projectId) return;
      await loadRuntimeProject(projectId);
      if (run.status === 'done') {
        appState.selectedCutIdx = 0;
        if (appState.activeStation === 'studio') renderPanel();
        showToast('Your edit is ready in the review bay');
      } else {
        showToast('Rover run cancelled');
      }
    } catch (err) {
      watchedRenders.delete(worker.runId);
      if (projectId !== appState.projectId) return;
      await loadRuntimeProject(projectId).catch(() => {});
      showToast(`Render error: ${err.message}`);
    }
    return;
  }

  if (appState.mode === 'demo') {
    idea.status = 'producing';
    const worker = appState.workers.find((w) => w.state === 'sleep') || appState.workers[0];
    worker.state = 'edit';
    worker.jobTitle = idea.title;
    worker.idea = idea;
    worker.trace = [
      `Claimed approved idea "${idea.title}"`,
      `Applied Astra trim (${idea.trimStart}s -> ${idea.trimEnd}s) on ${idea.sourceClip}`,
      'Encoding 9:16 720x1280 H.264 cut & packaging TikTok Export ZIP (demo replay)...'
    ];
    syncBoardAndChrome();
    renderPanel();

    setTimeout(() => {
      if (!appState.ideas.includes(idea)) return;
      idea.status = 'delivered';
      worker.state = 'sleep';
      worker.jobTitle = '';
      worker.trace.push('Delivered cut to Review Bay / returning to standby.');
      if (!appState.cuts.some((c) => c.id === idea.targetCutId)) {
        const cut = structuredClone(appState.demoData.cuts.find((c) => c.id === idea.targetCutId));
        cut.title = idea.title;
        appState.cuts.unshift(cut);
      }
      const targetIdx = appState.cuts.findIndex((c) => c.id === idea.targetCutId);
      if (targetIdx >= 0) {
        appState.cuts[targetIdx].status = 'review';
        appState.selectedCutIdx = targetIdx;
      }
      syncBoardAndChrome();
      if (appState.activeStation === 'studio' || appState.activeStation === 'ideas') renderPanel();
      showToast(`${worker.name} delivered cut to Review Bay!`);
    }, 10500);
    return;
  }

  // Live mode: real server-side ffmpeg render!
  idea.status = 'producing';
  const worker = appState.workers.find((w) => w.state === 'sleep') || appState.workers[0];
  worker.state = 'edit';
  worker.jobTitle = idea.title;
  worker.idea = idea;
  worker.trace = ['Queued hardened FFmpeg 9:16 render on server...'];
  syncBoardAndChrome();
  renderPanel();

  try {
    const res = await fetch('/api/live/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: appState.sessionId,
        ideaId: idea.id,
        title: idea.title,
        trimStart: idea.trimStart ?? 0,
        trimEnd: idea.trimEnd ?? 12,
        hookOverlay: idea.hookOverlay || '',
        keepAudio: true
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Render failed to start');

    const job = await pollJob(data.jobId, (j) => {
      if (Array.isArray(j.trace)) {
        worker.trace = j.trace;
        if (appState.activeStation === 'studio') renderPanel();
      }
    });

    idea.status = 'delivered';
    worker.state = 'sleep';
    worker.jobTitle = '';
    worker.trace = [...(job.trace || []), 'Delivered cut to Review Bay!'];
    job.result.cut.ideaId = idea.id;
    appState.cuts.unshift(job.result.cut);
    appState.selectedCutIdx = 0;
    syncBoardAndChrome();
    if (appState.activeStation === 'studio') renderPanel();
    showToast('Your edit is ready in the review bay');
  } catch (err) {
    idea.status = 'waiting';
    worker.state = 'sleep';
    worker.jobTitle = '';
    worker.trace.push(`Error: ${err.message}`);
    syncBoardAndChrome();
    renderPanel();
    showToast(`Render error: ${err.message}`);
  }
}

// ---------- Studio / Rover panel ----------
function renderStudioPanel(container) {
  const active =
    appState.workers.find((w) => w.id === appState.activeWorkerFocus && w.state !== 'sleep') ||
    appState.workers.find((w) => w.state !== 'sleep');
  const idea = active?.idea || appState.ideas.find((i) => i.status === 'producing');
  if (active && idea) {
    $('panelTitle').textContent = active.name + '’s screen';
    const clip = ideaClip(idea);
    const video = clip
      ? el('video', {
          src: clip.url + '#t=' + (idea.trimStart || 0),
          autoplay: true,
          muted: true,
          playsinline: true,
          loop: true
        })
      : null;
    if (video) video.muted = true;
    container.append(
      el('div', { className: 'monitor' }, [
        video,
        el('div', { className: 'stack' }, [
          copy(idea.title, 'h3'),
          copy(appState.mode === 'demo' ? 'Recorded edit replay' : 'Source preview', 'small'),
          ...shots(idea).map((s) =>
            copy(
              (appState.assets.find((a) => a.id === s.assetId)?.filename || idea.sourceClip || 'Source') +
                '  ' +
                s.start +
                's – ' +
                s.end +
                's'
            )
          ),
          copy('Exporting vertical video'),
          el('progress', { 'aria-label': 'Rendering' }),
          ...(appState.cuts.find((c) => c.id === idea.targetCutId || c.ideaId === idea.id)?.changeNotes || [])
            .slice(0, 1)
            .map((n) => copy(n.text)),
          appState.memory.length
            ? el('details', {}, [copy('Project rules', 'summary'), ...appState.memory.map((r) => copy(r.text))])
            : null
        ])
      ])
    );
  } else {
    container.append(
      el('div', { className: 'spread' }, [
        copy('Rover is ready for the next edit.'),
        button('See ideas', () => openPanel('ideas'))
      ])
    );
  }
  const logs = el('details', { open: appState.mode === 'runtime' && !!active }, [copy('Worker activity', 'summary')]);
  container.append(logs);
  container = logs;
  appState.workers.forEach((w) => {
    const isFocused = appState.activeWorkerFocus === w.id;
    const dotColor = w.state === 'cap' ? 'var(--coral)' : w.state === 'edit' ? 'var(--teal)' : 'var(--sleep)';
    const verb = w.state === 'cap' ? 'Capturing' : w.state === 'edit' ? 'Editing' : 'Sleeping';

    const card = el(
      'div',
      {
        className: 'card',
        'data-worker': w.id,
        style: isFocused ? { borderColor: 'var(--teal)' } : {}
      },
      [
        el('div', { className: 'card-header' }, [
          el('div', {}, [
            el('h3', { className: 'card-title', text: `${w.name} / ${w.role}` }),
            w.jobTitle
              ? el('div', {
                  className: 'muted',
                  style: { fontSize: '12.5px', marginTop: '2px' },
                  text: `Job: ${w.jobTitle}`
                })
              : null
          ]),
          el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
            w.status === 'running' && w.runId
              ? el('button', {
                  type: 'button',
                  className: 'btn btn-sm',
                  text: 'Stop',
                  onClick: async () => {
                    await fetch(`/api/runtime/runs/${encodeURIComponent(w.runId)}/cancel`, { method: 'POST' });
                    showToast(`Stopped ${w.name}`);
                  }
                })
              : null,
            el('span', { className: 'tag' }, [
              el('span', { className: 'status-dot', style: { background: dotColor } }),
              w.pid ? `${verb} / PID ${w.pid}` : verb
            ])
          ])
        ]),
        el(
          'div',
          { className: 'trace-list' },
          (w.trace || []).map((line) => el('div', { className: 'trace-item', text: line }))
        )
      ]
    );
    container.appendChild(card);
  });

  if (appState.mode === 'runtime' && appState.runs.length) {
    container.appendChild(
      el('div', { className: 'card' }, [
        el('h3', { className: 'card-title', style: { marginBottom: '8px' }, text: 'Recent Runtime Runs (SQLite)' }),
        el(
          'div',
          { className: 'trace-list' },
          appState.runs
            .slice(0, 8)
            .map((r) =>
              el('div', { className: 'trace-item' }, [
                el('span', { className: 'trace-type', text: `${r.agent} / ${r.driver}` }),
                ` / ${r.status}${r.pid ? ` (PID ${r.pid})` : ''}`,
                r.promptSummary ? ` — ${r.promptSummary.slice(0, 80)}` : ''
              ])
            )
        )
      ])
    );
  }
}

// ---------- Review Bay panel ----------
function renderReviewPanel(container) {
  const { cuts, mode, ideas } = appState;
  const runtime = mode === 'runtime';
  if (!cuts.length) {
    container.append(
      copy('Approve an idea to see Rover’s first cut here.'),
      button('See ideas →', () => openPanel('ideas'))
    );
    return;
  }
  const cut = cuts[appState.selectedCutIdx] || cuts[0];
  const idea = ideas.find((i) => i.id === cut.ideaId || i.targetCutId === cut.id);
  const approved = cut.status === 'approved';
  const caption = el('textarea', { rows: 3, maxlength: 600, readOnly: approved && runtime }, cut.caption || '');
  const player = el('video', {
    src: cut.videoUrl,
    poster: cut.coverUrl || null,
    controls: true,
    playsinline: true,
    muted: true,
    autoplay: true
  });
  player.muted = true;
  const body = el('div', { className: 'stack reviewCopy' });
  const card = el('div', { className: 'reviewMain' }, [player, body]);
  const turn = (step) => {
    appState.selectedCutIdx = (cuts.indexOf(cut) + step + cuts.length) % cuts.length;
    renderPanel();
  };
  const choice = el('div', { className: 'stack' });
  const nav = el('div', { className: 'spread' }, [
    button('Ideas board', () => openPanel('ideas'), 'quiet'),
    cuts.length > 1
      ? row(
          button('←', () => turn(-1), 'quiet'),
          copy(`${cuts.indexOf(cut) + 1} of ${cuts.length}`, 'span'),
          button('Next →', () => turn(1), 'quiet')
        )
      : null
  ]);
  const feedback = () => {
    const note = el('textarea', {
      rows: 3,
      maxlength: 600,
      required: true,
      placeholder: 'What felt off? What should change?'
    });
    const remember = el('input', { type: 'checkbox', checked: true });
    const reviseMilo = runtime ? el('input', { type: 'checkbox', checked: true }) : null;
    const form = el('form', { className: 'stack' }, [
      label('What should change?', note),
      el('label', {}, [remember, ' Remember this for future videos']),
      reviseMilo ? el('label', {}, [reviseMilo, ' Have Milo update the idea from this feedback first']) : null
    ]);
    const inputs = runtime && idea ? shotInputs(idea) : null;
    const hook = el('input', { type: 'text', maxlength: 120, value: idea?.hookOverlay || '' });
    const tracks = appState.assets.filter((a) => a.kind === 'audio' || a.kind === 'visual');
    const mix = (kind, id) => {
      const select = el('select', {}, [
        el('option', { value: '', text: 'None' }),
        ...tracks.filter((a) => a.kind === kind).map((a) => el('option', { value: a.id, text: a.filename }))
      ]);
      select.value = id || '';
      return select;
    };
    const audio = mix('audio', idea.audioAssetId),
      logo = mix('visual', idea.overlayAssetId);
    if (inputs) {
      const manualBox = el('details', {}, [
        copy('Manual timing, text & asset overrides (optional)', 'summary'),
        copy('Leave collapsed to let Milo revise the brief and timing automatically.', 'small'),
        inputs.node,
        label('Opening text', hook),
        tracks.length ? label('Audio', audio) : null,
        tracks.length ? label('Logo', logo) : null
      ]);
      form.append(manualBox);
    } else
      form.append(
        copy(
          mode === 'demo'
            ? 'The demo replays the recorded edit. Saved rules stay in this browser.'
            : 'Notes stay in this session.',
          'small'
        )
      );
    const send = el('button', {
      className: 'btn btn-primary',
      type: 'submit',
      text: runtime ? 'Send to Milo & re-render' : 'Send back to Rover'
    });
    if (reviseMilo) {
      reviseMilo.addEventListener('change', () => {
        send.textContent = reviseMilo.checked ? 'Send to Milo & re-render' : 'Send back to Rover';
      });
    }
    form.append(row(send, button('Cancel', renderPanel, 'quiet')));
    form.onsubmit = async (e) => {
      e.preventDefault();
      const text = note.value.trim();
      if (!text) return note.focus();
      send.disabled = true;
      try {
        let miloRunId = null;
        let miloDriver = null;
        if (runtime) {
          const useMilo = Boolean(reviseMilo?.checked);
          const payload = {
            decision: 'changes',
            note: text,
            remember: remember.checked,
            reviseWithMilo: useMilo
          };
          if (!useMilo) {
            const revision = {
              ...inputs.read(),
              hookOverlay: hook.value,
              tiktokCaption: caption.value,
              audioAssetId: audio.value || null,
              overlayAssetId: logo.value || null
            };
            if (!revision.sourceAssetId) throw new Error('Add at least one shot before rendering');
            payload.revision = revision;
          }
          const reviewRes = await save('/cuts/' + cut.id + '/review', payload);
          miloRunId = reviewRes?.miloRunId || null;
          miloDriver = reviewRes?.miloDriver || appState.project?.driver || 'openai-api';
          if (miloRunId) {
            showToast('Sent feedback to Milo — revising the idea…');
            appState.hqTab = 'milo';
            openPanel('hq');
            const miloRun = await followMiloRun(miloRunId, {
              driver: miloDriver,
              promptSummary: `Revise "${idea.title}": ${text}`
            });
            await loadRuntimeProject(appState.projectId);
            if (miloRun.status === 'cancelled') {
              showToast('Milo revision stopped — idea reopened on Ideas Board');
              return;
            }
          } else {
            await loadRuntimeProject(appState.projectId);
          }
        } else {
          (cut.changeNotes ||= []).unshift({ text, remembered: remember.checked });
          if (remember.checked && !appState.memory.some((r) => r.text === text)) {
            appState.memory.unshift({ id: crypto.randomUUID(), source: 'review', text });
            saveDemoMemory();
          }
          cut.status = 'changes';
          idea.status = 'waiting';
        }
        const updated = appState.ideas.find((i) => i.id === idea.id);
        if (updated?.status === 'waiting') await approveIdea(updated);
        else showToast('Revision saved on the ideas board');
      } catch (error) {
        showToast(error.message);
        send.disabled = false;
      }
    };
    body.replaceChildren(copy(cut.title, 'h3'), form);
    note.focus();
  };
  const approve = button(
    'Approve cut',
    async () => {
      approve.disabled = true;
      try {
        if (runtime) {
          await save('/cuts/' + cut.id + '/review', { decision: 'approved', caption: caption.value });
          await loadRuntimeProject(appState.projectId);
        } else {
          cut.caption = caption.value;
          cut.status = 'approved';
          syncBoardAndChrome();
          renderPanel();
        }
      } catch (error) {
        showToast(error.message);
        approve.disabled = false;
      }
    },
    'btn btn-primary'
  );
  const download = el('a', { className: 'btn', href: cut.videoUrl, download: cut.id + '.mp4', text: 'Download MP4 ↓' });
  const pack =
    approved && cut.exportUrl
      ? el('a', {
          className: 'btn btn-primary',
          href: cut.exportUrl,
          download: cut.id + '.zip',
          text: runtime ? 'Export ZIP ↓' : 'Original ZIP ↓'
        })
      : null;
  const copyBtn = button(
    'Copy caption',
    async () => {
      try {
        await navigator.clipboard.writeText(caption.value);
        showToast('Caption copied');
      } catch {
        caption.select();
      }
    },
    'quiet'
  );
  body.append(
    copy(cut.title, 'h3'),
    copy(`${cut.durationSec}s vertical video, ${cut.audioPolicy || '9:16'}`, 'small'),
    label('Post caption', caption),
    el('div', { className: 'spread' }, [
      copyBtn,
      idea && cut.status !== 'changes' && idea.status !== 'producing' ? button('Request changes', feedback, 'quiet') : null
    ]),
    row(approved ? pack : cut.status === 'changes' ? copy('Revision requested', 'small') : approve, download),
    choice,
    nav
  );
  if (cut.soundNote || cut.notes || cut.changeNotes?.length)
    choice.append(
      el('details', {}, [
        copy('Edit notes', 'summary'),
        copy(cut.soundNote || cut.notes || ''),
        ...(cut.changeNotes || []).map((n) => copy(n.text))
      ])
    );

  // Manual Log Published Post (feeds real outcomes back to Milo in SQLite)
  if (appState.mode === 'runtime') {
    const platSel = el('select', { className: 'field-select' }, [
      el('option', { value: 'tiktok', text: 'TikTok' }),
      el('option', { value: 'youtube', text: 'YouTube' })
    ]);
    const postUrlIn = el('input', { type: 'text', placeholder: 'Paste published URL (https://www.tiktok.com/...)' });
    const viewsIn = el('input', { type: 'text', placeholder: 'Views (opt.)' });
    const likesIn = el('input', { type: 'text', placeholder: 'Likes (opt.)' });
    const cutPosts = appState.posts.filter((p) => p.cutId === cut.id);

    body.appendChild(
      el('details', {}, [
        copy('Published results', 'summary'),
        el('div', {
          style: { fontSize: '12px', color: 'var(--text-muted)' },
          text: 'Log Published Post (optional — feeds real outcomes back to Milo)'
        }),
        el('div', { className: 'post-grid' }, [platSel, postUrlIn]),
        el('div', { className: 'post-metrics' }, [
          viewsIn,
          likesIn,
          el('button', {
            type: 'button',
            className: 'btn btn-sm',
            text: 'Log Post',
            onClick: async () => {
              const url = postUrlIn.value.trim();
              if (!url) return showToast('Paste the published post URL first');
              const payload = { platform: platSel.value, url };
              if (viewsIn.value.trim() !== '') payload.views = Number(viewsIn.value.trim());
              if (likesIn.value.trim() !== '') payload.likes = Number(likesIn.value.trim());
              const res = await fetch(
                `/api/runtime/projects/${encodeURIComponent(appState.projectId)}/cuts/${encodeURIComponent(cut.id)}/post`,
                {
                  method: 'POST',
                  headers: runtimeHeaders(true),
                  body: JSON.stringify(payload)
                }
              );
              const data = await res.json();
              if (!res.ok) return showToast(data.error || 'Could not log post');
              await loadRuntimeProject(appState.projectId);
              showToast('Logged published post — Milo will see these results next run!');
            }
          })
        ]),
        ...cutPosts.map((p) =>
          el('div', {
            className: 'muted mono',
            style: { fontSize: '11.5px', marginTop: '6px' },
            text: `${p.platform} / ${p.views != null ? `${p.views} views` : 'views n/a'}${p.likes != null ? ` / ${p.likes} likes` : ''} / ${p.url}`
          })
        )
      ])
    );
  }
  container.appendChild(card);
}

function syncLiveSourceMode() {
  const isFolder = !appState.hostedMode && appState.liveSourceMode === 'folder';
  $('liveSourceTabs').hidden = appState.hostedMode;
  $('localFolderSection').hidden = !isFolder;
  $('uploadClipSection').hidden = isFolder;
  $('liveClipInput').required = !isFolder;
  $('srcTabFolder').classList.toggle('active', isFolder);
  $('srcTabUpload').classList.toggle('active', !isFolder);
  if (!appState.hostedMode) {
    $('liveModalIntro').textContent =
      'Local Mode active: scan any folder of multi-hour raw footage directly from disk (no upload or 25 MB cap), or upload a single clip.';
  }
}

$('srcTabFolder').addEventListener('click', () => {
  appState.liveSourceMode = 'folder';
  syncLiveSourceMode();
});
$('srcTabUpload').addEventListener('click', () => {
  appState.liveSourceMode = 'upload';
  syncLiveSourceMode();
});

$('scanFolderBtn').addEventListener('click', async () => {
  const errBox = $('liveError');
  const statusBox = $('liveStatus');
  errBox.hidden = true;
  const folderPath = $('localFolderInput').value.trim();
  if (!folderPath) {
    errBox.textContent = 'Enter a local folder path first (e.g. ~/Videos).';
    errBox.hidden = false;
    return;
  }
  statusBox.textContent = 'Scanning folder with ffprobe...';
  statusBox.hidden = false;
  try {
    const res = await fetch('/api/local/scan-folder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folderPath })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Scan failed');
    appState.scannedClips = data.clips || [];
    const sel = $('localClipSelect');
    sel.textContent = '';
    if (!appState.scannedClips.length) {
      $('localClipsWrap').hidden = true;
      throw new Error(`No readable video files (.mp4/.mov/.mkv/.webm) found in ${data.folderPath}`);
    }
    appState.scannedClips.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.fullPath;
      opt.textContent = `${c.name} (${c.duration}s / ${c.width}x${c.height} / ${c.sizeMb} MB${c.hasAudio ? ' / audio' : ' / silent'})`;
      sel.appendChild(opt);
    });
    $('localClipsWrap').hidden = false;
    statusBox.textContent = `Found ${appState.scannedClips.length} video clip(s) on disk.`;
  } catch (err) {
    statusBox.hidden = true;
    errBox.textContent = err.message;
    errBox.hidden = false;
  }
});

// ---------- Modals & Live BYO-Key Flow ----------
function openModal(id) {
  $('toast').classList.remove('show');
  $(id).classList.add('open');
  document.querySelector('.app-shell').inert = true;
  if (id === 'onboardModal') {
    introBoard?.destroy();
    $('introBoard').replaceChildren();
    introBoard = createBoard($('introBoard'));
    $('onboardModal').querySelector('.modal').scrollTop = 0;
    $('obName').focus({ preventScroll: true });
  }
  if (id === 'liveModal') {
    const saved = sessionStorage.getItem('ge_openai_key') || '';
    if (saved) $('liveApiKey').value = saved;
    $('liveError').hidden = true;
    $('liveStatus').hidden = true;
    syncLiveSourceMode();
  }
}

function closeModal(id) {
  if (id === 'onboardModal') introBoard?.destroy();
  $(id).classList.remove('open');
  if (!appState.activeStation && !document.querySelector('.modal-backdrop.open'))
    document.querySelector('.app-shell').inert = false;
}

async function pollJob(jobId, onTick) {
  while (true) {
    await new Promise((r) => setTimeout(r, 1200));
    const res = await fetch(`/api/live/jobs/${encodeURIComponent(jobId)}`);
    const job = await res.json();
    if (!res.ok) throw new Error(job.error || 'Lost job status');
    if (onTick) onTick(job);
    if (job.status === 'done') return job;
    if (job.status === 'error') throw new Error(job.error || 'Job failed');
  }
}

$('liveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = $('liveError');
  const statusBox = $('liveStatus');
  const submitBtn = $('liveSubmitBtn');
  errBox.hidden = true;
  statusBox.hidden = true;

  const isFolderMode = !appState.hostedMode && appState.liveSourceMode === 'folder';
  const file = $('liveClipInput').files?.[0];
  const selectedLocalPath = $('localClipSelect').value;
  const apiKey = $('liveApiKey').value.trim();
  const prodName = $('liveProdName').value.trim();
  const prodPitch = $('liveProdPitch').value.trim();
  const audience = $('liveAudience').value.trim() || 'Short-form TikTok viewers';

  if (isFolderMode) {
    if (!selectedLocalPath) {
      errBox.textContent = 'Scan a local folder and pick a video clip first.';
      errBox.hidden = false;
      return;
    }
  } else {
    if (!file) {
      errBox.textContent = 'Choose a video clip to upload.';
      errBox.hidden = false;
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      errBox.textContent =
        'Clip exceeds the 25 MB hosted sandbox limit. Trim it under 30s or run Growth Engine locally for unlimited footage folders.';
      errBox.hidden = false;
      return;
    }
  }
  if (!apiKey.startsWith('sk-')) {
    errBox.textContent = 'Please enter a valid OpenAI API key starting with sk-.';
    errBox.hidden = false;
    return;
  }

  // Keep key in sessionStorage ONLY (clears on tab close)
  sessionStorage.setItem('ge_openai_key', apiKey);
  submitBtn.disabled = true;
  statusBox.textContent = isFolderMode
    ? 'Extracting analysis window directly from local footage on disk...'
    : 'Uploading & validating video with ffprobe...';
  statusBox.hidden = false;

  try {
    // 1. Register clip (local disk window OR browser sandbox upload)
    let upData;
    if (isFolderMode) {
      const startSec = Number($('localStartSec').value || 0);
      const windowSec = Number($('localLenSec').value || 30);
      const selRes = await fetch('/api/local/select-clip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath: selectedLocalPath, startSec, windowSec })
      });
      upData = await selRes.json();
      if (!selRes.ok) throw new Error(upData.error || 'Could not load local clip');
    } else {
      const upRes = await fetch('/api/live/upload', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-Filename': encodeURIComponent(file.name)
        },
        body: file
      });
      upData = await upRes.json();
      if (!upRes.ok) throw new Error(upData.error || 'Upload failed');
    }

    // 2. Kick off Milo GPT-6.3 Astra native video+audio analysis
    statusBox.textContent = 'Milo is watching & listening with GPT-6.3 Astra (video_read)... usually 15–35s.';
    Object.assign(appState, {
      projectId: null,
      assets: [],
      runs: [],
      memory: [],
      posts: [],
      liveMiloRun: null,
      ideaIdx: 0,
      selectedCutIdx: 0
    });
    appState.mode = 'live';
    appState.miloWorking = true;
    appState.sessionId = upData.sessionId;
    appState.project = { name: prodName, pitch: prodPitch, audience };
    appState.teardowns = [];
    appState.ideas = [];
    appState.cuts = [];
    appState.strategies = [];
    appState.workers = [
      {
        id: 'w1',
        name: 'Rover 1',
        role: 'Rover / FFmpeg Cutter',
        state: 'sleep',
        jobTitle: '',
        trace: ['Standing by for Milo approval']
      },
      { id: 'w2', name: 'Rover 2', role: 'Rover / Packaging', state: 'sleep', jobTitle: '', trace: ['Standing by'] },
      { id: 'w3', name: 'Rover 3', role: 'Rover / Standby', state: 'sleep', jobTitle: '', trace: ['Standing by'] }
    ];
    syncBoardAndChrome();

    const anRes = await fetch('/api/live/analyze', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-OpenAI-Key': apiKey
      },
      body: JSON.stringify({
        sessionId: upData.sessionId,
        clipId: upData.clipId,
        product: { name: prodName, pitch: prodPitch, audience }
      })
    });
    const anData = await anRes.json();
    if (!anRes.ok) throw new Error(anData.error || 'Failed to start analysis');

    const job = await pollJob(anData.jobId, (j) => {
      if (j.stageLabel) statusBox.textContent = j.stageLabel;
    });

    appState.miloWorking = false;
    appState.strategies = job.result.strategies || [];
    appState.teardowns = [job.result.teardown];
    appState.ideas = job.result.ideas || [];
    appState.selectedTeardownIdx = 0;
    appState.proofMode = 'audio';
    appState.hqTab = 'milo';
    appState.hqRunId = null;
    syncBoardAndChrome();
    closeModal('liveModal');
    openPanel('hq');
    showToast('Milo finished reviewing your clip');
  } catch (err) {
    appState.miloWorking = false;
    syncBoardAndChrome();
    errBox.textContent = err.message;
    errBox.hidden = false;
    statusBox.hidden = true;
  } finally {
    submitBtn.disabled = false;
  }
});

// Local SQLite Onboarding modal wiring
function renderOnboardEnv() {
  const strip = $('onboardEnvStrip');
  if (!strip) return;
  strip.textContent = '';
  const env = appState.runtimeEnv;
  if (!env) return;
  const items = [
    ['codex CLI', Boolean(env.binaries?.codex?.available)],
    ['claude CLI', Boolean(env.binaries?.claude?.available)],
    ['OPENAI_API_KEY', Boolean(env.openaiApiKeyAvailable)],
    ['ffmpeg', Boolean(env.ffmpegReady)],
    ['yt-dlp / uvx', Boolean(env.ytdlp)]
  ];
  items.forEach(([label, ok]) => {
    strip.appendChild(
      el('span', { className: 'env-chip' + (ok ? ' is-ok' : ''), text: `${ok ? '✓' : 'Missing'} ${label}` })
    );
  });
  if (env.recommendedDriver && $('obDriver')) {
    $('obDriver').value = env.recommendedDriver;
  }
  if (env.recommendedRoverDriver && $('obRoverDriver')) {
    $('obRoverDriver').value = env.recommendedRoverDriver;
  }
}

function projectDialog(edit) {
  const project = edit ? appState.project : null;
  $('onboardForm').reset();
  $('onboardForm').dataset.edit = String(edit);
  if ($('obAutoKickoffRow')) $('obAutoKickoffRow').hidden = Boolean(edit);
  $('onboardModalTitle').textContent = edit ? 'Project settings' : 'Tell me about your product';
  $('onboardSubmitBtn').textContent = edit ? 'Save and scan' : 'Create project →';
  $('onboardError').hidden = true;
  renderOnboardEnv();
  $('obKey').value = sessionStorage.getItem('ge_openai_key') || '';
  if (project) {
    const map = {
      Name: 'name',
      Pitch: 'pitch',
      Url: 'url',
      Goal: 'goal',
      Audience: 'audience',
      Driver: 'driver',
      RoverDriver: 'roverDriver',
      FootageDir: 'footageDir',
      RefsDir: 'referencesDir',
      BrandAssetsDir: 'brandAssetsDir'
    };
    for (const [field, key] of Object.entries(map)) $('ob' + field).value = project[key] || '';
  }
  document.querySelectorAll('#onboardForm details').forEach((d) => (d.open = edit));
  openModal('onboardModal');
}
$('newProjectBtn').addEventListener('click', () => projectDialog(false));
$('settingsBtn').addEventListener('click', () => projectDialog(true));

$('projectSelect').addEventListener('change', async (e) => {
  const val = e.target.value;
  if (val === '__demo__') {
    loadDemoWorkspace();
    history.replaceState(null, '', '/app?demo=1');
    return;
  }
  try {
    await loadRuntimeProject(val);
    history.replaceState(null, '', '/app?project=' + encodeURIComponent(val));
    showToast(`Loaded local project "${appState.project.name}"`);
  } catch (err) {
    showToast(err.message);
  }
});

async function startAutonomousKickoff(projectId) {
  if (!projectId || appState.miloWorking) return;
  try {
    const res = await fetch(`/api/runtime/projects/${encodeURIComponent(projectId)}/kickoff`, {
      method: 'POST',
      headers: runtimeHeaders(true),
      body: JSON.stringify({ maxReferences: 1, maxFootage: 3 })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not start autonomous kickoff');
    appState.hqTab = 'milo';
    openPanel('hq');
    const run = await followMiloRun(data.runId, {
      driver: data.driver || appState.project?.driver || 'openai-api',
      promptSummary: 'Autonomous kickoff (research → scout footage → pitch ideas)'
    });
    await loadRuntimeProject(projectId);
    const r = run.result || {};
    if (run.status === 'cancelled') {
      showToast('Milo kickoff stopped');
    } else {
      const parts = [];
      if (r.referencesStudied) parts.push(`${r.referencesStudied} ref`);
      if (r.footageWatched) parts.push(`${r.footageWatched} clip${r.footageWatched === 1 ? '' : 's'} scouted`);
      if (r.ideasCreated) parts.push(`${r.ideasCreated} idea${r.ideasCreated === 1 ? '' : 's'}`);
      if (r.shotRequestsCreated) parts.push(`${r.shotRequestsCreated} shot req`);
      showToast(parts.length ? `Kickoff complete: ${parts.join(' · ')}!` : 'Milo finished autonomous kickoff!');
    }
  } catch (err) {
    appState.miloWorking = false;
    appState.activeMiloRunId = null;
    syncBoardAndChrome();
    if (hqLive) hqLive.tick();
    showToast(err.message);
  }
}

$('onboardForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = $('onboardError');
  const submitBtn = $('onboardSubmitBtn');
  errBox.hidden = true;
  submitBtn.disabled = true;
  try {
    const editing = $('onboardForm').dataset.edit === 'true';
    const autoKickoff = !editing && ($('obAutoKickoff') ? $('obAutoKickoff').checked : true);
    const key = $('obKey').value.trim();
    if (key && !key.startsWith('sk-')) throw new Error('Check the OpenAI API key in model settings.');
    if (key) sessionStorage.setItem('ge_openai_key', key);
    else sessionStorage.removeItem('ge_openai_key');
    const payload = {
      name: $('obName').value.trim(),
      pitch: $('obPitch').value.trim(),
      url: $('obUrl').value.trim(),
      goal: $('obGoal').value.trim(),
      audience: $('obAudience').value.trim() || 'Short-form TikTok viewers',
      driver: $('obDriver').value,
      roverDriver: $('obRoverDriver') ? $('obRoverDriver').value : undefined,
      footageDir: $('obFootageDir').value.trim(),
      referencesDir: $('obRefsDir').value.trim(),
      brandAssetsDir: $('obBrandAssetsDir').value.trim()
    };
    const res = await fetch(editing ? projectUrl() : '/api/runtime/projects', {
      method: editing ? 'PATCH' : 'POST',
      headers: runtimeHeaders(true),
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not create project');
    await refreshRuntimeStatus();
    hydrateFromRuntimeSnapshot(editing ? await save('/scan', {}) : data);
    history.replaceState(null, '', '/app?project=' + encodeURIComponent(data.project.id));
    closeModal('onboardModal');
    $('onboardForm').reset();
    if (editing) {
      showToast('Project settings saved');
    } else if (autoKickoff && (appState.runtimeEnv?.openaiApiKeyAvailable || Boolean(key))) {
      startAutonomousKickoff(data.project.id);
    }
  } catch (err) {
    errBox.textContent = err.message;
    errBox.hidden = false;
  } finally {
    submitBtn.disabled = false;
  }
});

// Wire static listeners
$('closePanelBtn').addEventListener('click', closePanel);
$('panelBackdrop').addEventListener('click', closePanel);
$('tryLiveBtn').addEventListener('click', () => openModal('liveModal'));
$('runLocalBtn').addEventListener('click', () => openModal('localModal'));
$('backDemoBtn').addEventListener('click', () => {
  loadDemoWorkspace();
  history.replaceState(null, '', '/app?demo=1');
});

document.querySelectorAll('[data-close-modal]').forEach((btn) => {
  btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
});
document.querySelectorAll('.modal-backdrop').forEach((bg) => {
  bg.addEventListener('click', (e) => {
    if (e.target === bg) closeModal(bg.id);
  });
});
document.querySelectorAll('.station-card').forEach((card) => {
  card.addEventListener('click', () => {
    if (card.dataset.station === 'hq') return activity();
    openPanel(card.dataset.station);
  });
});
document.querySelectorAll('.panel-tab').forEach((tab) => {
  tab.addEventListener('click', () => openPanel(tab.dataset.tab));
});
window.addEventListener('keydown', (e) => {
  // Left and right flip through the Ideas Board, unless something is being typed.
  if (
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
    appState.activeStation === 'ideas' &&
    !/^(INPUT|TEXTAREA|SELECT|VIDEO)$/.test(e.target?.tagName || '') &&
    !document.querySelector('.modal-backdrop.open')
  ) {
    flipIdea(e.key === 'ArrowLeft' ? -1 : 1);
  }
  if (e.key === 'Escape') {
    closePanel();
    closeModal('liveModal');
    closeModal('localModal');
    closeModal('onboardModal');
  }
});

// Boot local workspace cleanly (only user's own projects; demo only if explicitly requested via ?demo=1 and available)
async function boot() {
  try {
    const params = new URLSearchParams(window.location.search);
    const wantDemo = params.get('demo') === '1';
    const [demoRes, cfgRes] = await Promise.all([
      wantDemo ? fetch('/demo/demo-data.json').catch(() => null) : Promise.resolve(null),
      fetch('/api/config').catch(() => null)
    ]);
    appState.demoData = demoRes && demoRes.ok ? await demoRes.json() : null;
    $('tryLiveBtn').hidden = true;
    if (cfgRes && cfgRes.ok) {
      const cfg = await cfgRes.json();
      appState.hostedMode = Boolean(cfg.hostedMode);
      appState.runtimeEnv = cfg.env || null;
      appState.liveSourceMode = appState.hostedMode ? 'upload' : 'folder';
      if (!appState.hostedMode) {
        $('tryLiveBtn').hidden = true;
        $('runLocalBtn').hidden = true;
        await refreshRuntimeStatus();
      } else {
        $('tryLiveBtn').hidden = true;
        $('runLocalBtn').classList.add('btn-primary');
      }
    }

    if (wantDemo && appState.demoData) {
      loadDemoWorkspace();
    } else if (!appState.hostedMode && appState.runtimeProjects.some((p) => p.id === params.get('project'))) {
      await loadRuntimeProject(params.get('project'));
    } else if (!appState.hostedMode && appState.runtimeProjects.length) {
      await loadRuntimeProject(appState.runtimeProjects[0].id);
    } else {
      loadEmptyWorkspace();
      if (!appState.hostedMode && params.get('new') !== '0') projectDialog(false);
    }
    const st = params.get('station');
    if (st === 'review' && appState.mode === 'demo' && appState.demoData) {
      appState.cuts = structuredClone(appState.demoData.cuts);
      for (const idea of appState.ideas) {
        const cut = appState.cuts.find((c) => c.id === idea.targetCutId);
        if (cut) {
          idea.status = 'delivered';
          cut.title = idea.title;
        }
      }
    }
    if (st && Object.hasOwn(STATION_META, st)) {
      appState.activeWorkerFocus = params.get('focus') || null;
      openPanel(st);
    } else if (params.get('try') === '1' && !appState.hostedMode) {
      openModal('liveModal');
    } else if (params.get('new') === '1' && !appState.hostedMode) {
      projectDialog(false);
    }
  } catch (err) {
    console.error('Failed to boot studio:', err);
    showToast('Failed to load studio');
  }
}

boot();
