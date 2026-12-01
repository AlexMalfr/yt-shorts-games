from app.game import catalog as C
from app.game.catalog import PLANTS, ZOMBIES
from app.game.engine import Game

DT = 1.0 / C.TICK_RATE


def run(game: Game, seconds: float) -> None:
    for _ in range(int(seconds * C.TICK_RATE)):
        game.step(DT)


def rich_game() -> Game:
    game = Game(seed=1, bot_enabled=False)
    game.energy = {PLANTS: 10_000, ZOMBIES: 10_000}
    return game


def test_place_plant_and_reject_occupied_cell():
    game = rich_game()
    assert game.submit("yt", "alice", "cactus 2 3").ok
    plant = next(iter(game.plants.values()))
    assert (plant.lane, plant.col) == (1, 2)

    game.time += 5
    result = game.submit("yt", "alice", "tronc 2 3")
    assert not result.ok and result.message == "case occupée"


def test_out_of_range_and_energy():
    game = Game(seed=1, bot_enabled=False)
    game.energy[PLANTS] = 10
    assert game.submit("yt", "a", "cactus 99 1").message.startswith("ligne")
    game.time += 5
    assert game.submit("yt", "a", "cactus 1 1").message == "pas assez de sève"


def test_cooldown_per_player():
    game = rich_game()
    assert game.submit("yt", "bob", "zombie 1").ok
    assert game.submit("yt", "bob", "zombie 2").message == "trop rapide"
    assert game.submit("tiktok", "bob", "zombie 2").ok  # other platform, other player


def test_cactus_kills_zombie_and_scores_for_its_owner():
    game = rich_game()
    game.submit("yt", "planter", "cactus 1 1")
    game.submit("yt", "zed", "zombie 1")
    run(game, 25)
    assert not game.zombies
    assert game.score[PLANTS] == C.ZOMBIES_BY_KEY["zombie"].cost
    assert game.round_points["yt:planter"][0] > 0


def test_zombie_eats_plant_then_breaches():
    game = rich_game()
    game.submit("yt", "planter", "pollen 1 5")
    game.submit("yt", "zed", "coureur 1")
    run(game, 40)
    assert not game.plants
    expected = (C.PLANTS_BY_KEY["pollen"].cost * C.EAT_POINTS_FACTOR
                + C.BREACH_POINTS_BASE + C.ZOMBIES_BY_KEY["coureur"].cost)
    assert game.score[ZOMBIES] == expected


def test_jumper_leaps_over_first_plant():
    game = rich_game()
    game.submit("yt", "planter", "tronc 1 5")
    game.submit("yt", "zed", "ressort 1")
    run(game, 15)
    zombie = next(iter(game.zombies.values()))
    assert zombie.jumped and zombie.x < 4.5
    assert game.plants  # the wall was not eaten


def test_lanes_grow_with_players_and_shrink_after_delay():
    game = rich_game()
    for i in range(5):
        game.submit("yt", f"viewer{i}", "zombie 1")
    run(game, 10)
    assert game.lanes == C.MIN_LANES + 5 * C.LANES_PER_PLAYER

    run(game, C.PLAYER_ACTIVE_WINDOW + C.LANE_SHRINK_DELAY + 1)
    assert game.lanes < C.MIN_LANES + 5 * C.LANES_PER_PLAYER


def test_round_ends_and_resets_score():
    game = rich_game()
    game.score[PLANTS] = 500
    run(game, C.ROUND_DURATION + 0.1)
    assert game.wins[PLANTS] == 1
    assert game.score == {PLANTS: 0.0, ZOMBIES: 0.0}
    assert any(e["k"] == "round_end" for e in game.drain_events())


def test_bot_keeps_the_board_alive_for_a_long_time():
    game = Game(seed=42)
    run(game, 600)  # ten minutes with nobody in chat
    assert game.score[PLANTS] + game.score[ZOMBIES] + game.wins[PLANTS] + game.wins[ZOMBIES] > 0
    assert game.zombies or game.plants
    snap = game.snapshot()
    assert snap["lanes"] == C.MIN_LANES
