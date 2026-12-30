import type { ParliamentResult, PresidentialResult, SenateResult } from '../engine/index.ts';
import { DEFAULT_RATING, parseGodMode, verdictLabel } from '../engine/index.ts';
import type { ArchiveVoteDetail } from '../services/archive.ts';
import { VOTE_KIND_LABEL } from '../services/archive.ts';
import type { RegistrySnapshot, StoredElection } from '../services/election-store.ts';
import { downloadBlob } from './files.ts';
import { fmtDateTime, fmtInt, fmtPercent } from './format.ts';

/** Екранування тексту перед вставкою у HTML-шаблон протоколу. */
export function escapeHtml(raw: string | number | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SYSTEM_LABEL: Record<string, string> = {
  dhondt: 'Д’Ондт',
  sainte_lague: 'Сент-Лагюе',
  hare: 'Квота Хейра',
  winner_takes_all: 'Переможець отримує все',
};

const STAGE_LABEL: Record<string, string> = {
  house: 'Палата Делегацій',
  senate: 'Сенат Рівних',
  override_house: 'Подолання вето — Палата',
  override_senate: 'Подолання вето — Сенат',
  impeachment_house: 'Імпічмент — Палата',
  impeachment_senate: 'Імпічмент — Сенат',
};

const CHAMBER_LABEL: Record<string, string> = {
  house: 'Палата Делегацій',
  senate: 'Сенат Рівних',
  judges: 'Суддівська колегія',
};

const PRINT_CSS = `
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px 28px 40px;
    font-family: Georgia, "PT Serif", "Times New Roman", serif;
    color: #16181a;
    background: #ffffff;
    font-size: 11pt;
    line-height: 1.4;
  }
  .print-bar {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-bottom: 16px;
    padding-bottom: 12px;
    border-bottom: 1px dashed #c8c8c8;
  }
  .print-bar button {
    padding: 8px 16px;
    border: 1px solid #1e3a5f;
    background: #1e3a5f;
    color: #fff;
    font: 600 10pt system-ui, sans-serif;
    cursor: pointer;
  }
  header.doc-head {
    border-bottom: 2px solid #16181a;
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  .kicker {
    font: 600 8.5pt system-ui, sans-serif;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #444;
    margin: 0 0 4px;
  }
  h1 {
    font-size: 19pt;
    margin: 0 0 4px;
    line-height: 1.2;
  }
  h2 {
    font-size: 12.5pt;
    margin: 18px 0 6px;
    padding-bottom: 3px;
    border-bottom: 1px solid #999;
  }
  .subtitle {
    margin: 0;
    color: #444;
    font-size: 10pt;
  }
  .meta-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px 16px;
    margin: 12px 0;
    padding: 10px 12px;
    border: 1px solid #bbb;
    background: #f8f8f6;
    font-size: 9.5pt;
  }
  .meta-grid dt {
    color: #555;
    font: 500 8pt system-ui, sans-serif;
    text-transform: uppercase;
  }
  .meta-grid dd {
    margin: 2px 0 0;
    font-weight: 700;
  }
  .god-banner {
    margin: 10px 0;
    padding: 8px 12px;
    border: 1px solid #9b2c1d;
    background: #fdf3f1;
    color: #7c1f14;
    font: 600 9.5pt system-ui, sans-serif;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 9pt;
    margin-top: 6px;
  }
  th, td {
    border: 1px solid #c5c5c5;
    padding: 4px 6px;
    text-align: left;
    vertical-align: top;
  }
  th {
    background: #efefe9;
    font: 600 8.5pt system-ui, sans-serif;
  }
  .num {
    font-family: "IBM Plex Mono", Consolas, monospace;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  .swatch {
    display: inline-block;
    width: 9px;
    height: 9px;
    margin-right: 5px;
    border: 1px solid rgba(0, 0, 0, 0.25);
    vertical-align: -1px;
  }
  .signatures {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 32px;
    margin-top: 32px;
    font-size: 9.5pt;
    page-break-inside: avoid;
  }
  .sig-line {
    margin-top: 28px;
    border-top: 1px solid #16181a;
    padding-top: 4px;
    color: #444;
    font-size: 8.5pt;
  }
  .round-box {
    margin-top: 12px;
    page-break-inside: avoid;
  }
  footer.doc-foot {
    margin-top: 24px;
    padding-top: 8px;
    border-top: 1px solid #ccc;
    color: #666;
    font: 8pt system-ui, sans-serif;
  }
  @media print {
    body { padding: 0; }
    .print-bar { display: none !important; }
    tr { page-break-inside: avoid; }
  }
`;

function wrapDocument(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="uk">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${PRINT_CSS}</style>
</head>
<body>
  <div class="print-bar">
    <button type="button" onclick="window.print()">Друк / Зберегти як PDF</button>
  </div>
  ${bodyHtml}
</body>
</html>`;
}

function partyLabel(snapshot: RegistrySnapshot, id: string): string {
  return snapshot.parties[id]?.name ?? id;
}

function partyColor(snapshot: RegistrySnapshot, id: string): string {
  return snapshot.parties[id]?.color ?? '#777777';
}

function personLabel(snapshot: RegistrySnapshot, id: string): string {
  return snapshot.people[id]?.name ?? id;
}

function regionLabel(snapshot: RegistrySnapshot, id: string): string {
  return snapshot.regions[id]?.name ?? id;
}

/** Перевіряє, чи містить знімок GodMode будь-які активні модифікатори або ручні зсуви. */
export function hasGodModeOverrides(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const g = parseGodMode(raw);
  if (g.noise !== 1) return true;
  if (g.turnout.national !== null || Object.keys(g.turnout.byRegion).length > 0) return true;
  if (Object.keys(g.regionShift).length > 0) return true;
  for (const adj of Object.values(g.parties)) {
    if (adj.status !== 'running' || adj.influence !== 0 || adj.modifier !== 0 || adj.log.length > 0) return true;
  }
  for (const adj of Object.values(g.candidates)) {
    if (adj.status !== 'running' || adj.influence !== 0 || adj.modifier !== 0 || adj.log.length > 0 || adj.rating !== DEFAULT_RATING) {
      return true;
    }
  }
  return false;
}

function godBanner(godMode: unknown): string {
  if (hasGodModeOverrides(godMode)) {
    return '<div class="god-banner">Примітка: під час цих виборів діяли модифікатори Передвиборчого штабу (Режим Бога).</div>';
  }
  return '';
}

function signatureBlock(worldName: string, protocolId: string): string {
  return `<div class="signatures">
    <div>
      <div>Голова Центральної виборчої комісії</div>
      <div class="sig-line">підпис / ПІБ</div>
    </div>
    <div>
      <div>Секретар Центральної виборчої комісії</div>
      <div class="sig-line">підпис / ПІБ</div>
    </div>
  </div>
  <footer class="doc-foot">
    Світ: ${escapeHtml(worldName)} · Ідентифікатор протоколу: ${escapeHtml(protocolId)} · Сформовано в «Зал підрахунку»
  </footer>`;
}

/** Будує самодостатній HTML-протокол ЦВК для будь-яких виборів (готовий до друку/PDF). */
export function buildElectionProtocolHtml(
  stored: StoredElection<ParliamentResult | SenateResult | PresidentialResult>,
  worldName: string,
): string {
  const { summary, snapshot } = stored;
  const heldStr = fmtDateTime(summary.heldAt);

  if (summary.kind === 'parliament') {
    const result = stored.result as ParliamentResult;
    const rows = [...result.partyOrder]
      .sort((a, b) => (result.national.seats[b] ?? 0) - (result.national.seats[a] ?? 0) || (result.national.votes[b] ?? 0) - (result.national.votes[a] ?? 0))
      .map(
        (partyId) => `<tr>
          <td><span class="swatch" style="background:${escapeHtml(partyColor(snapshot, partyId))}"></span>${escapeHtml(partyLabel(snapshot, partyId))}</td>
          <td class="num">${escapeHtml(fmtInt(result.national.votes[partyId] ?? 0))}</td>
          <td class="num">${escapeHtml(fmtPercent(result.national.shares[partyId] ?? 0))}</td>
          <td class="num">${escapeHtml(fmtInt(result.national.seats[partyId] ?? 0))}</td>
        </tr>`,
      )
      .join('');

    const regRows = result.regions
      .map((region) => {
        const sorted = [...result.partyOrder].sort((a, b) => (region.votes[b] ?? 0) - (region.votes[a] ?? 0));
        const leader = sorted[0];
        const summarySeats = sorted
          .filter((id) => (region.seats[id] ?? 0) > 0)
          .map((id) => `${partyLabel(snapshot, id)}: ${region.seats[id]}`)
          .join(', ');
        return `<tr>
          <td>${escapeHtml(regionLabel(snapshot, region.regionId))}</td>
          <td class="num">${escapeHtml(fmtInt(region.voters))}</td>
          <td class="num">${escapeHtml(fmtPercent(region.turnout * 100))}</td>
          <td>${leader ? `${escapeHtml(partyLabel(snapshot, leader))} (${escapeHtml(fmtPercent(region.shares[leader] ?? 0))})` : '—'}</td>
          <td>${escapeHtml(summarySeats || '—')}</td>
        </tr>`;
      })
      .join('');

    const body = `
      <header class="doc-head">
        <p class="kicker">Центральна виборча комісія · ${escapeHtml(worldName)}</p>
        <h1>Офіційний протокол виборів до Палати Делегацій</h1>
        <p class="subtitle">Підсумки голосування та розподілу мандатів</p>
      </header>
      <dl class="meta-grid">
        <div><dt>Дата проведення</dt><dd>${escapeHtml(heldStr)}</dd></div>
        <div><dt>Виборча система</dt><dd>${escapeHtml(SYSTEM_LABEL[result.rules.system] ?? result.rules.system)}</dd></div>
        <div><dt>Бар’єр / На місце</dt><dd>${escapeHtml(fmtPercent(result.rules.threshold))} / ${escapeHtml(fmtInt(result.rules.populationPerSeat))}</dd></div>
        <div><dt>Усього мандатів</dt><dd>${escapeHtml(fmtInt(result.totalSeats))}</dd></div>
        <div><dt>Явка виборців</dt><dd>${escapeHtml(fmtPercent(result.national.turnout * 100))}</dd></div>
        <div><dt>Сід / Версія рушія</dt><dd>${escapeHtml(summary.seed)} / v${escapeHtml(summary.engineVersion)}</dd></div>
      </dl>
      ${godBanner(result.godMode)}
      <h2>Національні підсумки</h2>
      <table>
        <thead><tr><th>Партія</th><th class="num">Голоси</th><th class="num">Частка</th><th class="num">Мандати</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <h2>Результати за регіонами</h2>
      <table>
        <thead><tr><th>Регіон</th><th class="num">Виборці</th><th class="num">Явка</th><th>Лідер</th><th>Розподіл мандатів</th></tr></thead>
        <tbody>${regRows}</tbody>
      </table>
      ${signatureBlock(worldName, summary.id)}
    `;
    return wrapDocument(`Протокол Палати — ${heldStr}`, body);
  }

  if (summary.kind === 'senate') {
    const result = stored.result as SenateResult;
    let totalVotes = 0;
    const partyVotes: Record<string, number> = {};
    for (const region of result.regions) {
      totalVotes += region.validVotes;
      for (const id of result.partyOrder) partyVotes[id] = (partyVotes[id] ?? 0) + (region.votes[id] ?? 0);
    }
    const rows = [...result.partyOrder]
      .sort((a, b) => (result.seats[b] ?? 0) - (result.seats[a] ?? 0) || (partyVotes[b] ?? 0) - (partyVotes[a] ?? 0))
      .map((partyId) => {
        const votes = partyVotes[partyId] ?? 0;
        const share = totalVotes > 0 ? (votes / totalVotes) * 100 : 0;
        return `<tr>
          <td><span class="swatch" style="background:${escapeHtml(partyColor(snapshot, partyId))}"></span>${escapeHtml(partyLabel(snapshot, partyId))}</td>
          <td class="num">${escapeHtml(fmtInt(votes))}</td>
          <td class="num">${escapeHtml(fmtPercent(share))}</td>
          <td class="num">${escapeHtml(fmtInt(result.seats[partyId] ?? 0))}</td>
        </tr>`;
      })
      .join('');

    const regRows = result.regions
      .map((region) => {
        const senators = region.senators.map((id) => partyLabel(snapshot, id)).join(', ');
        return `<tr>
          <td>${escapeHtml(regionLabel(snapshot, region.regionId))}</td>
          <td class="num">${escapeHtml(fmtInt(region.voters))}</td>
          <td class="num">${escapeHtml(fmtPercent(region.turnout * 100))}</td>
          <td>${escapeHtml(senators || '—')}${region.split ? ' (розділено)' : ''}</td>
        </tr>`;
      })
      .join('');

    const body = `
      <header class="doc-head">
        <p class="kicker">Центральна виборча комісія · ${escapeHtml(worldName)}</p>
        <h1>Офіційний протокол виборів до Сенату Рівних</h1>
        <p class="subtitle">Представництво регіонів у верхній палаті</p>
      </header>
      <dl class="meta-grid">
        <div><dt>Дата проведення</dt><dd>${escapeHtml(heldStr)}</dd></div>
        <div><dt>Виборча система</dt><dd>${escapeHtml(SYSTEM_LABEL[result.rules.system] ?? result.rules.system)}</dd></div>
        <div><dt>Сенаторів від регіону</dt><dd>${escapeHtml(fmtInt(result.rules.seatsPerRegion))}</dd></div>
        <div><dt>Усього місць</dt><dd>${escapeHtml(fmtInt(result.totalSeats))}</dd></div>
        <div><dt>Дійсні голоси</dt><dd>${escapeHtml(fmtInt(totalVotes))}</dd></div>
        <div><dt>Сід / Версія рушія</dt><dd>${escapeHtml(summary.seed)} / v${escapeHtml(summary.engineVersion)}</dd></div>
      </dl>
      ${godBanner(result.godMode)}
      <h2>Розподіл мандатів</h2>
      <table>
        <thead><tr><th>Партія</th><th class="num">Голоси</th><th class="num">Частка</th><th class="num">Сенатори</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <h2>Сенатори за регіонами</h2>
      <table>
        <thead><tr><th>Регіон</th><th class="num">Виборці</th><th class="num">Явка</th><th>Обрані сенатори</th></tr></thead>
        <tbody>${regRows}</tbody>
      </table>
      ${signatureBlock(worldName, summary.id)}
    `;
    return wrapDocument(`Протокол Сенату — ${heldStr}`, body);
  }

  // Presidential
  const result = stored.result as PresidentialResult;
  const winnerName = personLabel(snapshot, result.winnerId);
  const winnerParty = result.winnerPartyId ? ` (${partyLabel(snapshot, result.winnerPartyId)})` : '';
  const roundsHtml = result.rounds
    .map((round) => {
      const candRows = [...round.candidateIds]
        .sort((a, b) => (round.votes[b] ?? 0) - (round.votes[a] ?? 0))
        .map(
          (candId) => `<tr>
            <td>${escapeHtml(personLabel(snapshot, candId))}</td>
            <td class="num">${escapeHtml(fmtInt(round.votes[candId] ?? 0))}</td>
            <td class="num">${escapeHtml(fmtPercent(round.shares[candId] ?? 0))}</td>
          </tr>`,
        )
        .join('');
      return `<div class="round-box">
        <h2>Тур ${escapeHtml(round.round)}</h2>
        <table>
          <thead><tr><th>Кандидат</th><th class="num">Голоси</th><th class="num">Частка</th></tr></thead>
          <tbody>${candRows}</tbody>
        </table>
      </div>`;
    })
    .join('');

  const body = `
    <header class="doc-head">
      <p class="kicker">Центральна виборча комісія · ${escapeHtml(worldName)}</p>
      <h1>Офіційний протокол виборів: ${escapeHtml(snapshot.headOfStateTitle)}</h1>
      <p class="subtitle">Переможець: <strong>${escapeHtml(winnerName + winnerParty)}</strong></p>
    </header>
    <dl class="meta-grid">
      <div><dt>Дата проведення</dt><dd>${escapeHtml(heldStr)}</dd></div>
      <div><dt>Посада</dt><dd>${escapeHtml(snapshot.headOfStateTitle)}</dd></div>
      <div><dt>Переможець</dt><dd>${escapeHtml(winnerName)}</dd></div>
      <div><dt>Кількість турів</dt><dd>${escapeHtml(fmtInt(result.rounds.length))}</dd></div>
      <div><dt>Сід</dt><dd>${escapeHtml(summary.seed)}</dd></div>
      <div><dt>Версія рушія</dt><dd>v${escapeHtml(summary.engineVersion)}</dd></div>
    </dl>
    ${godBanner(result.godMode)}
    ${roundsHtml}
    ${signatureBlock(worldName, summary.id)}
  `;
  return wrapDocument(`Протокол виборів (${snapshot.headOfStateTitle}) — ${heldStr}`, body);
}

/** Будує самодостатній HTML-протокол голосування (закон, референдум, указ, імпічмент, недовіра). */
export function buildVoteProtocolHtml(
  vote: ArchiveVoteDetail,
  worldName: string,
  headOfStateTitle: string,
  partyNames: Readonly<Record<string, string>>,
): string {
  const heldStr = fmtDateTime(vote.heldAt);
  const kindLabel = VOTE_KIND_LABEL[vote.kind];
  const verdictText = verdictLabel(vote.verdict, headOfStateTitle);

  const stagesHtml =
    vote.stages.length > 0
      ? vote.stages
          .map((stage) => {
            const factionRows = stage.factions
              .map(
                (f) => `<tr>
                  <td>${escapeHtml(partyNames[f.partyId] ?? f.partyId)}</td>
                  <td class="num">${escapeHtml(fmtInt(f.seats))}</td>
                  <td class="num">${escapeHtml(fmtInt(f.for))}</td>
                  <td class="num">${escapeHtml(fmtInt(f.against))}</td>
                </tr>`,
              )
              .join('');
            return `<div class="round-box">
              <h2>${escapeHtml(STAGE_LABEL[stage.stage] ?? stage.stage)}</h2>
              <p class="subtitle">За: <strong>${escapeHtml(fmtInt(stage.for))}</strong> · Проти: <strong>${escapeHtml(fmtInt(stage.against))}</strong> · Усього: ${escapeHtml(fmtInt(stage.total))} · Потрібно: ${escapeHtml(fmtInt(stage.needed))}</p>
              ${
                factionRows
                  ? `<table><thead><tr><th>Фракція</th><th class="num">Місця</th><th class="num">За</th><th class="num">Проти</th></tr></thead><tbody>${factionRows}</tbody></table>`
                  : ''
              }
            </div>`;
          })
          .join('')
      : vote.tallies
          .map(
            (t) => `<div class="round-box">
              <h2>${escapeHtml(CHAMBER_LABEL[t.chamber] ?? t.chamber)}</h2>
              <p class="subtitle">За: <strong>${escapeHtml(fmtInt(t.votesFor))}</strong> · Проти: <strong>${escapeHtml(fmtInt(t.votesAgainst))}</strong> · Усього: ${escapeHtml(fmtInt(t.total))}${t.needed !== null ? ` · Потрібно: ${escapeHtml(fmtInt(t.needed))}` : ''}</p>
            </div>`,
          )
          .join('');

  const refHtml = vote.referendum
    ? `<div class="round-box">
        <h2>Підсумок референдуму</h2>
        <p>Голосів «За»: <strong>${escapeHtml(fmtInt(vote.referendum.yes))}</strong> із ${escapeHtml(fmtInt(vote.referendum.total))} (${escapeHtml(fmtPercent(vote.referendum.share))}).</p>
      </div>`
    : '';

  const body = `
    <header class="doc-head">
      <p class="kicker">Офіційний протокол голосування · ${escapeHtml(worldName)}</p>
      <h1>${escapeHtml(kindLabel)}: ${escapeHtml(vote.title)}</h1>
      <p class="subtitle">Вердикт: <strong>${escapeHtml(verdictText)}</strong></p>
    </header>
    <dl class="meta-grid">
      <div><dt>Дата</dt><dd>${escapeHtml(heldStr)}</dd></div>
      <div><dt>Тип</dt><dd>${escapeHtml(kindLabel)}</dd></div>
      <div><dt>Категорія</dt><dd>${escapeHtml(vote.category || '—')}</dd></div>
      <div><dt>Ініціатор</dt><dd>${escapeHtml(vote.initiator === 'coalition' ? 'Коаліція' : vote.initiator === 'opposition' ? 'Опозиція' : '—')}</dd></div>
      <div><dt>Вердикт</dt><dd>${escapeHtml(verdictText)}</dd></div>
      <div><dt>Код запису</dt><dd>${escapeHtml(vote.id.slice(0, 12))}</dd></div>
    </dl>
    ${vote.body ? `<p>${escapeHtml(vote.body)}</p>` : ''}
    ${refHtml}
    ${stagesHtml}
    ${vote.blocked ? `<div class="god-banner">${escapeHtml(vote.blocked)}</div>` : ''}
    ${signatureBlock(worldName, vote.id)}
  `;
  return wrapDocument(`Протокол: ${vote.title}`, body);
}

/** Відкриває прихований iframe і викликає системний діалог друку (де можна вибрати «Зберегти як PDF»). */
export function printProtocolHtml(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');

  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    iframe.remove();
  };

  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(cleanup, 60_000);
    }
  };
  iframe.srcdoc = html;
  document.body.appendChild(iframe);
}

/** Завантажує готовий HTML-протокол на диск (відкривається в будь-якому браузері для друку в PDF). */
export function downloadProtocolHtml(html: string, filename: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  downloadBlob(blob, filename.endsWith('.html') ? filename : `${filename}.html`);
}

/** Експортує SVG-елемент графіка як автономний SVG-файл. */
export function downloadSvgElement(svg: SVGSVGElement, filename: string): void {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const serializer = new XMLSerializer();
  const source = `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(clone)}`;
  const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  downloadBlob(blob, filename.endsWith('.svg') ? filename : `${filename}.svg`);
}
