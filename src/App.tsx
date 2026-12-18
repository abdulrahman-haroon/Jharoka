import { getCurrentWindow } from "@tauri-apps/api/window";
import Dashboard from "./Dashboard";
import VoiceOverlay from "./VoiceOverlay";
import Widget from "./Widget";

// Both windows load the same bundle; the window label picks the view.
const label = getCurrentWindow().label;
const isWidget = label === "widget";
const isVoice = label === "voice";
if (isWidget) document.documentElement.classList.add("is-widget");
if (isVoice) document.documentElement.classList.add("is-voice");

export default function App() {
  return isVoice ? <VoiceOverlay /> : isWidget ? <Widget /> : <Dashboard />;
}
