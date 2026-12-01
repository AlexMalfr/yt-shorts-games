"""The bot that keeps the board alive when the chat is quiet.

It plays both sides with the same team energy as humans. Its activity fades as
human players join: with a full lobby it only spends energy that would
otherwise be wasted at the cap.
"""

from typing import TYPE_CHECKING

from app.game import catalog as C
from app.game.catalog import PLANTS, PLANTS_BY_KEY, TEAMS, ZOMBIES, ZOMBIES_BY_KEY
from app.game.commands import ParsedCommand

if TYPE_CHECKING:
    from app.game.engine import Game, Zombie

ZOMBIE_WEIGHTS = {"zombie": 4.0, "coureur": 2.0, "ressort": 2.0, "brute": 1.4}


def _lerp(a: float, b: float, k: float) -> float:
    return a + (b - a) * k


class Director:
    def __init__(self, game: "Game"):
        self.game = game
        self.timers = {PLANTS: 1.0, ZOMBIES: 2.5}
        self.pack: list[str] | None = None

    def intensity(self) -> float:
        """1.0 when nobody plays, 0.0 once BOT_FADE_PLAYERS humans are active."""
        return max(0.0, 1.0 - self.game.active_players() / C.BOT_FADE_PLAYERS)

    def update(self, dt: float) -> None:
        k = self.intensity()
        for team in TEAMS:
            self.timers[team] -= dt
            if self.timers[team] > 0:
                continue
            lo = _lerp(C.BOT_INTERVAL_BUSY[0], C.BOT_INTERVAL_IDLE[0], k)
            hi = _lerp(C.BOT_INTERVAL_BUSY[1], C.BOT_INTERVAL_IDLE[1], k)
            # more lanes -> more things to do
            scale = (C.MIN_LANES / self.game.lanes) ** 0.5
            self.timers[team] = self.game.rng.uniform(lo, hi) * scale

            cap = self.game.energy_cap()
            reserve = cap * _lerp(C.BOT_RESERVE_BUSY, C.BOT_RESERVE_IDLE, k)
            budget = self.game.energy[team] - reserve
            if team == PLANTS:
                self._play_plants(budget)
            else:
                self._play_zombies(budget, cap - reserve)

    # ------------------------------------------------------------------ #
    def _lane_defense(self) -> list[float]:
        g = self.game
        defense = [0.0] * g.lanes
        for p in g.plants.values():
            t = p.type
            if t.is_shooter:
                defense[p.lane] += t.damage / t.fire_interval
            elif t.thorn_dps:
                defense[p.lane] += t.thorn_dps * 0.5
            elif t.blocking and not t.produce_interval:
                defense[p.lane] += 6
        return defense

    def _lane_threat(self, by_lane: list[list["Zombie"]]) -> list[float]:
        threat = []
        for zombies in by_lane:
            threat.append(sum(z.hp * (1.0 + (C.COLS - z.x) / C.COLS) for z in zombies))
        return threat

    def _play_plants(self, budget: float) -> None:
        g = self.game
        rng = g.rng
        if budget < min(p.cost for p in C.PLANT_TYPES):
            return
        by_lane = g.zombies_by_lane()
        threat = self._lane_threat(by_lane)
        defense = self._lane_defense()

        # 1. emergency: big pressure close to the garden -> chili
        piment = PLANTS_BY_KEY["piment"]
        if budget >= piment.cost:
            lane = max(range(g.lanes), key=lambda i: threat[i])
            close = [z for z in by_lane[lane] if z.x < 3.5]
            if close and threat[lane] > 700 and rng.random() < 0.6:
                col = max(0, min(C.COLS - 1, int(close[0].x - 0.5)))
                if (lane, col) not in g.grid:
                    g.bot_apply(ParsedCommand(PLANTS, piment, lane + 1, col + 1))
                    return

        # 2. economy: a few producers on the back row
        pollen = PLANTS_BY_KEY["pollen"]
        producers = sum(1 for p in g.plants.values() if p.type.key == "pollen")
        if producers < g.lanes * 0.6 and rng.random() < 0.3:
            free = [(l, c) for l in range(g.lanes) for c in (0, 1)
                    if (l, c) not in g.grid and threat[l] < 400]
            if free:
                lane, col = rng.choice(free)
                g.bot_apply(ParsedCommand(PLANTS, pollen, lane + 1, col + 1))
                return

        # 3. defend the lane that needs it the most
        lanes = list(range(g.lanes))
        rng.shuffle(lanes)
        lanes.sort(key=lambda i: -(threat[i] + 60) / (1.0 + defense[i]))
        lane = lanes[0] if rng.random() < 0.75 else rng.choice(lanes)

        front = by_lane[lane][0].x if by_lane[lane] else C.COLS + 1
        free_cols = [c for c in range(C.COLS) if (lane, c) not in g.grid and c + 0.5 < front - 0.7]
        if not free_cols:
            return

        shooters = sum(1 for p in g.plants.values() if p.lane == lane and p.type.is_shooter)
        has_wall = any(p.lane == lane and p.type.key == "tronc" for p in g.plants.values())
        roll = rng.random()
        if shooters >= 2 and not has_wall and roll < 0.5:
            wall_cols = [c for c in free_cols if c <= 7]
            key, col = "tronc", (wall_cols or free_cols)[-1]
        elif shooters >= 2 and roll < 0.65:
            key, col = "ronce", free_cols[-1]
        elif roll < 0.82:
            key, col = "menthe", free_cols[0]
        else:
            key, col = "cactus", free_cols[0]
        if key not in ("ronce", "tronc") and free_cols[0] > 5:
            return  # no room behind the front line, let humans decide
        unit = PLANTS_BY_KEY[key]
        if unit.cost > budget:
            unit, col = PLANTS_BY_KEY["cactus"], free_cols[0]
        if unit.cost <= budget:
            g.bot_apply(ParsedCommand(PLANTS, unit, lane + 1, col + 1))

    def _play_zombies(self, budget: float, max_budget: float) -> None:
        """Save up for a pack, then send it down a single lane: single zombies
        just feed the plants."""
        g = self.game
        rng = g.rng
        if self.pack is None:
            size = rng.choice((1, 2, 3, 3, 4)) if g.plants else 1
            keys = list(ZOMBIE_WEIGHTS)
            self.pack = rng.choices(keys, weights=list(ZOMBIE_WEIGHTS.values()), k=size)
        cost = sum(ZOMBIES_BY_KEY[k].cost for k in self.pack)
        if cost > max_budget:  # could never afford it: shrink the plan
            self.pack = self.pack[:-1] or ["zombie"]
            return
        if budget < cost:
            return

        defense = self._lane_defense()
        crowd = [0] * g.lanes
        for z in g.zombies.values():
            crowd[z.lane] += 1
        lane_weights = [1.0 / (1.0 + defense[i] / 15.0 + crowd[i] * 0.5) for i in range(g.lanes)]
        lane = rng.choices(range(g.lanes), weights=lane_weights)[0]
        for key in self.pack:
            g.bot_apply(ParsedCommand(ZOMBIES, ZOMBIES_BY_KEY[key], lane + 1, None))
        self.pack = None
