from __future__ import annotations

import inspect
import re
from dataclasses import dataclass
from time import monotonic
from typing import Annotated, Any, Callable, get_args, get_origin, get_type_hints

from pydantic import TypeAdapter, ValidationError

from app.games.sdk import (
    ActionFeedback,
    ActivePlayer,
    CommandContext,
    CommandSpec,
    FallbackHandlerSpec,
    GameContext,
    GameModule,
    _GreedyStrMarker,
)

_TOKEN_RE = re.compile(r"\S+")


def _is_greedy_str(annotation: Any) -> bool:
    if get_origin(annotation) is not Annotated:
        return False
    return any(isinstance(meta, _GreedyStrMarker) for meta in get_args(annotation)[1:])


def _is_list_annotation(annotation: Any) -> bool:
    origin = get_origin(annotation)
    if origin is Annotated:
        inner = get_args(annotation)[0]
        return get_origin(inner) is list or inner is list
    return origin is list or annotation is list


@dataclass(frozen=True)
class _ParsedParam:
    name: str
    annotation: Any
    default: Any
    has_default: bool
    is_greedy: bool
    is_list: bool


class CommandRouter:
    """Routeur de commandes déclaratif pour un GameModule."""

    def __init__(self, module: GameModule, clock: Callable[[], float] = monotonic) -> None:
        self._module = module
        self._clock = clock
        self._cooldowns: dict[tuple[str, str], float] = {}
        self._type_adapters: dict[Any, TypeAdapter[Any]] = {}

        self._named_commands: list[tuple[CommandSpec, set[str]]] = []
        self._pattern_commands: list[tuple[CommandSpec, re.Pattern[str]]] = []

        for spec in module.get_commands():
            if spec.pattern is None:
                triggers = {name.lower() for name in (spec.name, *spec.aliases)}
                self._named_commands.append((spec, triggers))
            else:
                compiled = re.compile(spec.pattern, re.IGNORECASE)
                self._pattern_commands.append((spec, compiled))

        self._fallback_spec: FallbackHandlerSpec | None = module.get_fallback_handler()
        self._handler_params: dict[str, list[_ParsedParam]] = {}
        for spec in module.get_commands():
            self._handler_params[spec.handler_name] = self._inspect_handler_params(spec.handler_name)

    def _inspect_handler_params(self, handler_name: str) -> list[_ParsedParam]:
        bound_method = getattr(self._module, handler_name)
        func = getattr(bound_method, "__func__", bound_method)
        sig = inspect.signature(bound_method)
        params = list(sig.parameters.values())[1:]  # skip ctx

        try:
            hints = get_type_hints(func, include_extras=True)
        except Exception:
            hints = {}

        parsed: list[_ParsedParam] = []
        for param in params:
            ann = hints.get(param.name, param.annotation)
            if ann is inspect.Parameter.empty:
                ann = str
            has_default = param.default is not inspect.Parameter.empty
            parsed.append(
                _ParsedParam(
                    name=param.name,
                    annotation=ann,
                    default=param.default if has_default else None,
                    has_default=has_default,
                    is_greedy=_is_greedy_str(ann),
                    is_list=_is_list_annotation(ann),
                )
            )
        return parsed

    def _get_adapter(self, annotation: Any) -> TypeAdapter[Any]:
        adapter = self._type_adapters.get(annotation)
        if adapter is None:
            adapter = TypeAdapter(annotation)
            self._type_adapters[annotation] = adapter
        return adapter

    def _coerce_value(self, annotation: Any, raw_value: Any) -> Any:
        adapter = self._get_adapter(annotation)
        try:
            return adapter.validate_python(raw_value)
        except ValidationError:
            if isinstance(raw_value, str):
                return adapter.validate_json(raw_value)
            raise

    def _bind_named_args(
        self,
        handler_name: str,
        stripped: str,
        arg_matches: list[re.Match[str]],
    ) -> tuple[list[Any], bool]:
        params = self._handler_params[handler_name]
        parsed_args: list[Any] = []
        token_cursor = 0

        for idx, param in enumerate(params):
            if param.is_greedy:
                if idx < len(arg_matches):
                    tail = stripped[arg_matches[idx].start() :]
                    try:
                        parsed_args.append(self._coerce_value(param.annotation, tail))
                    except ValidationError:
                        return [], False
                    token_cursor = len(arg_matches)
                elif param.has_default:
                    parsed_args.append(param.default)
                else:
                    return [], False
                break

            if param.is_list:
                if idx < len(arg_matches):
                    rest_tokens = [m.group(0) for m in arg_matches[idx:]]
                    try:
                        parsed_args.append(self._coerce_value(param.annotation, rest_tokens))
                    except ValidationError:
                        return [], False
                    token_cursor = len(arg_matches)
                elif param.has_default:
                    parsed_args.append(param.default)
                else:
                    return [], False
                break

            if idx < len(arg_matches):
                token = arg_matches[idx].group(0)
                try:
                    parsed_args.append(self._coerce_value(param.annotation, token))
                except ValidationError:
                    return [], False
                token_cursor = idx + 1
            elif param.has_default:
                parsed_args.append(param.default)
            else:
                return [], False

        if token_cursor < len(arg_matches):
            return [], False

        return parsed_args, True

    def _bind_pattern_args(
        self,
        handler_name: str,
        match: re.Match[str],
    ) -> tuple[list[Any], bool]:
        params = self._handler_params[handler_name]
        if not params:
            return [], True

        groups = list(match.groups())
        parsed_args: list[Any] = []
        for idx, param in enumerate(params):
            raw_val = groups[idx] if idx < len(groups) else None
            if raw_val is None:
                if param.has_default:
                    parsed_args.append(param.default)
                    continue
                return [], False
            try:
                parsed_args.append(self._coerce_value(param.annotation, raw_val))
            except ValidationError:
                return [], False

        return parsed_args, True

    def _is_on_cooldown(self, player_key: str, command_key: str) -> bool:
        now = self._clock()
        expires_at = self._cooldowns.get((player_key, command_key))
        return expires_at is not None and expires_at > now

    def _consume_cooldown(
        self,
        player_key: str,
        command_key: str,
        base_cooldown_sec: float,
        feedback: ActionFeedback,
    ) -> None:
        if not feedback.accepted:
            return
        cd = (
            feedback.cooldown_override_sec
            if feedback.cooldown_override_sec is not None
            else base_cooldown_sec
        )
        if cd > 0:
            self._cooldowns[(player_key, command_key)] = self._clock() + cd

    def remaining_cooldowns_ms(self, player_key: str) -> dict[str, int]:
        now = self._clock()
        result: dict[str, int] = {}
        expired_keys: list[tuple[str, str]] = []
        for (pk, cmd_key), expires_at in self._cooldowns.items():
            if expires_at <= now:
                expired_keys.append((pk, cmd_key))
                continue
            if pk == player_key:
                result[cmd_key] = max(1, round((expires_at - now) * 1000))
        for k in expired_keys:
            self._cooldowns.pop(k, None)
        return result

    def matches_command(self, raw_text: str) -> bool:
        """Classify a spectator message without invoking a game handler."""
        stripped = raw_text.strip().lower()
        if not stripped or stripped.startswith(("!", "/")):
            return False
        first = stripped.split(maxsplit=1)[0]
        return any(first in names for _, names in self._named_commands) or any(
            pattern.fullmatch(stripped) for _, pattern in self._pattern_commands
        )

    def dispatch(
        self,
        player: ActivePlayer,
        game_ctx: GameContext,
        raw_text: str,
    ) -> tuple[ActionFeedback, CommandSpec | None]:
        stripped = raw_text.strip()
        if not stripped or stripped.startswith(("!", "/")):
            return ActionFeedback(accepted=False, reason="unmatched"), None

        token_matches = list(_TOKEN_RE.finditer(stripped))
        first_token = token_matches[0].group(0).lower()

        # 1. Named @command (pattern is None)
        for spec, triggers in self._named_commands:
            if first_token in triggers:
                if spec.team is not None and player.team != spec.team:
                    return ActionFeedback(accepted=False, reason="wrong_team"), spec
                if self._is_on_cooldown(player.player_key, spec.name):
                    return ActionFeedback(accepted=False, reason="cooldown"), spec

                args, ok = self._bind_named_args(spec.handler_name, stripped, token_matches[1:])
                if not ok:
                    return ActionFeedback(accepted=False, reason="invalid_args"), spec

                ctx = CommandContext(
                    player=player,
                    game_ctx=game_ctx,
                    raw_text=raw_text,
                    matched_command=spec.name,
                    regex_match=None,
                )
                handler = getattr(self._module, spec.handler_name)
                result = handler(ctx, *args)
                feedback = ActionFeedback(accepted=True) if result is None else result
                self._consume_cooldown(player.player_key, spec.name, spec.cooldown_sec, feedback)
                return feedback, spec

        # 2. @command(pattern=...) evaluated in declaration order
        for spec, compiled in self._pattern_commands:
            match = compiled.fullmatch(stripped)
            if match is not None:
                if spec.team is not None and player.team != spec.team:
                    return ActionFeedback(accepted=False, reason="wrong_team"), spec
                if self._is_on_cooldown(player.player_key, spec.name):
                    return ActionFeedback(accepted=False, reason="cooldown"), spec

                args, ok = self._bind_pattern_args(spec.handler_name, match)
                if not ok:
                    return ActionFeedback(accepted=False, reason="invalid_args"), spec

                ctx = CommandContext(
                    player=player,
                    game_ctx=game_ctx,
                    raw_text=raw_text,
                    matched_command=spec.name,
                    regex_match=match,
                )
                handler = getattr(self._module, spec.handler_name)
                result = handler(ctx, *args)
                feedback = ActionFeedback(accepted=True) if result is None else result
                self._consume_cooldown(player.player_key, spec.name, spec.cooldown_sec, feedback)
                return feedback, spec

        # 3. @fallback_handler
        if self._fallback_spec is not None:
            fb_spec = self._fallback_spec
            if fb_spec.team is not None and player.team != fb_spec.team:
                return ActionFeedback(accepted=False, reason="wrong_team"), None
            if self._is_on_cooldown(player.player_key, "__fallback__"):
                return ActionFeedback(accepted=False, reason="cooldown"), None

            ctx = CommandContext(
                player=player,
                game_ctx=game_ctx,
                raw_text=raw_text,
                matched_command=None,
                regex_match=None,
            )
            handler = getattr(self._module, fb_spec.handler_name)
            result = handler(ctx)
            feedback = ActionFeedback(accepted=True) if result is None else result
            if fb_spec.hide_from_feed and feedback.hide_from_feed is None:
                feedback = feedback.model_copy(update={"hide_from_feed": True})
            self._consume_cooldown(
                player.player_key, "__fallback__", fb_spec.cooldown_sec, feedback
            )
            return feedback, None

        return ActionFeedback(accepted=False, reason="unmatched"), None


__all__ = ["CommandRouter"]
