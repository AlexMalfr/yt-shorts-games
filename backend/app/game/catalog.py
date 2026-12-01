"""Unit catalog and every balancing constant of the game.

Everything that needs calibration lives here, so tuning the game never
requires touching the simulation code.
"""

from dataclasses import dataclass

PLANTS = "plants"
ZOMBIES = "zombies"
TEAMS = (PLANTS, ZOMBIES)


# --------------------------------------------------------------------------- #
# Board
# --------------------------------------------------------------------------- #
TICK_RATE = 20                # simulation steps per second
SNAPSHOT_EVERY = 2            # broadcast one snapshot every N ticks (10 Hz)
COLS = 9                      # plantable cells per lane
MIN_LANES = 6
MAX_LANES = 50
LANES_PER_PLAYER = 2          # extra lanes per active human player
PLAYER_ACTIVE_WINDOW = 120.0  # seconds since last command to count as active
LANE_GROW_DELAY = 0.6         # seconds between two added lanes
LANE_SHRINK_DELAY = 20.0      # seconds between two removed lanes
MAX_ZOMBIES_PER_LANE = 14

ZOMBIE_SPAWN_X = COLS + 0.35  # zombies appear just right of the last cell
HOUSE_X = -0.15               # a zombie past this x has breached the garden

# --------------------------------------------------------------------------- #
# Economy (team energy pools, shared by every viewer of a side)
# --------------------------------------------------------------------------- #
ENERGY_REGEN_PER_LANE = {PLANTS: 1.25, ZOMBIES: 1.15}   # per second
ENERGY_CAP_BASE = 250
ENERGY_CAP_PER_LANE = 35
ENERGY_START_RATIO = 0.5
RUBBER_BAND_MAX = 0.6        # trailing team regen bonus, at most +60 %
PLAYER_COOLDOWN = 1.0        # seconds between two commands of the same viewer
HORDE_ATTRACTION = 0.006     # zombie regen bonus per second, per energy point of plants on board

# --------------------------------------------------------------------------- #
# Endless flow: the board must never freeze
# --------------------------------------------------------------------------- #
PLANT_LIFESPAN = (100.0, 160.0)  # plants wither after this many seconds (random)
WAVE_INTERVAL = 60.0             # a horde wave every N seconds
WAVE_ENERGY_RATIO = 0.5          # zombies receive this share of their cap on a wave

# --------------------------------------------------------------------------- #
# Scoring
# --------------------------------------------------------------------------- #
KILL_POINTS_FACTOR = 1.0     # plants score zombie.cost * factor per kill
EAT_POINTS_FACTOR = 1.5      # zombies score plant.cost * factor per plant eaten
BREACH_POINTS_BASE = 100     # zombies score base + zombie.cost per breach
ROUND_DURATION = 300.0       # seconds
ROUND_INTERMISSION = 6.0     # banner time; the board keeps running

# --------------------------------------------------------------------------- #
# Bot ("the system cheats" so the board never sleeps)
# --------------------------------------------------------------------------- #
BOT_NAME = "Bot"
BOT_FADE_PLAYERS = 8          # bot is fully discreet from this many active humans
BOT_INTERVAL_IDLE = (0.7, 1.6)    # seconds between bot actions, nobody playing
BOT_INTERVAL_BUSY = (3.0, 6.0)    # seconds between bot actions, lobby full
BOT_RESERVE_BUSY = 0.85       # with a full lobby, the bot only spends above 85 % of cap
BOT_RESERVE_IDLE = 0.25       # even alone, it leaves 25 % for the next viewer who shows up


@dataclass(frozen=True)
class PlantType:
    key: str
    name: str
    aliases: tuple[str, ...]
    cost: int
    hp: float
    description: str
    blocking: bool = True            # zombies must eat it to get through
    # shooter
    fire_interval: float = 0.0
    damage: float = 0.0
    projectile_speed: float = 0.0
    slow_factor: float = 1.0         # speed multiplier applied on hit
    slow_duration: float = 0.0
    # producer
    produce_interval: float = 0.0
    produce_amount: float = 0.0
    # thorns (non blocking, hurts what walks on it)
    thorn_dps: float = 0.0
    thorn_wear: float = 0.0          # hp lost per second while hurting
    # bomb
    fuse: float = 0.0
    blast_damage: float = 0.0
    blast_radius: float = 0.0        # in cells, on own lane and the two neighbours

    @property
    def is_shooter(self) -> bool:
        return self.fire_interval > 0


@dataclass(frozen=True)
class ZombieType:
    key: str
    name: str
    aliases: tuple[str, ...]
    cost: int
    hp: float
    speed: float                     # cells per second
    bite_dps: float
    description: str
    jumps: bool = False              # leaps over the first blocking plant


PLANT_TYPES: tuple[PlantType, ...] = (
    PlantType(
        key="cactus", name="Cactus", aliases=("cac", "c"), cost=50, hp=300,
        description="Tire des épines",
        fire_interval=1.4, damage=20, projectile_speed=6.0,
    ),
    PlantType(
        key="menthe", name="Menthe", aliases=("mint", "m"), cost=75, hp=300,
        description="Tir givrant, ralentit",
        fire_interval=1.7, damage=14, projectile_speed=5.5,
        slow_factor=0.5, slow_duration=3.0,
    ),
    PlantType(
        key="tronc", name="Tronc", aliases=("mur", "wall", "t"), cost=40, hp=1600,
        description="Mur très résistant",
    ),
    PlantType(
        key="ronce", name="Ronce", aliases=("r",), cost=40, hp=420,
        description="Blesse ce qui marche dessus",
        blocking=False, thorn_dps=28, thorn_wear=12,
    ),
    PlantType(
        key="pollen", name="Pollen", aliases=("fleur", "p"), cost=40, hp=250,
        description="Produit de la sève",
        produce_interval=7.0, produce_amount=25,
    ),
    PlantType(
        key="piment", name="Piment", aliases=("chili", "boom"), cost=125, hp=10_000,
        description="Explose sur 3 lignes",
        blocking=False, fuse=1.2, blast_damage=650, blast_radius=1.6,
    ),
)

ZOMBIE_TYPES: tuple[ZombieType, ...] = (
    ZombieType(
        key="zombie", name="Zombie", aliases=("z",), cost=30, hp=200,
        speed=0.33, bite_dps=40, description="Le classique",
    ),
    ZombieType(
        key="coureur", name="Coureur", aliases=("runner", "run"), cost=45, hp=120,
        speed=0.8, bite_dps=30, description="Rapide mais fragile",
    ),
    ZombieType(
        key="brute", name="Brute", aliases=("tank", "b"), cost=110, hp=950,
        speed=0.2, bite_dps=90, description="Lent, énorme",
    ),
    ZombieType(
        key="ressort", name="Ressort", aliases=("jump", "saut"), cost=70, hp=260,
        speed=0.45, bite_dps=40, description="Saute la 1re plante", jumps=True,
    ),
)

PLANTS_BY_KEY = {p.key: p for p in PLANT_TYPES}
ZOMBIES_BY_KEY = {z.key: z for z in ZOMBIE_TYPES}
PLANT_INDEX = {p.key: i for i, p in enumerate(PLANT_TYPES)}
ZOMBIE_INDEX = {z.key: i for i, z in enumerate(ZOMBIE_TYPES)}


def build_alias_table() -> dict[str, tuple[str, PlantType | ZombieType]]:
    table: dict[str, tuple[str, PlantType | ZombieType]] = {}
    for p in PLANT_TYPES:
        for word in (p.key, *p.aliases):
            table[word] = (PLANTS, p)
    for z in ZOMBIE_TYPES:
        for word in (z.key, *z.aliases):
            if word in table:
                raise ValueError(f"alias collision: {word}")
            table[word] = (ZOMBIES, z)
    return table


ALIASES = build_alias_table()


def catalog_payload() -> dict:
    """Unit descriptions sent to clients (index = type id used in snapshots)."""
    return {
        "plants": [
            {"key": p.key, "name": p.name, "cost": p.cost, "description": p.description,
             "aliases": list(p.aliases)}
            for p in PLANT_TYPES
        ],
        "zombies": [
            {"key": z.key, "name": z.name, "cost": z.cost, "description": z.description,
             "aliases": list(z.aliases)}
            for z in ZOMBIE_TYPES
        ],
        "cols": COLS,
        "minLanes": MIN_LANES,
        "maxLanes": MAX_LANES,
        "roundDuration": ROUND_DURATION,
    }
