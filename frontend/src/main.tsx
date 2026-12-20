import "@dschz/solid-flow/style.css";
import "~/styles/globals.css";
import { render } from "@solidjs/web";
import { App } from "~/app/App";
import { initPreferences } from "~/state/preferences";
import { initTheme } from "~/state/theme";

initTheme();
initPreferences();

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");
render(() => <App />, root);
