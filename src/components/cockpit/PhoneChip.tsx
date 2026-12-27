import { RemoteIcon } from "../Icons";

type Props = {
  remote: boolean;
  canMove: boolean;
  inApp: boolean;
  busy: boolean;
  onMove: () => void;
};

export function PhoneChip({ remote, canMove, inApp, busy, onMove }: Props) {
  if (remote) {
    return (
      <span className="ck-phone ck-phone-on sh-s" title="Claude Code has connected this chat to Remote Control. Open the Claude app on your phone, or claude.ai/code, to read it and answer.">
        <RemoteIcon />
        Remote on
      </span>
    );
  }
  return (
    <>
      {inApp && <span className="ck-phone sh-s sh-t3" title="A chat that runs inside Jharoka can't be reached from your phone while it runs here. Use Continue on phone to move it."><RemoteIcon />Remote off</span>}
      {canMove && (
        <button type="button" className="sh-btn sh-ghost" disabled={busy} title="Opens this conversation in a terminal with Claude Code's Remote Control on, so you can pick it up in the Claude app on your phone. It shows here as a live view while it runs." onClick={onMove}>
          <RemoteIcon />Continue on phone
        </button>
      )}
    </>
  );
}
