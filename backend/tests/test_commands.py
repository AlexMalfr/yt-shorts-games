from app.game.catalog import PLANTS, ZOMBIES
from app.game.commands import ParsedCommand, ParseError, parse_command


def test_plant_command():
    cmd = parse_command("cactus 5 2")
    assert isinstance(cmd, ParsedCommand)
    assert (cmd.team, cmd.unit.key, cmd.lane, cmd.col) == (PLANTS, "cactus", 5, 2)


def test_zombie_command_with_alias_accents_and_prefix():
    cmd = parse_command("  !TANK 8 ")
    assert isinstance(cmd, ParsedCommand)
    assert (cmd.team, cmd.unit.key, cmd.lane, cmd.col) == (ZOMBIES, "brute", 8, None)
    assert parse_command("Menthé 1,3").unit.key == "menthe"


def test_plain_chat_is_ignored():
    assert parse_command("salut tout le monde") is None
    assert parse_command("cactus c'est trop fort") is None
    assert parse_command("") is None


def test_wrong_arity_gives_help():
    assert isinstance(parse_command("cactus 5"), ParseError)
    assert isinstance(parse_command("zombie 5 2"), ParseError)
