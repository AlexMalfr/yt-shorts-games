"""Chat message -> game command parsing.

Accepted forms (case and accents ignored, optional leading "!"):
    <plant> <lane> <cell>     e.g. "cactus 5 2"
    <zombie> <lane>           e.g. "brute 8"
Anything else is ordinary chat and is ignored.
"""

import re
import unicodedata
from dataclasses import dataclass

from app.game.catalog import ALIASES, PLANTS, PlantType, ZombieType

_TOKEN_SPLIT = re.compile(r"[\s,;:/]+")


@dataclass(frozen=True)
class ParsedCommand:
    team: str
    unit: PlantType | ZombieType
    lane: int          # 1-based, as typed
    col: int | None    # 1-based, plants only


@dataclass(frozen=True)
class ParseError:
    message: str


def _normalize(text: str) -> str:
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    return text.lower().strip().lstrip("!")


def parse_command(text: str) -> ParsedCommand | ParseError | None:
    """Return a command, a user-facing error, or None when it is just chat."""
    tokens = [t for t in _TOKEN_SPLIT.split(_normalize(text)) if t]
    if not tokens or tokens[0] not in ALIASES:
        return None
    team, unit = ALIASES[tokens[0]]
    numbers = tokens[1:]
    if not all(n.isdigit() for n in numbers):
        return None  # "cactus c'est trop bien" is chat, not a command

    if team == PLANTS:
        if len(numbers) != 2:
            return ParseError(f"{unit.key} <ligne> <case>")
        return ParsedCommand(team, unit, int(numbers[0]), int(numbers[1]))

    if len(numbers) != 1:
        return ParseError(f"{unit.key} <ligne>")
    return ParsedCommand(team, unit, int(numbers[0]), None)
