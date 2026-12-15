// Builds the top bar, side panel and modals as HTML. Buttons carry
// data-act attributes; main.js handles the clicks.
import { CFG, BANDS, JAM_BW, DRONE_BW, LORAS } from './config.js';
import { lineOfSight } from './terrain.js';
import { angleDiff, bearing, countDevices, jammerCentreRange, roomFor, picksDone, flyingCount, dronesForDay } from './game.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const btn = (label, act, on = false, cls = '', attrs = '') =>
  `<button class="b${cls ? ' ' + cls : ''}${on ? ' on' : ''}" data-act="${act}" ${attrs}>${label}</button>`;

export const bandRange = (band) => `${BANDS[band].from}–${BANDS[band].to}`;
export const SENSOR_RANGE = '1000–6000';
const PHASE = { prep: 'підготовка', battle: 'бій', end: 'підсумки' };
const typeName = (d) => (d.type === 'wing' ? 'крило' : 'квадрокоптер');

export function renderTop(state, ui) {
  const p = state.plan;
  return `
    <div class="day">Доба ${state.day} · ${PHASE[state.phase]}</div>
    ${state.phase === 'battle' ? `<div class="stat">Дрони <b>${p.launched}/${p.total}</b> · у повітрі <b>${flyingCount(state)}</b></div>` : ''}
    <div class="stat">РЕБ <b>${countDevices(state, 'jammer')}/${CFG.jammerLimit}</b></div>
    <div class="stat">РТР <b>${countDevices(state, 'sensor')}/${CFG.sensorLimit}</b></div>
    <div class="grow"></div>
    ${btn('Таблиця RFMD', 'modal:rfmd')}
    ${btn('Журнал відеоканалів', 'modal:log')}
    <span class="sep">Швидкість</span>
    ${[1, 5, 20].map((s) => btn(`×${s}`, `speed:${s}`, ui.speed === s)).join('')}
    ${btn(ui.showAll ? 'Усі дрони: так' : 'Усі дрони: ні', 'toggle-all', ui.showAll, '', 'title="Налагодження: показати невиявлені дрони"')}
    ${btn(ui.paused ? 'Продовжити' : 'Пауза', 'pause', ui.paused, 'pause')}
  `;
}

function jammerStatus(j, d) {
  if (j.broken) return 'несправна';
  if (j.band !== d.band) return 'інший діапазон';
  const dist = Math.hypot(d.x - j.x, d.y - j.y);
  if (dist > CFG.jammerRange) return 'далеко';
  if (Math.abs(angleDiff(j.azimuth, bearing(j.x, j.y, d.x, d.y))) > CFG.rotLimit) return 'поза сектором';
  if (!lineOfSight(j.x, j.y, CFG.antennaHeight, d.x, d.y, d.alt)) return 'у радіотіні';
  return `${dist.toFixed(1).replace('.', ',')} км`;
}

function jammerHealth(j) {
  if (j.broken) return `<p class="alert">Несправна · ремонт ${Math.ceil(j.repairLeft)} с</p>`;
  if (j.heat >= CFG.overheatWarn) return '<p class="alert">Перегрівається — ризик відмови. Вимкніть, щоб охолола.</p>';
  return '';
}

// Frequency, LoRa, polarization and power for one jammer.
function jammerControls(state, j, withPlacement) {
  const target = state.drones.find((d) => d.id === j.target);
  const band = BANDS[j.band];
  const r = jammerCentreRange(j.band);
  const span = band.to - band.from;
  const left = ((j.freq - JAM_BW / 2 - band.from) / span) * 100;
  return `
    <h2><i class="sw ${j.band}"></i>${j.name} · ${bandRange(j.band)} МГц</h2>
    ${jammerHealth(j)}
    <p class="hint">Ціль: ${target ? `VTX ${target.vtx}` : 'немає — оберіть дрон на карті'}</p>
    <h3 class="fq">Центр ${j.freq} МГц · глушить ${j.freq - JAM_BW / 2}–${j.freq + JAM_BW / 2}</h3>
    <div class="band"><div class="win ${j.band}" style="left:${left}%;width:${(JAM_BW / span) * 100}%"></div></div>
    <div class="band-ends"><span>${band.from}</span><span>${band.to}</span></div>
    <input type="range" min="${r.min}" max="${r.max}" step="10" value="${j.freq}" data-act="freq:${j.id}" aria-label="Центральна частота">
    <div class="grid g4">${[-40, -10, 10, 40].map((d) => btn(`${d > 0 ? '+' : '−'}${Math.abs(d)}`, `fstep:${j.id}:${d}`, false, 'mono')).join('')}</div>
    <h3>LoRa</h3>
    <div class="grid g7">${LORAS.map((l) => btn(l, `lora:${j.id}:${l}`, j.lora === l)).join('')}${btn('5–10', `lora:${j.id}:U`, j.lora === 'U')}</div>
    <h3>Поляризація</h3>
    <div class="grid g3">${[['H', 'H · гориз.'], ['V', 'V · верт.'], ['D', 'D · діаг.']].map(([p, l]) => btn(l, `pol:${j.id}:${p}`, j.polTarget === p)).join('')}</div>
    ${j.polTimer > 0 ? `<div class="switch"><div class="bar"><div style="width:${(1 - j.polTimer / CFG.polSwitch) * 100}%"></div></div><span>Зміна на ${j.polTarget} · ${Math.ceil(j.polTimer)} с · не глушить</span></div>` : ''}
    <div class="grid g2 gap-top">
      ${btn(j.on ? 'Глушіння увімк.' : 'Глушіння вимк.', `power:${j.id}`, j.on, 'big')}
      ${target ? btn('Відпустити ціль', `release:${j.id}`, false, 'big ghost') : ''}
    </div>
    ${withPlacement ? placementBlock(state, j) : ''}
  `;
}

// Azimuth and moving: only while preparing a day.
function placementBlock(state, dev) {
  if (state.phase !== 'prep') return '<p class="hint">Перемістити або повернути засіб можна лише між добами.</p>';
  const label = dev.kind === 'jammer' ? 'Центральний азимут' : 'Напрямок сектора';
  return `
    <h3 class="az">${label} · ${Math.round(dev.azimuth)}°</h3>
    <input type="range" min="0" max="359" step="1" value="${Math.round(dev.azimuth)}" data-act="azimuth" aria-label="${label}">
    ${btn('Перемістити', `move:${dev.id}`, false, 'big ghost')}
  `;
}

function dronePanel(state, ui, d) {
  const lq = Math.round(d.lq * 100);
  const jammers = state.devices.filter((x) => x.kind === 'jammer');
  const rows = jammers.length
    ? jammers.map((j) => {
      const tracking = j.target === d.id;
      const reason = jammerStatus(j, d);
      const blocked = !reason.endsWith('км');
      const status = !tracking ? reason : !j.on ? 'стежить · вимкнено' : blocked ? `стежить · ${reason}` : 'стежить · глушить';
      return `<button class="row${tracking ? ' on' : ''}${ui.activeJammer === j.id ? ' active' : ''}" data-act="assign:${j.id}">
        <span><i class="sw ${j.band}"></i>${j.name} · ${bandRange(j.band)}</span><span class="mono">${status}</span></button>`;
    }).join('')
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
    <h3>Станції РЕБ — клацніть, щоб навести й увімкнути</h3>
    <div class="rows">${rows}</div>
    ${active ? `<div class="divider"></div>${jammerControls(state, active, false)}` : ''}
  `;
}

function sensorPanel(state, s) {
  return `
    <h2><i class="sw sensor"></i>${s.name} · ${SENSOR_RANGE} МГц</h2>
    <p class="hint">Ловить відеоканали ${SENSOR_RANGE} МГц. Сектор ${CFG.sensorHalf * 2}°, дальність ${CFG.sensorRange} км. Пагорби закривають огляд.</p>
    ${state.phase === 'battle' ? `
      <h3 class="az">Напрямок сектора · ${Math.round(s.azimuth)}°</h3>
      <input type="range" min="0" max="359" step="1" value="${Math.round(s.azimuth)}" data-act="azimuth" aria-label="Напрямок сектора">
      <p class="hint">Сектор можна повертати під час бою.</p>` : placementBlock(state, s)}
  `;
}

function prepBlock(state) {
  const fresh = state.day === 1 && state.devices.length === 0;
  return `
    <p class="hint strong">Підготовка до доби ${state.day}: очікується ${dronesForDay(state.day)} дронів.
      Розмістіть засоби з запасу${state.day > 1 ? ' або перемістіть наявні' : ''}, потім почніть добу.</p>
    ${btn('Почати добу', 'begin-day', true, 'big')}
    ${fresh ? btn('Інша карта', 'reroll', false, 'big ghost') : ''}
  `;
}

export function renderPanel(state, ui) {
  const sel = ui.selected;
  const obj = sel && (sel.kind === 'drone' ? state.drones.find((d) => d.id === sel.id) : state.devices.find((d) => d.id === sel.id));
  let body = '';
  if (ui.placing) {
    const what = ui.placing.moveId ? 'засіб на нове місце'
      : ui.placing.kind === 'sensor' ? `засіб РТР ${SENSOR_RANGE} МГц` : `станцію РЕБ ${bandRange(ui.placing.band)} МГц`;
    body = `<p class="hint strong">Клацніть на карті, щоб розмістити ${what}. Ставити можна лише в лісі або лісосмузі — їх підсвічено зеленим. Вище місце бачить далі.</p>${btn('Скасувати', 'cancel')}`;
  } else if (obj && sel.kind === 'drone') body = dronePanel(state, ui, obj);
  else if (obj && obj.kind === 'jammer') body = jammerControls(state, obj, true);
  else if (obj && obj.kind === 'sensor') body = sensorPanel(state, obj);
  else if (state.phase === 'prep') body = prepBlock(state);
  else body = '<p class="hint">Клацніть на дрон, щоб відкрити камеру й навести станції РЕБ.</p>';

  const inv = state.inventory;
  const s = state.stats;
  return `
    <p class="stock">У запасі: РЕБ <b>${inv.jammer}</b> · РТР <b>${inv.sensor}</b></p>
    <div class="tools">
      ${btn('+ РЕБ 200–900', 'place:jammer:low', ui.placing?.band === 'low' && !ui.placing.moveId, inv.jammer ? '' : 'empty')}
      ${btn('+ РЕБ 2200–2600', 'place:jammer:high', ui.placing?.band === 'high' && !ui.placing.moveId, inv.jammer ? '' : 'empty')}
      ${btn(`+ РТР ${SENSOR_RANGE}`, 'place:sensor', ui.placing?.kind === 'sensor' && !ui.placing.moveId, inv.sensor ? '' : 'empty')}
      ${ui.showAll && state.phase === 'battle' ? btn('Запустити дрон', 'spawn') : ''}
    </div>
    <div class="body">${body}</div>
    <h3>Події</h3>
    <ul class="events">${state.events.map((e) => `<li><span class="mono">${fmtTime(e.t)}</span> ${esc(e.text)}</li>`).join('') || '<li>—</li>'}</ul>
    ${state.phase === 'battle' ? `<p class="stats">Запущено ${s.launched} · виявлено ${s.detected} · подавлено ${s.jammed} · влучань ${s.hits} (невиявлених ${s.undetectedHits})</p>` : ''}
  `;
}

function startScreen(save) {
  return `<div class="sheet start">
    <h1>Прототип гри про РЕБ</h1>
    <p class="hint">Глушіть дрони, а не стріляйте. Знайдіть частоту, LoRa і поляризацію раніше, ніж вони знайдуть ціль.</p>
    <div class="grid g1 gap-top">
      ${save ? btn(`Продовжити · доба ${save.day}`, 'continue', true, 'big') : ''}
      ${btn('Нова гра', 'new-game', !save, 'big')}
    </div>
    ${save ? '<p class="hint">Нова гра замінить збережену.</p>' : ''}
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
    <p class="hint">Діапазон станції РЕБ обираєте під час розміщення. Перед наступною добою можна переміщувати засоби.</p>
    ${btn(`Наступна доба · ${state.day + 1}`, 'next-day', picksDone(state), 'big', picksDone(state) ? '' : 'disabled')}
  </div>`;
}

export function renderModal(state, ui, save) {
  if (ui.modal === 'start') return startScreen(save);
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

function fmtTime(t) {
  const m = Math.floor(t / 60), sec = Math.floor(t % 60);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
