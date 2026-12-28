import { RemoteIcon } from "../Icons";

type Props = {
  remote: boolean;
  canMove: boolean;
  busy: boolean;
  onMove: () => void;
  onToggle?: (on: boolean) => void;
};

export function PhoneChip({ remote, canMove, busy, onMove, onToggle }: Props) {
  if (onToggle) {
    return (
      <button type="button" className={remote ? "ck-phone ck-phone-on sh-s" : "sh-btn sh-ghost"} aria-pressed={remote} disabled={busy} title={remote ? "Also open in the Claude app and claude.ai/code. Click to turn off, here and for new chats." : "Turns on Claude Code's Remote Control, so you can also read and answer this chat from your phone. New chats will start with it on."} onClick={() => onToggle(!remote)}>
        <RemoteIcon />{remote ? "Remote on" : "Remote off"}
      </button>
    );
  }
  if (remote) {
    return (
      <span className="ck-phone ck-phone-on sh-s" title="Claude Code has connected this chat to Remote Control. Open the Claude app on your phone, or claude.ai/code, to read it and answer.">
        <RemoteIcon />
        Remote on
      </span>
    );
  }
  return canMove ? (
    <button type="button" className="sh-btn sh-ghost" disabled={busy} title="Opens this conversation in a terminal with Remote Control on. Closing that terminal ends it. To keep it here as well, continue the chat here and switch Remote on." onClick={onMove}>
      <RemoteIcon />Continue on phone
    </button>
  ) : null;
}
