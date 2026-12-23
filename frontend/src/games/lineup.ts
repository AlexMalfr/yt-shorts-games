import { HYPER_ARCADE_THEME as T } from '../sdk/canvas';
import { drawPawn } from '../sdk/pawns';
import type { MeState, StateUpdatePayload, TeamSnapshot } from '../sdk/types';
import { text, type Ctx } from './arcade';

// Fit the biggest possible tokens in the available rectangle, with stable row order.
function grid(count: number) {
  let cols = 1;
  let size = 0;
  const labels = count <= 12;
  const availableHeight = labels ? 492 : 458;
  for (let n = 1; n <= Math.min(count, 16); n++) {
    const slot = Math.min(458 / n, availableHeight / Math.ceil(count / n) - (labels ? 37 : 0));
    if (slot > size) {
      cols = n;
      size = slot;
    }
  }
  return { cols, labels, availableHeight, radius: Math.min(112, size / 3.05) };
}

function camp(c: Ctx, team: TeamSnapshot, x: number, time: number, me?: MeState) {
  const local = me?.pawn_id;
  const cyan = team.id === 'team_a';
  const color = cyan ? T.teamA : T.teamB;
  let list = team.members_preview;
  // Even if more than 200 humans join a side, keep a place for this browser.
  if (me?.team === team.id && local && !list.some((p) => p.player_key === local)) {
    list = [
      ...list.slice(0, 199),
      {
        player_key: local,
        platform: 'web',
        username: me.username,
        avatar_seed: me.avatar_seed ?? me.username,
        avatar_url: null,
        team: me.team,
      },
    ];
  }
  const count = list.length;
  const center = x + 249;
  const mine = list.find((p) => p.player_key === local);
  const left = cyan ? 0 : 540;
  const light = c.createLinearGradient(0, 190, 0, 850);
  light.addColorStop(0, cyan ? '#13405B' : '#4B214F');
  light.addColorStop(1, cyan ? '#0D2436' : '#291832');
  c.fillStyle = light;
  c.fillRect(left, 190, 540, 660);
  c.fillStyle = color;
  c.fillRect(left, 190, 540, 8);
  text(c, team.name.toUpperCase(), center - 30, 259, 52, color, 365);
  text(c, String(team.count), x + 448, 259, 39, T.text, 81, false);
  if (!count) {
    // Leave an empty landing pad instead of implying that a fake player joined.
    c.save();
    c.setLineDash([12, 14]);
    c.lineWidth = 6;
    c.strokeStyle = color;
    c.beginPath();
    c.arc(center, 530, 88, 0, Math.PI * 2);
    c.stroke();
    c.restore();
    text(c, '+', center, 528, 97, color);
    text(c, 'Place libre', center, 693, 40);
    return;
  }
  const { cols, radius, labels, availableHeight } = grid(count);
  const rows = Math.ceil(count / cols);
  const pitch = Math.min(458 / cols, radius * 3.35);
  const height = Math.min(availableHeight / rows, radius * 3.25 + (labels ? 37 : 0));
  list.forEach((p, i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, count - row * cols);
    const px = center + ((i % cols) - (inRow - 1) / 2) * pitch;
    const py = (labels ? 546 : 555) + (row - (rows - 1) / 2) * height;
    const own = p.player_key === local;
    drawPawn(c, p, px, py, radius, time, own);
    if (labels) {
      const name = own ? 'TOI' : p.username;
      text(
        c,
        name.length > 13 ? `${name.slice(0, 12)}…` : name,
        px,
        py + radius * 1.43 + 20,
        Math.min(35, pitch * 0.23),
        own ? T.score : T.text,
        pitch - 8,
        false,
      );
    }
  });
  if (!labels) {
    const detail = mine ? '★  TON ÉQUIPE' : team.rule ? `Nouveaux joueurs · ${team.rule}` : '';
    text(c, detail, center, 818, 25, mine ? T.score : color, 450, false);
  }
}

export function raceRecap(results: StateUpdatePayload['results']) {
  const summary = results?.['summary'] as Record<string, unknown> | undefined;
  if (!summary?.['maze']) return null;
  const timedOut = summary['inactive'] ? ' · Inactivité' : '';
  return `Éclairs ${summary['team_a']}  –  ${summary['team_b']} Comètes${timedOut}`;
}

/** Shared 1080px square for the companion page and vertical capture. */
export function drawLineup(c: Ctx, st: StateUpdatePayload, time: number, stream = false) {
  const teams = st.teams;
  if (!teams) return;
  c.save();
  const next = st.intermission?.['next_game'] as { name?: string; usage?: string } | undefined;
  const end = st.phase === 'RESULTS';
  const winner = st.results?.['winner_label'];
  const victory = winner === 'team_a' || winner === 'team_b' ? teams[winner].name : null;
  const mine = st.me?.team;
  const seconds = Math.ceil(st.time_left);
  const bg = c.createLinearGradient(0, 0, 1080, 1080);
  bg.addColorStop(0, T.surface);
  bg.addColorStop(1, '#193695');
  c.fillStyle = bg;
  c.fillRect(0, 0, 1080, 1080);
  c.fillStyle = '#FFFFFF0B';
  for (let i = -1080; i < 1080; i += 90) {
    c.beginPath();
    c.moveTo(i, 0);
    c.lineTo(i + 35, 0);
    c.lineTo(i + 1115, 1080);
    c.lineTo(i + 1080, 1080);
    c.fill();
  }
  text(c, end ? 'RÉSULTATS' : 'PROCHAINE MANCHE', 445, 52, 32, T.primary, 790, false);
  const title = end
    ? victory
      ? `Victoire · ${victory}`
      : 'Match nul'
    : (next?.name ?? 'Les équipes');
  text(c, title.toUpperCase(), 445, 122, 68, T.text, 810);
  text(c, `${seconds} s`, 957, 98, 64, seconds <= 3 ? T.warning : T.score, 186);
  camp(c, teams.team_a, 26, time, st.me);
  camp(c, teams.team_b, 556, time, st.me);
  if (end) {
    text(
      c,
      st.results?.['unranked'] ? 'PARTIE NON CLASSÉE' : 'MANCHE TERMINÉE',
      540,
      930,
      49,
      T.score,
    );
    text(
      c,
      raceRecap(st.results) ?? 'La prochaine partie arrive…',
      540,
      1010,
      38,
      T.text,
      975,
      false,
    );
  } else {
    const action = mine
      ? `TON ÉQUIPE · ${teams[mine].name.toUpperCase()}`
      : stream
        ? 'TAPE READY POUR REJOINDRE'
        : 'APPUIE SUR « JE SUIS PRÊT »';
    text(c, action, 540, 925, 48, mine ? T.score : T.primary, 980);
    if (stream) {
      const commands = next?.usage ? `COMMANDES EN JEU · ${next.usage}` : '/play';
      text(c, commands, 540, 1022, 35, T.text, 930, false);
    } else {
      text(
        c,
        mine ? 'Ton pion est entouré de jaune' : 'Ton équipe sera attribuée automatiquement',
        540,
        1022,
        34,
        T.text,
        930,
        false,
      );
    }
  }
  c.restore();
}
