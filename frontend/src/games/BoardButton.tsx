import { STAGE_SIZE } from '../sdk/types';

interface BoardButtonProps {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  command: string;
  disabled: boolean;
  onCommand: (command: string) => void;
  selected?: boolean;
  mirrored?: boolean;
}

const percentage = (n: number) => `${(n / STAGE_SIZE) * 100}%`;

// Native clicks let users scroll a touch screen without accidentally voting.
// Mirrored targets have a separate, labelled keyboard control next to the board.
export function BoardButton({
  x,
  y,
  width,
  height,
  label,
  command,
  disabled,
  onCommand,
  selected,
  mirrored,
}: BoardButtonProps) {
  return (
    <button
      type="button"
      className="game-target"
      style={{
        left: percentage(x),
        top: percentage(y),
        width: percentage(width),
        height: percentage(height),
      }}
      aria-label={label}
      aria-pressed={selected}
      aria-hidden={mirrored}
      tabIndex={mirrored ? -1 : 0}
      disabled={disabled}
      onClick={() => onCommand(command)}
    />
  );
}
