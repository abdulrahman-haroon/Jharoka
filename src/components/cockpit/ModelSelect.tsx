import { MODEL_CHOICES, choiceFor, modelName } from "../../features/models";

type Props = { model: string; picked: string; disabled?: boolean; label?: string; onPick: (id: string) => void };

export function ModelSelect({ model, picked, disabled, label = "Model for this conversation", onPick }: Props) {
  const current = picked || choiceFor(model);
  return (
    <select className="sh-input ck-model" value={current} disabled={disabled} aria-label={label} onChange={(e) => onPick(e.target.value)}>
      {!current && <option value="">{modelName(model)}</option>}
      {MODEL_CHOICES.filter((m) => m.id).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
    </select>
  );
}
