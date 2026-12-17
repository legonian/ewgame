// Builds the top bar, side panel and modals as HTML. Buttons carry
// data-act attributes; main.js handles the clicks.
import { CFG, BANDS, JAM_BW, DRONE_BW, LORAS } from './config.js';
import { lineOfSight } from './terrain.js';
import {
  angleDiff, bearing, countDevices, jammerCentreRange, roomFor, picksDone, flyingCount,
  dronesForDay, jammerState, canReach, aimOffset,
} from './game.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const btn = (label, act, on = false, cls = '', attrs = '') =>
  `<button class="b${cls ? ' ' + cls : ''}${on ? ' on' : ''}" data-act="${act}" ${attrs}>${label}</button>`;
const deg = (a) => `${Math.round((a + 360) % 360)}°`;

export const bandRange = (band) => `${BANDS[band].from}–${BANDS[band].to}`;
export const SENSOR_RANGE = '1000–6000';
const PHASE = { prep: 'підготовка', battle: 'бій', end: 'підсумки' };
const typeName = (d) => (d.type === 'wing' ? 'крило' : 'квадрокоптер');

// ---------- Top bar ----------

function primaryButton(state, ui) {
  if (state.phase === 'prep') return btn('Почати добу', 'primary', true, 'primary');
  if (state.phase === 'battle') return btn(ui.paused ? 'Продовжити' : 'Пауза', 'primary', ui.paused, 'primary');
  return btn('Підсумки', 'primary', false, 'primary', 'disabled');
}

export function renderTop(state, ui) {
  const p = state.plan;
  return `
    <div class="day">Доба ${state.day} · ${PHASE[state.phase]}</div>
    ${primaryButton(state, ui)}
    <div class="stat wide">${state.phase === 'battle' ? `Дрони <b>${p.launched}/${p.total}</b> · в повітрі <b>${flyingCount(state)}</b>` : ''}</div>
    <div class="stat">РЕБ <b>${countDevices(state, 'jammer')}/${CFG.jammerLimit}</b></div>
    <div class="stat">РТР <b>${countDevices(state, 'sensor')}/${CFG.sensorLimit}</b></div>
    <div class="grow"></div>
    ${btn('RFMD', 'modal:rfmd', false, '', 'title="Таблиця RFMD"')}
    ${btn('Журнал VTX', 'modal:log', false, '', 'title="Журнал відеоканалів"')}
    ${[1, 5, 20].map((s) => btn(`×${s}`, `speed:${s}`, ui.speed === s, 'speed')).join('')}
    ${btn(ui.showAll ? 'Усі: так' : 'Усі: ні', 'toggle-all', ui.showAll, 'dbg', 'title="Налагодження: показати всі дрони, навіть невиявлені"')}
    ${btn('Меню', 'menu')}
  `;
}

// ---------- Device state ----------

const STATE_TEXT = { off: 'Налаштування', on: 'Працює', switching: 'Зміна поляризації', broken: 'Несправна' };

function stateBadge(j) {
  const st = jammerState(j);
  const extra = st === 'switching' ? ` · ${Math.ceil(j.polTimer)} с` : st === 'broken' ? ` · ремонт ${Math.ceil(j.repairLeft)} с` : '';
  const heat = !j.broken && j.heat >= CFG.overheatWarn ? '<p class="alert">Перегрівається — ризик відмови</p>' : '';
  return `<div class="state ${st}"><b>${STATE_TEXT[st]}${extra}</b></div>${heat}`;
}

// ---------- Dial: the 180° range on a 360° circle ----------

const DIAL = 168, C = DIAL / 2;
const pt = (a, r) => {
  const t = (a * Math.PI) / 180;
  return `${(C + r * Math.sin(t)).toFixed(1)} ${(C - r * Math.cos(t)).toFixed(1)}`;
};

// Inner SVG of the dial; main.js redraws it while the player drags.
export function dialInner(dev, editable) {
  const az = dev.azimuth, aim = dev.aim, R = 70;
  const beamHalf = dev.kind === 'jammer' ? CFG.beamHalf : CFG.sensorHalf;
  const colour = dev.kind === 'jammer' ? (dev.band === 'high' ? '#ff5a00' : '#f5c400') : '#5ec8f2';
  const marks = [['Пн', 0], ['Сх', 90], ['Пд', 180], ['Зх', 270]]
    .map(([t, a]) => `<text x="${pt(a, 52).split(' ')[0]}" y="${+pt(a, 52).split(' ')[1] + 4}" text-anchor="middle">${t}</text>`).join('');
  return `
    <circle cx="${C}" cy="${C}" r="${R}" class="ring"></circle>
    <path d="M ${pt(az - 90, R)} A ${R} ${R} 0 0 1 ${pt(az, R)} A ${R} ${R} 0 0 1 ${pt(az + 90, R)}" class="range"></path>
    <path d="M ${C} ${C} L ${pt(aim - beamHalf, 62)} A 62 62 0 0 1 ${pt(aim + beamHalf, 62)} Z" fill="${colour}" fill-opacity="0.35" stroke="${colour}"></path>
    ${marks}
    <line x1="${C}" y1="${C}" x2="${pt(az, R).split(' ')[0]}" y2="${pt(az, R).split(' ')[1]}" class="centre-line"></line>
    ${editable ? `<circle cx="${pt(az, R).split(' ')[0]}" cy="${pt(az, R).split(' ')[1]}" r="9" class="handle"></circle>` : ''}`;
}

function dial(dev, editable) {
  return `<svg class="dial${editable ? ' edit' : ''}" data-dial="${dev.id}" width="${DIAL}" height="${DIAL}" viewBox="0 0 ${DIAL} ${DIAL}"
    role="img" aria-label="Діапазон 180°, центр ${deg(dev.azimuth)}">${dialInner(dev, editable)}</svg>`;
}

// Turning within ±90° of the central direction. Allowed in every phase.
function aimBlock(dev) {
  const off = aimOffset(dev);
  const label = dev.kind === 'jammer' ? 'Напрям променя' : 'Напрям сектора';
  return `
    <h3 class="aim">${label} · ${deg(dev.aim)} <span class="muted">(центр ${deg(dev.azimuth)}, ${off > 0 ? '+' : ''}${off}°)</span></h3>
    <input type="range" min="${-CFG.rotLimit}" max="${CFG.rotLimit}" step="1" value="${off}" data-act="aim:${dev.id}" aria-label="${label}">
    <div class="grid g4">${[-15, -5, 5, 15].map((d) => btn(`${d > 0 ? '+' : '−'}${Math.abs(d)}°`, `aimstep:${dev.id}:${d}`, false, 'mono')).join('')}</div>
  `;
}

// The 180° range (dial), moving and deleting. Changeable only while
// preparing a day; during a day the dial only shows it.
function placementBlock(state, dev) {
  const prep = state.phase === 'prep';
  const range = dev.omni ? '' : `
    <h3 class="centre">Центр діапазону 180° · ${deg(dev.azimuth)}</h3>
    <div class="dial-row">${dial(dev, prep)}
      <p class="${prep ? 'warn' : 'hint'}">${prep
        ? 'Потягніть по колу, щоб обрати центр. Під час доби діапазон 180° змінити не можна.'
        : 'Діапазон 180° зафіксовано до кінця доби.'}</p></div>`;
  return `
    <div class="divider"></div>
    ${range}
    ${prep ? `<div class="grid g2 gap-top">
      ${btn('Перемістити', `move:${dev.id}`, false, 'big ghost')}
      ${btn('Видалити в запас', `delete:${dev.id}`, false, 'big danger')}
    </div>` : ''}
  `;
}

// Frequency, LoRa, polarization, direction and power for one jammer.
function jammerControls(state, j, withPlacement) {
  const band = BANDS[j.band];
  const r = jammerCentreRange(j.band);
  const span = band.to - band.from;
  const left = ((j.freq - JAM_BW / 2 - band.from) / span) * 100;
  const st = jammerState(j);
  return `
    <h2><i class="sw ${j.band}"></i>${j.name} · ${bandRange(j.band)} МГц</h2>
    ${stateBadge(j)}
    ${withPlacement && state.phase === 'prep' ? placementBlock(state, j) : ''}
    <h3 class="fq">Центр ${j.freq} МГц · глушить ${j.freq - JAM_BW / 2}–${j.freq + JAM_BW / 2}</h3>
    <div class="band"><div class="win ${j.band}" style="left:${left}%;width:${(JAM_BW / span) * 100}%"></div></div>
    <div class="band-ends"><span>${band.from}</span><span>${band.to}</span></div>
    <input type="range" min="${r.min}" max="${r.max}" step="10" value="${j.freq}" data-act="freq:${j.id}" aria-label="Центральна частота">
    <div class="grid g4">${[-40, -10, 10, 40].map((d) => btn(`${d > 0 ? '+' : '−'}${Math.abs(d)}`, `fstep:${j.id}:${d}`, false, 'mono')).join('')}</div>
    <h3>LoRa</h3>
    <div class="grid g7">${LORAS.map((l) => btn(l, `lora:${j.id}:${l}`, j.lora === l)).join('')}${btn('5–10', `lora:${j.id}:U`, j.lora === 'U')}</div>
    <h3>Поляризація</h3>
    <div class="grid g3">${[['H', 'H · гориз.'], ['V', 'V · верт.'], ['D', 'D · діаг.']].map(([p, l]) => btn(l, `pol:${j.id}:${p}`, j.polTarget === p)).join('')}</div>
    ${j.polTimer > 0 ? `<div class="switch"><div class="bar"><div style="width:${(1 - j.polTimer / CFG.polSwitch) * 100}%"></div></div><span>Зміна на ${j.polTarget} · ${Math.ceil(j.polTimer)} с</span></div>` : ''}
    ${aimBlock(j)}
    ${st === 'broken' ? '' : btn(j.on ? 'Вимкнути' : 'Увімкнути', `power:${j.id}`, !j.on, 'big power')}
    ${withPlacement && state.phase !== 'prep' ? placementBlock(state, j) : ''}
  `;
}

function sensorPanel(state, s) {
  const kind = s.omni ? `круговий · 360°, ${CFG.omniRange} км` : `спрямований · ${CFG.sensorHalf * 2}°, ${CFG.sensorRange} км`;
  return `
    <h2><i class="sw sensor${s.omni ? ' round' : ''}"></i>${s.name} · ${SENSOR_RANGE} МГц</h2>
    <p class="hint">${kind}</p>
    <div class="state on"><b>Працює</b></div>
    ${state.phase === 'prep' ? placementBlock(state, s) : ''}
    ${s.omni ? '' : aimBlock(s)}
    ${state.phase !== 'prep' ? placementBlock(state, s) : ''}
  `;
}

// ---------- Drone ----------

// One row per jammer. Jammers that can reach the drone are highlighted.
function jammerRow(state, ui, j, d) {
  const reach = canReach(j, d);
  const b = bearing(j.x, j.y, d.x, d.y);
  let status;
  if (j.broken) status = 'несправна';
  else if (j.band !== d.band) status = 'інший діапазон';
  else if (Math.hypot(d.x - j.x, d.y - j.y) > CFG.jammerRange) status = 'далеко';
  else if (Math.abs(angleDiff(j.azimuth, b)) > CFG.rotLimit) status = 'поза діапазоном 180°';
  else if (!lineOfSight(j.x, j.y, CFG.antennaHeight, d.x, d.y, d.alt)) status = 'у радіотіні';
  else {
    const inBeam = Math.abs(angleDiff(j.aim, b)) <= CFG.beamHalf;
    status = `${inBeam ? 'у промені' : `поверніть на ${deg(b)}`} · ${jammerState(j) === 'on' ? 'працює' : 'вимк.'}`;
  }
  return `<button class="row${reach ? ' reach' : ' dim'}${ui.activeJammer === j.id ? ' active' : ''}" data-act="open:${j.id}">
    <span><i class="sw ${j.band}"></i>${j.name}</span><span class="mono">${status}</span></button>`;
}

function dronePanel(state, ui, d) {
  const lq = Math.round(d.lq * 100);
  const jammers = state.devices.filter((x) => x.kind === 'jammer');
  const reachable = jammers.filter((j) => canReach(j, d));
  const sorted = [...reachable, ...jammers.filter((j) => !canReach(j, d))];
  const rows = jammers.length
    ? sorted.map((j) => jammerRow(state, ui, j, d)).join('')
    : '<p class="hint">Немає станцій РЕБ. Розмістіть хоча б одну.</p>';
  const truth = ui.showAll
    ? `<p class="debug">Налагодження: ${d.freq - DRONE_BW / 2}–${d.freq + DRONE_BW / 2} · LoRa${d.lora} · ${d.pol}${d.margin !== null ? ` · запас ${d.margin.toFixed(1)} дБ` : ''}</p>`
    : '';
  const wingNote = d.type === 'wing' && d.state === 'flying' && d.lq <= 0
    ? `<p class="alert">Крило летить на автопілоті — тримайте глушіння ще ${Math.max(0, Math.ceil(d.lossDelay - d.zeroFor))} с</p>` : '';
  const active = state.devices.find((x) => x.id === ui.activeJammer && x.kind === 'jammer');
  return `
    <h2>VTX ${d.vtx} · ${typeName(d)}</h2>
    <div class="lq"><span>LQ</span><div class="bar"><div style="width:${lq}%"></div></div><span class="mono">${lq}%</span></div>
    ${wingNote}${truth}
    ${d.state !== 'flying' ? `<p class="hint">${d.state === 'hit' ? 'Дрон влучив у ціль.' : 'Дрон подавлено, канал записано в журнал.'}</p>` : ''}
    <h3>Станції РЕБ · ${reachable.length ? `дістають ${reachable.length} — підсвічено` : 'жодна не дістає'}</h3>
    <div class="rows">${rows}</div>
    ${active ? `<div class="divider"></div>${jammerControls(state, active, false)}` : '<p class="hint">Клацніть станцію, щоб налаштувати її, дивлячись на LQ.</p>'}
  `;
}

// ---------- Panel ----------

function prepBlock(state) {
  const fresh = state.day === 1 && state.devices.length === 0;
  return `
    <p class="hint strong">Підготовка до доби ${state.day}: очікується ${dronesForDay(state.day)} дронів.
      Розмістіть засоби з запасу${state.day > 1 ? ', перемістіть або поверніть наявні' : ''}, потім натисніть «Почати добу» вгорі.</p>
    ${fresh ? btn('Інша карта', 'reroll', false, 'big ghost') : ''}
  `;
}

export function renderPanel(state, ui) {
  const sel = ui.selected;
  const obj = sel && (sel.kind === 'drone' ? state.drones.find((d) => d.id === sel.id) : state.devices.find((d) => d.id === sel.id));
  let body = '';
  if (ui.placing) {
    const what = ui.placing.moveId ? 'засіб на нове місце'
      : ui.placing.kind === 'sensor' ? `${ui.placing.omni ? 'круговий' : 'спрямований'} засіб РТР` : `станцію РЕБ ${bandRange(ui.placing.band)} МГц`;
    body = `<p class="hint strong">Клацніть на карті, щоб розмістити ${what}. Ставити можна лише в лісі або лісосмузі — їх підсвічено зеленим. Вище місце бачить далі. Засіб стане обличчям до ворожої лінії.</p>${btn('Скасувати', 'cancel')}`;
  } else if (obj && sel.kind === 'drone') body = dronePanel(state, ui, obj);
  else if (obj && obj.kind === 'jammer') body = jammerControls(state, obj, true);
  else if (obj && obj.kind === 'sensor') body = sensorPanel(state, obj);
  else if (state.phase === 'prep') body = prepBlock(state);
  else body = '<p class="hint">Клацніть на дрон, щоб відкрити камеру й побачити, які станції РЕБ його дістають.</p>';

  const inv = state.inventory;
  const s = state.stats;
  const placing = (kind, variant) => ui.placing && !ui.placing.moveId && ui.placing.kind === kind
    && (kind === 'jammer' ? ui.placing.band === variant : !!ui.placing.omni === (variant === 'omni'));
  return `
    ${ui.toast ? `<p class="alert">${esc(ui.toast)}</p>` : ''}
    <div class="groups">
      <div class="group">
        <h3>РЕБ · у запасі <b>${inv.jammer}</b></h3>
        ${btn('<i class="sw low"></i>+ 200–900 МГц', 'place:jammer:low', placing('jammer', 'low'), inv.jammer ? 'add' : 'add empty')}
        ${btn('<i class="sw high"></i>+ 2200–2600 МГц', 'place:jammer:high', placing('jammer', 'high'), inv.jammer ? 'add' : 'add empty')}
      </div>
      <div class="group">
        <h3>РТР · у запасі <b>${inv.sensor}</b></h3>
        ${btn(`<i class="sw sensor"></i>+ Спрямований · ${CFG.sensorHalf * 2}°, ${CFG.sensorRange} км`, 'place:sensor:dir', placing('sensor', 'dir'), inv.sensor ? 'add' : 'add empty')}
        ${btn(`<i class="sw sensor round"></i>+ Круговий · 360°, ${CFG.omniRange} км`, 'place:sensor:omni', placing('sensor', 'omni'), inv.sensor ? 'add' : 'add empty')}
      </div>
      ${ui.showAll && state.phase === 'battle' ? btn('Запустити дрон', 'spawn', false, 'add') : ''}
    </div>
    <div class="body">${body}</div>
    ${state.phase === 'battle' ? `<p class="stats">Запущено ${s.launched} · виявлено ${s.detected} · подавлено ${s.jammed} · влучань ${s.hits} (невиявлених ${s.undetectedHits})</p>` : ''}
  `;
}

// ---------- Modals ----------

const PHASE_SHORT = { prep: 'підготовка', battle: 'бій триває', end: 'підсумки' };

function fmtDate(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function startScreen(saves, ui) {
  const rows = saves.map((e) => `
    <div class="save">
      <div><b>Карта ${e.seed}</b><span>доба ${e.day} · ${PHASE_SHORT[e.phase] ?? ''} · ${fmtDate(e.updated)}</span></div>
      ${btn('Продовжити', `load:${e.id}`, true)}
      ${ui.confirmDelete === e.id ? btn('Точно видалити?', `del-save:${e.id}`, false, 'danger') : btn('Видалити', `ask-del:${e.id}`, false, 'ghost')}
    </div>`).join('');
  return `<div class="sheet start">
    <h1>Прототип гри про РЕБ</h1>
    <p class="hint">Глушіть дрони, а не стріляйте. Знайдіть частоту, LoRa і поляризацію раніше, ніж вони знайдуть ціль.</p>
    ${btn('Нова гра · нова карта', 'new-game', !saves.length, 'big')}
    ${saves.length ? `<h3>Збережені карти</h3><div class="saves">${rows}</div>` : ''}
    ${ui.canResume ? btn('Назад до гри', 'resume', false, 'big ghost') : ''}
    <p class="build">Збірка ${BUILD}</p>
  </div>`;
}

function endScreen(state) {
  const s = state.stats;
  const eff = s.launched ? Math.round((s.jammed / s.launched) * 100) : 0;
  const tile = (label, value, note, accent = false) =>
    `<div class="tile${accent ? ' accent' : ''}"><span>${label}</span><b>${value}</b><small>${note}</small></div>`;
  const left = CFG.picksPerDay - state.picks.length;
  return `<div class="sheet">
    <header><h2>Доба ${state.day} завершена</h2></header>
    <div class="tiles">
      ${tile('Виявлено', s.detected, `з ${s.launched} запущених`)}
      ${tile('Подавлено', s.jammed, '')}
      ${tile('Влучань', s.hits, '')}
      ${tile('Невиявлених влучань', s.undetectedHits, '')}
      ${tile('Ефективність', `${eff}%`, `${s.jammed} подавлено з ${s.launched}`, true)}
    </div>
    <p class="hint">Усі станції відремонтовано й охолоджено.</p>
    <h3>Оберіть ${CFG.picksPerDay} нові засоби${left > 0 && !picksDone(state) ? ` — залишилось ${left}` : ''}</h3>
    <div class="grid g2">
      ${btn(`+ РЕБ (можна ще ${Math.max(0, roomFor(state, 'jammer'))})`, 'pick:jammer', false, 'big', roomFor(state, 'jammer') > 0 && left > 0 ? '' : 'disabled')}
      ${btn(`+ РТР (можна ще ${Math.max(0, roomFor(state, 'sensor'))})`, 'pick:sensor', false, 'big', roomFor(state, 'sensor') > 0 && left > 0 ? '' : 'disabled')}
    </div>
    <div class="picks">${state.picks.map((k, i) => btn(`${k === 'jammer' ? 'РЕБ' : 'РТР'} ×`, `unpick:${i}`, true, '', 'title="Прибрати"')).join('') || '<span class="hint">Ще нічого не обрано.</span>'}</div>
    <p class="hint">Діапазон станції РЕБ обираєте під час розміщення. Перед наступною добою можна переміщувати, повертати й видаляти засоби.</p>
    ${btn(`Наступна доба · ${state.day + 1}`, 'next-day', picksDone(state), 'big', picksDone(state) ? '' : 'disabled')}
  </div>`;
}

export function renderModal(state, ui, saves) {
  if (ui.modal === 'start') return startScreen(saves, ui);
  if (ui.modal === 'rfmd') {
    return `<div class="sheet"><header><h2>Таблиця RFMD · доба ${state.day}</h2>${btn('Закрити', 'close-modal')}</header>
      <table><tr><th>RFMD</th><th>Центр каналу, МГц</th><th>LoRa</th></tr>
      ${state.rfmdTable.map((r) => `<tr><td>${r.from}–${r.to}</td><td>${r.freq}</td><td>LoRa${r.lora}</td></tr>`).join('')}</table>
      <p class="hint">Влучна приблизно 9 разів із 10. Канал керування дрона має ширину ${DRONE_BW} МГц, вікно станції РЕБ — ${JAM_BW} МГц. Крила зазвичай працюють біля 2400 МГц. Поляризацію таблиця не показує.</p></div>`;
  }
  if (ui.modal === 'log') {
    return `<div class="sheet"><header><h2>Журнал відеоканалів</h2>${btn('Закрити', 'close-modal')}</header>
      ${state.videoLog.length
        ? `<table><tr><th>VTX</th><th>Чим подавлено</th><th>Доба</th></tr>${state.videoLog.map((e) => `<tr><td>${e.vtx}</td><td>центр ${e.freq} · ${e.lora === 'U' ? 'LoRa5–10' : `LoRa${e.lora}`} · ${e.pol}</td><td>${e.day}</td></tr>`).join('')}</table>
          <p class="hint">Знайомий канал зазвичай має ті самі налаштування, але приблизно 1 раз із 10 оператор їх змінює.</p>`
        : '<p class="hint">Поки порожньо. Подавлені дрони потрапляють сюди.</p>'}</div>`;
  }
  if (state.phase === 'end') return endScreen(state);
  return '';
}

// Build stamp: set by tools/stamp.mjs, checked by index.html.
export const BUILD = '2026-12-17.0739';
