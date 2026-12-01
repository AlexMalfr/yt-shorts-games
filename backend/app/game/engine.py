"""Authoritative game simulation.

Pure Python with no I/O so it can be unit tested and stepped deterministically.
Coordinates: lanes and cells are 0-based internally (1-based in chat commands).
`x` runs from 0 (garden side, left) to COLS (zombie side, right); a plant sits
at the centre of its cell, `col + 0.5`.
"""

import itertools
import math
import random
from dataclasses import dataclass

from app.game import catalog as C
from app.game.catalog import PLANTS, TEAMS, ZOMBIES, PlantType, ZombieType
from app.game.commands import ParsedCommand, ParseError, parse_command

BOT_KEY = "bot"
JUMP_TIME = 0.7
JUMP_DISTANCE = 1.25

# zombie render states
WALK, EAT, JUMP = 0, 1, 2


def player_key(platform: str, user: str) -> str:
    return f"{platform.lower()}:{user.lower()}"


@dataclass
class Plant:
    id: int
    type: PlantType
    lane: int
    col: int
    hp: float
    owner: str
    born: float = 0.0
    lifespan: float = 0.0  # 0 = forever
    timer: float = 0.0  # shot cooldown, production or fuse progress

    @property
    def cx(self) -> float:
        return self.col + 0.5


@dataclass
class Zombie:
    id: int
    type: ZombieType
    lane: int
    x: float
    hp: float
    owner: str
    slow_until: float = 0.0
    slow_factor: float = 1.0
    eating: bool = False
    jumped: bool = False
    jump_left: float = 0.0
    last_hitter: str | None = None

    @property
    def airborne(self) -> bool:
        return self.jump_left > 0


@dataclass
class Projectile:
    id: int
    kind: int          # plant type index of the shooter
    lane: int
    x: float
    speed: float
    damage: float
    slow_factor: float
    slow_duration: float
    owner: str


@dataclass
class CommandResult:
    ok: bool
    ignored: bool = False
    message: str = ""


@dataclass
class PlayerStats:
    platform: str
    user: str
    plant_points: float = 0.0
    zombie_points: float = 0.0
    actions: int = 0


class Game:
    def __init__(self, seed: int | None = None, bot_enabled: bool = True):
        self.rng = random.Random(seed)
        self.time = 0.0
        self.tick = 0
        self._ids = itertools.count(1)

        self.lanes = C.MIN_LANES
        self._grow_timer = 0.0
        self._shrink_timer = 0.0

        self.plants: dict[int, Plant] = {}
        self.grid: dict[tuple[int, int], int] = {}
        self.zombies: dict[int, Zombie] = {}
        self.projectiles: dict[int, Projectile] = {}

        self.energy = {t: self.energy_cap() * C.ENERGY_START_RATIO for t in TEAMS}
        self.score = {PLANTS: 0.0, ZOMBIES: 0.0}
        self.wins = {PLANTS: 0, ZOMBIES: 0}
        self.round_number = 1
        self.round_started = 0.0
        self.next_wave = C.WAVE_INTERVAL

        self.players: dict[str, tuple[str, str]] = {}   # key -> (platform, display name)
        self.last_command: dict[str, float] = {}
        self.round_points: dict[str, list[float]] = {}  # key -> [plant pts, zombie pts]
        self.pending_stats: dict[str, PlayerStats] = {}
        self.finished_rounds: list[dict] = []
        self.events: list[dict] = []

        from app.game.director import Director  # local import: director needs Game
        self.bot = Director(self) if bot_enabled else None

    # ------------------------------------------------------------------ #
    # Queries
    # ------------------------------------------------------------------ #
    def energy_cap(self) -> float:
        return C.ENERGY_CAP_BASE + C.ENERGY_CAP_PER_LANE * self.lanes

    def active_players(self) -> int:
        horizon = self.time - C.PLAYER_ACTIVE_WINDOW
        return sum(1 for k, t in self.last_command.items() if t >= horizon and k != BOT_KEY)

    def target_lanes(self) -> int:
        wanted = C.MIN_LANES + C.LANES_PER_PLAYER * self.active_players()
        return max(C.MIN_LANES, min(C.MAX_LANES, wanted))

    def zombies_by_lane(self) -> list[list[Zombie]]:
        lanes: list[list[Zombie]] = [[] for _ in range(self.lanes)]
        for z in self.zombies.values():
            lanes[z.lane].append(z)
        for lane in lanes:
            lane.sort(key=lambda z: z.x)
        return lanes

    def plant_at(self, lane: int, col: int) -> Plant | None:
        pid = self.grid.get((lane, col))
        return self.plants.get(pid) if pid is not None else None

    def regen_multiplier(self, team: str) -> float:
        """Rubber band: the trailing team regenerates faster."""
        other = ZOMBIES if team == PLANTS else PLANTS
        total = self.score[PLANTS] + self.score[ZOMBIES]
        if total < 200:
            return 1.0
        lead = (self.score[other] - self.score[team]) / total
        return 1.0 + max(0.0, min(C.RUBBER_BAND_MAX, lead))

    # ------------------------------------------------------------------ #
    # Commands
    # ------------------------------------------------------------------ #
    def submit(self, platform: str, user: str, text: str) -> CommandResult:
        parsed = parse_command(text)
        if parsed is None:
            return CommandResult(ok=False, ignored=True)

        key = player_key(platform, user)
        if key == BOT_KEY:
            return CommandResult(ok=False, message="nom réservé")
        last = self.last_command.get(key)
        if last is not None and self.time - last < C.PLAYER_COOLDOWN:
            return CommandResult(ok=False, message="trop rapide")
        self.last_command[key] = self.time
        self.players[key] = (platform, user)

        if isinstance(parsed, ParseError):
            result = CommandResult(ok=False, message=parsed.message)
            self._feed(platform, user, text.strip()[:40], None, result)
            return result

        result = self.apply(parsed, key)
        self._feed(platform, user, _command_text(parsed), parsed.team, result)
        if result.ok:
            self._stats(key).actions += 1
        return result

    def apply(self, cmd: ParsedCommand, owner: str) -> CommandResult:
        lane = cmd.lane - 1
        if not 0 <= lane < self.lanes:
            return CommandResult(False, message=f"ligne 1 à {self.lanes}")
        if self.energy[cmd.team] < cmd.unit.cost:
            label = "sève" if cmd.team == PLANTS else "chair"
            return CommandResult(False, message=f"pas assez de {label}")

        if cmd.team == PLANTS:
            col = (cmd.col or 0) - 1
            if not 0 <= col < C.COLS:
                return CommandResult(False, message=f"case 1 à {C.COLS}")
            if (lane, col) in self.grid:
                return CommandResult(False, message="case occupée")
            self._spawn_plant(cmd.unit, lane, col, owner)
        else:
            in_lane = sum(1 for z in self.zombies.values() if z.lane == lane)
            if in_lane >= C.MAX_ZOMBIES_PER_LANE:
                return CommandResult(False, message="ligne pleine")
            self._spawn_zombie(cmd.unit, lane, owner)

        self.energy[cmd.team] -= cmd.unit.cost
        return CommandResult(True, message="ok")

    def bot_apply(self, cmd: ParsedCommand) -> CommandResult:
        result = self.apply(cmd, BOT_KEY)
        if result.ok:
            self._feed("bot", C.BOT_NAME, _command_text(cmd), cmd.team, result, bot=True)
        return result

    # ------------------------------------------------------------------ #
    # Simulation
    # ------------------------------------------------------------------ #
    def step(self, dt: float) -> None:
        self.time += dt
        self.tick += 1
        self._update_lanes(dt)
        self._regen(dt)
        if self.bot:
            self.bot.update(dt)
        by_lane = self.zombies_by_lane()
        self._update_plants(dt, by_lane)
        self._update_projectiles(dt, by_lane)
        self._update_zombies(dt)
        self._cleanup()
        self._update_round()

    def garden_value(self) -> float:
        return sum(p.type.cost for p in self.plants.values())

    def regen_rate(self, team: str) -> float:
        rate = C.ENERGY_REGEN_PER_LANE[team] * self.lanes
        if team == ZOMBIES:  # a rich garden attracts the horde
            rate += C.HORDE_ATTRACTION * self.garden_value()
        return rate * self.regen_multiplier(team)

    def _regen(self, dt: float) -> None:
        cap = self.energy_cap()
        for team in TEAMS:
            self.energy[team] = min(cap, self.energy[team] + self.regen_rate(team) * dt)
        if self.time >= self.next_wave:
            self.next_wave = self.time + C.WAVE_INTERVAL
            bonus = cap * C.WAVE_ENERGY_RATIO
            self.energy[ZOMBIES] = min(cap, self.energy[ZOMBIES] + bonus)
            self._event("wave")

    def _update_lanes(self, dt: float) -> None:
        target = self.target_lanes()
        if target > self.lanes:
            self._shrink_timer = 0.0
            self._grow_timer += dt
            if self._grow_timer >= C.LANE_GROW_DELAY:
                self._grow_timer = 0.0
                self.lanes += 1
                self._event("lanes", n=self.lanes)
        elif target < self.lanes:
            self._grow_timer = 0.0
            self._shrink_timer += dt
            if self._shrink_timer >= C.LANE_SHRINK_DELAY:
                self._shrink_timer = 0.0
                self._remove_last_lane()
        else:
            self._grow_timer = self._shrink_timer = 0.0

    def _remove_last_lane(self) -> None:
        lane = self.lanes - 1
        for pid in [p.id for p in self.plants.values() if p.lane == lane]:
            self._delete_plant(pid)
        for zid in [z.id for z in self.zombies.values() if z.lane == lane]:
            del self.zombies[zid]
        for sid in [s.id for s in self.projectiles.values() if s.lane == lane]:
            del self.projectiles[sid]
        self.lanes -= 1
        self.energy = {t: min(e, self.energy_cap()) for t, e in self.energy.items()}
        self._event("lanes", n=self.lanes)

    def _update_plants(self, dt: float, by_lane: list[list[Zombie]]) -> None:
        for p in list(self.plants.values()):
            t = p.type
            if p.lifespan and self.time - p.born >= p.lifespan:
                p.hp = 0  # withered of old age
                continue
            if t.is_shooter:
                p.timer -= dt
                if p.timer <= 0:
                    if any(not z.airborne and p.cx - 0.3 <= z.x <= C.COLS + 0.2
                           for z in by_lane[p.lane]):
                        self._fire(p)
                        p.timer = t.fire_interval
                    else:
                        p.timer = 0.0
            elif t.produce_interval:
                p.timer += dt
                if p.timer >= t.produce_interval:
                    p.timer -= t.produce_interval
                    self.energy[PLANTS] = min(self.energy_cap(),
                                              self.energy[PLANTS] + t.produce_amount)
                    self._event("sap", lane=p.lane, col=p.col, amount=t.produce_amount)
            elif t.thorn_dps:
                hurting = False
                for z in by_lane[p.lane]:
                    if not z.airborne and z.hp > 0 and abs(z.x - p.cx) < 0.5:
                        self._damage(z, t.thorn_dps * dt, p.owner)
                        hurting = True
                if hurting:
                    p.hp -= t.thorn_wear * dt
            elif t.fuse:
                p.timer += dt
                if p.timer >= t.fuse:
                    self._explode(p, by_lane)
                    p.hp = 0

    def _fire(self, p: Plant) -> None:
        t = p.type
        sid = next(self._ids)
        self.projectiles[sid] = Projectile(
            id=sid, kind=C.PLANT_INDEX[t.key], lane=p.lane, x=p.cx + 0.3,
            speed=t.projectile_speed, damage=t.damage,
            slow_factor=t.slow_factor, slow_duration=t.slow_duration, owner=p.owner,
        )

    def _explode(self, p: Plant, by_lane: list[list[Zombie]]) -> None:
        t = p.type
        for lane in range(max(0, p.lane - 1), min(self.lanes, p.lane + 2)):
            for z in by_lane[lane]:
                if abs(z.x - p.cx) <= t.blast_radius:
                    self._damage(z, t.blast_damage, p.owner)
        self._event("boom", lane=p.lane, col=p.col)

    def _update_projectiles(self, dt: float, by_lane: list[list[Zombie]]) -> None:
        for s in list(self.projectiles.values()):
            old_x = s.x
            s.x += s.speed * dt
            target = next(
                (z for z in by_lane[s.lane]
                 if z.hp > 0 and not z.airborne and old_x - 0.25 <= z.x <= s.x + 0.15),
                None,
            )
            if target:
                self._damage(target, s.damage, s.owner)
                if s.slow_duration:
                    target.slow_until = self.time + s.slow_duration
                    target.slow_factor = s.slow_factor
                del self.projectiles[s.id]
                self._event("hit", lane=s.lane, x=round(target.x, 2), kind=s.kind)
            elif s.x > C.COLS + 0.8:
                del self.projectiles[s.id]

    def _update_zombies(self, dt: float) -> None:
        for z in list(self.zombies.values()):
            if z.hp <= 0:
                continue
            slow = z.slow_factor if self.time < z.slow_until else 1.0

            if z.airborne:
                z.x -= JUMP_DISTANCE / JUMP_TIME * min(dt, z.jump_left)
                z.jump_left = max(0.0, z.jump_left - dt)
                continue

            blocker = self._blocking_plant(z)
            if blocker is not None:
                if z.type.jumps and not z.jumped:
                    z.jumped = True
                    z.jump_left = JUMP_TIME
                    z.eating = False
                    self._event("jump", lane=z.lane, x=round(z.x, 2))
                    continue
                z.eating = True
                blocker.hp -= z.type.bite_dps * slow * dt
                if blocker.hp <= 0:
                    self._plant_eaten(blocker, z)
                continue

            z.eating = False
            z.x -= z.type.speed * slow * dt
            if z.x < C.HOUSE_X:
                self._breach(z)

    def _blocking_plant(self, z: Zombie) -> Plant | None:
        # a zombie bites a plant when 0 <= z.x - plant.cx <= 0.6
        col = math.floor(z.x - 0.5)
        if col < 0 or col < z.x - 1.1:
            return None
        p = self.plant_at(z.lane, col)
        return p if p is not None and p.type.blocking and p.hp > 0 else None

    def _plant_eaten(self, p: Plant, z: Zombie) -> None:
        pts = p.type.cost * C.EAT_POINTS_FACTOR
        self._award(ZOMBIES, pts, z.owner)
        self._event("eaten", lane=p.lane, col=p.col, type=C.PLANT_INDEX[p.type.key], pts=pts)
        self._delete_plant(p.id)
        z.eating = False

    def _breach(self, z: Zombie) -> None:
        pts = C.BREACH_POINTS_BASE + z.type.cost
        self._award(ZOMBIES, pts, z.owner)
        self._event("breach", lane=z.lane, type=C.ZOMBIE_INDEX[z.type.key], pts=pts)
        del self.zombies[z.id]

    def _damage(self, z: Zombie, amount: float, owner: str) -> None:
        z.hp -= amount
        z.last_hitter = owner

    def _cleanup(self) -> None:
        for z in [z for z in self.zombies.values() if z.hp <= 0]:
            pts = z.type.cost * C.KILL_POINTS_FACTOR
            self._award(PLANTS, pts, z.last_hitter or BOT_KEY)
            self._event("kill", lane=z.lane, x=round(z.x, 2),
                        type=C.ZOMBIE_INDEX[z.type.key], pts=pts)
            del self.zombies[z.id]
        for p in [p for p in self.plants.values() if p.hp <= 0]:
            if not p.type.fuse:
                self._event("wither", lane=p.lane, col=p.col)
            self._delete_plant(p.id)

    def _update_round(self) -> None:
        if self.time - self.round_started < C.ROUND_DURATION:
            return
        p, z = self.score[PLANTS], self.score[ZOMBIES]
        winner = PLANTS if p > z else ZOMBIES if z > p else None
        if winner:
            self.wins[winner] += 1
        top = self.leaderboard(3)
        self.finished_rounds.append({
            "number": self.round_number,
            "duration": C.ROUND_DURATION,
            "plant_score": round(p),
            "zombie_score": round(z),
            "winner": winner or "draw",
            "mvp": top[0]["name"] if top else None,
        })
        self._event("round_end", n=self.round_number, winner=winner or "draw",
                    plants=round(p), zombies=round(z), top=top)
        self.round_number += 1
        self.round_started = self.time
        self.score = {PLANTS: 0.0, ZOMBIES: 0.0}
        self.round_points.clear()

    # ------------------------------------------------------------------ #
    # Helpers
    # ------------------------------------------------------------------ #
    def _spawn_plant(self, t: PlantType, lane: int, col: int, owner: str) -> Plant:
        pid = next(self._ids)
        timer = t.fire_interval * 0.3 if t.is_shooter else 0.0
        lifespan = 0.0 if t.fuse else self.rng.uniform(*C.PLANT_LIFESPAN)
        plant = Plant(id=pid, type=t, lane=lane, col=col, hp=t.hp, owner=owner,
                      born=self.time, lifespan=lifespan, timer=timer)
        self.plants[pid] = plant
        self.grid[(lane, col)] = pid
        return plant

    def _spawn_zombie(self, t: ZombieType, lane: int, owner: str) -> Zombie:
        zid = next(self._ids)
        x = C.ZOMBIE_SPAWN_X + self.rng.uniform(0, 0.6)
        zombie = Zombie(id=zid, type=t, lane=lane, x=x, hp=t.hp, owner=owner)
        self.zombies[zid] = zombie
        return zombie

    def _delete_plant(self, pid: int) -> None:
        p = self.plants.pop(pid)
        self.grid.pop((p.lane, p.col), None)

    def _award(self, team: str, pts: float, owner: str) -> None:
        self.score[team] += pts
        if owner == BOT_KEY or owner not in self.players:
            return
        idx = 0 if team == PLANTS else 1
        self.round_points.setdefault(owner, [0.0, 0.0])[idx] += pts
        stats = self._stats(owner)
        if team == PLANTS:
            stats.plant_points += pts
        else:
            stats.zombie_points += pts

    def _stats(self, key: str) -> PlayerStats:
        if key not in self.pending_stats:
            platform, user = self.players[key]
            self.pending_stats[key] = PlayerStats(platform, user)
        return self.pending_stats[key]

    def _event(self, _k: str, /, **data) -> None:
        self.events.append({"k": _k, **data})

    def _feed(self, platform: str, user: str, text: str, team: str | None,
              result: CommandResult, bot: bool = False) -> None:
        self._event("cmd", platform=platform, user=user, text=text, team=team,
                    ok=result.ok, msg=result.message, bot=bot)

    # ------------------------------------------------------------------ #
    # Output
    # ------------------------------------------------------------------ #
    def leaderboard(self, limit: int = 5) -> list[dict]:
        ranked = sorted(self.round_points.items(), key=lambda kv: -(kv[1][0] + kv[1][1]))
        out = []
        for key, (pp, zp) in ranked[:limit]:
            platform, name = self.players[key]
            out.append({"name": name, "platform": platform,
                        "plants": round(pp), "zombies": round(zp)})
        return out

    def drain_events(self) -> list[dict]:
        events, self.events = self.events, []
        return events

    def drain_persistence(self) -> tuple[list[PlayerStats], list[dict]]:
        stats = list(self.pending_stats.values())
        rounds = self.finished_rounds
        self.pending_stats = {}
        self.finished_rounds = []
        return stats, rounds

    def snapshot(self) -> dict:
        cap = round(self.energy_cap())

        def charge(p: Plant) -> float:
            t = p.type
            if t.produce_interval:
                return round(p.timer / t.produce_interval, 2)
            if t.fuse:
                return round(min(1.0, p.timer / t.fuse), 2)
            return 0.0

        def zstate(z: Zombie) -> int:
            return JUMP if z.airborne else EAT if z.eating else WALK

        return {
            "t": "state",
            "time": round(self.time, 3),
            "lanes": self.lanes,
            "cols": C.COLS,
            "round": {
                "n": self.round_number,
                "remaining": max(0, round(C.ROUND_DURATION - (self.time - self.round_started), 1)),
                "plants": round(self.score[PLANTS]),
                "zombies": round(self.score[ZOMBIES]),
            },
            "wins": self.wins,
            "nextWave": round(max(0.0, self.next_wave - self.time), 1),
            "energy": {t: [int(self.energy[t]), cap] for t in TEAMS},
            "players": self.active_players(),
            "bot": round(self.bot.intensity(), 2) if self.bot else 0,
            "plants": [
                [p.id, C.PLANT_INDEX[p.type.key], p.lane, p.col,
                 round(max(0.0, p.hp) / p.type.hp, 3), charge(p),
                 round((self.time - p.born) / p.lifespan, 3) if p.lifespan else 0]
                for p in self.plants.values()
            ],
            "zombies": [
                [z.id, C.ZOMBIE_INDEX[z.type.key], z.lane, round(z.x, 3),
                 round(max(0.0, z.hp) / z.type.hp, 3), zstate(z),
                 1 if self.time < z.slow_until else 0]
                for z in self.zombies.values()
            ],
            "shots": [[s.id, s.kind, s.lane, round(s.x, 3)] for s in self.projectiles.values()],
            "top": self.leaderboard(5),
        }


def _command_text(cmd: ParsedCommand) -> str:
    parts = [cmd.unit.key, str(cmd.lane)]
    if cmd.col is not None:
        parts.append(str(cmd.col))
    return " ".join(parts)
