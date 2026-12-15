// Builds the top bar, side panel and modal as HTML. Buttons carry
// data-act attributes; main.js handles the clicks.
import { CFG, BANDS, JAM_BW, DRONE_BW, LORAS } from './config.js';
import { lineOfSight } from './terrain.js';
import { angleDiff, bearing, countDevices, jammerCentreRange } from './game.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const btn = (label, act, on = false, cls = '', attrs = '') =>
  `<button class="b${cls ? ' ' + cls : ''}${on ? ' on' : ''}" data-act="${act}" ${attrs}>${label}</button>`;

export const bandRange = (band) => `${BANDS[band].from}–${BANDS[band].to}`;
export const SENSOR_RANGE = '1000–6000';

export function renderTop(state, ui) {
  const flying = state.drones.filter((d) => d.state === 'flying').length;
  return `
    <div class="day">Доба ${state.day} · прототип</div>
    <div class="stat">У повітрі <b>${flying}</b></div>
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
  if (j.band !== d.band) return 'інший діапазон';
  const dist = Math.hypot(d.x - j.x, d.y - j.y);
  if (dist > CFG.jammerRange) return 'далеко';
  if (Math.abs(angleDiff(j.azimuth, bearing(j.x, j.y, d.x, d.y))) > CFG.rotLimit) return 'поза сектором';
  if (!lineOfSight(j.x, j.y, CFG.antennaHeight, d.x, d.y, CFG.quadAlt)) return 'у радіотіні';
  return `${dist.toFixed(1).replace('.', ',')} км`;
}

// Slot, LoRa, polarization and power for one jammer.
function jammerControls(state, j, withAzimuth) {
  const target = state.drones.find((d) => d.id === j.target);
  const band = BANDS[j.band];
  const r = jammerCentreRange(j.band);
  const span = band.to - band.from;
  const left = ((j.freq - JAM_BW / 2 - band.from) / span) * 100;
  return `
    <h2><i class="sw ${j.band}"></i>${j.name} · ${bandRange(j.band)} МГц</h2>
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
    ${withAzimuth ? `
      <h3 class="az">Центральний азимут · ${Math.round(j.azimuth)}°</h3>
      <input type="range" min="0" max="359" step="1" value="${Math.round(j.azimuth)}" data-act="azimuth" aria-label="Центральний азимут">
      <p class="hint">У грі азимут задають під час розміщення. Тут його можна крутити для перевірки.</p>` : ''}
    <div class="grid g2 gap-top">
      ${btn(j.on ? 'Глушіння увімк.' : 'Глушіння вимк.', `power:${j.id}`, j.on, 'big')}
      ${target ? btn('Відпустити ціль', `release:${j.id}`, false, 'big ghost') : ''}
    </div>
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
  const active = state.devices.find((x) => x.id === ui.activeJammer && x.kind === 'jammer');
  return `
    <h2>VTX ${d.vtx}</h2>
    <div class="lq"><span>LQ</span><div class="bar"><div style="width:${lq}%"></div></div><span class="mono">${lq}%</span></div>
    ${truth}
    ${d.state !== 'flying' ? `<p class="hint">${d.state === 'hit' ? 'Дрон влучив у ціль.' : 'Дрон подавлено, канал записано в журнал.'}</p>` : ''}
    <h3>Станції РЕБ — клацніть, щоб навести й увімкнути</h3>
    <div class="rows">${rows}</div>
    ${active ? `<div class="divider"></div>${jammerControls(state, active, false)}` : ''}
  `;
}

function sensorPanel(s) {
  return `
    <h2><i class="sw sensor"></i>${s.name} · ${SENSOR_RANGE} МГц</h2>
    <h3 class="az">Напрямок сектора · ${Math.round(s.azimuth)}°</h3>
    <input type="range" min="0" max="359" step="1" value="${Math.round(s.azimuth)}" data-act="azimuth" aria-label="Напрямок сектора">
    <p class="hint">Ловить відеоканали ${SENSOR_RANGE} МГц. Сектор ${CFG.sensorHalf * 2}°, дальність ${CFG.sensorRange} км. Пагорби закривають огляд.</p>
  `;
}

export function renderPanel(state, ui) {
  const sel = ui.selected;
  const obj = sel && (sel.kind === 'drone' ? state.drones.find((d) => d.id === sel.id) : state.devices.find((d) => d.id === sel.id));
  let body = '';
  if (ui.placing) {
    const what = ui.placing.kind === 'sensor' ? `засіб РТР ${SENSOR_RANGE} МГц` : `станцію РЕБ ${bandRange(ui.placing.band)} МГц`;
    body = `<p class="hint strong">Клацніть на карті, щоб розмістити ${what}. Ставити можна лише в лісі або лісосмузі — їх підсвічено зеленим. Вище місце бачить далі.</p>${btn('Скасувати', 'cancel')}`;
  } else if (obj && sel.kind === 'drone') body = dronePanel(state, ui, obj);
  else if (obj && obj.kind === 'jammer') body = jammerControls(state, obj, true);
  else if (obj && obj.kind === 'sensor') body = sensorPanel(obj);
  else body = '<p class="hint">Розмістіть засіб РТР, щоб бачити дрони, і станцію РЕБ, щоб їх глушити. Клацніть на дрон, щоб відкрити камеру.</p>';

  const s = state.stats;
  return `
    <div class="tools">
      ${btn('+ РЕБ 200–900', 'place:jammer:low', ui.placing?.band === 'low')}
      ${btn('+ РЕБ 2200–2600', 'place:jammer:high', ui.placing?.band === 'high')}
      ${btn(`+ РТР ${SENSOR_RANGE}`, 'place:sensor', ui.placing?.kind === 'sensor')}
      ${btn('Запустити дрон', 'spawn')}
    </div>
    <div class="body">${body}</div>
    <h3>Події</h3>
    <ul class="events">${state.events.map((e) => `<li><span class="mono">${fmtTime(e.t)}</span> ${esc(e.text)}</li>`).join('') || '<li>—</li>'}</ul>
    <p class="stats">Запущено ${s.launched} · виявлено ${s.detected} · подавлено ${s.jammed} · влучань ${s.hits} (невиявлених ${s.undetectedHits})</p>
  `;
}

export function renderModal(state, ui) {
  if (ui.modal === 'rfmd') {
    return `<div class="sheet"><header><h2>Таблиця RFMD · доба ${state.day}</h2>${btn('Закрити', 'close-modal')}</header>
      <table><tr><th>RFMD</th><th>Центр каналу, МГц</th><th>LoRa</th></tr>
      ${state.rfmdTable.map((r) => `<tr><td>${r.from}–${r.to}</td><td>${r.freq}</td><td>LoRa${r.lora}</td></tr>`).join('')}</table>
      <p class="hint">Влучна приблизно 9 разів із 10. Канал керування дрона має ширину ${DRONE_BW} МГц, вікно станції РЕБ — ${JAM_BW} МГц. Поляризацію таблиця не показує.</p></div>`;
  }
  if (ui.modal === 'log') {
    return `<div class="sheet"><header><h2>Журнал відеоканалів</h2>${btn('Закрити', 'close-modal')}</header>
      ${state.videoLog.length
        ? `<table><tr><th>VTX</th><th>Чим подавлено</th><th>Доба</th></tr>${state.videoLog.map((e) => `<tr><td>${e.vtx}</td><td>центр ${e.freq} · ${e.lora === 'U' ? 'LoRa5–10' : `LoRa${e.lora}`} · ${e.pol}</td><td>${e.day}</td></tr>`).join('')}</table>
          <p class="hint">Знайомий канал зазвичай має ті самі налаштування, але приблизно 1 раз із 10 оператор їх змінює.</p>`
        : '<p class="hint">Поки порожньо. Подавлені дрони потрапляють сюди.</p>'}</div>`;
  }
  return '';
}

function fmtTime(t) {
  const m = Math.floor(t / 60), sec = Math.floor(t % 60);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
