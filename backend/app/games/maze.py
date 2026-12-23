"""Two team races on the same randomly generated maze, with an inactivity clock."""

import random
from collections import Counter, deque

from app.games.registry import register_game
from app.games.rounds import SIDES, _pawn
from app.games.sdk import (
    ActionFeedback, ActivePlayer, CommandContext, GameContext, GameModule, GameResult,
    TeamDefinition, TeamsConfig, command,
)

WIDTH, HEIGHT = 9, 8
START, EXIT = WIDTH * (HEIGHT - 1), WIDTH - 1
DELTAS = {"H": -WIDTH, "G": -1, "B": WIDTH, "D": 1}
OPPOSITE = {"H": "B", "G": "D", "B": "H", "D": "G"}
VOTE_SECONDS = 3


def generate_maze() -> tuple[list[dict[str, int]], dict[int, int]]:
    """A randomized spanning tree with a few loops and two open starting moves."""
    cells = [{} for _ in range(WIDTH * HEIGHT)]
    edges = [(i, "D") for i in range(len(cells)) if (i + 1) % WIDTH]
    edges += [(i, "H") for i in range(WIDTH, len(cells))]
    random.shuffle(edges)
    roots = list(range(len(cells)))

    def root(i: int) -> int:
        while roots[i] != i:
            i = roots[i]
        return i

    loops = 5
    for i, d in sorted(edges, key=lambda e: e[0] != START):
        j = i + DELTAS[d]
        a, b = root(i), root(j)
        if a == b:
            if not loops:
                continue
            loops -= 1
        roots[a] = b
        cells[i][d] = j
        cells[j][OPPOSITE[d]] = i

    distance = {EXIT: 0}
    queue = deque([EXIT])
    while queue:
        i = queue.popleft()
        for j in cells[i].values():
            if j not in distance:
                distance[j] = distance[i] + 1
                queue.append(j)
    return cells, distance


@register_game
class Maze(GameModule):
    game_id = "maze"
    display_name = "Laby · chacun son pion"
    shared = False
    mode = "team"
    allow_manual_team = False
    auto_tiebreaker = False
    bot_choices = "HGBD"
    duration_sec = 60  # Minimum inactivity allowance, never a hard cap.
    teams_config = TeamsConfig(
        team_a=TeamDefinition(name="Éclairs", color_hex="#00EFFF"),
        team_b=TeamDefinition(name="Comètes", color_hex="#FF29B8"),
    )

    def on_start(self, ctx: GameContext) -> None:
        self.ctx = ctx
        self.cells, self.distance = generate_maze()
        self.idle_limit = max(self.duration_sec, self.distance[START] * VOTE_SECONDS)
        self.clock = self.last_move = 0.0
        self.next_vote = VOTE_SECONDS
        self.positions: dict[str, int] = {}
        self.best: dict[str, int] = {}
        self.votes: dict[str, str] = {}
        self.ranks: dict[str, int] = {}
        self.points: Counter[str] = Counter()
        self.scores: Counter[str] = Counter()
        self.bot_due: dict[str, float] = {}
        for player in ctx.players.values():
            self.on_player_join(player)

    def _key(self, player: ActivePlayer) -> str:
        if self.shared:
            assert player.team is not None
            return player.team
        return player.player_key

    def accepts_join(self) -> bool:
        # Freeze the field at the first finish so late entries cannot change the score.
        return not self.ranks

    def on_player_join(self, player: ActivePlayer) -> None:
        key = self._key(player)
        self.positions.setdefault(key, START)
        if player.is_filler:
            self.bot_due[player.player_key] = self.clock + random.uniform(1, 4)

    def on_filler_removed(self, player: ActivePlayer) -> None:
        self.bot_due.pop(player.player_key, None)
        self.votes.pop(player.player_key, None)
        self.scores.pop(player.player_key, None)
        if self.shared and any(p.team == player.team for p in self.ctx.players.values()):
            return  # The team keeps its progress even if its last bot leaves.
        key = self._key(player)
        self.positions.pop(key, None)
        self.best.pop(key, None)

    def _done(self) -> bool:
        return bool(self.ranks) and len(self.positions) - len(self.ranks) <= 1

    @command(
        "move", pattern=r"(?:h(?:aut)?|g(?:auche)?|b(?:as)?|d(?:roite)?)",
        usage="H ↑   G ←   B ↓   D →",
        description="Haut, gauche, bas ou droite. Un vote par tour en mode partagé.",
    )
    def move(self, ctx: CommandContext) -> ActionFeedback:
        player = ctx.player
        key = self._key(player)
        direction = ctx.raw_text.strip()[0].upper()
        if key in self.ranks or self._done():
            return ActionFeedback(accepted=False, reason="finished")
        if direction not in self.cells[self.positions.get(key, START)]:
            return ActionFeedback(accepted=False, reason="wall")
        if self.shared:
            if player.player_key in self.votes:
                return ActionFeedback(accepted=False, reason="already_voted")
            self.votes[player.player_key] = direction
            if not player.is_bot:
                self.last_move = self.clock
        else:
            self._advance(key, direction, player)
        return ActionFeedback(sfx_id="action")

    def _advance(self, key: str, direction: str, player: ActivePlayer) -> None:
        target = self.cells[self.positions.get(key, START)][direction]
        self.positions[key] = target
        # Simulated chat must not keep an abandoned game alive by wandering in circles.
        best = self.best.get(key, self.distance[START])
        if not player.is_bot or self.distance[target] < best:
            self.last_move = self.clock
        self.best[key] = min(best, self.distance[target])
        if target != EXIT:
            return
        self.ranks[key] = len(self.ranks) + 1
        if self.shared:
            self.points[key] = 1
        else:
            beaten = sum(
                p.team != player.team and pk not in self.ranks
                for pk, p in self.ctx.players.items()
            )
            self.scores[key] = beaten
            self.points[player.team] += beaten
        self.ctx.emit_sfx("score")

    def _bot_move(self, key: str) -> str:
        options = self.cells[self.positions[key]]
        if random.random() < 0.18:
            return random.choice(list(options))
        return min(options, key=lambda d: self.distance[options[d]])

    def _voters(self, side: str) -> list[ActivePlayer]:
        voters = [p for p in self.ctx.players.values() if p.team == side]
        humans = [p for p in voters if not p.is_bot]
        return humans or voters

    def _tally(self, side: str) -> Counter[str]:
        return Counter(
            self.votes[p.player_key] for p in self._voters(side) if p.player_key in self.votes
        )

    def _resolve_votes(self) -> None:
        # Resolve both sides before checking for victory: simultaneous exits are a draw.
        for side in SIDES:
            members = self._voters(side)
            if not members:
                continue
            counts = self._tally(side)
            if counts:
                direction = random.choice([d for d, n in counts.items() if n == max(counts.values())])
                supporters = [p for p in members if self.votes.get(p.player_key) == direction]
                pilot = supporters[0]
                self.scores.update(p.player_key for p in supporters)
            elif all(p.player_key in self.bot_due for p in members):
                direction, pilot = self._bot_move(side), members[0]
            else:
                continue
            self._advance(side, direction, pilot)
        self.votes.clear()

    def time_remaining(self, elapsed: float) -> float:
        return max(0.0, self.idle_limit - (elapsed - self.last_move))

    def on_tick(self, dt: float, elapsed: float) -> bool:
        self.clock = round(elapsed + dt, 6)
        if self._done() or not self.time_remaining(self.clock):
            return True
        if self.shared:
            if self.clock >= self.next_vote:
                self._resolve_votes()
                self.next_vote = self.clock + VOTE_SECONDS
        else:
            for key, due in self.bot_due.items():
                if self.clock >= due and key not in self.ranks:
                    self._advance(key, self._bot_move(key), self.ctx.players[key])
                    self.bot_due[key] = self.clock + random.uniform(1.7, 3.4)
                    if self._done():
                        break
        return self._done()

    def get_public_state(self) -> dict:
        return dict(
            shared=self.shared, width=WIDTH, start=START, exit=EXIT,
            paths=["".join(cell) for cell in self.cells],
            elapsed=int(self.clock), closed=not self.accepts_join(),
            remaining=len(self.positions) - len(self.ranks),
            finished=len(self.ranks),
            points={side: self.points[side] for side in SIDES},
            pawns=[
                dict(**_pawn(p), cell=self.positions[self._key(p)], rank=self.ranks.get(self._key(p)))
                for p in self.ctx.players.values()
            ],
            votes={s: dict(self._tally(s)) for s in SIDES} if self.shared else {},
            vote_left=round(self.next_vote - self.clock, 2) if self.shared else None,
        )

    def get_player_state(self, player_key: str) -> dict | None:
        player = self.ctx.players.get(player_key)
        if not player:
            return None
        key = self._key(player)
        return dict(cell=self.positions[key], choice=self.votes.get(player_key),
                    rank=self.ranks.get(key), score=self.scores[player_key])

    def get_results(self) -> GameResult:
        a, b = (self.points[side] for side in SIDES)
        winner = None if a == b else ("team_a" if a > b else "team_b")
        inactive = not self._done() and not self.time_remaining(self.clock)
        return GameResult(
            is_tie=winner is None, winner_team=winner,
            scores_by_player=dict(self.scores),
            summary=dict(maze=True, shared=self.shared, team_a=a, team_b=b,
                         finished=len(self.ranks), inactive=inactive,
                         podium=[self.ctx.players[k].pawn_id for k in list(self.ranks)[:3]]
                         if not self.shared else []),
        )


@register_game
class SharedMaze(Maze):
    game_id = "maze_shared"
    display_name = "Laby · pion partagé"
    shared = True
    duration_sec = 90
