import { openLocalModels } from "../features/localModels";

export function LocalMissing() {
  return (
    <p className="lm-missing" role="status">
      <span>No local model is ready yet.</span>
      <button type="button" className="sh-link" onClick={openLocalModels}>Download one in Settings, Local models</button>
    </p>
  );
}
